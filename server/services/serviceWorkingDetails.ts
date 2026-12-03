import { eq, sql } from "drizzle-orm";
import { servicePreparations, serviceTimelineEvents, operationalServices, inventoryCategories } from "@shared/schema";
import { initialServiceWorkingDetails, normalizeServiceWorkingDetails, serviceWorkingSchemas, type ServiceWorkingDetails } from "@shared/serviceWorkingDetails";
import { buildOversizedItemRequirements } from "@shared/vehicleFit";
import { dimensionValue } from "@shared/catalogDimensions";
import { quoteInventoryLoad } from "./inventoryLoad";
import { ServiceOperationError } from "./serviceOperations";
import { preparationReviewFingerprint, preparationSectionReview } from "./servicePreparationReview";
import { assertPreparationProtocol, invalidateWorkingWorkflow, preparationHash, recordPreparationHistory } from "./servicePreparationWorkflow";

/** A new protocol cannot run under the old physical-completion/invalidation guards. */
export async function serviceHandoffReady(tx: any): Promise<boolean> {
  return (await import("../serviceHandoffGuardInstall")).serviceHandoffGuardReady(tx);
}

export async function serviceWorkspaceReady(tx: any): Promise<boolean> {
  const result = await tx.execute(sql`select exists(select 1 from pg_attribute
    where attrelid=to_regclass('public.service_preparations') and attname='working_details'
      and not attisdropped) as ready`);
  return result.rows[0]?.ready === true;
}

/** Optional column reads must stay compatible until the separately approved rollout. */
export async function readServicePreparation(tx: any, serviceId: string, lock = false) {
  let query = tx.select({
    serviceId: servicePreparations.serviceId, version: servicePreparations.version,
    evidence: servicePreparations.evidence, approvals: servicePreparations.approvals, departedAt: servicePreparations.departedAt,
    workingDetails: sql`to_jsonb(${servicePreparations})->'working_details'`,
    workingDetailsAvailable: sql<boolean>`to_jsonb(${servicePreparations}) ? 'working_details'`,
  }).from(servicePreparations).where(eq(servicePreparations.serviceId, serviceId));
  if (lock) query = query.for("update");
  return (await query)[0] || null;
}

export function serviceWorkingView(service: any, quote: any, state: any): ServiceWorkingDetails {
  return normalizeServiceWorkingDetails(service, quote, state?.workingDetails);
}

/** Reuse catalog estimates and fit rules for edited inventory; never keep the old load silently. */
export async function workingServiceLoad(tx: any, service: any, quote: any, working: any) {
  if (!working?.inventory || JSON.stringify(working.inventory) === JSON.stringify(initialServiceWorkingDetails(service, quote).inventory))
    return null;
  const items = working.inventory.items;
  const load = await quoteInventoryLoad({}, items, tx);
  const measuredVolume = items.reduce((total: number, item: any, index: number) => {
    const sides = [item.measuredLengthM, item.measuredWidthM, item.measuredHeightM].map(dimensionValue);
    const measured = sides.every((side: any) => side !== null) ? sides[0]! * sides[1]! * sides[2]! * item.quantity : 0;
    return total + Math.max(measured, load.rows[index]?.volumeM3 || 0);
  }, 0);
  const categories = await tx.select({
    key: inventoryCategories.key, estLengthM: inventoryCategories.estLengthM,
    estWidthM: inventoryCategories.estWidthM, estHeightM: inventoryCategories.estHeightM,
    mustStayUpright: inventoryCategories.mustStayUpright,
  }).from(inventoryCategories);
  return { ...load, volumeM3: measuredVolume || load.volumeM3,
    volumeComplete: items.length > 0 && items.every((item: any, index: number) =>
      load.rows[index]?.volumeM3 !== null || [item.measuredLengthM, item.measuredWidthM, item.measuredHeightM].every(value => dimensionValue(value) !== null)),
    requirements: buildOversizedItemRequirements(items, categories) };
}

export async function saveServiceWorkingCommand(tx: any, service: any, quote: any, state: any,
  input: any, actorId: string, activeRole: string, now: Date) {
  if (!await serviceWorkspaceReady(tx))
    throw new ServiceOperationError("Falta instalar la actualización del espacio de preparación. Los datos originales se conservan.", 503);
  if (input.command === "begin_preparation" && service.stage !== "confirmed")
    throw new ServiceOperationError("El servicio ya pasó a preparación. Actualiza para ver su estado.", 409);
  if (state?.departedAt || service.startedAt || !["confirmed", "preparing", "operations_preparing", "ready_for_service"].includes(service.stage))
    throw new ServiceOperationError("La preparación editable solo está disponible antes de iniciar la ejecución.", 409);
  if (["cancelled", "lost"].includes(quote.commercialStage) || quote.workflowStatus === "cancelled")
    throw new ServiceOperationError("La cotización está cancelada o perdida.", 409);
  const working = serviceWorkingView(service, quote, state);
  assertPreparationProtocol(working);
  if (input.command === "begin_preparation") working.preparationWorkflow = { protocol: 2, cycle: 0, reviews: {}, history: [] };
  const before = structuredClone(working);
  const approvals = structuredClone(state?.approvals || {});
  if (input.command === "save_details") {
    const section = input.section as keyof typeof serviceWorkingSchemas;
    const values = serviceWorkingSchemas[section].parse(input.details);
    if (section === "route") {
      const next = values as ServiceWorkingDetails["route"];
      for (const endpoint of ["from", "to"] as const) {
        if (next[`${endpoint}Address`] && next[`${endpoint}Address`] !== working.route[`${endpoint}Address`] &&
            !next[`${endpoint}PlaceId`] && !next[`${endpoint}BranchId`])
          throw new ServiceOperationError("Selecciona la dirección modificada desde Google o una sucursal oficial.", 400);
      }
    }
    const appointment = section === "appointment" ? values as ServiceWorkingDetails["appointment"]
      : section === "price" && ["serviceStart", "timezone"].some(key => Object.hasOwn(values, key)) ? { ...working.appointment,
        ...Object.fromEntries(Object.entries(values).filter(([key]) => ["serviceStart", "timezone"].includes(key))) } : null;
    if (appointment && (!appointment.serviceStart || !appointment.timezone))
      throw new ServiceOperationError("Elige la zona horaria de la ciudad para guardar la fecha.", 400);
    (working as any)[section] = values;
    if (appointment) {
      working.appointment = appointment;
      working.price = { ...working.price, serviceStart: appointment.serviceStart, timezone: appointment.timezone };
    }
    const material = (w: ServiceWorkingDetails) => section === "price" ? [w.price.proposedTotal, w.price.currency]
      : section === "allocation" ? w.allocation.method : section === "delivery" ? null : w[section];
    const materiallyChanged = preparationHash(material(before)) !== preparationHash(material(working));
    if (materiallyChanged && section !== "delivery" && !(section === "allocation" && before.allocation.method === working.allocation.method))
      delete working.reviews[section];
    const scheduleChanged = before.appointment.serviceStart !== working.appointment.serviceStart ||
      before.appointment.timezone !== working.appointment.timezone || before.appointment.cityId !== working.appointment.cityId ||
      before.appointment.city !== working.appointment.city;
    if (scheduleChanged && !working.preparationWorkflow) {
      delete working.reviews.appointment;
      delete working.reviews.allocation;
      delete working.reviews.price;
    }
    if (materiallyChanged && ["route", "inventory"].includes(section)) {
      delete working.reviews.price;
      delete working.reviews.allocation;
    }
    const scopeChanged = ["route", "inventory", "allocation"].includes(section) || scheduleChanged;
    for (const team of scopeChanged ? ["operations", "cx"] : section === "contact" ? ["cx"] : [])
      if (approvals[team]) approvals[team] = { ...approvals[team], invalidatedAt: now.toISOString(),
        invalidationReason: "Saved operational preparation details changed; review the current move." };
    if (working.preparationWorkflow && ["appointment", "allocation"].includes(section)) {
      // Operations owns revalidation of current operational scheduling/resources.
      working.reviews = { ...working.reviews, ...(before.reviews[section] ? { [section]: before.reviews[section] } : {}) };
    }
    invalidateWorkingWorkflow(working, before, now.toISOString());
  } else if (input.command === "review_section") {
    if (input.reviewed && input.section === "allocation" && working.allocation.method === "manual" && !working.allocation.note.trim())
      throw new ServiceOperationError("Registra una nota de la asignación manual antes de marcarla revisada.", 409);
    if (input.reviewed) working.reviews[input.section as keyof typeof working.reviews] ||= {
      actorId, at: now.toISOString(), activeRole,
    };
    else delete working.reviews[input.section as keyof typeof working.reviews];
  } else if (input.command === "complete_preparation") {
    if (!["preparing", "confirmed"].includes(service.stage))
      throw new ServiceOperationError("La entrega de CX requiere la fase de preparación de CX.", 409);
    if (!await serviceHandoffReady(tx))
      throw new ServiceOperationError("Falta instalar las protecciones de entrega a Operaciones.", 503);
    working.preparationWorkflow ||= { protocol: 2, cycle: 0, reviews: {}, history: [] };
    const flow = working.preparationWorkflow;
    if (flow.returned && !flow.returned.resolvedAt && !input.response?.trim())
      throw new ServiceOperationError("Registra la respuesta de CX a la devolución.", 400);
    if (working.allocation.method === "manual" && !working.allocation.note.trim())
      throw new ServiceOperationError("Registra una nota de la asignación manual antes de finalizar.", 409);
    const review = preparationSectionReview(working);
    if (review.missingSections.length)
      throw new ServiceOperationError("Revisa las secciones antes de finalizar la preparación: " + review.missingSections.join(", "), 409);
    working.preparationCompletion = { actorId, activeRole, at: now.toISOString(),
      fingerprint: preparationReviewFingerprint(working) };
    flow.cycle++;
    flow.submission = { actorId, activeRole, at: now.toISOString(), fingerprint: working.preparationCompletion.fingerprint,
      ...(input.response ? { response: input.response } : {}) };
    if (flow.returned) flow.returned.resolvedAt = now.toISOString();
    delete flow.approval;
    recordPreparationHistory(flow, { actorId, activeRole, at: now.toISOString() }, "cx_submitted",
      { submission: flow.submission, reviews: working.reviews, completion: working.preparationCompletion });
  }
  if (input.command !== "complete_preparation" && working.preparationCompletion &&
      !preparationSectionReview(working).completed)
    working.preparationCompletion.invalidatedAt ||= now.toISOString();
  const version = (state?.version || 0) + 1;
  if (!state) await tx.execute(sql`insert into service_preparations(service_id,working_details,version)
    values(${service.id},${JSON.stringify(working)}::jsonb,${version})`);
  else await tx.update(servicePreparations).set({ workingDetails: working, version, approvals }).where(eq(servicePreparations.serviceId, service.id));
  // Entering preparation does not attest payment, readiness, execution or customer acceptance.
  const reviewed = preparationSectionReview(working).completed;
  const flow = working.preparationWorkflow;
  const stage = input.command === "complete_preparation" ? "operations_preparing"
    : flow ? !flow.submission || flow.submission.invalidatedAt || !reviewed ? "preparing"
      : flow.approval && !flow.approval.invalidatedAt ? service.stage : "operations_preparing"
    : input.command === "begin_preparation" || service.stage === "ready_for_service" && !reviewed ? "preparing" : service.stage;
  if (stage !== service.stage) await tx.update(operationalServices).set({ stage, updatedAt: now }).where(eq(operationalServices.id, service.id));
  await tx.insert(serviceTimelineEvents).values({
    serviceId: service.id, actorId, type: `service.${input.command}`, fromStage: service.stage, toStage: stage,
    metadata: { version, activeRole, section: input.section, reviewed: input.reviewed,
      ...(input.command === "save_details" ? { before: (before as any)[input.section], after: (working as any)[input.section] } : {}),
       preparationWorkflow: working.preparationWorkflow,
      paymentNotAttested: true },
  });
  return { serviceId: service.id, quoteId: service.quoteId, stage, version, workingDetails: working,
    sectionReview: preparationSectionReview(working) };
}

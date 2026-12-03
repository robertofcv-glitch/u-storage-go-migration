import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { assignmentCrews, assignmentVehicles, assignmentReservations, crewAssignmentReservations, dispatchAssignments,
  operationalServices, quotes, partnerVehicles, partnerCrews, serviceAllocations as allocations, serviceVehicleRequests as requests,
  servicePreparations, serviceTimelineEvents, truckTypes } from "@shared/schema";
import { allocationCommand, rosterShapeIssues, sameRosterSlots, type ServiceRosterEntry } from "@shared/serviceAllocation";
import { bufferedInterval, resourceBuffers } from "@shared/resourceScheduling";
import { PersonnelError, effectivePersonnel } from "./personnel";
import { describeSizeFit, evaluateGroupSizeFit } from "@shared/vehicleFit";
import { quoteSizeRequirements } from "./quoteSizeRequirements";
import { coversInterval, effectiveAvailability, lockCompany } from "./vehicleAvailability";
import { allocationHash, allocationReplay, allocationReceipt, requireAllocationSchema, credentialProjection,
  managerAuthority, operationsAuthority, lockAllocationEvidence, type AllocationActor } from "./personnelCredentials";

const active = ["tentative", "confirmed"];
const stopped = (s: any, p?: any) => s && (s.startedAt || s.completedAt || s.cancelledAt || p?.departedAt ||
  ["en_route", "in_progress", "service_performed", "finished", "completed", "post_service", "closed", "cancelled"].includes(s.stage));
export const selectedVehicleKey = (ids: string[]) => [...ids].sort().join("|");
export const vehicleJobKey = (q: any, a: any) => allocationHash({ company: a.moverProfileId,
  startsAt: a.startsAt, endsAt: a.endsAt, requirements: [q.requiredCrewCount, q.requiredVehicleWeightKg, q.requiredVehicleVolumeM3],
  addresses: [q.fromAddress, q.toAddress], details: q.finalReview?.details,
  cities: [q.finalReview?.preparationDraft?.originCityId, q.finalReview?.preparationDraft?.destinationCityId] });
export async function vehicleEvidenceKey(tx: any, ids: string[]) {
  if (!ids.length) return allocationHash([]);
  const rows = await tx.select({ id: partnerVehicles.id, companyId: partnerVehicles.moverProfileId,
    active: partnerVehicles.isActive, typeId: partnerVehicles.truckTypeId, capacityKg: truckTypes.capacityKg,
    capacityM3: truckTypes.capacityM3, typeActive: truckTypes.isActive, needsReview: partnerVehicles.legacyCapacityNeedsReview })
    .from(partnerVehicles).leftJoin(truckTypes, eq(truckTypes.id, partnerVehicles.truckTypeId))
    .where(inArray(partnerVehicles.id, ids));
  return allocationHash(rows.sort((a: any, b: any) => a.id.localeCompare(b.id)));
}
/** `checkSize` applies only to new selections; roster confirmation and earlier
 * saved validations are not retroactively re-judged by the size rule. */
export async function validateServiceVehicles(tx: any, a: any, q: any, ids: string[], exclude?: string, options: { checkSize?: boolean } = {}) {
  if (!ids.length || new Set(ids).size !== ids.length) throw new PersonnelError("Selecciona unidades distintas / Select distinct vehicles", 400);
  const vehicles = await tx.select({ vehicle: partnerVehicles, type: truckTypes }).from(partnerVehicles)
    .leftJoin(truckTypes, eq(truckTypes.id, partnerVehicles.truckTypeId)).where(inArray(partnerVehicles.id, ids));
  if (vehicles.length !== ids.length || vehicles.some((r: any) => !r.vehicle.isActive ||
    r.vehicle.moverProfileId !== a.moverProfileId || !r.type?.isActive || r.vehicle.legacyCapacityNeedsReview))
    throw new PersonnelError("Revisa propiedad, actividad y capacidad de las unidades / Review vehicle ownership and capacity");
  if (Number(q.requiredVehicleWeightKg || 0) > vehicles.reduce((n: number, r: any) => n + Number(r.type.capacityKg || 0), 0) ||
    Number(q.requiredVehicleVolumeM3 || 0) > vehicles.reduce((n: number, r: any) => n + Number(r.type.capacityM3 || 0), 0))
    throw new PersonnelError("Capacidad insuficiente / Insufficient vehicle capacity");
  if (options.checkSize) {
    const requirements = await quoteSizeRequirements(tx, q.id);
    // Unconfirmed truck dimensions are neither a pass nor a fail; only a known misfit blocks.
    const fit = requirements.length ? evaluateGroupSizeFit(requirements, vehicles.map((r: any) => r.type)) : null;
    if (fit?.state === "not_fit")
      throw new PersonnelError(`Ningún vehículo seleccionado lleva un artículo grande: ${describeSizeFit(fit, "es")} / No selected vehicle carries an oversized item: ${describeSizeFit(fit, "en")}`, 422);
  }
  const company = await tx.query.moverProfiles.findFirst({ where: eq((await import("@shared/schema")).moverProfiles.id, a.moverProfileId) });
  if (!resourceBuffers(company)) throw new PersonnelError("Configura tiempos de traslado y retorno / Configure scheduling buffers");
  const occupied = bufferedInterval(a, resourceBuffers(company));
  const av = await effectiveAvailability(occupied.startsAt, occupied.endsAt, a.moverProfileId, tx, ids, exclude);
  if (av.vehicles.length !== ids.length || av.vehicles.some((r: any) => !coversInterval(r.intervals, occupied.startsAt, occupied.endsAt)))
    throw new PersonnelError("Unidades no disponibles con los márgenes de traslado / Vehicles unavailable including buffers");
  return { vehicleIds: [...ids].sort(), jobKey: vehicleJobKey(q, a), resourceKey: await vehicleEvidenceKey(tx, ids) };
}
export async function validateExplicitRoster(tx: any, a: any, q: any, roster: ServiceRosterEntry[], vehicleIds: string[]) {
  const issues = rosterShapeIssues(roster, vehicleIds, Math.max(q.requiredCrewCount || 0, a.crewCountRequired || 0));
  const { moverProfiles } = await import("@shared/schema");
  const company = await tx.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, a.moverProfileId) });
  const buffers = resourceBuffers(company);
  if (!buffers) issues.push("scheduling_buffers_required");
  const occupied = bufferedInterval(a, buffers);
  const available = await effectivePersonnel(tx, a.moverProfileId, occupied.startsAt, occupied.endsAt, a.id);
  for (const r of roster) {
    const person = available.find((p: any) => p.crew.id === r.crewId);
    if (!person || !person.crew.isActive || person.crew.identityKind !== "individual") {
      issues.push("active_owned_individual_required:" + r.crewId); continue;
    }
    const credentials = await credentialProjection(tx, a.moverProfileId, r.crewId, new Date(Math.max(Date.now(), +a.endsAt - 1)));
    if (!credentials.approvals[r.function]?.valid) issues.push("credential_approval_required:" + r.crewId + ":" + r.function);
    if (!coversInterval(person.intervals, occupied.startsAt, occupied.endsAt)) issues.push("personnel_buffered_availability:" + r.crewId);
  }
  return [...new Set(issues)];
}
export async function allocationStaffingIssues(tx: any, a: any, q: any) {
  await requireAllocationSchema(tx);
  const state = await tx.query.serviceAllocations.findFirst({ where: eq(allocations.assignmentId, a.id) });
  const vehicles = await tx.select().from(assignmentVehicles).where(eq(assignmentVehicles.assignmentId, a.id));
  const ids = vehicles.map((v: any) => v.vehicleId);
  const issues: string[] = [];
  if (!state?.vehicleValidation || selectedVehicleKey(state.vehicleValidation.vehicleIds || []) !== selectedVehicleKey(ids) ||
      state.vehicleValidation.jobKey !== vehicleJobKey(q, a) ||
      state.vehicleValidation.resourceKey !== await vehicleEvidenceKey(tx, ids)) issues.push("operations_vehicle_validation_required");
  if (!state?.confirmedAt || !state.confirmed?.length) issues.push("explicit_roster_confirmation_required");
  if (state?.confirmedAt) {
    const links = await tx.select().from(assignmentCrews).where(eq(assignmentCrews.assignmentId, a.id));
    const expected = state.confirmed.map((r: any) => [r.crewId, r.vehicleId]).sort();
    if (allocationHash(expected) !== allocationHash(links.map((r: any) => [r.crewId, r.vehicleId]).sort()))
      issues.push("confirmed_roster_links_changed");
    issues.push(...await validateExplicitRoster(tx, a, q, state.confirmed, ids));
  }
  return issues;
}
export async function allocationView(tx: any, assignmentId: string, actor: AllocationActor, admin: boolean) {
  await requireAllocationSchema(tx);
  const assignment = await tx.query.dispatchAssignments.findFirst({ where: eq(dispatchAssignments.id, assignmentId) });
  if (!assignment || !admin && assignment.moverProfileId !== actor.companyId) throw new PersonnelError("Asignación no encontrada / Assignment not found", 404);
  const state = await tx.query.serviceAllocations.findFirst({ where: eq(allocations.assignmentId, assignmentId) });
  const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, assignment.quoteId) });
  const links = await tx.select().from(assignmentVehicles).where(eq(assignmentVehicles.assignmentId, assignmentId));
  const fleetRows = await tx.select({ id: partnerVehicles.id, name: partnerVehicles.name, needsReview: partnerVehicles.legacyCapacityNeedsReview, type: truckTypes })
    .from(partnerVehicles).leftJoin(truckTypes, eq(truckTypes.id, partnerVehicles.truckTypeId))
    .where(and(eq(partnerVehicles.moverProfileId, assignment.moverProfileId), eq(partnerVehicles.isActive, true)));
  // Inherited truck-type dimensions only, so the UI applies the shared fit rule before saving.
  const fleet = fleetRows.map((r: any) => ({ id: r.id, name: r.name,
    truck: r.type?.isActive && !r.needsReview ? { id: r.type.id, name: r.type.name, cargoLengthM: r.type.cargoLengthM,
      cargoWidthM: r.type.cargoWidthM, cargoHeightM: r.type.cargoHeightM, doorWidthM: r.type.doorWidthM, doorHeightM: r.type.doorHeightM } : null }));
  const sizeRequirements = quote ? await quoteSizeRequirements(tx, quote.id) : [];
  const directory = await tx.select({ id: partnerCrews.id }).from(partnerCrews)
    .where(and(eq(partnerCrews.moverProfileId, assignment.moverProfileId), eq(partnerCrews.identityKind, "individual"), eq(partnerCrews.isActive, true)));
  const { moverProfiles } = await import("@shared/schema");
  const company = await tx.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, assignment.moverProfileId) });
  const occupied = bufferedInterval(assignment, resourceBuffers(company));
  const available = await effectivePersonnel(tx, assignment.moverProfileId, occupied.startsAt, occupied.endsAt, assignment.id);
  const people = await Promise.all(directory.map(async (r: any) => {
    const p = await credentialProjection(tx, assignment.moverProfileId, r.id, new Date(Math.max(Date.now(), +assignment.endsAt - 1)));
    return { id: p.person.id, name: p.person.name, capabilities: p.profile.capabilities,
      habitualVehicleId: p.profile.habitualVehicleId, approvals: p.approvals,
      available: coversInterval(available.find((r: any) => r.crew.id === p.person.id)?.intervals || [], occupied.startsAt, occupied.endsAt) };
  }));
  let canReview = false, canPrepare = false;
  if (admin) { try { await operationsAuthority(tx, actor); canReview = true; } catch (e) { if ((e as any).status !== 403) throw e; } }
  const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.assignmentId, assignmentId) });
  if (admin) {
    try {
      if (service) await (await import("./serviceAssignmentAuthority")).serviceAssignmentAuthority(tx, actor.userId, assignment.quoteId, actor.activeRole);
      else await operationsAuthority(tx, actor);
      canPrepare = true;
    } catch (e) { if (![403, 409].includes((e as any).status)) throw e; }
  }
  const preparation = service && await tx.query.servicePreparations.findFirst({ columns: { workingDetails: false }, where: eq(servicePreparations.serviceId, service.id) });
  const report = service && quote && await (await import("./serviceExecution")).readinessReport(tx, service, quote, preparation);
  return { assignment, version: state?.version || 0, draft: state?.draft || [], confirmed: state?.confirmed || [],
    editable: ["proposed", "accepted"].includes(assignment.status) && !stopped(service, preparation),
    readiness: { operations: !!report?.teams.operations.valid, cx: !!report?.teams.cx.valid, ready: !!report?.ready,
      departed: !!preparation?.departedAt },
    rosterConfirmed: !!state?.confirmedAt, vehicles: fleet.filter((v: any) => links.some((l: any) => l.vehicleId === v.id)), fleet, people,
    vehicleValidation: { ...state?.vehicleValidation, valid: !!state?.vehicleValidation &&
      state.vehicleValidation.jobKey === vehicleJobKey(quote, assignment) &&
      state.vehicleValidation.resourceKey === await vehicleEvidenceKey(tx, links.map((l: any) => l.vehicleId)) &&
      selectedVehicleKey(state.vehicleValidation.vehicleIds) === selectedVehicleKey(links.map((l: any) => l.vehicleId)) },
     canReview, canPrepare, sizeRequirements, requests: await tx.select().from(requests).where(eq(requests.assignmentId, assignmentId)) };
}
export async function serviceAllocationCommand(assignmentId: string, raw: unknown, actor: AllocationActor, admin: boolean) {
  const b = allocationCommand.parse(raw), fingerprint = allocationHash({ b, actor, admin }), scope = "allocation:" + assignmentId;
  return db.transaction(async tx => {
    await lockAllocationEvidence(tx);
    await requireAllocationSchema(tx);
    const initial = await tx.query.dispatchAssignments.findFirst({ where: eq(dispatchAssignments.id, assignmentId) });
    if (!initial || !admin && initial.moverProfileId !== actor.companyId) throw new PersonnelError("Asignación no encontrada / Assignment not found", 404);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + initial.quoteId},0))`);
    await (await import("./partnerParticipation")).lockPartnerParticipation(tx, initial.moverProfileId);
    await lockCompany(tx, initial.moverProfileId);
    if (admin) {
      const linked = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.assignmentId, assignmentId) });
      if (linked) await (await import("./serviceAssignmentAuthority")).serviceAssignmentAuthority(tx, actor.userId, initial.quoteId, actor.activeRole);
      else await operationsAuthority(tx, actor);
    } else await managerAuthority(tx, actor, initial.moverProfileId);
    const { moverProfiles, companies } = await import("@shared/schema");
    const { companyOperationalAccess } = await import("@shared/companyOperationalAccess");
    const [company] = await tx.select().from(companies).where(eq(companies.moverProfileId, initial.moverProfileId)).for("share");
    const [partner] = await tx.select().from(moverProfiles).where(eq(moverProfiles.id, initial.moverProfileId)).for("share");
    if (!partner || !companyOperationalAccess(partner, !!company?.isActive && ["partner", "both"].includes(company.classification)).allowed)
      throw new PersonnelError("Revisa la habilitación de la empresa / Company operating authority is no longer active", 403);
    const prior = await allocationReplay(tx, scope, b.key, fingerprint); if (prior) return prior;
    const a = (await tx.query.dispatchAssignments.findFirst({ where: eq(dispatchAssignments.id, assignmentId) }))!;
    const q = (await tx.query.quotes.findFirst({ where: eq(quotes.id, a.quoteId) }))!;
    const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.assignmentId, assignmentId) });
    const prep = service && await tx.query.servicePreparations.findFirst({ columns: { workingDetails: false }, where: eq(servicePreparations.serviceId, service.id) });
    if (!["proposed", "accepted"].includes(a.status) || stopped(service, prep)) throw new PersonnelError("Requiere resolución protegida de Operaciones / Protected Operations resolution required");
    const state = await tx.query.serviceAllocations.findFirst({ where: eq(allocations.assignmentId, assignmentId) });
    if ((state?.version || 0) !== b.expectedVersion) throw new PersonnelError("La asignación cambió; recarga / Allocation changed; refresh");
    const links = await tx.select().from(assignmentVehicles).where(eq(assignmentVehicles.assignmentId, assignmentId));
    const ids = links.map((r: any) => r.vehicleId);
    const roster = b.roster || [];
    const patch: any = { version: b.expectedVersion + 1, updatedAt: new Date() };
    if (b.command === "draft") {
      if (!b.roster) throw new PersonnelError("Incluye el borrador / Include a draft", 400);
      for (const r of roster) {
        await credentialProjection(tx, a.moverProfileId, r.crewId);
        if (!ids.includes(r.vehicleId)) throw new PersonnelError("Selecciona una unidad validada / Select a validated vehicle");
      }
      patch.draft = roster;
    } else if (b.command === "request_vehicle") {
      if (!b.vehicleIds) throw new PersonnelError("Selecciona unidades / Select vehicles", 400);
      const owned = await tx.select().from(partnerVehicles).where(and(inArray(partnerVehicles.id, b.vehicleIds),
        eq(partnerVehicles.moverProfileId, a.moverProfileId), eq(partnerVehicles.isActive, true)));
      if (owned.length !== new Set(b.vehicleIds).size) throw new PersonnelError("Unidades de otra empresa / Vehicles not owned");
      await tx.insert(requests).values({ assignmentId, companyId: a.moverProfileId, vehicleIds: b.vehicleIds, reason: b.reason, actorId: actor.userId });
    } else if (b.command === "deny_vehicle") {
      if (!admin) throw new PersonnelError("Solo Operaciones / Operations only", 403);
      const changed = await tx.update(requests).set({ status: "denied" }).where(and(eq(requests.id, b.requestId || ""),
        eq(requests.assignmentId, assignmentId), eq(requests.status, "pending"))).returning();
      if (!changed.length) throw new PersonnelError("La solicitud cambió / Request changed");
    } else if (b.command === "validate_vehicles") {
      if (!admin) throw new PersonnelError("Solo Operaciones / Operations only", 403);
      const next = b.vehicleIds || ids;
      for (const id of [...new Set([...ids, ...next])].sort()) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id},0))`);
      patch.vehicleValidation = { ...await validateServiceVehicles(tx, a, q, next, assignmentId, { checkSize: true }), actorId: actor.userId, at: new Date().toISOString() };
      if (selectedVehicleKey(next) !== selectedVehicleKey(ids)) {
        // Preserve exact old holds on every rejection. Selection is not permission
        // to manufacture a released reservation or change protected appointments.
        const holds = await tx.select().from(assignmentReservations).where(and(eq(assignmentReservations.assignmentId, assignmentId), inArray(assignmentReservations.status, active)));
        if (holds.length !== ids.length || holds.some((h: any) => h.releasedAt)) throw new PersonnelError("No se pueden restaurar recursos liberados / Cannot restore released resources");
        await tx.update(assignmentReservations).set({ status: "released", releasedAt: new Date() }).where(and(eq(assignmentReservations.assignmentId, assignmentId), inArray(assignmentReservations.status, active)));
        await tx.delete(assignmentVehicles).where(eq(assignmentVehicles.assignmentId, assignmentId));
        await tx.insert(assignmentVehicles).values(next.map(vehicleId => ({ assignmentId, vehicleId })));
        await tx.insert(assignmentReservations).values(next.map(vehicleId => ({ assignmentId, vehicleId,
          startsAt: a.startsAt, endsAt: a.endsAt, status: holds.every((h: any) => h.status === "confirmed") ? "confirmed" : "tentative" })));
        // A different van requires explicit re-confirmation, not inferred mapping.
        patch.confirmedAt = null; patch.draft = [];
      }
      await tx.update(requests).set({ status: "selected" }).where(and(eq(requests.assignmentId, assignmentId), eq(requests.status, "pending"),
        sql`${requests.vehicleIds} = ${JSON.stringify(next)}::jsonb`));
    } else if (b.command === "confirm") {
      if (!b.roster) throw new PersonnelError("Incluye personal explícito / Explicit roster required", 400);
      if (!state?.vehicleValidation || state.vehicleValidation.jobKey !== vehicleJobKey(q, a) ||
        state.vehicleValidation.resourceKey !== await vehicleEvidenceKey(tx, ids) ||
        selectedVehicleKey(state.vehicleValidation.vehicleIds) !== selectedVehicleKey(ids))
        throw new PersonnelError("Operaciones debe validar las unidades / Operations vehicle validation required");
      const oldCrew = await tx.select().from(assignmentCrews).where(eq(assignmentCrews.assignmentId, assignmentId));
      for (const id of [...new Set([...oldCrew.map((r: any) => r.crewId), ...roster.map(r => r.crewId)])].sort().concat([...ids].sort()))
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id},0))`);
      await validateServiceVehicles(tx, a, q, ids, assignmentId);
      const problems = await validateExplicitRoster(tx, a, q, roster, ids);
      if (problems.length) throw new PersonnelError("Revisa el personal / Review roster: " + problems.join("; "));
      const vehicleHolds = await tx.select().from(assignmentReservations).where(and(eq(assignmentReservations.assignmentId, assignmentId), inArray(assignmentReservations.status, active)));
      if (vehicleHolds.length !== ids.length || vehicleHolds.some((h: any) => h.releasedAt ||
        +h.startsAt !== +a.startsAt || +h.endsAt !== +a.endsAt)) throw new PersonnelError("Reservas de unidades no vigentes / Vehicle holds not current");
      const { readinessReport } = await import("./serviceExecution");
      const before = service && prep && await readinessReport(tx, service, q, prep);
      // Roster re-confirmation cannot acquire new vehicle authority. Only actual
      // staffing is changed; vehicle reservations are not churned by a person swap.
      await tx.update(crewAssignmentReservations).set({ status: "released", releasedAt: new Date() }).where(and(eq(crewAssignmentReservations.assignmentId, assignmentId), inArray(crewAssignmentReservations.status, active)));
      await tx.delete(assignmentCrews).where(eq(assignmentCrews.assignmentId, assignmentId));
      await tx.insert(assignmentCrews).values(roster.map(r => ({ assignmentId, crewId: r.crewId, vehicleId: r.vehicleId, source: "manual" })));
      await tx.insert(crewAssignmentReservations).values(roster.map(r => ({ assignmentId, crewId: r.crewId,
        startsAt: a.startsAt, endsAt: a.endsAt, status: vehicleHolds.every((h: any) => h.status === "confirmed") ? "confirmed" : "tentative" })));
      patch.confirmed = roster; patch.draft = roster; patch.confirmedAt = new Date(); patch.confirmedBy = actor.userId;
      // Save before projecting readiness, so fresh validation sees exact functions.
      await tx.insert(allocations).values({ assignmentId, companyId: a.moverProfileId, ...patch })
        .onConflictDoUpdate({ target: allocations.assignmentId, set: patch });
      if (service && a.status === "accepted") {
        const commercial = await (await import("./quoteLifecycle")).commercialEvidence(tx, q);
        if (commercial.fullyPaid) await (await import("./paidServiceReservations")).promotePaidReservations(tx, q, service, commercial.offer);
      }
      if (before?.teams.operations.valid && !before.sectionReview?.completion && !prep?.departedAt && state?.confirmedAt && sameRosterSlots(state.confirmed, roster)) {
        const current = await tx.query.servicePreparations.findFirst({ columns: { workingDetails: false }, where: eq(servicePreparations.serviceId, service!.id) });
        const after = await readinessReport(tx, service, q, current);
        if (!after.teams.operations.blockers.length &&
            before.teams.operations.nonPersonnelFingerprint === after.teams.operations.nonPersonnelFingerprint) {
          const oldApproval: any = (prep!.approvals as any).operations;
          const revalidation = { at: new Date().toISOString(), actorType: "system", commandActorId: actor.userId,
            before: state.confirmed, after: roster, previousFingerprint: oldApproval.fingerprint, fingerprint: after.teams.operations.fingerprint };
          await tx.update(servicePreparations).set({ approvals: { ...(current!.approvals as any), operations: {
            ...oldApproval, fingerprint: after.teams.operations.fingerprint, originalFingerprint: oldApproval.originalFingerprint || oldApproval.fingerprint,
            revalidations: [...(oldApproval.revalidations || []), revalidation] } } }).where(eq(servicePreparations.serviceId, service!.id));
          await tx.insert(serviceTimelineEvents).values({ serviceId: service!.id, type: "service.roster_revalidated",
            note: "System rechecked approved staffing; original Operations approval retained", metadata: revalidation });
        }
      }
      if (before?.ready && before.preparationWorkflow?.approval && service && !prep?.departedAt &&
          state?.confirmedAt && sameRosterSlots(state.confirmed, roster)) {
        const { readServicePreparation } = await import("./serviceWorkingDetails");
        const { preparationHash, recordPreparationHistory } = await import("./servicePreparationWorkflow");
        const current = await readServicePreparation(tx, service.id, true);
        const after = await readinessReport(tx, service, q, current);
        if (!after.teams.operations.blockers.length && after.operationsReview &&
            before.teams.operations.nonPersonnelFingerprint === after.teams.operations.nonPersonnelFingerprint) {
          const working = after.workingDetails;
          const flow = working.preparationWorkflow!;
          flow.reviews.allocation = { ...before.preparationWorkflow.reviews.allocation!,
            fingerprint: after.operationsReview.fingerprints.allocation };
          flow.approval = { ...before.preparationWorkflow.approval,
            fingerprint: preparationHash(after.operationsReview.fingerprints) };
          recordPreparationHistory(flow, { actorId: actor.userId, activeRole: actor.activeRole || "allocation",
            at: new Date().toISOString() }, "validated_personnel_swap", { before: state.confirmed, after: roster,
            originalApproval: before.preparationWorkflow.approval });
          await tx.update(servicePreparations).set({ workingDetails: working }).where(eq(servicePreparations.serviceId, service.id));
          await tx.update(operationalServices).set({ stage: "ready_for_service" }).where(eq(operationalServices.id, service.id));
          await tx.insert(serviceTimelineEvents).values({ serviceId: service.id, actorId: actor.userId,
            type: "service.roster_revalidated", metadata: { originalApproval: before.preparationWorkflow.approval,
              before: state.confirmed, after: roster } });
        }
      }
    }
    if (b.command !== "confirm") await tx.insert(allocations).values({ assignmentId, companyId: a.moverProfileId, ...patch })
      .onConflictDoUpdate({ target: allocations.assignmentId, set: patch });
    if (service) await tx.insert(serviceTimelineEvents).values({ serviceId: service.id, actorId: actor.userId,
      type: "allocation." + b.command, note: b.reason, metadata: { version: patch.version, before: state || null, command: b } });
    return allocationReceipt(tx, scope, b.key, fingerprint, await allocationView(tx, assignmentId, actor, admin));
  });
}

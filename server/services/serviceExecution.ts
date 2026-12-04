import { companyOperationalAccess } from "@shared/companyOperationalAccess";
import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import {
  operationalServices, quotes, servicePreparations, serviceExecutionReceipts, servicePhysicalCompletions,
  serviceTimelineEvents, serviceFeedbackRequests, ratings, users, userRoles, adminPermissions,
  platformRoles, platformRoleModules, dispatchAssignments, assignmentVehicles, assignmentCrews,
  assignmentReservations, crewAssignmentReservations, partnerVehicles, partnerCrews, moverProfiles, truckTypes, companies,
  quoteCancellations,
} from "@shared/schema";
import { PREPARATION_ITEMS, serviceExecutionCommand, serviceCommandPermissions, type PreparationTeam } from "@shared/servicePreparation";
import { readServicePreparation, saveServiceWorkingCommand, serviceHandoffReady, serviceWorkspaceReady, serviceWorkingView, workingServiceLoad } from "./serviceWorkingDetails";
import { evaluateGroupSizeFit } from "@shared/vehicleFit";
import { setAuditActor, closeQuoteFromPhysicalPerformanceTx } from "./quoteLifecycle";
import { promotePaidReservations } from "./paidServiceReservations";
import { lockCompany } from "./vehicleAvailability";
import { ServiceOperationError } from "./serviceOperations";
import { resolvePlatformContext } from "../platformAccessPolicy";
import { preparationSectionReview } from "./servicePreparationReview";
import { effectiveServiceAppointment } from "@shared/serviceWorkingDetails";
import { assertPreparationProtocol, operationsEvidence, recordPreparationHistory, workflowReadiness } from "./servicePreparationWorkflow";
import { OPERATIONS_REVIEW_SECTIONS } from "@shared/servicePreparationWorkflow";
import { servicePhysicalProgressionReady } from "../servicePhysicalProgressionInstall";
import { tagServiceCompletionFailure } from "../serviceOperationFailure";
import type { ServiceCommandFailureCode } from "@shared/serviceCommandFailure";

import { scheduleAutomaticSurveyTx } from "./serviceSurveys";
import { serviceLifecycleForRecord } from "@shared/serviceLifecycle";

const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const fail = (message: string, status = 409, code?: ServiceCommandFailureCode): never => { throw new ServiceOperationError(message, status, code); };
const terminal = (s: any) => ["finished", "completed", "post_service", "service_performed", "closed", "cancelled"].includes(s.stage)
  || s.finishedAt || s.completedAt || s.cancelledAt;
const byId = (rows: any[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id));

/** Fresh active-role policy, locked in this transaction; never assigned-role union. */
export async function authorizeServiceCommand(tx: any, actorId: string, requestedRole: string | null | undefined, command: string) {
  const { access } = await resolvePlatformContext(actorId, requestedRole, tx);
  if (!access.activePlatformRole) fail("Active service role required", 403);
  if (!access.effectivePermissions.includes("*") &&
      !serviceCommandPermissions(command).some(permission => access.effectivePermissions.includes(permission)))
    fail("The active role does not authorize this service command", 403);
  return access.activePlatformRole;
}

/** Operational fingerprints exclude Finance notes, owners and checklist ticks. */
export async function readinessReport(tx: any, service: any, quote: any, preparation?: any, lockSources = false) {
  const rows = async (table: any, condition: any) => {
    const query = tx.select().from(table).where(condition);
    return lockSources ? query.for("share") : query;
  };
  const state = preparation && Object.hasOwn(preparation, "workingDetails")
    ? preparation : await readServicePreparation(tx, service.id) || preparation;
  const evidence: any = state?.evidence || {};
  const approvals: any = state?.approvals || {};
  const snapshot: any = service.snapshot || {};
  const workspaceAvailable = state ? state.workingDetailsAvailable !== false : await serviceWorkspaceReady(tx);
  const currentAppointment = effectiveServiceAppointment(service, state?.workingDetails, workspaceAvailable);
  const working = state?.workingDetails ? serviceWorkingView(service, quote, state) : null;
  const sectionReview = working ? preparationSectionReview(working) : null;
  // Previously departed legacy services keep their real approval history.
  const sectionMode = !!working && (!state?.departedAt || !!working.preparationCompletion);
  const operationalContact = working?.contact || snapshot.contact;
  const operationalAddresses = working?.route ? { from: working.route.fromAddress, to: working.route.toAddress } : snapshot.addresses;
  // Manual means explicitly reviewed offline fulfillment, not a synthetic
  // platform assignment or an acceptance/reservation by a platform Mover.
  const manualAllocation = working?.allocation?.method === "manual";
  const manualAllocationReviewed = manualAllocation && !!working.allocation.note.trim() && !!working.reviews?.allocation;
  const common: string[] = [];
  if (terminal(service)) common.push("terminal_or_historical_requires_reconciliation");
  if (!state && !["confirmed", "in_progress"].includes(service.stage)) common.push("terminal_or_historical_requires_reconciliation");
  // Admission to Servicios is the commercial handoff. Do not re-underwrite
  // payment here: the linked ledger remains authoritative in Finance, while
  // operational progression depends on preparation and actual resources.
  if (["cancelled", "lost"].includes(quote.commercialStage) || quote.workflowStatus === "cancelled") common.push("quote_cancelled");
   const agreedStart = currentAppointment.serviceStart;
   const timezone = currentAppointment.timezone;
   if (!currentAppointment.valid)
    common.push("authoritative_schedule_and_city_timezone_required");
  const assignment = service.assignmentId ? (await rows(dispatchAssignments, eq(dispatchAssignments.id, service.assignmentId)))[0] : null;
  const resources: any = {};
  const opsBlockers = [...common];
  const workingLoad = await workingServiceLoad(tx, service, quote, working);
  if (manualAllocation && !manualAllocationReviewed) opsBlockers.push("reviewed_manual_assignment_required");
  if (workingLoad && !manualAllocation && (!workingLoad.volumeComplete || !workingLoad.weightComplete))
    opsBlockers.push("working_inventory_capacity_incomplete");
  if (lockSources && assignment && !manualAllocation) await lockCompany(tx, assignment.moverProfileId);
  if (assignment && !manualAllocation) {
    if (assignment.quoteId !== service.quoteId || assignment.status !== "accepted") opsBlockers.push("accepted_linked_assignment_required");
    const partner = (await rows(moverProfiles, eq(moverProfiles.id, assignment.moverProfileId)))[0];
    const company = (await rows(companies, eq(companies.moverProfileId, assignment.moverProfileId)))[0];
    if (!partner || !companyOperationalAccess(partner, !!company && company.isActive &&
      ["partner", "both"].includes(company.classification)).allowed) opsBlockers.push("partner_ineligible");
    if (Number.isFinite(Date.parse(agreedStart)) && (new Date(agreedStart) < assignment.startsAt || new Date(agreedStart) >= assignment.endsAt))
      opsBlockers.push("agreed_time_outside_assignment");
    resources.assignment = { id: assignment.id, quoteId: assignment.quoteId, partner: assignment.moverProfileId,
      status: assignment.status, startsAt: assignment.startsAt, endsAt: assignment.endsAt };
    resources.partner = partner && { id: partner.id, active: partner.partnerStatus, onboarded: partner.onboardingComplete,
      administrativeActivation: partner.operatingToolsOverride,
      company: company && { active: company.isActive, classification: company.classification } };
    for (const [name, table] of Object.entries({ vehicles: assignmentVehicles, people: assignmentCrews, vehicleReservations: assignmentReservations, personnelReservations: crewAssignmentReservations })) {
      resources[name] = byId(await rows(table, eq(table.assignmentId, assignment.id)));
    }
    const vehicleIds = resources.vehicles.map((r: any) => r.vehicleId);
    const crewIds = resources.people.map((r: any) => r.crewId);
    resources.vehicleEligibility = vehicleIds.length ? byId(await rows(partnerVehicles, inArray(partnerVehicles.id, vehicleIds))).map((r: any) =>
      ({ id: r.id, active: r.isActive, type: r.truckTypeId, partner: r.moverProfileId })) : [];
    const typeIds = resources.vehicleEligibility.map((r: any) => r.type).filter(Boolean);
    const types = typeIds.length ? byId(await rows(truckTypes, inArray(truckTypes.id, typeIds))) : [];
    resources.capacity = types.map((r: any) => ({ id: r.id, kg: r.capacityKg, m3: r.capacityM3 }));
    if (workingLoad) {
      resources.workingInventorySizeFit = evaluateGroupSizeFit(workingLoad.requirements, types);
      if (resources.workingInventorySizeFit.state === "not_fit") opsBlockers.push("working_inventory_does_not_fit");
    }
    resources.personnelEligibility = crewIds.length ? byId(await rows(partnerCrews, inArray(partnerCrews.id, crewIds))).map((r: any) =>
      ({ id: r.id, active: r.isActive, identity: r.identityKind, partner: r.moverProfileId, role: r.role })) : [];
    const { serviceAllocations } = await import("@shared/schema");
    const { allocationSchemaReady } = await import("./personnelCredentials");
    if (await allocationSchemaReady(tx)) {
      const allocation = await tx.query.serviceAllocations.findFirst({ where: eq(serviceAllocations.assignmentId, assignment.id) });
      resources.roster = allocation?.confirmedAt ? allocation.confirmed : null;
      resources.vehicleValidation = allocation?.vehicleValidation || null;
    }
  }
  if (!terminal(service) && !manualAllocation) {
    const capacityService = workingLoad ? { ...service, snapshot: { ...snapshot,
      capacity: { ...snapshot.capacity, weightKg: workingLoad.weightKg, volumeM3: workingLoad.volumeM3 } } } : service;
    const resourceCheck = await promotePaidReservations(tx, quote, capacityService,
      { snapshot: { agreedServiceStart: agreedStart } }, { validateOnly: true, departed: !!state?.departedAt });
    opsBlockers.push(...resourceCheck.issues);
  }
  const scope = { addresses: operationalAddresses, workingRoute: working?.route,
    workingAllocation: working?.allocation, capacity: snapshot.capacity, services: snapshot.services,
    ...(workingLoad ? { workingLoad: { volumeM3: workingLoad.volumeM3, weightKg: workingLoad.weightKg, requirements: workingLoad.requirements } } : {}),
    addOns: snapshot.addOns, inventory: working?.inventory || snapshot.inventory, details: snapshot.details, storage: snapshot.storage,
    clientNotes: snapshot.clientNotes, currentAddresses: [quote.fromAddress, quote.toAddress],
    currentRequirements: [quote.requiredVehicleWeightKg, quote.requiredVehicleVolumeM3, quote.requiredCrewCount],
    currentServices: [quote.quoteServices, quote.quoteAddOns], review: quote.quoteReviewVersion };
  const materialCustomerPreparation = sectionMode ? {} : Object.fromEntries(["agreed_scope", "addresses", "access_permissions", "special_requirements"]
    .map(key => [key, evidence.cx?.[key]]));
  const shared = { scope, agreedStart, timezone, materialCustomerPreparation, moveDate: quote.moveDate,
    endpoints: [quote.fromPlaceId, quote.toPlaceId, quote.fromBranchId, quote.toBranchId] };
  const teams: any = {};
  for (const team of ["operations", "cx"] as const) {
    const items = evidence[team] || {};
    const blockers = team === "operations" ? opsBlockers : [...common];
    for (const key of sectionMode ? [] : PREPARATION_ITEMS[team]) {
      const item = items[key];
      if (!item || item.status === "blocked") blockers.push(`preparation:${key}`);
      else if (item.status === "not_applicable" && !["equipment", "maneuvers", "access_permissions", "special_requirements"].includes(key))
        blockers.push(`not_applicable_not_allowed:${key}`);
      else if (item.status === "handed_off" && key !== "special_requirements") blockers.push(`handoff_not_allowed:${key}`);
    }
    if (team === "cx" && (!operationalContact?.name || !(operationalContact?.phone || operationalContact?.email) || !operationalAddresses?.from || !operationalAddresses?.to))
      blockers.push("customer_contact_and_addresses_required");
    const fingerprint = hash({ shared, items, ...(team === "operations" ? { resources } :
      { contact: operationalContact, currentContact: [quote.contactName, quote.contactEmail, quote.contactPhone] }) });
    // Compare all non-personnel evidence around the narrow transactional swap.
    // Never use this as a readiness approval or as an invalidation exemption.
    const { people: _people, personnelReservations: _reservations, personnelEligibility: _eligibility, roster: _roster, ...nonPersonnel } = resources;
    const nonPersonnelFingerprint = hash({ shared, items, resources: nonPersonnel });
    const approval = approvals[team] || null;
    const invalidationReason = approval && (approval.fingerprint !== fingerprint ? "Relevant preparation, schedule, scope, access or resource evidence changed" :
      blockers.length ? "Current prerequisites are no longer satisfied" : null);
    teams[team] = { items, blockers: [...new Set(blockers)], fingerprint, nonPersonnelFingerprint, approval,
      valid: sectionMode ? !!sectionReview?.completed && blockers.length === 0 : !!approval && !approval.invalidatedAt && !invalidationReason,
      invalidationReason: sectionMode ? null : approval?.invalidationReason || invalidationReason };
  }
   const workflow = working?.preparationWorkflow;
   const operationsReview = workflow && working ? workflowReadiness(working, operationsEvidence(working, resources, service, quote)) : null;
   const handoffAvailable = workflow ? await serviceHandoffReady(tx) : true;
   if (workflow) {
     teams.cx.valid = !!operationsReview?.submitted && teams.cx.blockers.length === 0;
     teams.operations.valid = !!operationsReview?.approved && handoffAvailable && teams.operations.blockers.length === 0;
   }
   const ready = teams.operations.valid && teams.cx.valid;
   let completionBlocker: ServiceCommandFailureCode | null = null;
   if (service.stage === "in_progress") {
     if (await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, quote.id) }))
       completionBlocker = "SERVICE_CANCELLATION_PENDING";
     else if (!await servicePhysicalProgressionReady(tx))
       completionBlocker = "SERVICE_SETUP_REQUIRED";
   }
  return { version: state?.version || 0, teams, ready, departedAt: state?.departedAt || null,
     completionBlocker,
    workspaceAvailable, handoffAvailable, operationsReview, preparationWorkflow: workflow || null,
    compatibility: !workflow && service.stage === "ready_for_service" ? "grandfathered_ready" : !workflow ? "legacy_evidence_only" : "sequential_v2",
    currentAppointment, workingDetails: serviceWorkingView(service, quote, state), sectionReview,
    workingInventoryLoad: workingLoad,
    currentIssues: state?.departedAt ? [...teams.operations.blockers, ...teams.cx.blockers,
      ...Object.values(teams).flatMap((t: any) => t.invalidationReason ? [t.invalidationReason] : [])] : [],
    nextResponsibleTeam: workflow ? !operationsReview?.submitted ? "cx" : !ready ? "operations" : "operations_execution"
      : !teams.operations.valid ? "operations" : !teams.cx.valid ? "cx" : "operations_execution" };
}

/** Transactional integration evidence, not commercial stage/credit logic. */
async function recordPhysicalCompletionTx(tx: any, service: any, actorId: string, input: any, at: Date,
  setStep: (step: string) => void) {
  if (!input.evidenceReference || !input.outstandingItems || !input.incidents) fail("Completion requires evidence and explicit outstanding-items and incidents lists", 400);
  const [completion] = await tx.insert(servicePhysicalCompletions).values({ serviceId: service.id, quoteId: service.quoteId,
    actorId, completedAt: at, evidenceReference: input.evidenceReference, outstandingItems: input.outstandingItems, incidents: input.incidents }).returning();
  setStep("completion-feedback");
   await tx.execute(sql`savepoint legacy_feedback_optional`);
   try {
  const rating = await tx.query.ratings.findFirst({ where: eq(ratings.quoteId, service.quoteId) });
  const feedback = await tx.insert(serviceFeedbackRequests).values({ serviceId: service.id, quoteId: service.quoteId, ratingId: rating?.id || null })
    .onConflictDoNothing({ target: serviceFeedbackRequests.serviceId }).returning();
  if (feedback.length) await tx.insert(serviceTimelineEvents).values({ serviceId: service.id, actorId, type: "service.feedback_issued",
    metadata: { deliveryStatus: "suppressed", completionId: completion.id } });
   await tx.execute(sql`release savepoint legacy_feedback_optional`);
   } catch {
     await tx.execute(sql`rollback to savepoint legacy_feedback_optional`);
     await tx.execute(sql`release savepoint legacy_feedback_optional`);
   }
  return completion;
}

export async function serviceCommand(serviceId: string, raw: unknown, actorId: string, activeRole?: string | null) {
  const input = serviceExecutionCommand.parse(raw);
  let step = "completion-eligibility";
  try { return await db.transaction(async tx => {
    const workingCommand = ["begin_preparation", "save_details", "review_section", "complete_preparation"].includes(input.command);
    if (!workingCommand) await (await import("./personnelCredentials")).lockAllocationEvidence(tx);
    const initial = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.id, serviceId) });
    if (!initial) fail("Service not found", 404);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + initial!.quoteId}, 0))`);
    const [quote] = await tx.select().from(quotes).where(eq(quotes.id, initial!.quoteId)).for("update");
    const [service] = await tx.select().from(operationalServices).where(eq(operationalServices.id, serviceId)).for("update");
    if (!service || !quote || service.quoteId !== initial!.quoteId) fail("Service identity changed");
    const role = await authorizeServiceCommand(tx, actorId, activeRole, input.command);
    const fingerprint = hash({ actorId, role, input });
    const prior = await tx.query.serviceExecutionReceipts.findFirst({ where: and(eq(serviceExecutionReceipts.serviceId, serviceId), eq(serviceExecutionReceipts.key, input.key)) });
    if (prior) { if (prior.fingerprint !== fingerprint) fail("Idempotency key belongs to a different command"); return prior.result; }
    if (terminal(service)) fail("Terminal or historical service requires separately approved reconciliation");
    if (["on_hold", "exception"].includes(service.stage))
      fail("Retired pause requires explicit recovery from the service record");
    if (!serviceLifecycleForRecord(service).stage)
      fail("Unknown service stage requires separately approved reconciliation");
    let state: any = await readServicePreparation(tx, serviceId, true);
    if (state?.workingDetails) assertPreparationProtocol(state.workingDetails);
    if ((state?.version || 0) !== input.expectedVersion) fail("Service preparation version changed; refresh", 409, "SERVICE_VERSION_CHANGED");
    const historicalPerformance = input.command === "perform" && service.stage === "in_progress";
    if (!state && service.stage !== "confirmed" && !historicalPerformance)
      fail("Historical execution requires separately approved reconciliation");
    if ((input.command.startsWith("edit_") || input.command.startsWith("approve_")) &&
        (!state || state.workingDetails && !state.departedAt))
      fail("Usa las revisiones de las subsecciones y Finalizar preparación; no se requieren aprobaciones separadas.", 410);
    if (!state && !historicalPerformance) {
      const history = await tx.query.serviceTimelineEvents.findFirst({ where: and(eq(serviceTimelineEvents.serviceId, serviceId),
        sql`(${serviceTimelineEvents.fromStage} in ('scheduled','team_assigned','pre_service','ready','en_route','in_progress','finished','completed','post_service')
          or ${serviceTimelineEvents.toStage} in ('scheduled','team_assigned','pre_service','ready','en_route','in_progress','finished','completed','post_service'))`) });
      if (service.startedAt || history) fail("Historical execution requires separately approved reconciliation");
    }
    const now = new Date();
    if (workingCommand) {
      if (input.command !== "begin_preparation" && !state) fail("Primero pasa el servicio a preparación.");
      const result = await saveServiceWorkingCommand(tx, service, quote, state, input, actorId, role, now);
      const response = JSON.parse(JSON.stringify(result));
      await tx.insert(serviceExecutionReceipts).values({ serviceId, key: input.key, fingerprint, result: response });
      return response;
    }
    if (!state) {
      await tx.execute(sql`insert into service_preparations(service_id) values(${serviceId})`);
      state = await readServicePreparation(tx, serviceId);
    }
    let report = await readinessReport(tx, service, quote, state, true);
    // A source-trigger invalidation committed while acquiring resource locks must
    // not be overwritten with the earlier state or an earlier approval.
    const lockedState = await readServicePreparation(tx, serviceId, true);
    if (lockedState.version !== state.version) fail("Service preparation version changed; refresh", 409, "SERVICE_VERSION_CHANGED");
    if (report.teams.operations.blockers.includes("quote_cancelled"))
      fail("Cancelled or lost quote cannot progress in Services");
    const evidence: any = structuredClone(state.evidence);
    const approvals: any = structuredClone(state.approvals);
    let stage = service.stage;
    let completion: any = null;
    const operationsCommand = ["review_operations", "note_operations", "return_to_cx", "complete_operations"].includes(input.command);
    const team: PreparationTeam = input.command.endsWith("_cx") ? "cx" : "operations";
    if (operationsCommand) {
      if (!report.handoffAvailable) fail("Falta instalar las protecciones de entrega a Operaciones.", 503);
      const working = serviceWorkingView(service, quote, state);
      const flow = working.preparationWorkflow;
      const review = report.operationsReview;
      if (!flow || flow.protocol !== 2 || !review?.submitted || service.stage !== "operations_preparing" || state.departedAt)
        throw new ServiceOperationError("A current CX submission in Operations preparation is required", 409);
      const actor = { actorId, activeRole: role, at: now.toISOString() };
      if (input.command === "review_operations") {
        const item = input.operationsReview!;
        const fingerprint = review.fingerprints[item.section];
        if (item.status === "confirmed" && ["appointment", "allocation"].includes(item.section) && item.evidenceFingerprint !== fingerprint)
          fail("Confirm the current authoritative appointment or assigned vehicles; refresh");
        flow.reviews[item.section] = { ...actor, status: item.status, note: item.note, fingerprint };
        delete flow.approval;
      } else if (input.command === "return_to_cx") {
        const sections = [...new Set(input.unresolvedSections!)];
        flow.returned = { ...actor, sections, explanation: input.note! };
        for (const section of sections) {
          delete flow.reviews[section];
          delete working.reviews[section === "handoff" ? "price" : section];
        }
        flow.submission!.invalidatedAt = now.toISOString();
        working.preparationCompletion!.invalidatedAt = now.toISOString();
        delete flow.approval;
        stage = "preparing";
      } else if (input.command === "complete_operations") {
        if (review.missing.length) fail("Operations checklist incomplete: " + review.missing.join(", "));
        const blockers = [...new Set([...report.teams.operations.blockers, ...report.teams.cx.blockers])];
        if (blockers.length) fail("Operations readiness blocked: " + blockers.join(", "));
        // Offline assignment notes and historical actual-truck attestations are
        // not an authoritative fleet assignment for this protocol.
        if (working.allocation.method === "manual" || !service.assignmentId)
          fail("Actual assigned fleet and validated resources are required");
        flow.approval = { ...actor, fingerprint: review.fingerprint };
        stage = "ready_for_service";
      }
      recordPreparationHistory(flow, actor, input.command, {
        review: input.operationsReview ? flow.reviews[input.operationsReview.section] : undefined,
        note: input.note, returned: flow.returned, approval: flow.approval,
      });
      state.workingDetails = working;
    } else if (input.command.startsWith("edit_")) {
      if (!input.items || !Object.keys(input.items).length || Object.keys(input.items).some(key => !(PREPARATION_ITEMS[team] as readonly string[]).includes(key)))
        fail("Provide evidence only for the active team's preparation items", 400);
      evidence[team] = { ...evidence[team], ...input.items };
      state = { ...state, evidence };
      report = await readinessReport(tx, service, quote, state);
      for (const affected of ["operations", "cx"]) if (approvals[affected] && !report.teams[affected].valid) {
        approvals[affected] = { ...approvals[affected], invalidatedAt: now.toISOString(),
          invalidationReason: "Relevant preparation evidence changed; explicit reapproval required" };
      }
    } else if (input.command.startsWith("approve_")) {
      if (!input.evidenceReference) fail("Explicit approval evidence required", 400);
      if (report.teams[team].blockers.length) fail("Preparation blocked: " + report.teams[team].blockers.join(", "));
      approvals[team] = { actorId, activeRole: role, at: now.toISOString(), revision: state.version,
        fingerprint: report.teams[team].fingerprint, evidenceReference: input.evidenceReference };
      state = { ...state, approvals };
      report = await readinessReport(tx, service, quote, state);
    } else if (input.command === "depart" || input.command === "start" || input.command === "perform") {
      if (input.command === "perform" && report.completionBlocker)
        fail(report.completionBlocker, report.completionBlocker === "SERVICE_SETUP_REQUIRED" ? 503 : 409, report.completionBlocker);
      if (input.command !== "perform" && !report.ready) fail(report.sectionReview
        ? "Finaliza la revisión de preparación y resuelve los requisitos reales de salida: " +
          [...new Set([...report.teams.operations.blockers, ...report.teams.cx.blockers])].join(", ")
        : "Both current team approvals and all prerequisites are required", 409, "SERVICE_NOT_READY");
      const expected = { depart: "ready_for_service", start: "en_route", perform: "in_progress" }[input.command];
      if (stage !== expected || (input.command === "start" && !state.departedAt))
        fail("Execution commands must follow ready, departure, start and physical completion in order", 409, "SERVICE_EXECUTION_ORDER");
      if (!input.evidenceReference) fail("Execution evidence required", 400);
      stage = { depart: "en_route", start: "in_progress", perform: "service_performed" }[input.command]!;
      if (input.command === "depart") state.departedAt = now;
       if (input.command === "perform") {
         await setAuditActor(tx, actorId, "successful_service_completion");
         await tx.execute(sql`select set_config('app.service_completion_id', ${serviceId}, true),
           set_config('app.service_execution_role', ${role}, true)`);
          step = "physical-evidence";
          completion = await recordPhysicalCompletionTx(tx, service, actorId, input, now, value => { step = value; });
       }
    }
    if (!operationsCommand && !["depart", "start", "perform"].includes(input.command) &&
        !state.departedAt && !["on_hold", "exception"].includes(stage))
      stage = report.ready ? "ready_for_service" : state.workingDetails?.preparationWorkflow
        ? report.operationsReview?.submitted ? "operations_preparing" : "preparing" : "preparing";
    state.version++;
    step = "preparation-version";
    await tx.update(servicePreparations).set({ version: state.version, evidence, approvals, departedAt: state.departedAt,
      ...(operationsCommand ? { workingDetails: state.workingDetails } : {}) }).where(eq(servicePreparations.serviceId, serviceId));
    step = "service-progression";
    await tx.update(operationalServices).set({ stage, updatedAt: now,
      ...(input.command === "start" ? { startedAt: now } : {}),
      ...(completion ? { finishedAt: now, completedAt: now } : {}) }).where(eq(operationalServices.id, serviceId));
     // Physical history must not manufacture missing commercial confirmation.
     // Already-confirmed quotes retain the existing atomic recognition path.
     if (completion && quote.commercialStage === "confirmed" && quote.commercialConfirmedAt) {
       step = "commercial-recognition"; await closeQuoteFromPhysicalPerformanceTx(tx, quote, completion);
     }
     if (["start", "perform"].includes(input.command))
       await scheduleAutomaticSurveyTx(tx, service, service.stage, stage, actorId);
    const result = { serviceId, quoteId: service.quoteId, version: state.version, stage, completion,
      ...(operationsCommand ? { preparationWorkflow: state.workingDetails.preparationWorkflow } : {}) };
    step = "completion-history";
    await tx.insert(serviceTimelineEvents).values({ serviceId, actorId, type: `service.${input.command}`, fromStage: service.stage,
      toStage: stage, note: input.note, evidenceReference: input.evidenceReference,
      metadata: { version: state.version, activeRole: role, items: input.items, approvals, completionId: completion?.id,
        currentIssues: report.currentIssues, ...(operationsCommand ? { preparationWorkflow: state.workingDetails.preparationWorkflow } : {}) } });
    // Serialize once so first response and duplicate response are identical, including timestamps.
    const response = JSON.parse(JSON.stringify(result));
    step = "completion-receipt";
    await tx.insert(serviceExecutionReceipts).values({ serviceId, key: input.key, fingerprint, result: response });
    step = "completion-commit";
    return response;
  }); } catch (error) {
    if (input.command === "perform") tagServiceCompletionFailure(error, step);
    throw error;
  }
}

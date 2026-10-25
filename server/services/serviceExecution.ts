import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import {
  operationalServices, quotes, servicePreparations, serviceExecutionReceipts, servicePhysicalCompletions,
  serviceTimelineEvents, serviceFeedbackRequests, ratings, users, userRoles, adminPermissions,
  platformRoles, platformRoleModules, dispatchAssignments, assignmentVehicles, assignmentCrews,
  assignmentReservations, crewAssignmentReservations, partnerVehicles, partnerCrews, moverProfiles, truckTypes, companies,
} from "@shared/schema";
import { PREPARATION_ITEMS, serviceExecutionCommand, serviceCommandPermission, type PreparationTeam } from "@shared/servicePreparation";
import { commercialEvidence, setAuditActor, closeQuoteFromPhysicalPerformanceTx } from "./quoteLifecycle";
import { promotePaidReservations } from "./paidServiceReservations";
import { lockCompany } from "./vehicleAvailability";
import { ServiceOperationError } from "./serviceOperations";

const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const fail = (message: string, status = 409): never => { throw new ServiceOperationError(message, status); };
const terminal = (s: any) => ["finished", "completed", "post_service", "service_performed", "closed", "cancelled"].includes(s.stage)
  || s.finishedAt || s.completedAt || s.cancelledAt;
const byId = (rows: any[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id));

/** Fresh active-role policy, locked in this transaction; never assigned-role union. */
export async function authorizeServiceCommand(tx: any, actorId: string, requestedRole: string | null | undefined, command: string) {
  const [actor] = await tx.select().from(users).where(eq(users.id, actorId)).for("share");
  const assignments = await tx.select().from(userRoles).where(eq(userRoles.userId, actorId)).for("share");
  const [legacy] = await tx.select().from(adminPermissions).where(eq(adminPermissions.userId, actorId)).for("share");
  const slugs = assignments.filter((r: any) => r.isActive).map((r: any) => r.role);
  const definitions = slugs.length ? await tx.select().from(platformRoles).where(and(inArray(platformRoles.slug, slugs), eq(platformRoles.isActive, true))).for("share") : [];
  const superadmin = legacy?.isSuperAdmin === true && slugs.includes("admin");
  const available = definitions.map((r: any) => r.slug).sort();
  if (superadmin && !available.includes("super_admin")) available.push("super_admin");
  const role = requestedRole === undefined || requestedRole === null
    ? available.includes("super_admin") ? "super_admin" : available[0] : requestedRole;
  if (!actor?.isActive || !slugs.includes("admin") || !available.includes(role)) fail("Active service role required", 403);
  if (role === "super_admin" && superadmin) return role;
  const definition = definitions.find((r: any) => r.slug === role);
  const modules = definition ? await tx.select().from(platformRoleModules).where(eq(platformRoleModules.roleId, definition.id)).for("share") : [];
  if (!modules.some((r: any) => r.moduleKey === serviceCommandPermission(command) || (role === "super_admin" && r.moduleKey === "*")))
    fail("The active role does not authorize this service command", 403);
  return role;
}

/** Operational fingerprints exclude Finance notes, owners and checklist ticks. */
export async function readinessReport(tx: any, service: any, quote: any, preparation?: any, lockSources = false) {
  const rows = async (table: any, condition: any) => {
    const query = tx.select().from(table).where(condition);
    return lockSources ? query.for("share") : query;
  };
  const state = preparation || await tx.query.servicePreparations.findFirst({ where: eq(servicePreparations.serviceId, service.id) });
  const evidence: any = state?.evidence || {};
  const approvals: any = state?.approvals || {};
  const snapshot: any = service.snapshot || {};
  const commercial = await commercialEvidence(tx, quote);
  const common: string[] = [];
  if (terminal(service)) common.push("terminal_or_historical_requires_reconciliation");
  if (!state && service.stage !== "confirmed") common.push("terminal_or_historical_requires_reconciliation");
  if (quote.commercialStage !== "confirmed" || !quote.commercialConfirmedAt || !commercial.fullyPaid || !commercial.offer?.snapshot)
    common.push("verified_paid_booking_required");
  if (["cancelled", "lost"].includes(quote.commercialStage) || quote.workflowStatus === "cancelled") common.push("quote_cancelled");
  const agreedStart = snapshot.serviceStart;
  const timezone = snapshot.timezone;
  let validTimezone = false;
  try { if (typeof timezone === "string" && timezone) { new Intl.DateTimeFormat("en", { timeZone: timezone }); validTimezone = true; } } catch {}
  if (!validTimezone || typeof agreedStart !== "string" || !/(Z|[+-]\d\d:\d\d)$/.test(agreedStart) || !Number.isFinite(Date.parse(agreedStart)))
    common.push("authoritative_schedule_and_city_timezone_required");
  const assignment = service.assignmentId ? (await rows(dispatchAssignments, eq(dispatchAssignments.id, service.assignmentId)))[0] : null;
  const resources: any = {};
  const opsBlockers = [...common];
  if (lockSources && assignment) await lockCompany(tx, assignment.moverProfileId);
  if (assignment) {
    if (assignment.quoteId !== service.quoteId || assignment.status !== "accepted") opsBlockers.push("accepted_linked_assignment_required");
    const partner = (await rows(moverProfiles, eq(moverProfiles.id, assignment.moverProfileId)))[0];
    if (!partner || partner.partnerStatus !== "active" || !partner.onboardingComplete) opsBlockers.push("partner_ineligible");
    const company = (await rows(companies, eq(companies.moverProfileId, assignment.moverProfileId)))[0];
    if (company && (!company.isActive || !["partner", "both"].includes(company.classification))) opsBlockers.push("partner_ineligible");
    if (Number.isFinite(Date.parse(agreedStart)) && (new Date(agreedStart) < assignment.startsAt || new Date(agreedStart) >= assignment.endsAt))
      opsBlockers.push("agreed_time_outside_assignment");
    resources.assignment = { id: assignment.id, quoteId: assignment.quoteId, partner: assignment.moverProfileId,
      status: assignment.status, startsAt: assignment.startsAt, endsAt: assignment.endsAt };
    resources.partner = partner && { id: partner.id, active: partner.partnerStatus, onboarded: partner.onboardingComplete,
      company: company && { active: company.isActive, classification: company.classification } };
    for (const [name, table] of Object.entries({ vehicles: assignmentVehicles, people: assignmentCrews, vehicleReservations: assignmentReservations, personnelReservations: crewAssignmentReservations })) {
      resources[name] = byId(await rows(table, eq(table.assignmentId, assignment.id)));
    }
    const vehicleIds = resources.vehicles.map((r: any) => r.vehicleId);
    const crewIds = resources.people.map((r: any) => r.crewId);
    resources.vehicleEligibility = vehicleIds.length ? byId(await rows(partnerVehicles, inArray(partnerVehicles.id, vehicleIds))).map((r: any) =>
      ({ id: r.id, active: r.isActive, type: r.truckTypeId, partner: r.moverProfileId })) : [];
    const typeIds = resources.vehicleEligibility.map((r: any) => r.type).filter(Boolean);
    resources.capacity = typeIds.length ? byId(await rows(truckTypes, inArray(truckTypes.id, typeIds))).map((r: any) =>
      ({ id: r.id, kg: r.capacityKg, m3: r.capacityM3 })) : [];
    resources.personnelEligibility = crewIds.length ? byId(await rows(partnerCrews, inArray(partnerCrews.id, crewIds))).map((r: any) =>
      ({ id: r.id, active: r.isActive, identity: r.identityKind, partner: r.moverProfileId, role: r.role })) : [];
  }
  if (!terminal(service)) {
    const resourceCheck = await promotePaidReservations(tx, quote, service,
      { snapshot: { agreedServiceStart: agreedStart } }, { validateOnly: true, departed: !!state?.departedAt });
    opsBlockers.push(...resourceCheck.issues);
  }
  const scope = { addresses: snapshot.addresses, capacity: snapshot.capacity, services: snapshot.services,
    addOns: snapshot.addOns, inventory: snapshot.inventory, details: snapshot.details, storage: snapshot.storage,
    clientNotes: snapshot.clientNotes, currentAddresses: [quote.fromAddress, quote.toAddress],
    currentRequirements: [quote.requiredVehicleWeightKg, quote.requiredVehicleVolumeM3, quote.requiredCrewCount],
    currentServices: [quote.quoteServices, quote.quoteAddOns], review: quote.quoteReviewVersion };
  const materialCustomerPreparation = Object.fromEntries(["agreed_scope", "addresses", "access_permissions", "special_requirements"]
    .map(key => [key, evidence.cx?.[key]]));
  const shared = { scope, agreedStart, timezone, materialCustomerPreparation, moveDate: quote.moveDate,
    endpoints: [quote.fromPlaceId, quote.toPlaceId, quote.fromBranchId, quote.toBranchId] };
  const teams: any = {};
  for (const team of ["operations", "cx"] as const) {
    const items = evidence[team] || {};
    const blockers = team === "operations" ? opsBlockers : [...common];
    for (const key of PREPARATION_ITEMS[team]) {
      const item = items[key];
      if (!item || item.status === "blocked") blockers.push(`preparation:${key}`);
      else if (item.status === "not_applicable" && !["equipment", "maneuvers", "access_permissions", "special_requirements"].includes(key))
        blockers.push(`not_applicable_not_allowed:${key}`);
      else if (item.status === "handed_off" && key !== "special_requirements") blockers.push(`handoff_not_allowed:${key}`);
    }
    if (team === "cx" && (!snapshot.contact?.name || !(snapshot.contact?.phone || snapshot.contact?.email) || !snapshot.addresses?.from || !snapshot.addresses?.to))
      blockers.push("customer_contact_and_addresses_required");
    const fingerprint = hash({ shared, items, ...(team === "operations" ? { resources } :
      { contact: snapshot.contact, currentContact: [quote.contactName, quote.contactEmail, quote.contactPhone] }) });
    const approval = approvals[team] || null;
    const invalidationReason = approval && (approval.fingerprint !== fingerprint ? "Relevant preparation, schedule, scope, access or resource evidence changed" :
      blockers.length ? "Current prerequisites are no longer satisfied" : null);
    teams[team] = { items, blockers: [...new Set(blockers)], fingerprint, approval, valid: !!approval && !approval.invalidatedAt && !invalidationReason,
      invalidationReason: approval?.invalidationReason || invalidationReason };
  }
  const ready = teams.operations.valid && teams.cx.valid;
  return { version: state?.version || 0, teams, ready, departedAt: state?.departedAt || null,
    currentIssues: state?.departedAt ? [...teams.operations.blockers, ...teams.cx.blockers,
      ...Object.values(teams).flatMap((t: any) => t.invalidationReason ? [t.invalidationReason] : [])] : [],
    nextResponsibleTeam: !teams.operations.valid ? "operations" : !teams.cx.valid ? "cx" : "operations_execution" };
}

/** Transactional integration evidence, not commercial stage/credit logic. */
async function recordPhysicalCompletionTx(tx: any, service: any, actorId: string, input: any, at: Date) {
  if (!input.evidenceReference || !input.outstandingItems || !input.incidents) fail("Completion requires evidence and explicit outstanding-items and incidents lists", 400);
  const [completion] = await tx.insert(servicePhysicalCompletions).values({ serviceId: service.id, quoteId: service.quoteId,
    actorId, completedAt: at, evidenceReference: input.evidenceReference, outstandingItems: input.outstandingItems, incidents: input.incidents }).returning();
  const rating = await tx.query.ratings.findFirst({ where: eq(ratings.quoteId, service.quoteId) });
  const feedback = await tx.insert(serviceFeedbackRequests).values({ serviceId: service.id, quoteId: service.quoteId, ratingId: rating?.id || null })
    .onConflictDoNothing({ target: serviceFeedbackRequests.serviceId }).returning();
  if (feedback.length) await tx.insert(serviceTimelineEvents).values({ serviceId: service.id, actorId, type: "service.feedback_issued",
    metadata: { deliveryStatus: "suppressed", completionId: completion.id } });
  return completion;
}

export async function serviceCommand(serviceId: string, raw: unknown, actorId: string, activeRole?: string | null) {
  const input = serviceExecutionCommand.parse(raw);
  return db.transaction(async tx => {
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
    let state: any = await tx.query.servicePreparations.findFirst({ where: eq(servicePreparations.serviceId, serviceId) });
    if ((state?.version || 0) !== input.expectedVersion) fail("Service preparation version changed; refresh");
    if (!state && service.stage !== "confirmed")
      fail("Historical execution requires separately approved reconciliation");
    if (!state) {
      const history = await tx.query.serviceTimelineEvents.findFirst({ where: and(eq(serviceTimelineEvents.serviceId, serviceId),
        sql`(${serviceTimelineEvents.fromStage} in ('scheduled','team_assigned','pre_service','ready','en_route','in_progress','finished','completed','post_service')
          or ${serviceTimelineEvents.toStage} in ('scheduled','team_assigned','pre_service','ready','en_route','in_progress','finished','completed','post_service'))`) });
      if (service.startedAt || history) fail("Historical execution requires separately approved reconciliation");
    }
    const now = new Date();
    if (!state) [state] = await tx.insert(servicePreparations).values({ serviceId }).returning();
    let report = await readinessReport(tx, service, quote, state, true);
    // A source-trigger invalidation committed while acquiring resource locks must
    // not be overwritten with the earlier state or an earlier approval.
    const [lockedState] = await tx.select().from(servicePreparations).where(eq(servicePreparations.serviceId, serviceId)).for("update");
    if (lockedState.version !== state.version) fail("Service preparation version changed; refresh");
    if (report.teams.operations.blockers.includes("verified_paid_booking_required") || quote.workflowStatus === "cancelled")
      fail("Verified paid booking required");
    const evidence: any = structuredClone(state.evidence);
    const approvals: any = structuredClone(state.approvals);
    let stage = service.stage;
    let completion: any = null;
    const team: PreparationTeam = input.command.endsWith("_cx") ? "cx" : "operations";
    if (input.command.startsWith("edit_")) {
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
      if (!report.ready) fail("Both current team approvals and all prerequisites are required");
      const expected = { depart: "ready_for_service", start: "en_route", perform: "in_progress" }[input.command];
      if (stage !== expected || (input.command !== "depart" && !state.departedAt) || (input.command === "perform" && !service.startedAt))
        fail("Execution commands must follow ready, departure, start and physical completion in order");
      if (!input.evidenceReference) fail("Execution evidence required", 400);
      stage = { depart: "en_route", start: "in_progress", perform: "service_performed" }[input.command]!;
      if (input.command === "depart") state.departedAt = now;
       if (input.command === "perform") {
         await setAuditActor(tx, actorId, "successful_service_completion");
         await tx.execute(sql`select set_config('app.service_completion_id', ${serviceId}, true),
           set_config('app.service_execution_role', ${role}, true)`);
         completion = await recordPhysicalCompletionTx(tx, service, actorId, input, now);
       }
    }
    if (!state.departedAt && !["on_hold", "exception"].includes(stage)) stage = report.ready ? "ready_for_service" : "preparing";
    state.version++;
    await tx.update(servicePreparations).set({ version: state.version, evidence, approvals, departedAt: state.departedAt }).where(eq(servicePreparations.serviceId, serviceId));
    await tx.update(operationalServices).set({ stage, updatedAt: now,
      ...(input.command === "start" ? { startedAt: now } : {}),
      ...(completion ? { finishedAt: now, completedAt: now } : {}) }).where(eq(operationalServices.id, serviceId));
     if (completion) await closeQuoteFromPhysicalPerformanceTx(tx, quote, completion);
    const result = { serviceId, quoteId: service.quoteId, version: state.version, stage, completion };
    await tx.insert(serviceTimelineEvents).values({ serviceId, actorId, type: `service.${input.command}`, fromStage: service.stage,
      toStage: stage, note: input.note, evidenceReference: input.evidenceReference,
      metadata: { version: state.version, activeRole: role, items: input.items, approvals, completionId: completion?.id,
        currentIssues: report.currentIssues } });
    // Serialize once so first response and duplicate response are identical, including timestamps.
    const response = JSON.parse(JSON.stringify(result));
    await tx.insert(serviceExecutionReceipts).values({ serviceId, key: input.key, fingerprint, result: response });
    return response;
  });
}

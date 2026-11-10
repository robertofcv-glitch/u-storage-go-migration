import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import * as s from "@shared/schema";
import { PLATFORM_CAPABILITIES as C } from "@shared/platformAdmin";
import { PREPARATION_ITEMS } from "@shared/servicePreparation";
import { COMMERCIAL_POLICY } from "@shared/quoteFinance";
import { financeCommand } from "./quoteFinance";
import { finalReviewContext } from "./finalOffers";
import { proposeAssignment, respondToAssignment } from "./dispatchService";
import { serviceCommand, readinessReport } from "./serviceExecution";
import { setMoverOperatingAccess } from "./moverOperatingAccess";
import { getServiceDetail, transitionService, setChecklist, listOperationalServices } from "./serviceOperations";
import { migrationFilesInOrder } from "../../scripts/migration-order";

test.before(async () => {
  const selected = new Set(["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0059_paid_service_handoff.sql", "0062_service_execution.sql", "0063_commercial_outcomes.sql", "0069_mover_lifecycle.sql"]);
  // Exercise the same filename-order manifest consumed by npm run db:migrate.
  for (const file of (await migrationFilesInOrder("migrations")).filter(file => selected.has(file)))
    await db.execute(sql.raw(await readFile(`migrations/${file}`, "utf8")));
});
test.after(async () => { await pool.end(); });
let serial = 0;
async function fixture() {
  const n = ++serial;
  const [admin, client, mover, ops, cx, both, finance] = await db.insert(s.users).values(
    ["admin", "client", "mover", "ops", "cx", "both", "finance"].map(role => ({
      email: `execution-${n}-${role}@example.test`, fullName: `Synthetic ${role}`, userType: role === "client" ? "client" : "admin",
    }))).returning();
  await db.insert(s.userRoles).values([{ userId: admin.id, role: "admin" }, { userId: admin.id, role: "super_admin" }]);
  await db.insert(s.adminPermissions).values({ userId: admin.id, isSuperAdmin: true });
  const policies = {
    ops: [C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_OPERATIONS_EXECUTE], cx: [C.SERVICE_CX_PREPARE],
    both: [C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_OPERATIONS_EXECUTE, C.SERVICE_CX_PREPARE], finance: ["module:quotes", "module:payments"],
  };
  const roles: Record<string, string> = {};
  for (const actor of [ops, cx, both, finance]) {
    const name = actor === ops ? "ops" : actor === cx ? "cx" : actor === both ? "both" : "finance";
    const [role] = await db.insert(s.platformRoles).values({ slug: `execution_${n}_${name}`, name }).returning();
    roles[name] = role.slug;
    await db.insert(s.userRoles).values([{ userId: actor.id, role: "admin" }, { userId: actor.id, role: role.slug }]);
    await db.insert(s.platformRoleModules).values(policies[name as keyof typeof policies].map(moduleKey => ({ roleId: role.id, moduleKey })));
  }
  const start = new Date(Date.now() + 10 * 86400_000), end = new Date(+start + 4 * 3600_000);
  let [q] = await db.insert(s.quotes).values({ userId: client.id, contactName: "Synthetic client", contactEmail: client.email,
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio",
    workflowMode: "dispatch", serviceMode: "general_point_to_point", moveDate: start, requiredCrewCount: 1 }).returning();
  [q] = await db.update(s.quotes).set({ commercialStage: "under_review", workflowStatus: "under_review",
    priceProposalVersion: 1, priceProposalAmount: "10000.00", priceProposalCurrency: "MXN" }).where(eq(s.quotes.id, q.id)).returning();
  const context = await finalReviewContext(db, q);
  const sentAt = new Date(Date.now() - 3600_000), deadline = new Date(Date.now() + 86400_000);
  const [offer] = await db.insert(s.quoteOfferRevisions).values({ quoteId: q.id, version: 1, amount: "10000.00", sentBy: admin.id,
    deadline, snapshot: { fingerprints: context.fingerprints, paymentPolicy: COMMERCIAL_POLICY,
      agreedServiceStart: start.toISOString(), serviceTimezone: "America/Mexico_City",
      quote: { ...q, contactName: "Synthetic client", contactEmail: client.email, contactPhone: "+525555555555" } },
    paymentRequest: { instructions: "Synthetic only", amount: "10000.00", currency: "MXN" } }).returning();
  await db.insert(s.quoteFinalOfferStates).values({ quoteId: q.id, offerRevisionId: offer.id, deliveryState: "accepted", acceptedAt: sentAt,
    sendKey: `synthetic-send-${n}`, pdfEs: "synthetic", pdfEn: "synthetic", providerEvidence: { offerRevisionId: offer.id, recipient: client.email } });
  await db.insert(s.quoteCustomerDecisions).values(["offer_sent", "accepted"].map(decision =>
    ({ quoteId: q.id, offerRevisionId: offer.id, decision, actorId: decision === "accepted" ? client.id : admin.id })));
  await db.insert(s.quoteOfferPaymentWindows).values({ quoteId: q.id, offerRevisionId: offer.id, sentAt, expiresAt: deadline,
    timezone: "America/Mexico_City", serviceStart: start, policy: COMMERCIAL_POLICY });
  await db.update(s.quotes).set({ commercialStage: "sent", workflowStatus: "sent", priceClientResponse: "accepted" }).where(eq(s.quotes.id, q.id));
  const receipt: any = await financeCommand(q.id, { action: "receipt", key: `synthetic-receipt-${n}`, offerRevisionId: offer.id,
    amount: "10000.00", currency: "MXN", reference: `synthetic-bank-${n}`, evidenceReference: "synthetic-bank",
    effectiveAt: new Date().toISOString(), transactionFee: "0.00", feeEvidence: "synthetic-zero-fee" }, admin.id);
  await financeCommand(q.id, { action: "verify", receiptId: receipt.id, reason: "Synthetic verified settlement", evidenceReference: "synthetic-bank" }, admin.id);
  await financeCommand(q.id, { action: "confirm_booking", offerRevisionId: offer.id, reason: "Synthetic explicit confirmation" }, admin.id);
  const service = (await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.quoteId, q.id) }))!;
  const [partner] = await db.insert(s.moverProfiles).values({ userId: mover.id, companyName: `Synthetic Mover ${n}`,
    partnerStatus: "active", onboardingComplete: true }).returning();
  await db.insert(s.companies).values({ id: partner.id, moverProfileId: partner.id, name: partner.companyName,
    ownerUserId: mover.id, classification: "partner" });
  await db.insert(s.partnerParticipation).values({ moverProfileId: partner.id, enabled: true, directAllocation: true, reviewedBy: admin.id });
  const [vehicle] = await db.insert(s.partnerVehicles).values({ moverProfileId: partner.id, name: "Synthetic van" }).returning();
  const [person] = await db.insert(s.partnerCrews).values({ moverProfileId: partner.id, name: "Synthetic driver", role: "driver", identityKind: "individual" }).returning();
  await db.insert(s.vehicleAvailabilityWindows).values({ vehicleId: vehicle.id, startsAt: start, endsAt: end });
  await db.insert(s.crewAvailabilityWindows).values({ crewId: person.id, startsAt: start, endsAt: end });
  const assignment = await proposeAssignment({ quoteId: q.id, moverProfileId: partner.id, vehicleIds: [vehicle.id], crewIds: [person.id],
    startsAt: start, endsAt: end, actorId: admin.id });
  await respondToAssignment({ assignmentId: assignment.id, moverProfileId: partner.id, response: "accepted", actorId: mover.id });
  let k = 0;
  const command = async (command: string, extra: any = {}, actor = ops, role?: string) => {
    const state = await db.query.servicePreparations.findFirst({ where: eq(s.servicePreparations.serviceId, service.id) });
    return serviceCommand(service.id, { command, expectedVersion: state?.version || 0,
      key: `synthetic-command-${n}-${++k}`, evidenceReference: "synthetic-operational-evidence", ...extra }, actor.id, role);
  };
  const report = async () => (await getServiceDetail(service.id))!.preparation;
  const evidence = async () => {
    for (const team of ["operations", "cx"] as const) await command(`edit_${team}`, { items: Object.fromEntries(PREPARATION_ITEMS[team].map(key =>
      [key, { status: "confirmed", reference: `synthetic:${key}` }])) }, team === "cx" ? cx : ops);
  };
  const approve = async () => { await command("approve_operations"); await command("approve_cx", {}, cx); };
  return { q, service, admin, client, ops, cx, both, finance, roles, assignment, vehicle, person, partner, command, report, evidence, approve };
}

test("dual explicit team approvals gate execution; immutable performance and commercial closure are exactly once", async () => {
  const f = await fixture();
  await assert.rejects(f.command("depart"), /Both current/);
  for (const key of s.SERVICE_CHECKLIST_KEYS) await setChecklist(f.service.id, key, true, f.admin.id);
  assert.equal((await f.report()).ready, false, "ordinary checklist ticks cannot approve either team");
  await f.evidence();
  await f.command("approve_operations");
  assert.equal((await f.report()).ready, false);
  await assert.rejects(f.command("depart"), /Both current/);
  await f.command("approve_cx", {}, f.cx);
  assert.equal((await f.report()).ready, true);
  await assert.rejects(f.command("start"), /in order/);
  await f.command("depart");
  await assert.rejects(f.command("perform", { outstandingItems: [], incidents: [] }), /in order/);
  await f.command("start");
  await assert.rejects(f.command("perform", { evidenceReference: undefined, outstandingItems: [], incidents: [] }), /evidence/);
  await assert.rejects(f.command("perform"), /explicit outstanding/);
  const version = (await f.report()).version;
  const body = { command: "perform", expectedVersion: version, key: "synthetic-perform-replay", evidenceReference: "synthetic-signoff",
    outstandingItems: ["Customer Care follow-up"], incidents: [] };
  const results = await Promise.all([serviceCommand(f.service.id, body, f.ops.id), serviceCommand(f.service.id, body, f.ops.id)]);
  assert.deepEqual(results[0], results[1]);
  assert.equal(results[0].completion.quoteId, f.q.id);
  assert.equal((await db.select().from(s.servicePhysicalCompletions).where(eq(s.servicePhysicalCompletions.serviceId, f.service.id))).length, 1);
  assert.equal((await db.select().from(s.serviceFeedbackRequests).where(eq(s.serviceFeedbackRequests.serviceId, f.service.id))).length, 1);
  const timeline = await db.select().from(s.serviceTimelineEvents).where(eq(s.serviceTimelineEvents.serviceId, f.service.id));
  assert.equal(timeline.filter(x => x.type === "service.perform").length, 1);
  assert.equal(timeline.filter(x => x.type === "service.feedback_issued").length, 1);
  assert.equal((timeline.find(x => x.type === "service.feedback_issued")!.metadata as any).deliveryStatus, "suppressed");
  assert.equal((await db.query.quotes.findFirst({ where: eq(s.quotes.id, f.q.id) }))!.commercialStage, "completed");
  const closures = await db.select().from(s.quoteServiceCompletions).where(eq(s.quoteServiceCompletions.quoteId, f.q.id));
  assert.equal(closures.length, 1);
  assert.equal(closures[0].actorId, f.ops.id, "Operations execute suffices; quote-management authority is not required");
  assert.equal(closures[0].completedAt.toISOString(), results[0].completion.completedAt);
  assert.equal((await db.select().from(s.quoteStatusHistory).where(and(
    eq(s.quoteStatusHistory.quoteId, f.q.id), eq(s.quoteStatusHistory.toStatus, "completed")))).length, 1);
  await assert.rejects(serviceCommand(f.service.id, { ...body, evidenceReference: "different" }, f.ops.id), /different command/);
  await assert.rejects(f.command("start"), /Terminal/);
  await assert.rejects(transitionService(f.service.id, "confirmed", f.admin.id), /terminal|Historical/i);
  await assert.rejects(db.update(s.servicePhysicalCompletions).set({ evidenceReference: "overwrite" }).where(eq(s.servicePhysicalCompletions.serviceId, f.service.id)), /immutable|Failed query/);
  await assert.rejects(db.update(s.operationalServices).set({ stage: "confirmed" }).where(eq(s.operationalServices.id, f.service.id)), /Terminal|Failed query/);
});

test("service readiness accepts company activation bypass but retains live resources and separate Operations/CX approvals", async () => {
  const f = await fixture();
  const [unfinished] = await db.update(s.moverProfiles).set({ onboardingComplete: false })
    .where(eq(s.moverProfiles.id, f.partner.id)).returning();
  await setMoverOperatingAccess(f.partner.id, { userId: f.admin.id, role: "super_admin" }, {
    action: "activate", bypassRequirements: true, expectedVersion: 0,
    expectedUpdatedAt: unfinished.updatedAt.toISOString(), reason: "Synthetic service-readiness activation",
  });
  const report = await f.report();
  assert.equal(report.teams.operations.blockers.includes("partner_ineligible"), false);
  assert.equal(report.ready, false, "activation is not either team's preparation approval");
  await f.evidence();
  await f.approve();
  assert.equal((await f.report()).ready, true);
  await db.update(s.partnerVehicles).set({ isActive: false }).where(eq(s.partnerVehicles.id, f.vehicle.id));
  assert.equal((await f.report()).ready, false, "company activation never bypasses resource identity");
  assert.equal((await listOperationalServices({ quoteId: f.q.id, view: "ready_for_service" })).length, 0,
    "A stale persisted ready label must not match the current ready filter");
  assert.equal((await listOperationalServices({ quoteId: f.q.id, view: "preparing" })).some(row => row.id === f.service.id), true);
  await db.update(s.partnerVehicles).set({ isActive: true }).where(eq(s.partnerVehicles.id, f.vehicle.id));
  const [active] = await db.select().from(s.moverProfiles).where(eq(s.moverProfiles.id, f.partner.id));
  await setMoverOperatingAccess(f.partner.id, { userId: f.admin.id, role: "super_admin" }, {
    action: "deactivate", bypassRequirements: true, expectedVersion: 1,
    expectedUpdatedAt: active.updatedAt.toISOString(), reason: "Synthetic readiness revocation",
  });
  assert.equal((await f.report()).teams.operations.blockers.includes("partner_ineligible"), true);
});

test("fresh active role, revoked membership and Finance cannot substitute; retries reauthorize", async () => {
  const f = await fixture(); await f.evidence();
  await assert.rejects(f.command("approve_cx", {}, f.ops), /active role/);
  await assert.rejects(f.command("approve_operations", {}, f.cx), /active role/);
  await assert.rejects(f.command("depart", {}, f.finance), /active role/);
  await db.insert(s.userRoles).values({ userId: f.both.id, role: f.roles.ops });
  await assert.rejects(f.command("approve_cx", {}, f.both, f.roles.ops), /active role/);
  await f.command("approve_operations", {}, f.both, f.roles.both);
  await f.command("approve_cx", {}, f.both, f.roles.both);
  const body = { command: "depart", expectedVersion: (await f.report()).version, key: "synthetic-revoked-retry", evidenceReference: "synthetic-depart" };
  await serviceCommand(f.service.id, body, f.ops.id);
  await db.update(s.userRoles).set({ isActive: false }).where(and(eq(s.userRoles.userId, f.ops.id), eq(s.userRoles.role, f.roles.ops)));
  await assert.rejects(serviceCommand(f.service.id, body, f.ops.id, f.roles.ops), /Active service role/);
  await db.update(s.users).set({ isActive: false }).where(eq(s.users.id, f.both.id));
  await assert.rejects(f.command("start", {}, f.both, f.roles.both), /Active service role/);
});

test("revision checks and team-specific invalidation distinguish unrelated changes, reverted edits and lost reservations", async () => {
  const f = await fixture(); await f.evidence(); await f.approve();
  const before = await f.report();
  await db.update(s.quotes).set({ adminNotes: "Unrelated internal note" }).where(eq(s.quotes.id, f.q.id));
  await setChecklist(f.service.id, "fleet", false, f.ops.id);
  assert.equal((await f.report()).ready, true);
  await db.update(s.vehicleAvailabilityWindows).set({ label: "Cosmetic calendar label" }).where(eq(s.vehicleAvailabilityWindows.vehicleId, f.vehicle.id));
  assert.equal((await f.report()).ready, true, "unrelated calendar labels do not revoke approval");
  await assert.rejects(f.command("depart", { expectedVersion: before.version - 1 }), /version changed/);
  await f.command("edit_cx", { items: { arrival_preparation: { status: "confirmed", reference: "new customer call" } } }, f.cx);
  let report = await f.report();
  assert.equal(report.teams.operations.valid, true); assert.equal(report.teams.cx.valid, false);
  await f.command("edit_cx", { items: { arrival_preparation: { status: "confirmed", reference: "synthetic:arrival_preparation" } } }, f.cx);
  assert.equal((await f.report()).teams.cx.valid, false, "reverting an edit cannot revive an invalidated approval");
  await f.command("approve_cx", {}, f.cx);
  await db.update(s.assignmentReservations).set({ status: "released", releasedAt: new Date() }).where(eq(s.assignmentReservations.assignmentId, f.assignment.id));
  report = await f.report();
  assert.equal(report.teams.operations.valid, false); assert.equal(report.teams.cx.valid, true);
  assert.ok(report.teams.operations.blockers.includes("vehicle_hold_missing_or_released"));
  await assert.rejects(f.command("depart", { expectedVersion: before.version }), /version changed/);
  await assert.rejects(f.command("depart"), /Both current/);
  await assert.rejects(f.command("approve_operations"), /Preparation blocked/);
  await db.update(s.assignmentReservations).set({ status: "confirmed", releasedAt: null }).where(eq(s.assignmentReservations.assignmentId, f.assignment.id));
  assert.equal((await f.report()).teams.operations.valid, false, "restoring a reservation requires explicit reapproval");
  await f.command("approve_operations");
  await db.update(s.crewAssignmentReservations).set({ status: "released", releasedAt: new Date() }).where(eq(s.crewAssignmentReservations.assignmentId, f.assignment.id));
  assert.ok((await f.report()).teams.operations.blockers.includes("crew_hold_missing_or_released"));
  await assert.rejects(f.command("depart"), /Both current/);
});

test("schedule/scope changes invalidate both teams; changes after departure retain physical history and raise current issues", async () => {
  const f = await fixture(); await f.evidence(); await f.approve(); await f.command("depart");
  const departed = (await f.report()).departedAt;
  const current: any = (await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))!.snapshot;
  await db.update(s.operationalServices).set({ snapshot: { ...current, addresses: { ...current.addresses, from: "Material access change" } } }).where(eq(s.operationalServices.id, f.service.id));
  const report = await f.report();
  assert.equal(report.teams.operations.valid, false); assert.equal(report.teams.cx.valid, false);
  assert.ok(report.currentIssues.length);
  assert.deepEqual(report.departedAt, departed);
  assert.equal((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))!.stage, "en_route");
  await assert.rejects(f.command("start"), /Both current/);
  await f.approve(); await f.command("start");
  await transitionService(f.service.id, "on_hold", f.ops.id, "Synthetic hold");
  await assert.rejects(transitionService(f.service.id, "confirmed", f.ops.id), /Both current/);
  await f.command("approve_operations");
  await transitionService(f.service.id, "confirmed", f.ops.id);
  assert.equal((await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))!.stage, "in_progress");
});

test("justified applicability, handed-off requirements and ambiguous schedules are not missing evidence", async () => {
  const f = await fixture(); await f.evidence();
  await assert.rejects(f.command("edit_operations", { items: { equipment: { status: "not_applicable", reference: "reviewed" } } }), /justification/);
  await f.command("edit_operations", { items: { equipment: { status: "not_applicable", reference: "reviewed", justification: "No special equipment in agreed scope" } } });
  await f.command("edit_cx", { items: { special_requirements: { status: "handed_off", reference: "case-synthetic", justification: "Operations accepted responsibility in case-synthetic" } } }, f.cx);
  await f.approve(); assert.equal((await f.report()).ready, true);
  const snapshot: any = (await db.query.operationalServices.findFirst({ where: eq(s.operationalServices.id, f.service.id) }))!.snapshot;
  await db.update(s.operationalServices).set({ snapshot: { ...snapshot, timezone: null } }).where(eq(s.operationalServices.id, f.service.id));
  assert.ok((await f.report()).teams.operations.blockers.includes("authoritative_schedule_and_city_timezone_required"));
  await assert.rejects(f.command("approve_operations"), /authoritative_schedule/);
});

test("financial cancellation and completion serialize; historical terminal and unverified work cannot be adopted", async () => {
  const f = await fixture(); await f.evidence(); await f.approve(); await f.command("depart"); await f.command("start");
  const race = await Promise.allSettled([
    f.command("perform", { outstandingItems: [], incidents: [] }),
    financeCommand(f.q.id, { action: "cancel", reasonCode: "customer_requested", initiator: "admin", evidenceReference: "synthetic", reason: "Synthetic cancellation request" }, f.admin.id),
  ]);
  assert.equal(race[0].status, "fulfilled"); assert.equal(race[1].status, "rejected");
  const g = await fixture();
  // Cancel through the same existing policy-calculated workflow, not direct stage mutation.
  const cancellation: any = await financeCommand(g.q.id, { action: "cancel",
    reasonCode: "customer_requested", initiator: "admin", evidenceReference: "synthetic", reason: "Synthetic cancellation" }, g.admin.id);
  await financeCommand(g.q.id, { action: "approve_cancel", cancellationId: cancellation.id,
    reason: "Synthetic policy approval" }, g.admin.id);
  await assert.rejects(g.command("depart"), /Terminal/);
  const h = await fixture();
  await assert.rejects(db.update(s.operationalServices).set({ stage: "completed", finishedAt: new Date() })
    .where(eq(s.operationalServices.id, h.service.id)), /Failed query/);
  // An unverified legacy post-service label remains terminal, never new commercial evidence.
  await db.update(s.operationalServices).set({ stage: "post_service", finishedAt: new Date() }).where(eq(s.operationalServices.id, h.service.id));
  await assert.rejects(h.command("begin_preparation"), /Terminal/);
  assert.equal((await h.report()).teams.operations.approval, null);
  const [q] = await db.insert(s.quotes).values({ fromAddress: "Unpaid origin", toAddress: "Unpaid destination", homeSize: "small",
    serviceMode: "general_point_to_point", workflowMode: "dispatch" }).returning();
  const [service] = await db.insert(s.operationalServices).values({ quoteId: q.id, snapshot: {}, stage: "confirmed" }).returning();
  await assert.rejects(serviceCommand(service.id, { command: "begin_preparation", expectedVersion: 0, key: "synthetic-unpaid" }, h.admin.id), /Verified paid/);
  assert.equal(await db.query.servicePreparations.findFirst({ where: eq(s.servicePreparations.serviceId, service.id) }), undefined);
});

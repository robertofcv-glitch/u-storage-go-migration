import test, { before, after } from "node:test";
import { historicalCatchup } from "@shared/historicalQuotation";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import express from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { users, userRoles, adminPermissions, companies, moverProfiles, partnerCompanyMemberships,
  partnerParticipation, quotes, sourcingLaunch, sourcingCommitments, sourcingCommands,
  dispatchAssignments, assignmentReservations, crewAssignmentReservations, operationalServices,
   inventoryItems, quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions, quoteOfferPaymentWindows, sourcingRounds, quoteActivityLog } from "@shared/schema";
import { partnerVehicles, vehicleAvailabilityWindows, assignmentVehicles, partnerCrews, crewAvailabilityWindows, assignmentCrews } from "@shared/schema";
import { registerSourcingRouter } from "./sourcingRouter";
import { selectDirect, respondDirect, cancelDirect, sourcingSummary, sourcingIssue, requireSourcingForOffer,
  confirmInternalAllocation, chooseSourcingRoute } from "./services/quoteSourcing";
import { prepareFinalOffer, assertFinalOfferCurrent, finalReviewContext, saveFinalReview } from "./services/finalOffers";
import { proposeAssignment, respondToAssignment } from "./services/dispatchService";
import { financeCommand } from "./services/quoteFinance";
import { COMMERCIAL_POLICY } from "@shared/quoteFinance";
import { currentPaidReservation, promotePaidReservations } from "./services/paidServiceReservations";
import { moverWork } from "./services/moverWork";
import { registerPartnerJobsRouter } from "./partnerJobsRouter";
import { documentTypes } from "@shared/schema";
import { setWaiverPolicy, scopedDocumentWaiver } from "./services/moverOnboarding";
import { directCapacityFixture } from "./testSupport/directCapacityFixture";
import { selectQuoteVehicles } from "./services/quoteVehicleSelection";
import { serviceAllocationCommand } from "./services/serviceAllocation";
import { decideCredential } from "./services/personnelCredentials";
import { personnelOperationalProfiles, serviceAllocations } from "@shared/schema";
import { assessPartnerCapacity } from "./services/partnerCapacity";

before(async () => {
  historicalCatchup.enabled = false; // Exercise the strict policy restored after catch-up.
  for (const file of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql", "0064_direct_sourcing.sql", "0065_sourcing_bidding.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
  for (const file of ["0027_partner_document_library.sql", "0060_operational_personnel.sql", "0062_service_execution.sql", "0084_service_first_allocation.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
});
after(() => pool.end());

async function fixture(internal = false) {
  const suffix = randomUUID();
  const [admin, owner, outsider, viewer] = await db.insert(users).values(["admin", "owner", "outsider", "viewer"]
    .map(name => ({ email: `${name}-${suffix}@example.test`, isActive: true }))).returning();
  await db.insert(userRoles).values([{ userId: admin.id, role: "admin" }, { userId: admin.id, role: "super_admin" },
    ...[owner, outsider, viewer].map(u => ({ userId: u.id, role: "mover" }))]);
  await db.insert(adminPermissions).values({ userId: admin.id, isSuperAdmin: true, canManageQuotes: true });
  const [partner, other] = await db.insert(moverProfiles).values([
    { userId: owner.id, companyName: internal ? "Internal fleet" : "External Mover", isInternal: internal,
      partnerStatus: "active", onboardingComplete: true },
    { userId: outsider.id, companyName: "Other Mover", partnerStatus: "active", onboardingComplete: true },
  ]).returning();
  await db.insert(companies).values([partner, other].map(p => ({ id: p.id, name: p.companyName,
    ownerUserId: p.userId, moverProfileId: p.id, classification: "partner" })));
  const members = await db.insert(partnerCompanyMemberships).values([
    { companyId: partner.id, userId: owner.id, role: "owner", status: "active" },
    { companyId: other.id, userId: outsider.id, role: "owner", status: "active" },
    { companyId: partner.id, userId: viewer.id, role: "viewer", status: "active" },
  ]).returning();
  await db.insert(partnerParticipation).values([partner, other].map(p => ({ moverProfileId: p.id,
    enabled: true, directAllocation: true, reviewedBy: admin.id })));
  let [q] = await db.insert(quotes).values({ userId: viewer.id, fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
    homeSize: "studio", serviceMode: "general_point_to_point", workflowMode: "dispatch",
    contactEmail: "private-customer@example.test", adminNotes: "secret staff note",
    commercialStage: "under_review", workflowStatus: "under_review", estimatedCost: "1000", estimatedCostHigh: "1500",
    estimatedCurrency: "MXN", requiredCrewCount: 0, sourcingRequired: true,
    finalReview: { details: {} } }).returning();
  [q] = await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" }).where(eq(quotes.id, q.id)).returning();
  await db.insert(inventoryItems).values({ quoteId: q.id, itemName: "Synthetic sofa", quantity: 1 });
  await db.insert(sourcingLaunch).values({ id: "direct", directEnabled: true, reviewedBy: admin.id, evidenceReference: "synthetic release only" })
    .onConflictDoUpdate({ target: sourcingLaunch.id, set: { directEnabled: true, reviewedBy: admin.id, evidenceReference: "synthetic release only" } });
  const startsAt = new Date(Date.now() + 10 * 86400_000);
  startsAt.setUTCHours(15, 0, 0, 0); // 09:00–12:00 in the explicitly accepted Mexico City zone.
  const capacityResources = await directCapacityFixture(q.id, [partner.id, other.id], admin.id, startsAt, new Date(+startsAt + 3 * 3600000));
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const body = { key: randomUUID(), expectedVersion: 0, expectedReviewVersion: q.quoteReviewVersion, expectedCommercialVersion: q.commercialVersion,
    moverProfileId: partner.id, vehicleIds: [capacityResources[0].vehicle.id], reason: "Manual Commercial selection", terms: "Reviewed partner terms, not customer price",
    compensation: "800.00", currency: "MXN", startsAt,
    endsAt: new Date(startsAt.getTime() + 3 * 3600_000), timezone: "America/Mexico_City",
    validUntil: new Date(Date.now() + 11 * 86400_000), validityEvidence: "Explicit synthetic agreed validity; no default" };
  await selectQuoteVehicles(q.id, { moverProfileId: partner.id, vehicleIds: body.vehicleIds, startsAt: body.startsAt, endsAt: body.endsAt,
    expectedVersion: 0, key: randomUUID(), reason: "Explicit synthetic Operations vehicle validation" }, { userId: admin.id });
  const select = async (changes: any = {}) => {
    const live = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    return selectDirect(q.id, { ...body, expectedCommercialVersion: live.commercialVersion, ...changes }, admin.id);
  };
  const response = (c: any, changes: any = {}) => ({
    key: randomUUID(), expectedVersion: 1, expectedReviewVersion: 0, expectedCommercialVersion: q.commercialVersion + (changes.expectedVersion || 1),
    expectedCompanyId: partner.id, commitmentId: c.id, response: "accepted", ...changes,
  });
  return { admin, owner, outsider, viewer, partner, other, q, members, body, select, response, capacityResources };
}

test("catch-up allows elapsed allocation validity without bypassing partner acceptance or scope checks", async () => {
  const previous = historicalCatchup.enabled;
  historicalCatchup.enabled = true;
  try {
    const f = await fixture();
    const past = new Date(Date.now() - 86400_000);
    const commitment = await f.select({ validUntil: past });
    assert.equal(commitment.status, "pending");
    assert.equal(new Date(commitment.validUntil).getTime(), past.getTime());
    await assert.rejects(respondDirect(f.q.id, f.response(commitment),
      f.viewer.id, f.partner.id, f.members[2].id), /authority|permission|dispatch|role/i);
    await respondDirect(f.q.id, f.response(commitment), f.owner.id, f.partner.id, f.members[0].id);
    const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
    assert.equal((await requireSourcingForOffer(db, q))!.id, commitment.id);
    historicalCatchup.enabled = false;
    await assert.rejects(requireSourcingForOffer(db, q), /expired|resolve|outdated/i);
  } finally { historicalCatchup.enabled = previous; }
});

test("internal and external use exact authorized acceptance, with no bookings, holds or customer send", async () => {
  for (const internal of [true, false]) {
    const f = await fixture(internal), c = await f.select();
    assert.equal(c.status, "pending", "internal fleet is not auto-accepted");
    assert.equal(c.packet.preliminaryRange.low, "1000.00");
    assert.equal(c.packet.inventory[0].itemName, "Synthetic sofa");
    for (const key of ["contactEmail", "contactPhone", "adminNotes", "priceProposalAmount"]) assert.equal(key in c.packet.quote, false);
    const input = f.response(c);
    const accepted = await respondDirect(f.q.id, input, f.owner.id, f.partner.id, f.members[0].id);
    assert.equal(accepted.respondedBy, f.owner.id); assert.equal(accepted.membershipId, f.members[0].id);
    assert.deepEqual(await respondDirect(f.q.id, input, f.owner.id, f.partner.id, f.members[0].id), accepted);
    assert.equal((await sourcingSummary(f.q.id)).resourceReadiness, "not_reserved");
    for (const table of [dispatchAssignments, assignmentReservations, crewAssignmentReservations, operationalServices])
      assert.equal((await db.select().from(table)).length, 0);
    const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
    assert.equal(q.commercialStage, "under_review"); assert.equal(q.commercialSentAt, null);
    assert.equal(q.assignedMoverProfileId, null); assert.equal(q.finalPrice, null);
    assert.equal((await requireSourcingForOffer(db, q))!.id, c.id);
    await assert.rejects(() => cancelDirect(q.id, { ...f.response(c), response: undefined }, f.admin.id));
    await assert.rejects(() => f.select({ key: randomUUID(), expectedVersion: 2 }), /Accepted partner terms/);
  }
});

test("direct commands reject missing protections and read failures are not disguised as disabled participation", async () => {
  const f = await fixture();
  await pool.query("ALTER TABLE sourcing_commitments DISABLE TRIGGER sourcing_packet_guard");
  try {
    await assert.rejects(f.select(), (error: any) => error.status === 503 && /guards/.test(error.message));
    assert.equal((await db.select().from(sourcingCommitments).where(eq(sourcingCommitments.quoteId, f.q.id))).length, 0);
  } finally { await pool.query("ALTER TABLE sourcing_commitments ENABLE TRIGGER sourcing_packet_guard"); }
  const selected = await f.select();
  await db.transaction(async tx => {
    const q = (await tx.select().from(quotes).where(eq(quotes.id, f.q.id)))[0];
    assert.equal(await sourcingIssue(tx, q, selected, true), null, "nonempty retained proposal inspection must work read-only");
  }, { accessMode: "read only" });
  const execute = db.execute;
  try {
    (db as any).execute = async () => { throw Object.assign(new Error("Synthetic database outage"), { code: "08006" }); };
    await assert.rejects(sourcingSummary(f.q.id), /Synthetic database outage/);
  } finally { (db as any).execute = execute; }
  const { configurePartnerParticipation } = await import("./services/partnerParticipation");
  await configurePartnerParticipation(f.partner.id, f.admin.id, {
    enabled: false, directAllocation: true, bidding: false, isInternal: false, version: 1,
  });
  await assert.rejects(respondDirect(f.q.id, f.response(selected, { response: "declined" }),
    f.owner.id, f.partner.id, f.members[0].id), /not reviewed/);
  assert.equal((await sourcingSummary(f.q.id)).issue, "partner_ineligible");
});

test("administratively activated incomplete partner receives and accepts direct work without company document approval", async () => {
  const f = await fixture();
  const [required] = await db.insert(documentTypes).values({ key: `activation-required-${randomUUID()}`,
    nameEs: "Documento de empresa pendiente", nameEn: "Missing company document", isRequired: true, scope: "company" }).returning();
  try {
  await db.update(moverProfiles).set({ onboardingComplete: false, operatingToolsOverride: true }).where(eq(moverProfiles.id, f.partner.id));
  const c = await f.select();
  const work = await moverWork(f.partner.id);
  assert.equal(work.eligibility.directAllocation, true);
  const accepted = await respondDirect(f.q.id, f.response(c), f.owner.id, f.partner.id, f.members[0].id);
  assert.equal(accepted.status, "accepted");
  await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, f.owner.id), eq(userRoles.role, "mover")));
  await assert.rejects(respondDirect(f.q.id, f.response(c), f.owner.id, f.partner.id, f.members[0].id), /authority/);
  assert.equal((await db.select().from(assignmentReservations)).length, 0);
  } finally { await db.delete(documentTypes).where(eq(documentTypes.id, required.id)); }
});

async function liveFields(quoteId: string) {
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId) }))!;
  return { key: randomUUID(), expectedVersion: q.sourcingVersion,
    expectedReviewVersion: q.quoteReviewVersion, expectedCommercialVersion: q.commercialVersion };
}

test("direct capacity is refreshed at proposal, external/internal acceptance and offer authorization without holds", async () => {
  const f = await fixture();
  await db.update(moverProfiles).set({ travelBufferMinutes: null }).where(eq(moverProfiles.id, f.partner.id));
  await assert.rejects(f.select(), /Configure scheduling buffers/);
  assert.equal((await sourcingSummary(f.q.id)).current, null);
  await db.update(moverProfiles).set({ travelBufferMinutes: 0 }).where(eq(moverProfiles.id, f.partner.id));
  const c = await f.select();
  assert.equal(c.packet.capacity.preliminary, true);
  assert.equal(c.packet.capacity.holdsResources, false);
  assert.equal(c.packet.capacity.quoteSuitability.state, "ready");
  assert.equal(c.packet.capacity.supplySummary.resolvedPersonnel, 1);
  assert.deepEqual(c.packet.capacity.vehicles, [], "commercial evidence contains no private resource directory");
  await db.update(partnerCrews).set({ licenseExpiresOn: "2000-01-01" }).where(eq(partnerCrews.id, f.capacityResources[0].driver.id));
  const preliminary = await assessPartnerCapacity({ companyId: f.partner.id, quoteId: f.q.id,
    from: f.body.startsAt, to: f.body.endsAt, method: "directAllocation" });
  assert.equal(preliminary.quoteSuitability.state, "ready", "direct capture never silently turns a habitual person into staffing authority");
  const response = f.response(c);
  await respondDirect(f.q.id, response, f.owner.id, f.partner.id, f.members[0].id);
  assert.equal((await sourcingSummary(f.q.id)).issue, null, "partner-level terms do not confirm or approve any personnel");
  await db.update(partnerCrews).set({ licenseExpiresOn: "2099-12-31" }).where(eq(partnerCrews.id, f.capacityResources[0].driver.id));
  await respondDirect(f.q.id, response, f.owner.id, f.partner.id, f.members[0].id);
  await db.update(partnerVehicles).set({ isActive: false }).where(eq(partnerVehicles.id, f.capacityResources[0].vehicle.id));
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  await assert.rejects(() => requireSourcingForOffer(db, q), /capacity_blocked/);
  assert.equal((await respondDirect(f.q.id, response, f.owner.id, f.partner.id, f.members[0].id)).id, c.id, "exact retry retains its original receipt");
  assert.equal((await db.select().from(assignmentReservations)).length, 0);

  const internal = await fixture(true), ic = await internal.select();
  await db.update(moverProfiles).set({ turnaroundBufferMinutes: null }).where(eq(moverProfiles.id, internal.partner.id));
  await assert.rejects(async () => confirmInternalAllocation(internal.q.id, {
    ...await liveFields(internal.q.id), commitmentId: ic.id, note: "Explicit internal terms cannot bypass missing buffers",
  }, internal.admin.id), /buffers_not_configured/);
  assert.equal((await sourcingSummary(internal.q.id)).current?.status, "pending");
  await cancelDirect(internal.q.id, { ...await liveFields(internal.q.id), commitmentId: ic.id,
    reason: "Resolve failed unaccepted proposal before assessing again" }, internal.admin.id);
  assert.equal((await sourcingSummary(internal.q.id)).current?.status, "cancelled");
});

test("explicit internal administrator confirmation is audited, exact, idempotent and not company impersonation", async () => {
  const f = await fixture(true), c = await f.select();
  const input = { ...await liveFields(f.q.id), commitmentId: c.id, note: "Reviewed exact synthetic internal terms and job" };
  await assert.rejects(() => confirmInternalAllocation(f.q.id, input, f.owner.id), /authority required/);
  const results = await Promise.all([confirmInternalAllocation(f.q.id, input, f.admin.id),
    confirmInternalAllocation(f.q.id, input, f.admin.id)]);
  assert.deepEqual(results[0], results[1]);
  const accepted = results[0];
  assert.equal(accepted.status, "accepted");
  assert.equal(accepted.respondedBy, f.admin.id);
  assert.equal(accepted.membershipId, null);
  assert.equal(accepted.confirmation.actorId, f.admin.id);
  assert.equal(accepted.confirmation.companyId, f.partner.id);
  assert.equal(accepted.confirmation.commitmentId, c.id);
  assert.equal(accepted.confirmation.jobHash, c.jobHash);
  assert.equal(accepted.confirmation.termsHash.length, 64);
  assert.equal(accepted.confirmation.authorityBasis, "platform-quote-administration:module-and-manage-or-wildcard");
  const receipts = await db.select().from(sourcingCommands).where(and(eq(sourcingCommands.quoteId, f.q.id),
    eq(sourcingCommands.kind, "internal_confirm")));
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].companyId, null);
  assert.equal(receipts[0].membershipId, null);
  const summary = await sourcingSummary(f.q.id, f.admin.id);
  assert.equal(summary.canConfirmInternal, true);
  assert.equal(summary.current?.confirmation?.actorId, f.admin.id);
  assert.equal(summary.resourceReadiness, "not_reserved");
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(q.commercialStage, "under_review");
  assert.equal(q.assignedMoverProfileId, null);
  assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, q.id))).length, 0);
  await assert.rejects(() => confirmInternalAllocation(q.id, { ...input, note: "Different reviewed terms" }, f.admin.id), /key already used/);
  await assert.rejects(async () => chooseSourcingRoute(q.id, { ...await liveFields(q.id), route: "bidding", reason: "Cannot replace obligations" }, f.admin.id), /existing partner terms/);
  await db.update(users).set({ isActive: false }).where(eq(users.id, f.admin.id));
  await assert.rejects(() => confirmInternalAllocation(q.id, input, f.admin.id), /authority required/);
});

test("internal designation does not bypass external response, eligibility, stale job, expiry or concurrent selection", async () => {
  const external = await fixture(), ext = await external.select();
  await assert.rejects(async () => confirmInternalAllocation(external.q.id, {
    ...await liveFields(external.q.id), commitmentId: ext.id, note: "No external impersonation allowed",
  }, external.admin.id), /Only a reviewed eligible internal/);
  const f = await fixture(true), c = await f.select();
  const input = { ...await liveFields(f.q.id), commitmentId: c.id, note: "Reviewed internal exact commitment" };
  await db.update(partnerParticipation).set({ enabled: false }).where(eq(partnerParticipation.moverProfileId, f.partner.id));
  await assert.rejects(() => confirmInternalAllocation(f.q.id, input, f.admin.id), /not reviewed and active/);
  await db.update(partnerParticipation).set({ enabled: true }).where(eq(partnerParticipation.moverProfileId, f.partner.id));
  await db.update(inventoryItems).set({ quantity: 99 }).where(eq(inventoryItems.quoteId, f.q.id));
  await assert.rejects(() => confirmInternalAllocation(f.q.id, input, f.admin.id), /job changed/);
  const expired = await fixture(true), expiry = new Date(Date.now() + 1500);
  const ec = await expired.select({ validUntil: expiry });
  await new Promise(resolve => setTimeout(resolve, Math.max(0, +expiry - Date.now()) + 20));
  await assert.rejects(async () => confirmInternalAllocation(expired.q.id, {
    ...await liveFields(expired.q.id), commitmentId: ec.id, note: "Expired terms cannot be confirmed",
  }, expired.admin.id), /expired/);
  const race = await fixture(true), rc = await race.select();
  const fields = await liveFields(race.q.id);
  const outcomes = await Promise.allSettled([
    confirmInternalAllocation(race.q.id, { ...fields, commitmentId: rc.id, note: "Reviewed exact race allocation" }, race.admin.id),
    selectDirect(race.q.id, { ...race.body, ...fields, key: randomUUID() }, race.admin.id),
  ]);
  assert.equal(outcomes.filter(o => o.status === "fulfilled").length, 1);
});

test("route and pending customer price persist without payment; price-only review does not retire partner acceptance", async () => {
  const f = await fixture(true);
  const routeBody = { ...await liveFields(f.q.id), route: "direct", reason: "Reviewed direct route for internal fleet" };
  const route = await chooseSourcingRoute(f.q.id, routeBody, f.admin.id);
  assert.deepEqual(await chooseSourcingRoute(f.q.id, routeBody, f.admin.id), route);
  assert.equal((await sourcingSummary(f.q.id)).route, "direct");
  const c = await f.select(await liveFields(f.q.id));
  const details = { originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "None" };
  const price = { ...f.q.finalReview?.preparationDraft, amount: "1725.00", currency: "MXN", subtotal: "1500.00", baseSubtotal: "1500.00",
    taxes: "200.00", fees: "25.00", terms: "Precio revisado independiente", exclusions: "Ninguna" };
  await saveFinalReview(f.q.id, { expectedReviewVersion: 0, details, contactOutcome: "", validate: [], preparationDraft: price }, f.admin.id);
  let summary = await sourcingSummary(f.q.id);
  assert.equal(summary.current?.status, "pending");
  assert.equal(summary.issue, null);
  assert.deepEqual(summary.customerPrice, { amount: "1725.00", currency: "MXN" });
  await confirmInternalAllocation(f.q.id, { ...await liveFields(f.q.id), commitmentId: c.id,
    note: "Reviewed exact internal allocation after saving customer price" }, f.admin.id);
  await saveFinalReview(f.q.id, { expectedReviewVersion: 1, details, contactOutcome: "", validate: [],
    preparationDraft: { ...price, amount: "1825.00", subtotal: "1600.00", baseSubtotal: "1600.00" } }, f.admin.id);
  summary = await sourcingSummary(f.q.id);
  assert.equal(summary.issue, null);
  assert.equal(summary.current?.status, "accepted");
  assert.equal(summary.customerPrice?.amount, "1825.00");
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal((await requireSourcingForOffer(db, q))?.id, c.id);
  assert.equal(q.priceProposalAmount, null);
  assert.equal((await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, q.id))).length, 0);
  await assert.rejects(() => prepareFinalOffer(q.id, {
    expectedReviewVersion: q.quoteReviewVersion, amount: "999", currency: "MXN", subtotal: "999", taxes: "0", fees: "0",
    terms: price.terms, exclusions: price.exclusions, policyVersion: "approved-commercial-v1",
    agreedServiceStart: f.body.startsAt.toISOString(), serviceTimezone: f.body.timezone,
    paymentInstructions: "Solo prueba", paymentAuthorization: "Synthetic authorization only", deadline: new Date(Date.now() + 86400_000),
  }, f.admin.id), /Save the current final customer price/);
});

test("internal confirmation API requires an actual administrator and exact current pending selection", async () => {
  const f = await fixture(true), c = await f.select();
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-actor") === "admin" ? f.admin.id : req.header("x-actor") === "mover" ? f.owner.id : undefined;
    req.session = {}; next();
  });
  app.use("/api", registerSourcingRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const input = { ...await liveFields(f.q.id), commitmentId: c.id, note: "Reviewed the exact internal allocation and schedule" };
  const request = (actor: string, body: any = input) => fetch(`${origin}/api/admin/quotes/${f.q.id}/sourcing/confirm-internal`, {
    method: "POST", headers: { "content-type": "application/json", "x-actor": actor, origin }, body: JSON.stringify(body),
  });
  try {
    assert.equal((await request("missing")).status, 401);
    assert.equal((await request("mover")).status, 403);
    assert.equal((await request("admin", { ...input, commitmentId: "another-allocation" })).status, 409);
    const result = await request("admin");
    assert.equal(result.status, 200, await result.clone().text());
    const accepted = await result.json();
    assert.equal(accepted.membershipId, null);
    assert.equal(accepted.respondedBy, f.admin.id);
    assert.deepEqual(await (await request("admin")).json(), accepted);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("actual initial UI route payload persists through the API; subsequent choices require a reason", async () => {
  for (const initial of ["direct", "bidding"] as const) {
    const f = await fixture(true);
    await db.insert(sourcingLaunch).values({ id: "bidding", biddingEnabled: true,
      reviewedBy: f.admin.id, evidenceReference: "Synthetic route API approval" }).onConflictDoUpdate({
      target: sourcingLaunch.id, set: { biddingEnabled: true, reviewedBy: f.admin.id, evidenceReference: "Synthetic route API approval" },
    });
    const app = express(); app.use(express.json());
    app.use((req: any, _res, next) => { req.clerkLocalUserId = f.admin.id; req.session = {}; next(); });
    app.use("/api", registerSourcingRouter());
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address(); assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    const request = (body: any) => fetch(`${origin}/api/admin/quotes/${f.q.id}/sourcing/route`, {
      method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body),
    });
    try {
      const input = { ...await liveFields(f.q.id), route: initial, reason: "" };
      const response = await request(input);
      assert.equal(response.status, 200, await response.clone().text());
      const result = await response.json();
      assert.equal((await sourcingSummary(f.q.id)).route, initial);
      assert.deepEqual(await (await request(input)).json(), result, "an initial blank-reason retry remains exact");
      const { reason: _reason, ...omittedReason } = input;
      assert.deepEqual(await (await request(omittedReason)).json(), result, "omitted and empty initial reason normalize identically");
      const next = { ...await liveFields(f.q.id), route: initial === "direct" ? "bidding" : "direct", reason: " " };
      assert.equal((await request(next)).status, 400);
      assert.equal((await sourcingSummary(f.q.id)).route, initial, "rejected empty transition never changes the route");
      assert.equal((await request({ ...next, reason: "Reviewed reason to choose the other commercial route" })).status, 200);
      assert.equal((await sourcingSummary(f.q.id)).route, next.route);
      assert.equal((await db.select().from(sourcingCommitments).where(eq(sourcingCommitments.quoteId, f.q.id))).length, 0);
      assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, f.q.id))).length, 0);
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  }
});

test("competing selections, exact retries, immutable terms and append-only responses", async () => {
  const f = await fixture();
  const results = await Promise.allSettled([f.select(), f.select({ key: randomUUID(), moverProfileId: f.other.id })]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal((await db.select().from(sourcingCommitments).where(and(eq(sourcingCommitments.quoteId, f.q.id), eq(sourcingCommitments.current, true)))).length, 1);
  const c = (results.find(r => r.status === "fulfilled") as PromiseFulfilledResult<any>).value;
  if (c.moverProfileId === f.partner.id) {
    assert.deepEqual(await selectDirect(f.q.id, f.body, f.admin.id), c);
    await assert.rejects(() => selectDirect(f.q.id, { ...f.body, compensation: "999" }, f.admin.id), /key already used/);
  }
  await assert.rejects(() => db.update(sourcingCommitments).set({ terms: "rewritten" }).where(eq(sourcingCommitments.id, c.id)));
  await assert.rejects(() => db.delete(sourcingCommands).where(eq(sourcingCommands.quoteId, f.q.id)));
  await assert.rejects(() => db.update(quotes).set({ sourcingRequired: false }).where(eq(quotes.id, f.q.id)));
});

test("manual is audited versioned intent, independent of optional setup and never sending authority", async () => {
  const f = await fixture();
  const schedule = { moveDate: new Date("2035-02-02T00:00:00Z"), moveAvailabilityStart: "2035-02-01",
    moveAvailabilityEnd: "2035-02-12", preferredMoveDates: ["2035-02-02"], blockedMoveDates: ["2035-02-03"] };
  await db.update(quotes).set(schedule).where(eq(quotes.id, f.q.id));
  await pool.query("ALTER TABLE partner_participation RENAME TO fixture_optional_participation");
  await pool.query("ALTER TABLE sourcing_launch RENAME TO fixture_optional_launch");
  const input = { ...await liveFields(f.q.id), route: "manual", reason: "" };
  try {
    await assert.rejects(() => chooseSourcingRoute(f.q.id, input, f.owner.id), /authority required/);
    const result = await chooseSourcingRoute(f.q.id, input, f.admin.id);
    assert.deepEqual(result, { route: "manual" });
    assert.deepEqual(await chooseSourcingRoute(f.q.id, input, f.admin.id), result);
    await assert.rejects(() => chooseSourcingRoute(f.q.id, { ...input, reason: "Different payload" }, f.admin.id), /key already used/);
    const summary = await sourcingSummary(f.q.id, f.admin.id);
    assert.equal(summary.route, "manual");
    assert.equal(summary.routeChoice.canChange, true);
    assert.equal(summary.routeChoice.blockers.direct, "participation_setup_required");
    assert.equal(summary.routeChoice.blockers.bidding, "participation_setup_required");
    assert.equal(summary.current, null);
    assert.equal(summary.issue, "manual_confirmation_required");
    assert.equal(summary.requestedSchedule.availabilityStart, schedule.moveAvailabilityStart);
    assert.equal(summary.requestedSchedule.availabilityEnd, schedule.moveAvailabilityEnd);
    assert.deepEqual(summary.requestedSchedule.preferredDates, schedule.preferredMoveDates);
    assert.deepEqual(summary.requestedSchedule.blockedDates, schedule.blockedMoveDates);
    assert.equal(summary.requestedSchedule.requestedTime, null);
    assert.equal(summary.requestedSchedule.proposedLocal, null);
    assert.equal(summary.finalAppointment, null);
    const saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
    await assert.rejects(() => requireSourcingForOffer(db, saved), /not a send authorization/);
    for (const [key, value] of Object.entries(schedule)) assert.deepEqual((saved as any)[key], value);
    assert.equal(saved.sourcingRequired, true);
    assert.equal(saved.commercialStage, "under_review");
    assert.equal(saved.commercialSentAt, null);
    for (const table of [sourcingCommitments, operationalServices, dispatchAssignments, quoteOfferRevisions]) {
      assert.equal((await db.select().from(table).where(eq(table.quoteId, f.q.id))).length, 0);
    }
    const { manualSourcingCommands } = await import("@shared/schema");
    const receipts = await db.select().from(manualSourcingCommands).where(eq(manualSourcingCommands.quoteId, f.q.id));
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].actorId, f.admin.id);
    assert.equal(receipts[0].kind, "route");
    const activity = await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, f.q.id));
    const audit = activity.find(row => row.actionType === "quote.manual_sourcing_route");
    assert.equal(audit?.actorId, f.admin.id);
    assert.equal((audit?.metadata as any)?.route, "manual");
    assert.equal((audit?.metadata as any)?.key, input.key);
    await pool.query("ALTER TABLE sourcing_rounds RENAME TO fixture_unreadable_rounds");
    try {
      await assert.rejects(async () => chooseSourcingRoute(f.q.id, {
        ...await liveFields(f.q.id), route: "manual", reason: "Cannot assume no obligations",
      }, f.admin.id), (error: any) => error.status === 503);
    } finally { await pool.query("ALTER TABLE fixture_unreadable_rounds RENAME TO sourcing_rounds"); }
  } finally {
    await pool.query("ALTER TABLE fixture_optional_launch RENAME TO sourcing_launch");
    await pool.query("ALTER TABLE fixture_optional_participation RENAME TO partner_participation");
  }
  await assert.rejects(async () => f.select(await liveFields(f.q.id)), /Choose the direct route/);
  await db.insert(sourcingLaunch).values({ id: "bidding", biddingEnabled: true, reviewedBy: f.admin.id,
    evidenceReference: "Synthetic independent bidding configuration" }).onConflictDoUpdate({ target: sourcingLaunch.id,
    set: { biddingEnabled: true, reviewedBy: f.admin.id, evidenceReference: "Synthetic independent bidding configuration" } });
  const { openRound } = await import("./services/sourcingBidding");
  await assert.rejects(async () => openRound(f.q.id, { ...await liveFields(f.q.id), expectedJobHash: "synthetic",
    partnerIds: [f.partner.id], deadline: new Date(Date.now() + 86400_000), timezone: "America/Mexico_City",
    startsAt: f.body.startsAt, endsAt: f.body.endsAt, serviceTimezone: "America/Mexico_City",
    invitationTerms: "Explicit scope", bidValidUntil: new Date(Date.now() + 86400_000), validityEvidence: "Explicit validity" }, f.admin.id),
  /Choose bidding before opening a round/);
  const fields = await liveFields(f.q.id);
  const changes = await Promise.allSettled([
    chooseSourcingRoute(f.q.id, { ...fields, route: "direct", reason: "Reviewed direct transition" }, f.admin.id),
    chooseSourcingRoute(f.q.id, { ...fields, key: randomUUID(), route: "manual", reason: "Concurrent administrator" }, f.admin.id),
  ]);
  assert.equal(changes.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(changes.filter(result => result.status === "rejected").length, 1);
});

test("manual cannot overwrite pending or accepted terms, retained rounds or sent customer obligations", async () => {
  for (const accepted of [false, true]) {
    const f = await fixture(), c = await f.select();
    if (accepted) await respondDirect(f.q.id, f.response(c), f.owner.id, f.partner.id, f.members[0].id);
    await assert.rejects(async () => chooseSourcingRoute(f.q.id, {
      ...await liveFields(f.q.id), route: "manual", reason: "Do not replace protected terms",
    }, f.admin.id), /existing partner terms/);
    const summary = await sourcingSummary(f.q.id, f.admin.id);
    assert.equal(summary.route, "direct");
    assert.equal(summary.routeChoice.canChange, false);
  }
  const f = await fixture();
  const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: f.q.id, version: 1,
    amount: "1000", currency: "MXN", sentBy: f.admin.id, deadline: new Date(Date.now() + 86400_000),
    snapshot: {}, paymentRequest: {} }).returning();
  await db.insert(quoteFinalOfferStates).values({ quoteId: f.q.id, offerRevisionId: offer.id,
    sendKey: `unresolved-${f.q.id}`, pdfEs: "synthetic", pdfEn: "synthetic", deliveryState: "review" });
  await assert.rejects(async () => chooseSourcingRoute(f.q.id, {
    ...await liveFields(f.q.id), route: "manual", reason: "Cannot replace sent work",
  }, f.admin.id), /unresolved customer delivery/);
  const round = await fixture();
  await db.insert(sourcingRounds).values({ quoteId: round.q.id, status: "closed", reviewVersion: 0,
    jobHash: "retained", packet: {}, deadline: new Date(), timezone: "America/Mexico_City", openedBy: round.admin.id });
  await assert.rejects(async () => chooseSourcingRoute(round.q.id, {
    ...await liveFields(round.q.id), route: "manual", reason: "Retained round is not absence",
  }, round.admin.id), /fallback.*retire invitations/);
});

test("decline, safe cancellation and expired proposal never leave holds; changed job and launch fail closed", async () => {
  const f = await fixture(), c = await f.select();
  await respondDirect(f.q.id, f.response(c, { response: "declined", note: "Unavailable" }), f.owner.id, f.partner.id, f.members[0].id);
  const replacement = await f.select({ key: randomUUID(), expectedVersion: 2 });
  assert.equal((await sourcingSummary(f.q.id)).history.length, 2);
  const cancel = { key: randomUUID(), expectedVersion: 3, expectedReviewVersion: 0, expectedCommercialVersion: f.q.commercialVersion + 3,
    commitmentId: replacement.id, reason: "Replace unaccepted proposal" };
  const cancelled = await cancelDirect(f.q.id, cancel, f.admin.id);
  assert.deepEqual(await cancelDirect(f.q.id, cancel, f.admin.id), cancelled);
  const fresh = await f.select({ key: randomUUID(), expectedVersion: 4, validUntil: new Date(Date.now() + 300) });
  await new Promise(resolve => setTimeout(resolve, 350));
  await assert.rejects(() => respondDirect(f.q.id, f.response(fresh, { expectedVersion: 5 }), f.owner.id, f.partner.id, f.members[0].id), /expired/);
  assert.equal((await sourcingSummary(f.q.id)).issue, "expired");
  assert.equal((await db.select().from(assignmentReservations)).length, 0);
  assert.equal((await sourcingSummary(f.q.id)).holdsEnabled, false);
  await assert.rejects(() => f.select({ key: randomUUID(), expectedVersion: 5 }), /Cancel the unresolved proposal/);
  await cancelDirect(f.q.id, { ...await liveFields(f.q.id), commitmentId: fresh.id, reason: "Resolve expired unaccepted proposal" }, f.admin.id);
  const newer = await f.select({ ...await liveFields(f.q.id) });
  await db.update(inventoryItems).set({ quantity: 2 }).where(eq(inventoryItems.quoteId, f.q.id));
  await assert.rejects(async () => respondDirect(f.q.id, { ...f.response(newer), ...await liveFields(f.q.id) }, f.owner.id, f.partner.id, f.members[0].id), /job changed/);
  await db.update(sourcingLaunch).set({ directEnabled: false }).where(eq(sourcingLaunch.id, "direct"));
  await assert.rejects(async () => f.select(await liveFields(f.q.id)), /disabled/);
});

test("final-offer gate requires selected accepted source; sent finance identity is not erased by supply failure", async (t) => {
  const f = await fixture();
  await assert.rejects(() => requireSourcingForOffer(db, f.q), /missing_selection/);
  // Gate is in the real preparation command, before customer artifacts/providers.
  await assert.rejects(() => prepareFinalOffer(f.q.id, {
    expectedReviewVersion: 0, amount: "1000", currency: "MXN", subtotal: "1000", taxes: "0", fees: "0",
    exclusions: "Synthetic", terms: "Synthetic", policyVersion: "approved-commercial-v1",
    agreedServiceStart: f.body.startsAt.toISOString(), serviceTimezone: f.body.timezone,
    paymentInstructions: "Synthetic", paymentAuthorization: "Synthetic authorization only", deadline: new Date(Date.now() + 86400_000),
  }, f.admin.id), /missing_selection/);
  const c = await f.select({ validUntil: new Date(Date.now() + 3600_000) });
  let q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  await assert.rejects(() => requireSourcingForOffer(db, q), /partner_acceptance_pending/);
  await respondDirect(q.id, f.response(c), f.owner.id, f.partner.id, f.members[0].id);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  await assert.rejects(() => requireSourcingForOffer(db, q, "different-commitment"), /another selection/);
  // Establish exact sent/acknowledged immutable finance fixture. No real send.
  await db.update(quotes).set({ priceProposalVersion: 1, priceProposalAmount: "1000", priceProposalCurrency: "MXN" }).where(eq(quotes.id, q.id));
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const ctx = await finalReviewContext(db, q);
  const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: q.id, version: 1,
    amount: "1000", currency: "MXN", sentBy: f.admin.id, deadline: new Date(Date.now() + 86400_000),
    snapshot: { sourcingCommitmentId: c.id, fingerprints: ctx.fingerprints, paymentPolicy: COMMERCIAL_POLICY,
      agreedServiceStart: f.body.startsAt.toISOString(), serviceTimezone: f.body.timezone,
      quote: { contactEmail: "private-customer@example.test" } },
    paymentRequest: { amount: "1000", currency: "MXN", instructions: "Synthetic only" } }).returning();
  await db.insert(quoteFinalOfferStates).values({ quoteId: q.id, offerRevisionId: offer.id, sendKey: `synthetic-${q.id}`,
    pdfEs: "synthetic", pdfEn: "synthetic", deliveryState: "accepted", acceptedAt: new Date(),
    providerEvidence: { offerRevisionId: offer.id, recipient: "private-customer@example.test" } });
  await db.insert(quoteCustomerDecisions).values(["offer_sent", "accepted"].map(decision => ({
    quoteId: q.id, offerRevisionId: offer.id, decision, actorId: decision === "accepted" ? f.viewer.id : f.admin.id,
  })));
  await db.insert(quoteOfferPaymentWindows).values({ quoteId: q.id, offerRevisionId: offer.id,
    sentAt: new Date(), expiresAt: offer.deadline!, serviceStart: f.body.startsAt, timezone: f.body.timezone, policy: COMMERCIAL_POLICY });
  await db.update(quotes).set({ commercialStage: "sent", workflowStatus: "sent", priceClientResponse: "accepted" }).where(eq(quotes.id, q.id));
  // Partner participation can change after sending, without invalidating verified money.
  await db.update(partnerParticipation).set({ enabled: false }).where(eq(partnerParticipation.moverProfileId, f.partner.id));
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  await assertFinalOfferCurrent(db, q, offer.id);
  const receiptInput = { action: "receipt", key: randomUUID(), offerRevisionId: offer.id,
    amount: "1000", currency: "MXN", reference: randomUUID(), evidenceReference: "Synthetic settlement",
    effectiveAt: new Date().toISOString(), transactionFee: "0", feeEvidence: "Synthetic no fee" };
  const receipt = await financeCommand(q.id, receiptInput, f.admin.id);
  await financeCommand(q.id, { action: "verify", receiptId: receipt.id, reason: "Synthetic verified", evidenceReference: "Synthetic bank evidence" }, f.admin.id);
  await financeCommand(q.id, receiptInput, f.admin.id);
  await financeCommand(q.id, { action: "verify", receiptId: receipt.id, reason: "Synthetic verified", evidenceReference: "Synthetic bank evidence" }, f.admin.id);
  await financeCommand(q.id, { action: "confirm_booking", offerRevisionId: offer.id, reason: "Synthetic explicit confirmation" }, f.admin.id);
  const service = await db.select().from(operationalServices).where(eq(operationalServices.quoteId, q.id));
  assert.equal(service.length, 1); assert.equal(service[0].assignmentId, null);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal(q.commercialStage, "confirmed");
  assert.equal((await sourcingSummary(q.id)).issue, "partner_ineligible");
  await assert.rejects(() => proposeAssignment({ quoteId: q.id, moverProfileId: f.partner.id,
    vehicleIds: ["not-invented"], startsAt: f.body.startsAt, endsAt: f.body.endsAt, actorId: f.admin.id }));
  await db.update(partnerParticipation).set({ enabled: true }).where(eq(partnerParticipation.moverProfileId, f.partner.id));
  const { vehicle, driver } = f.capacityResources[0];
  const allocation = { quoteId: q.id, moverProfileId: f.partner.id, vehicleIds: [vehicle.id],
    startsAt: f.body.startsAt, endsAt: f.body.endsAt, actorId: f.admin.id };
  const assignment = await proposeAssignment(allocation);
  assert.equal(assignment.sourcingCommitmentId, c.id);
  await assert.rejects(() => proposeAssignment(allocation), /active assignment/);
  const accepted = await respondToAssignment({ assignmentId: assignment.id, moverProfileId: f.partner.id,
    response: "accepted", actorId: f.owner.id, companyId: f.partner.id, membershipId: f.members[0].id });
  assert.equal(accepted.status, "accepted");
  await db.insert(personnelOperationalProfiles).values({ crewId: driver.id, companyId: f.partner.id, capabilities: ["driver"] });
  await decideCredential(driver.id, { companyId: f.partner.id, function: "driver", status: "approved", reason: "Synthetic explicit review",
    evidenceReference: "Synthetic reviewed license", expectedVersion: 0, key: randomUUID() }, { userId: f.admin.id });
  const allocationState = (await db.query.serviceAllocations.findFirst({ where: eq(serviceAllocations.assignmentId, assignment.id) }))!;
  await serviceAllocationCommand(assignment.id, { command: "confirm", key: randomUUID(), expectedVersion: allocationState.version,
    reason: "Synthetic explicit roster", roster: [{ crewId: driver.id, vehicleId: vehicle.id, function: "driver" }] },
    { userId: f.admin.id }, true);
  assert.equal((await db.select().from(assignmentVehicles).where(eq(assignmentVehicles.assignmentId, assignment.id))).length, 1);
  const linked = (await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) }))!;
  assert.equal(linked.id, service[0].id); assert.equal(linked.assignmentId, assignment.id);
  const work = await moverWork(f.partner.id);
  assert.equal(work.items.length, 1, "invitation/commitment/assignment do not duplicate the paid service");
  assert.equal(work.items[0].id, linked.id);
  assert.equal(work.items[0].assignmentStatus, "accepted");
  assert.equal(work.items[0].paidBooking, true);
  assert.equal(work.counts.upcoming, 1);
  assert.equal(work.facts.paidBookings, 1);
  assert.equal(work.items[0].href, `/mover/dashboard/jobs/${linked.id}`);
  assert.equal((await sourcingSummary(q.id)).resourceReadiness, "confirmed", "real resolved driver and capacity support promotion");
  // Releasing actual occupation must never be repaired by proposal evidence.
  // A pending promotion still enforces sourcing expiry, unlike secured bookings.
  await db.update(assignmentReservations).set({ status: "tentative" }).where(eq(assignmentReservations.assignmentId, assignment.id));
  await db.update(crewAssignmentReservations).set({ status: "tentative" }).where(eq(crewAssignmentReservations.assignmentId, assignment.id));
  const validityBoundary = new Date(c.validUntil).getTime();
  await t.test("expired proposals still cannot promote tentative paid-service holds", async (clockTest) => {
    clockTest.mock.timers.enable({ apis: ["Date"], now: validityBoundary });
    const outcome = await db.transaction(tx => promotePaidReservations(tx, q, linked, offer));
    assert.equal(outcome.status, "pending_operations");
    assert.ok(outcome.issues.includes("sourcing_requires_operations_review"));
    for (const table of [assignmentReservations, crewAssignmentReservations])
      assert.equal((await db.select().from(table).where(eq(table.assignmentId, assignment.id)))[0].status, "tentative");
  });
  assert.equal((await db.transaction(tx => promotePaidReservations(tx, q, linked, offer))).status, "confirmed");
  await t.test("proposal validity does not revoke an already paid, confirmed booking at or after its boundary", async (clockTest) => {
    clockTest.mock.timers.enable({ apis: ["Date"], now: validityBoundary });
    for (const elapsed of [0, 1, 60_000]) {
      clockTest.mock.timers.setTime(validityBoundary + elapsed);
      await assert.rejects(() => requireSourcingForOffer(db, q), /expired/, "expired terms still cannot authorize new commitments");
      assert.equal((await currentPaidReservation(db, linked)).status, "confirmed");
      const summary = await sourcingSummary(q.id);
      assert.equal(summary.state, "secured");
      assert.equal(summary.resourceReadiness, "confirmed");
      assert.equal(summary.issue, null);
      assert.equal((await db.transaction(tx => promotePaidReservations(tx, q, linked, offer, { validateOnly: true }))).status, "confirmed");
      for (const table of [assignmentReservations, crewAssignmentReservations]) {
        const rows = await db.select().from(table).where(eq(table.assignmentId, assignment.id));
        assert.equal(rows.length, 1);
        assert.equal(rows[0].status, "confirmed");
        assert.equal(rows[0].releasedAt, null);
        assert.equal(rows[0].startsAt.toISOString(), f.body.startsAt.toISOString());
        assert.equal(rows[0].endsAt.toISOString(), f.body.endsAt.toISOString());
      }
    }
  });
  for (const [stage, group] of [["in_progress", "in_progress"], ["closed", "history"]] as const) {
    await db.update(operationalServices).set({ stage }).where(eq(operationalServices.id, linked.id));
    const work = await moverWork(f.partner.id);
    assert.equal(work.items.length, 1);
    assert.equal(work.items[0].group, group);
    assert.equal(work.counts[group], 1);
    assert.equal(work.items[0].serviceId, linked.id);
  }
  await assert.rejects(db.update(operationalServices).set({ stage: "cancelled" }).where(eq(operationalServices.id, linked.id)),
    "a paid booking cannot be silently financially cancelled by a display-stage edit");
});

test("API scopes reads/responses to company, rejects viewer/outsider and revoked membership", async () => {
  const f = await fixture(true), c = await f.select();
  const actors: any = { admin: f.admin.id, owner: f.owner.id, outsider: f.outsider.id, viewer: f.viewer.id };
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.clerkLocalUserId = actors[req.header("x-actor") || ""];
    req.session = { activePartnerCompanyId: req.header("x-company") || f.partner.id }; next(); });
  app.use("/api", registerSourcingRouter());
  app.use("/api", registerPartnerJobsRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const request = (path: string, actor: string, body?: any, company = f.partner.id) =>
    fetch(`http://127.0.0.1:${address.port}/api${path}`, { method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", "x-actor": actor, "x-company": company, origin: `http://127.0.0.1:${address.port}` },
      ...(body ? { body: JSON.stringify(body) } : {}) });
  try {
    assert.equal((await request(`/admin/quotes/${f.q.id}/sourcing`, "owner")).status, 403);
    assert.equal((await request(`/admin/quotes/${f.q.id}/sourcing`, "missing")).status, 401);
    assert.equal((await request(`/admin/quotes/${f.q.id}/sourcing`, "admin")).status, 200);
    for (const action of ["open", "close", "select", "fallback"]) {
      assert.equal((await request(`/admin/quotes/${f.q.id}/sourcing/bidding/${action}`, "owner", {})).status, 403,
        "partner authority cannot open, close, award or switch Commercial sourcing");
      assert.equal((await request(`/admin/quotes/${f.q.id}/sourcing/bidding/${action}`, "outsider", {})).status, 403);
    }
    const other = await (await request("/partner/sourcing/proposals", "outsider", undefined, f.other.id)).json();
    assert.equal(other.proposals.length, 0);
    const ownProposals = await (await request("/partner/sourcing/proposals", "owner")).json();
    const ownCapacity = ownProposals.proposals.find((row: any) => row.id === c.id).capacity;
    assert.equal(ownCapacity.companyId, f.partner.id);
    assert.equal(ownCapacity.window.startsAt, new Date(c.startsAt).toISOString());
    assert.equal(ownCapacity.window.endsAt, new Date(c.endsAt).toISOString());
    assert.equal(ownCapacity.holdsResources, false);
    const ownVehicles = await db.select().from(partnerVehicles).where(eq(partnerVehicles.moverProfileId, f.partner.id));
    assert.deepEqual(ownCapacity.vehicles.map((row: any) => row.id).sort(), ownVehicles.map(row => row.id).sort());
    const work = await (await request("/partner/work", "owner")).json();
    assert.equal(work.companyId, f.partner.id);
    assert.equal(work.counts.direct, 1);
    assert.equal(work.facts.paidBookings, 0);
    assert.equal(JSON.stringify(work).includes("private-customer"), false);
    assert.equal((await request("/partner/work", "outsider", undefined, f.partner.id)).status, 403);
    assert.equal((await request("/partner/work", "missing")).status, 401);
    assert.equal((await request(`/partner/sourcing/proposals/${c.id}/respond`, "outsider",
      f.response(c, { expectedCompanyId: f.other.id }), f.other.id)).status, 404);
    assert.equal((await request(`/partner/sourcing/proposals/${c.id}/respond`, "viewer", f.response(c))).status, 403);
    const result = await request(`/partner/sourcing/proposals/${c.id}/respond`, "owner", f.response(c));
    assert.equal(result.status, 200, await result.clone().text());
    await db.update(partnerCompanyMemberships).set({ status: "revoked" }).where(eq(partnerCompanyMemberships.id, f.members[0].id));
    assert.equal((await request("/partner/sourcing/proposals", "owner")).status, 403);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("unified work retains deactivated and expired obligations with deliberate resolution, not job inflation", async () => {
  const f = await fixture(true), c = await f.select();
  let work = await moverWork(f.partner.id, true);
  assert.deepEqual(work.counts, { bidding: 0, direct: 1, upcoming: 0, in_progress: 0, history: 0 });
  assert.equal(work.items[0].resolution, "respond_proposal");
  assert.equal(work.items[0].selected, true);
  assert.equal(work.items[0].sourcingAccepted, false);
  assert.equal(work.facts.acceptedAssignments, 0);
  assert.equal(work.items[0].href, `/admin/dashboard/quotes/${f.q.id}`);
  await respondDirect(f.q.id, f.response(c), f.owner.id, f.partner.id, f.members[0].id);
  work = await moverWork(f.partner.id);
  assert.equal(work.counts.upcoming, 1);
  assert.equal(work.facts.acceptedCommitments, 1);
  assert.equal(work.facts.paidBookings, 0);
  assert.equal(work.facts.acceptedAssignments, 0);
  await db.update(partnerParticipation).set({ enabled: false }).where(eq(partnerParticipation.moverProfileId, f.partner.id));
  work = await moverWork(f.partner.id, true);
  assert.equal(work.eligibility.directAllocation, false);
  assert.equal(work.counts.upcoming, 1);
  assert.equal(work.impact.length, 1);
  assert.equal(work.impact[0].resolution, "operations_review");
  assert.equal(work.impact[0].issue, "partner_ineligible");
  assert.equal((await db.query.sourcingCommitments.findFirst({ where: eq(sourcingCommitments.id, c.id) }))?.status, "accepted");
  assert.equal((await moverWork(f.other.id)).items.length, 0);
  const pending = await fixture(), proposal = await pending.select();
  await db.update(partnerParticipation).set({ directAllocation: false }).where(eq(partnerParticipation.moverProfileId, pending.partner.id));
  const impact = (await moverWork(pending.partner.id)).impact;
  assert.equal(impact[0].resolution, "commercial_review");
  await assert.rejects(() => respondDirect(pending.q.id, pending.response(proposal), pending.owner.id, pending.partner.id, pending.members[0].id), /not reviewed and active/);
  assert.equal((await db.query.sourcingCommitments.findFirst({ where: eq(sourcingCommitments.id, proposal.id) }))?.status, "pending");
});

test("selection and acceptance recheck participation after waiting for deactivation", async () => {
  for (const response of [false, true]) {
    const f = await fixture(), c = response ? await f.select() : null;
    let ready!: () => void, release!: () => void;
    const locked = new Promise<void>(resolve => { ready = resolve; });
    const unlock = new Promise<void>(resolve => { release = resolve; });
    const blocker = db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"partner-participation:" + f.partner.id}, 0))`);
      ready(); await unlock;
      await tx.update(partnerParticipation).set({ enabled: false }).where(eq(partnerParticipation.moverProfileId, f.partner.id));
    });
    await locked;
    const command = response
      ? respondDirect(f.q.id, f.response(c), f.owner.id, f.partner.id, f.members[0].id)
      : f.select();
    const rejected = assert.rejects(command, /not reviewed and active/);
    release(); await blocker; await rejected;
    const rows = await db.select().from(sourcingCommitments).where(eq(sourcingCommitments.quoteId, f.q.id));
    assert.equal(rows.length, response ? 1 : 0);
    if (response) assert.equal(rows[0].status, "pending");
    assert.equal((await moverWork(f.partner.id)).facts.paidBookings, 0);
  }
});

test("expired scoped document exceptions block new acceptance but retain the proposal and review link", async t => {
  const f = await fixture(), c = await f.select();
  for (const file of ["0069_mover_lifecycle.sql", "0070_mover_document_review.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
  const [type] = await db.insert(documentTypes).values({ key: `sourcing-required-${randomUUID()}`,
    nameEs: "Documento obligatorio", nameEn: "Required company document", isRequired: true,
    scope: "company", requiresExpiry: true }).returning();
  const actor = { userId: f.admin.id, role: "super_admin" };
  await setWaiverPolicy(type.id, actor, { expectedVersion: 0, waivability: "allowed", reason: "Synthetic explicit policy" });
  const expiresAt = new Date(Date.now() + 60_000);
  await scopedDocumentWaiver(f.partner.id, actor, { documentTypeId: type.id, scope: "company", targetId: "company",
    action: "grant", expectedVersion: 0, reason: "Synthetic time-bounded exception", policyVersion: 1,
    effectiveAt: new Date(Date.now() - 1000).toISOString(), expiresAt: expiresAt.toISOString() });
  assert.equal((await moverWork(f.partner.id)).eligibility.directAllocation, true);
  await t.test("the exact expiry boundary is no longer approval", async clock => {
    clock.mock.timers.enable({ apis: ["Date"], now: +expiresAt });
    const work = await moverWork(f.partner.id);
    assert.equal(work.eligibility.directAllocation, false);
    assert.equal(work.impact[0].id, c.id);
    assert.equal(work.impact[0].resolution, "commercial_review");
    await assert.rejects(() => respondDirect(f.q.id, f.response(c), f.owner.id, f.partner.id, f.members[0].id), /documents/);
    assert.equal((await db.query.sourcingCommitments.findFirst({ where: eq(sourcingCommitments.id, c.id) }))?.status, "pending");
  });
});

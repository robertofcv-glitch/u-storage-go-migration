test("active administrative exception can discover an invitation and bid without onboarding or company document approval", async () => {
  const f = await fixture();
  await db.update(moverProfiles).set({ onboardingComplete: false, operatingToolsOverride: true })
    .where(eq(moverProfiles.id, f.partners[0].id));
  const round = await f.open(30000);
  const work = await moverWork(f.partners[0].id);
  assert.equal(work.eligibility.bidding, true);
  const bid = await f.bid(round);
  assert.equal(bid.status, "submitted");
  await db.update(partnerParticipation).set({ bidding: false }).where(eq(partnerParticipation.moverProfileId, f.partners[0].id));
  await assert.rejects(f.bid(round, { expectedBidVersion: 1 }), /not reviewed/);
});
test("catch-up allows a historical service window but requires a current round for new partner bids", async () => {
  const previous = historicalCatchup.enabled;
  historicalCatchup.enabled = true;
  try {
    const f = await fixture();
    const past = new Date(Date.now() - 7 * 86400_000), end = new Date(past.getTime() + 3 * 3600000);
    await assert.rejects(f.open(30000, { deadline: past }), /fecha límite vigente/);
    await directCapacityFixture(f.q.id, f.partners.map(partner => partner.id), f.admin.id, past, end);
    const round = await f.open(30000, { startsAt: past, endsAt: end });
    const bid = await f.bid(round, { startsAt: past, endsAt: end });
    assert.equal(bid.status, "submitted");
    assert.equal(new Date(round.packet.proposedInterval.startsAt).getTime(), past.getTime());
    assert.ok(new Date(round.deadline).getTime() > Date.now());
  } finally { historicalCatchup.enabled = previous; }
});
import assert from "node:assert/strict";
import { directCapacityFixture } from "./testSupport/directCapacityFixture";
import test, { before, after } from "node:test";
import { historicalCatchup } from "@shared/historicalQuotation";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { configurePartnerParticipation, listOperationsPartners, initializeActivationParticipation,
  lockPartnerParticipation } from "./services/partnerParticipation";
import { users, userRoles, adminPermissions, quotes, inventoryItems, moverProfiles, companies,
  partnerCompanyMemberships, partnerParticipation, sourcingLaunch, sourcingRounds, sourcingCommitments,
   quoteBids, quoteInvitations, quoteOfferRevisions, quoteCustomerDecisions, quoteFinalOfferStates, dispatchAssignments, assignmentReservations,
   quoteServices, quoteAddOns, services, addOns } from "@shared/schema";
import { REVIEW_KEYS } from "@shared/finalOffer";
import { estimateInputs } from "@shared/estimateEvidence";
import { finalReviewContext, prepareFinalOffer, sendFinalOffer, assertFinalOfferCurrent, saveFinalReview } from "./services/finalOffers";
import { cityAppointmentFixture, seedCityTimeFixture } from "./testSupport/cityTimeFixture";
import { localInput } from "@shared/cityTime";
import { sourcingSummary, respondDirect, selectDirect as selectDirectCommand, cancelDirect, requireSourcingForOffer, confirmInternalAllocation, chooseSourcingRoute } from "./services/quoteSourcing";
import { selectQuoteVehicles } from "./services/quoteVehicleSelection";
import { confirmSyntheticDriver, installSyntheticAllocationGuards } from "./testSupport/serviceAllocationFixture";
const selectedUnits = new Map<string, string[]>();
const companyUnits = new Map<string, string[]>();
async function selectDirect(quoteId: string, input: any, actorId: string) {
  if (!selectedUnits.has(quoteId) && companyUnits.has(input.moverProfileId)) {
    const vehicleIds = companyUnits.get(input.moverProfileId)!;
    await selectQuoteVehicles(quoteId, { moverProfileId: input.moverProfileId, vehicleIds,
      startsAt: input.startsAt, endsAt: input.endsAt, reason: "Explicit synthetic Operations selection for independent service",
      key: randomUUID(), expectedVersion: 0 }, { userId: actorId, activeRole: "super_admin" });
    selectedUnits.set(quoteId, vehicleIds);
  }
  return selectDirectCommand(quoteId, { ...input, vehicleIds: input.vehicleIds || selectedUnits.get(quoteId) || [] }, actorId);
}
import { openRound, closeRound, selectBid, respondBid, fallbackToDirect, biddingPreview, biddingSummary,
   partnerBidInvitations, sendBidInvitation, biddingLaunchEnabled, parkBidInvitation, invitationMessage } from "./services/sourcingBidding";
import { DefinitiveRejection } from "./services/durableDelivery";
import { storage } from "./storage";
import { setMoverOperatingAccess } from "./services/moverOperatingAccess";
import { readMoverFinance } from "./services/moverFinance";
import { documentTypes } from "@shared/schema";
import { commercialEvidence } from "./services/quoteLifecycle";
import { financeCommand } from "./services/quoteFinance";
import { recordCustomerDecision } from "./services/serviceOperations";
import { moverWork } from "./services/moverWork";
import { partnerResourceCalendar } from "./services/partnerResourceCalendar";
import { proposeAssignment, respondToAssignment } from "./services/dispatchService";
import { operationalServices, quotePaymentReceipts, partnerVehicles, partnerCrews,
  vehicleAvailabilityWindows, crewAvailabilityWindows, crewAssignmentReservations } from "@shared/schema";

before(async () => {
  historicalCatchup.enabled = false; // Keep strict expiry regressions active.
  await seedCityTimeFixture(pool);
  for (const file of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0064_direct_sourcing.sql", "0065_sourcing_bidding.sql", "0029_sent_quote_followup.sql",
    "0059_paid_service_handoff.sql", "0062_service_execution.sql", "0063_commercial_outcomes.sql",
    "0064_unresolved_quote_intake.sql", "0072_review_entry_ownership.sql", "0075_assisted_initial_owner.sql",
    "0076_current_platform_role_authority.sql", "0077_current_platform_role_guards.sql",
    "0069_mover_lifecycle.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
  await installSyntheticAllocationGuards();
});
after(() => pool.end());
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const dbError = (pattern: RegExp) => (e: any) => pattern.test(`${e.message} ${e.cause?.message}`);
async function saveCustomerPrice(f: any, offer: any) {
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details: q.finalReview!.details,
    contactOutcome: q.finalReview!.contactOutcome, validate: [], preparationDraft: {
      ...q.finalReview?.preparationDraft, ...Object.fromEntries(
        ["amount", "currency", "subtotal", "taxes", "fees", "terms", "exclusions"].map(key => [key, offer[key]])),
    } }, f.admin.id);
  const saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  return { ...offer, expectedReviewVersion: saved.quoteReviewVersion };
}
test("unified work separates invitations, bids, selection, acceptance and retained fallback history", async () => {
  const f = await fixture(1), r = await f.open(1600);
  let work = await moverWork(f.partners[0].id);
  assert.equal(work.counts.bidding, 1);
  assert.equal(work.facts.selectedCommitments, 0);
  assert.equal(work.facts.paidBookings, 0);
  const bid = await f.bid(r);
  work = await moverWork(f.partners[0].id);
  assert.equal(work.items.length, 1);
  assert.equal(work.items[0].bidId, bid.id);
  assert.equal(work.items[0].selected, false);
  await f.expire(r);
  work = await moverWork(f.partners[0].id);
  assert.equal(work.counts.bidding, 1, "deadline closure requires Commercial resolution, not completed-job history");
  const c = await selectBid(f.q.id, await f.selectBody(r, bid), f.admin.id);
  work = await moverWork(f.partners[0].id);
  assert.equal(work.items.length, 1);
  assert.equal(work.items[0].kind, "commitment");
  assert.equal(work.items[0].selected, true);
  assert.equal(work.items[0].sourcingAccepted, false);
  assert.equal(work.facts.invitations, 1);
  assert.equal(work.facts.acceptedAssignments, 0);
  await respondDirect(f.q.id, { ...await f.versions(), commitmentId: c.id,
    response: "accepted", expectedCompanyId: f.partners[0].id }, f.owner.id, f.partners[0].id, f.members[0].id);
  work = await moverWork(f.partners[0].id);
  assert.equal(work.counts.upcoming, 1);
  assert.equal(work.facts.acceptedCommitments, 1);
  assert.equal(work.facts.paidBookings, 0);
  const g = await fixture(1), round = await g.open(), submitted = await g.bid(round);
  await fallbackToDirect(g.q.id, { ...await g.versions(), roundId: round.id, reasonType: "other",
    reason: "Reviewed direct allocation fallback" }, g.admin.id);
  const retired = await moverWork(g.partners[0].id);
  assert.equal(retired.counts.history, 1);
  assert.equal(retired.counts.bidding, 0);
  assert.equal(retired.items[0].status, "switched_direct");
  assert.equal(retired.items[0].bidId, submitted.id);
  assert.equal(retired.items[0].resolution, "read_only");
  assert.equal((await moverWork(g.partners[1].id)).items.length, 0);
});

test("direct service commands and replay cannot use historical root flags after role revocation", async () => {
  const f = await fixture(1);
  await db.update(partnerParticipation).set({ directAllocation: true })
    .where(eq(partnerParticipation.moverProfileId, f.partners[0].id));
  const input = { ...await f.versions(), key: randomUUID(), moverProfileId: f.partners[0].id,
    reason: "Explicit synthetic selection", compensation: "700", currency: "MXN",
    terms: "Reviewed synthetic partner terms", startsAt: f.start, endsAt: f.end,
    timezone: "America/Mexico_City", validUntil: f.valid, validityEvidence: "Synthetic validity" };
  const selected = await selectDirect(f.q.id, input, f.admin.id);
  await db.update(userRoles).set({ isActive: false }).where(eq(userRoles.userId, f.admin.id));
  // The fixture's historical isSuperAdmin/canManageQuotes remain true.
  await assert.rejects(selectDirect(f.q.id, input, f.admin.id), /authority/);
  const versions = await f.versions();
  await assert.rejects(chooseSourcingRoute(f.q.id, { ...versions, key: randomUUID(), route: "direct", reason: "No current authority" }, f.admin.id), /authority/);
  await assert.rejects(cancelDirect(f.q.id, { ...versions, key: randomUUID(), commitmentId: selected.id, reason: "No current authority" }, f.admin.id), /authority/);
  await assert.rejects(confirmInternalAllocation(f.q.id, { ...versions, key: randomUUID(), commitmentId: selected.id, note: "No current authority remains" }, f.admin.id), /authority/);
  await assert.rejects(openRound(f.q.id, { ...versions, key: randomUUID(), expectedJobHash: "synthetic",
    partnerIds: [f.partners[0].id], deadline: f.valid, timezone: "America/Mexico_City",
    startsAt: f.start, endsAt: f.end, serviceTimezone: "America/Mexico_City",
    invitationTerms: "Reviewed scope", bidValidUntil: f.valid, validityEvidence: "Reviewed validity" }, f.admin.id), /authority/);
});
async function fixture(count = 2, unfinished = false) {
  const [admin, owner, other, viewer] = await db.insert(users).values(["admin", "owner", "other", "viewer"].map(name =>
    ({ email: `${name}-${randomUUID()}@example.test`, fullName: name }))).returning();
  await db.insert(userRoles).values({ userId: admin.id, role: "super_admin" });
  await db.insert(adminPermissions).values({ userId: admin.id, isSuperAdmin: true, canManageQuotes: true });
  const partners = await db.insert(moverProfiles).values([owner, other].map((u, n) => ({
    userId: u.id, companyName: `Mover ${n}`, businessEmail: u.email,
    onboardingComplete: !(unfinished && n === 0), partnerStatus: unfinished && n === 0 ? "pending" : "active",
  }))).returning();
  await db.insert(companies).values(partners.map(p => ({ id: p.id, name: p.companyName, ownerUserId: p.userId,
    moverProfileId: p.id, classification: "partner" })));
  const members = await db.insert(partnerCompanyMemberships).values([
    ...partners.map(p => ({ companyId: p.id, userId: p.userId, status: "active", role: "owner" })),
    { companyId: partners[0].id, userId: viewer.id, status: "active", role: "viewer" },
  ]).returning();
  // Bidding-only eligibility must work all the way into shared acceptance.
  await db.insert(partnerParticipation).values(partners.filter((_, n) => !unfinished || n !== 0).map(p => ({
    moverProfileId: p.id, enabled: true, bidding: true, directAllocation: false, reviewedBy: admin.id,
  })));
  const start = new Date(Date.now() + 10 * 86400_000); start.setUTCHours(16, 0, 0, 0);
  let [inserted] = await db.insert(quotes).values({
    quoteNumber: `UG-${randomUUID().slice(0, 8)}`,
    userId: viewer.id, workflowMode: "dispatch", commercialStage: "under_review", workflowStatus: "under_review",
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio", serviceMode: "general_point_to_point",
    moveDate: start, contactName: "Customer", contactEmail: "secret-customer@example.test", contactPhone: "5551112222",
    adminNotes: "private personnel / margin notes", estimatedCost: "1000", estimatedCostHigh: "1600", estimatedCurrency: "MXN",
    finalReview: { preparationDraft: cityAppointmentFixture, details: { originAccess: "Floor 0, elevator none, parking loading bay, entry unrestricted",
      destinationAccess: "Floor 0, elevator none, parking loading bay, entry unrestricted",
      agreedHours: "10:00 to 13:00 America/Mexico_City", specialRequirements: "None" }, contactOutcome: "Confirmed by phone" },
  }).returning();
  await db.insert(inventoryItems).values({ quoteId: inserted.id, itemName: "Synthetic sofa", quantity: 1 });
  // The foundation migration initializes new quotes as drafts regardless of
  // insert values. Enter review before using the actual review command.
  [inserted] = await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" })
    .where(eq(quotes.id, inserted.id)).returning();
  const capacityResources = await directCapacityFixture(inserted.id, partners.map(p => p.id), admin.id, start, new Date(+start + 3 * 3600000));
  inserted = (await db.query.quotes.findFirst({ where: eq(quotes.id, inserted.id) }))!;
  await saveFinalReview(inserted.id, { expectedReviewVersion: inserted.quoteReviewVersion,
    details: inserted.finalReview!.details, contactOutcome: "Confirmed by phone",
    preparationDraft: { ...cityAppointmentFixture, ...inserted.finalReview?.preparationDraft }, validate: ["inventory", "route", "timing", "contact", "scope"] }, admin.id);
  inserted = (await db.query.quotes.findFirst({ where: eq(quotes.id, inserted.id) }))!;
  const c = await finalReviewContext(db, inserted);
  const estimateItems = await db.select().from(inventoryItems).where(eq(inventoryItems.quoteId, inserted.id));
  const finalReview = { ...inserted.finalReview, calculation: { id: randomUUID(), fingerprint: c.pricingScopeFingerprint, at: new Date().toISOString(),
    estimateInputs: estimateInputs(inserted, estimateItems),
    outcome: "succeeded", inventoryFingerprint: c.fingerprints.inventory, result: { low: 1000, high: 1600, currency: "MXN" } },
    checks: Object.fromEntries(REVIEW_KEYS.map(k => [k, { fingerprint: c.fingerprints[k], actorId: admin.id, at: new Date().toISOString() }])) };
  let [q] = await db.update(quotes).set({ finalReview, commercialStage: "under_review", workflowStatus: "under_review" })
    .where(eq(quotes.id, inserted.id)).returning();
  // A synthetic range is not manual approval. Use the current review command,
  // just as Commercial must, rather than manufacturing a legacy pricing check.
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion,
    details: q.finalReview!.details, validate: ["pricing"] }, admin.id);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  for (const method of ["direct", "bidding"]) await db.insert(sourcingLaunch).values({
    id: method, directEnabled: true, biddingEnabled: true, reviewedBy: admin.id, evidenceReference: "Synthetic only",
  }).onConflictDoUpdate({ target: sourcingLaunch.id, set: { directEnabled: true, biddingEnabled: true, reviewedBy: admin.id, evidenceReference: "Synthetic only" } });
  const end = new Date(+start + 3 * 3600_000), valid = new Date(+start + 86400_000);
  partners.forEach((partner, index) => companyUnits.set(partner.id, [capacityResources[index].vehicle.id]));
  selectedUnits.set(q.id, [capacityResources[0].vehicle.id]);
  await selectQuoteVehicles(q.id, { moverProfileId: partners[0].id, vehicleIds: selectedUnits.get(q.id),
    startsAt: start, endsAt: end, reason: "Explicit synthetic Operations unit selection",
    key: randomUUID(), expectedVersion: 0 }, { userId: admin.id, activeRole: "super_admin" });
  const versions = async () => {
    const row = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    return { key: randomUUID(), expectedVersion: row.sourcingVersion, expectedReviewVersion: row.quoteReviewVersion,
      expectedCommercialVersion: row.commercialVersion };
  };
  // Full validation runs browser builds concurrently; leave setup/lock-wait
  // headroom while still exercising the real database deadline via expire().
  const open = async (ms = 5000, extra: any = {}) => openRound(q.id, { ...await versions(),
    expectedJobHash: (await biddingPreview(q.id)).jobHash, partnerIds: partners.slice(0, count).map(p => p.id),
    startsAt: start, endsAt: end, serviceTimezone: "America/Mexico_City",
    invitationTerms: "Explicit reviewed scope; independent bid amount, no reservation",
    bidValidUntil: valid, validityEvidence: "Explicit synthetic round validity",
    deadline: new Date(Date.now() + ms), timezone: "America/Mexico_City", ...extra }, admin.id);
  const bidBody = (r: any, extra: any = {}) => ({
    key: randomUUID(), roundId: r.id, expectedCompanyId: partners[0].id, expectedJobHash: r.jobHash, expectedBidVersion: 0,
    action: "submit", amount: "2100", currency: "MXN", amountBasis: "Independent non-binding proposal, not assumed payout",
    terms: "Complete required scope; no resource reservation", startsAt: start, endsAt: end, timezone: "America/Mexico_City",
    validUntil: valid, validityEvidence: "Explicit validity", requiredServicesAccepted: true, ...extra,
  });
  const bid = (r: any, extra: any = {}, n = 0) => respondBid(q.id, bidBody(r, { expectedCompanyId: partners[n].id, ...extra }),
    partners[n].userId, partners[n].id, members[n].id);
  const selectBody = async (r: any, b: any, extra: any = {}) => ({
    ...await versions(), roundId: r.id, bidId: b.id, expectedBidVersion: b.bidTerms.version,
    compensation: "700", currency: "MXN", terms: "Separate compensation reviewed; partner must accept", reason: "Explicit Commercial choice",
    startsAt: start, endsAt: end, timezone: "America/Mexico_City", validUntil: valid, validityEvidence: "Reviewed submitted validity", ...extra,
  });
  const expire = async (r: any) => delay(Math.max(0, +new Date(r.deadline) - Date.now()) + 20);
  return { admin, owner, other, viewer, partners, members, q, start, end, valid, versions, open, bidBody, bid, selectBody, expire, capacityResources };
}
test("Operations persists all four method choices on one identity and both sourcing commands enforce the same matrix", async () => {
  for (const [enabled, directAllocation, bidding] of [
    [true, true, false], [true, false, true], [true, true, true], [false, true, true],
  ]) {
    const f = await fixture(1), partner = f.partners[0];
    const settings = { enabled, directAllocation, bidding, isInternal: false, version: 1 };
    await configurePartnerParticipation(partner.id, f.admin.id, settings);
    const read = (await listOperationsPartners()).find(p => p.id === partner.id)!;
    assert.equal(read.participation.version, 2);
    assert.equal(read.lastReviewedBy?.id, f.admin.id);
    assert.ok(read.lastReviewedAt);
    assert.equal(read.eligibleDirectAllocation, enabled && directAllocation);
    assert.equal(read.eligibleBidding, enabled && bidding);
    await db.transaction(async tx => {
      await lockPartnerParticipation(tx, partner.id);
      const activation = await initializeActivationParticipation(tx, partner.id, f.admin.id);
      assert.equal(activation.initialized, false, "activation must not overwrite a restriction");
      assert.deepEqual(activation.settings, read.participation);
    });
    await assert.rejects(configurePartnerParticipation(partner.id, f.admin.id, settings), /changed/);
    const direct = { ...await f.versions(), moverProfileId: partner.id, reason: "Reviewed route matrix",
      compensation: "700", currency: "MXN", terms: "Explicit synthetic partner terms", startsAt: f.start,
      endsAt: f.end, timezone: "America/Mexico_City", validUntil: f.valid, validityEvidence: "Reviewed matrix evidence" };
    if (enabled && directAllocation) {
      const selected = await selectDirect(f.q.id, direct, f.admin.id);
      assert.equal(selected.method, "direct");
      await cancelDirect(f.q.id, { ...await f.versions(), commitmentId: selected.id, reason: "Test alternate commercial route" }, f.admin.id);
    } else await assert.rejects(selectDirect(f.q.id, direct, f.admin.id), /not reviewed/);
    await chooseSourcingRoute(f.q.id, { ...await f.versions(), route: "bidding", reason: "Reviewed matrix route switch" }, f.admin.id);
    if (enabled && bidding) {
      const round = await f.open(30000);
      const bid = await f.bid(round);
      assert.equal(bid.status, "submitted");
      const scoped = await partnerBidInvitations(partner.id);
      assert.equal(scoped.invitations.find(i => i.roundId === round.id)?.bid?.id, bid.id);
      assert.equal((await moverWork(partner.id)).facts.paidBookings, 0);
      await configurePartnerParticipation(partner.id, f.admin.id, { ...settings, enabled: false, version: 2 });
      await assert.rejects(f.bid(round, { action: "decline", expectedBidVersion: 1 }), /not reviewed/);
    } else await assert.rejects(f.open(), /not reviewed/);
    assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, f.q.id))).length, 0);
    assert.equal((await db.select().from(dispatchAssignments).where(eq(dispatchAssignments.quoteId, f.q.id))).length, 0);
  }
});
test("reviewed immutable range, independent rollout, no premature customer/payment/assignment side effects", async () => {
  const f = await fixture();
  await db.update(sourcingLaunch).set({ biddingEnabled: false }).where(eq(sourcingLaunch.id, "bidding"));
  assert.equal(await biddingLaunchEnabled(), false);
  await assert.rejects(f.open(), /disabled/);
  await db.update(sourcingLaunch).set({ biddingEnabled: true }).where(eq(sourcingLaunch.id, "bidding"));
  const r = await f.open();
  assert.deepEqual([r.packet.preliminaryRange.low, r.packet.preliminaryRange.high], ["1000.00", "1600.00"]);
  assert.ok(r.packet.preliminaryRange.calculation.fingerprint);
  for (const k of ["contactEmail", "contactPhone", "adminNotes", "priceProposalAmount"]) assert.equal(k in r.packet.quote, false);
  const invites = await db.select().from(quoteInvitations).where(eq(quoteInvitations.roundId, r.id));
  assert.equal(invites.length, 2); assert.ok(invites.every(i => i.quotedAmount === null && i.emailStatus === "suppressed"));
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(q.commercialStage, "under_review"); assert.equal(q.priceProposalAmount, null); assert.equal(q.commercialSentAt, null);
  for (const table of [quoteOfferRevisions, dispatchAssignments, assignmentReservations]) assert.equal((await db.select().from(table)).length, 0);
  await assert.rejects(db.update(sourcingRounds).set({ packet: {} }).where(eq(sourcingRounds.id, r.id)), dbError(/immutable/));
  await assert.rejects(selectDirect(f.q.id, { ...await f.versions(), moverProfileId: f.partners[0].id, reason: "Bypass",
    compensation: "700", currency: "MXN", terms: "Explicit terms", startsAt: f.start, endsAt: f.end,
    timezone: "America/Mexico_City", validUntil: f.valid, validityEvidence: "Explicit" }, f.admin.id), /fallback/);
});
test("invitation freezes explicit interval and policy and refuses unchecked capacity without creating a round", async () => {
  const f = await fixture(1);
  await assert.rejects(f.open(30000, { invitationTerms: undefined }), /invitationTerms/);
  await assert.rejects(f.open(30000, { endsAt: new Date(+f.start + 8 * 86400000) }), /seven days/);
  await db.update(moverProfiles).set({ travelBufferMinutes: null }).where(eq(moverProfiles.id, f.partners[0].id));
  await assert.rejects(f.open(30000), /capacity.*unknown.*buffers_not_configured/i);
  assert.equal((await biddingSummary(f.q.id)).rounds.length, 0);
  await db.update(moverProfiles).set({ travelBufferMinutes: 0 }).where(eq(moverProfiles.id, f.partners[0].id));
  const r = await f.open(30000);
  assert.deepEqual(r.packet.proposedInterval, { startsAt: f.start.toISOString(), endsAt: f.end.toISOString(), timezone: "America/Mexico_City" });
  assert.equal(r.packet.biddingTerms.validUntil, f.valid.toISOString());
  const [i] = await db.select().from(quoteInvitations).where(eq(quoteInvitations.roundId, r.id));
  assert.equal((i.deliveryEvidence as any).capacity.holdsResources, false);
  await assert.rejects(f.bid(r, { endsAt: new Date(+f.end + 60000) }), /reviewed invitation interval/);
  await assert.rejects(f.bid(r, { validUntil: new Date(+f.valid - 60000) }), /required bid validity/);
  const bid = await f.bid(r);
  assert.equal(bid.bidTerms.capacity.quoteSuitability.state, "ready");
  assert.deepEqual(bid.bidTerms.capacity.vehicles, []);
});
test("bidding previews disclose Spanish service and add-on names without catalog prices or altering historical source hashes", async () => {
  const f = await fixture(1);
  const [service] = await db.insert(services).values({ name: "Packing", nameEs: "Empaque",
    description: "Synthetic service", basePrice: "98765" }).returning();
  const [addOn] = await db.insert(addOns).values({ name: "Boxes", nameEs: "Cajas",
    description: "Synthetic extra", price: "87654" }).returning();
  await db.insert(quoteServices).values({ quoteId: f.q.id, serviceId: service.id });
  await db.insert(quoteAddOns).values({ quoteId: f.q.id, addOnId: addOn.id });
  const preview = await biddingPreview(f.q.id);
  assert.equal(preview.packet.services[0].nameEs, "Empaque");
  assert.equal(preview.packet.addOns[0].nameEs, "Cajas");
  const html = invitationMessage({ quoteId: f.q.id, packet: preview.packet, deadline: f.valid, timezone: "America/Mexico_City" });
  assert.match(html, /Empaque/); assert.match(html, /Cajas/);
  assert.doesNotMatch(JSON.stringify(preview.packet), /98765|87654|basePrice/);
  assert.doesNotMatch(html, /Packing|Boxes|secret-customer/);
});
test("bidding rechecks own fit, selection, acceptance and offer capacity without reserving supply", async () => {
  const f = await fixture(1), r = await f.open(1800), bid = await f.bid(r);
  const vehicle = f.capacityResources[0].vehicle;
  await db.update(partnerVehicles).set({ isActive: false }).where(eq(partnerVehicles.id, vehicle.id));
  const own = (await partnerBidInvitations(f.partners[0].id)).invitations[0];
  assert.equal(own.issue, "capacity_blocked");
  assert.ok(own.capacity?.quoteSuitability.reasons.some(reason => reason.code === "vehicle_inactive"));
  assert.deepEqual(own.capacity?.vehicles.map(row => row.id), [vehicle.id], "the invited company can inspect only its own resource evidence");
  assert.ok(own.capacity?.vehicles[0].reasons.some(reason => reason.code === "vehicle_inactive"));
  assert.equal(own.capacity?.holdsResources, false);
  await assert.rejects(f.bid(r, { expectedBidVersion: 1 }), /capacity.*blocked/i);
  await f.expire(r);
  await assert.rejects(selectBid(f.q.id, await f.selectBody(r, bid), f.admin.id), /capacity.*blocked/i);
  await db.update(partnerVehicles).set({ isActive: true }).where(eq(partnerVehicles.id, vehicle.id));
  await assert.rejects(selectBid(f.q.id, await f.selectBody(r, bid, { currency: "USD" }), f.admin.id), /currency/);
  const c = await selectBid(f.q.id, await f.selectBody(r, bid), f.admin.id);
  assert.equal(c.packet.capacity.holdsResources, false);
  await db.update(partnerVehicles).set({ isActive: false }).where(eq(partnerVehicles.id, vehicle.id));
  const response = { ...await f.versions(), commitmentId: c.id, response: "accepted", expectedCompanyId: f.partners[0].id };
  await assert.rejects(respondDirect(f.q.id, response, f.owner.id, f.partners[0].id, f.members[0].id), /capacity.*blocked/i);
  assert.equal((await sourcingSummary(f.q.id)).current!.status, "pending");
  await db.update(partnerVehicles).set({ isActive: true }).where(eq(partnerVehicles.id, vehicle.id));
  await respondDirect(f.q.id, response, f.owner.id, f.partners[0].id, f.members[0].id);
  await db.update(partnerVehicles).set({ isActive: false }).where(eq(partnerVehicles.id, vehicle.id));
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  await assert.rejects(requireSourcingForOffer(db, q), /capacity_blocked/);
  await assert.rejects(fallbackToDirect(q.id, { ...await f.versions(), roundId: r.id,
    reasonType: "other", reason: "Unavailable after acceptance" }, f.admin.id), /Accepted/);
  for (const table of [dispatchAssignments, operationalServices])
    assert.equal((await db.select().from(table).where(eq(table.quoteId, f.q.id))).length, 0);
  for (const table of [assignmentReservations, crewAssignmentReservations])
    assert.equal((await db.select().from(table)).length, 0);
});
test("company invitation read exposes stale work without disclosing other companies or upgrading legacy rounds", async () => {
  const f = await fixture(1), r = await f.open(30000);
  await db.update(inventoryItems).set({ quantity: 7 }).where(eq(inventoryItems.quoteId, f.q.id));
  const own = (await partnerBidInvitations(f.partners[0].id)).invitations[0];
  assert.equal(own.issue, "job_changed");
  assert.equal(own.capacity, null);
  assert.equal((await partnerBidInvitations(f.partners[1].id)).invitations.length, 0);
  await assert.rejects(f.bid(r), /changed/);
  const g = await fixture(1), preview = await biddingPreview(g.q.id);
  const [old] = await db.insert(sourcingRounds).values({ quoteId: g.q.id, reviewVersion: g.q.quoteReviewVersion,
    jobHash: preview.jobHash, packet: preview.packet, deadline: new Date(Date.now() + 30000),
    timezone: "America/Mexico_City", openedBy: g.admin.id }).returning();
  const [i] = await db.insert(quoteInvitations).values({ quoteId: g.q.id, roundId: old.id,
    moverProfileId: g.partners[0].id, invitedBy: g.admin.id, emailStatus: "queued" }).returning();
  assert.equal((await biddingSummary(g.q.id)).rounds[0].issue, "historical_review_required");
  assert.equal((await partnerBidInvitations(g.partners[0].id)).invitations[0].issue, "historical_review_required");
  let calls = 0;
  await assert.rejects(sendBidInvitation(g.q.id, i.id, (async () => { calls++; return { state: "accepted" }; }) as any), /Historical round/);
  assert.equal(calls, 0);
  await fallbackToDirect(g.q.id, { ...await g.versions(), roundId: old.id, reasonType: "other",
    reason: "Review current scope through direct allocation; preserve old packet" }, g.admin.id);
  assert.equal((await biddingSummary(g.q.id)).rounds[0].current, false);
});
test("missing, unreviewed and stale ranges cannot be fabricated from suggestedPrice", async () => {
  for (const changes of [{ estimatedCostHigh: null, suggestedPrice: "1500" }, { finalReview: {} }, { estimatedCostHigh: "2000" }]) {
    const f = await fixture();
    await db.update(quotes).set(changes).where(eq(quotes.id, f.q.id));
    await assert.rejects(f.open(), /incomplete|range/);
  }
  const f = await fixture(), preview = await biddingPreview(f.q.id);
  await db.update(inventoryItems).set({ quantity: 3 }).where(eq(inventoryItems.quoteId, f.q.id));
  await assert.rejects(f.open(1000, { expectedJobHash: preview.jobHash }), /Validate|stale/);
});
test("bidding uses saved job and range evidence without sibling checklist ordering", async () => {
  const f = await fixture();
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  await db.update(quotes).set({ finalReview: { ...q.finalReview, checks: {} } }).where(eq(quotes.id, q.id));
  const preview = await biddingPreview(q.id);
  assert.equal(preview.ready, true, "a complete saved job/range does not require manual section approvals for bidding");
  const r = await f.open();
  assert.ok(r.id);
  await db.update(inventoryItems).set({ quantity: 3 }).where(eq(inventoryItems.quoteId, q.id));
  assert.equal((await biddingPreview(q.id)).ready, false, "stale actual inputs still block bidding");
});

test("deadline is authoritative, all responses never close early, closure is recoverable and idempotent", async () => {
  const f = await fixture(), r = await f.open(), b = await f.bid(r);
  await f.bid(r, {}, 1);
  assert.equal((await biddingSummary(f.q.id)).rounds[0].status, "open");
  await assert.rejects(selectBid(f.q.id, await f.selectBody(r, b), f.admin.id), /deadline/);
  await assert.rejects(closeRound(f.q.id, { ...await f.versions(), roundId: r.id }, f.admin.id), /before/);
  await f.expire(r);
  for (const action of ["submit", "withdraw", "decline"])
    await assert.rejects(f.bid(r, { action, expectedBidVersion: 1 }), /closed|Deadline/);
  const closed = await biddingSummary(f.q.id); assert.equal(closed.rounds[0].status, "closed");
  const command = { ...await f.versions(), roundId: r.id };
  const once = await closeRound(f.q.id, command, f.admin.id);
  assert.deepEqual(await closeRound(f.q.id, command, f.admin.id), once);
});
test("nonresponders, no bids and both recorded direct fallback reasons remain explicit", async () => {
  const f = await fixture(), r = await f.open();
  assert.equal((await biddingSummary(f.q.id)).rounds[0].nonresponders, 2);
  await assert.rejects(fallbackToDirect(f.q.id, { ...await f.versions(), roundId: r.id, reasonType: "no_bids", reason: "No bids" }, f.admin.id), /closed/);
  await f.expire(r);
  assert.equal((await biddingSummary(f.q.id)).rounds[0].state, "needs_action");
  const body = { ...await f.versions(), roundId: r.id, reasonType: "no_bids", reason: "Nobody responded" };
  const switched = await fallbackToDirect(f.q.id, body, f.admin.id);
  assert.deepEqual(await fallbackToDirect(f.q.id, body, f.admin.id), switched);
  assert.equal(switched.current, false);
  await db.update(partnerParticipation).set({ directAllocation: true }).where(eq(partnerParticipation.moverProfileId, f.partners[0].id));
  await db.update(moverProfiles).set({ isInternal: true }).where(eq(moverProfiles.id, f.partners[0].id));
  const internal = await selectDirect(f.q.id, { ...await f.versions(), moverProfileId: f.partners[0].id,
    reason: "No bids; explicitly choose internal fleet", compensation: "650", currency: "MXN", terms: "Reviewed internal terms",
    startsAt: f.start, endsAt: f.end, timezone: "America/Mexico_City", validUntil: f.valid, validityEvidence: "Explicit" }, f.admin.id);
  assert.equal(internal.packet.partner.isInternal, true);
  assert.equal((await sourcingSummary(f.q.id)).current!.id, internal.id);
  await assert.rejects(f.bid(r), /replaced|switched/);
  assert.ok((await db.select().from(quoteInvitations).where(eq(quoteInvitations.roundId, r.id))).every(i => i.status === "withdrawn"));
  const g = await fixture(), s = await g.open(), b = await g.bid(s);
  await fallbackToDirect(g.q.id, { ...await g.versions(), roundId: s.id, reasonType: "other", reason: "Unsuitable resources" }, g.admin.id);
  await assert.rejects(g.bid(s, { expectedBidVersion: 1 }), /replaced|switched/);
  await assert.rejects(selectBid(g.q.id, await g.selectBody(s, b), g.admin.id), /replaced|switched/);
  assert.equal((await db.select().from(quoteBids).where(eq(quoteBids.roundId, s.id))).length, 1);
  assert.ok((await db.select().from(quoteInvitations).where(eq(quoteInvitations.roundId, s.id))).every(i => i.status === "withdrawn"));
  await db.update(partnerParticipation).set({ directAllocation: true }).where(eq(partnerParticipation.moverProfileId, g.partners[0].id));
  const direct = await selectDirect(g.q.id, { ...await g.versions(), moverProfileId: g.partners[0].id, reason: "Recorded fallback",
    compensation: "700", currency: "MXN", terms: "Explicit direct terms", startsAt: g.start, endsAt: g.end, timezone: "America/Mexico_City",
    validUntil: g.valid, validityEvidence: "Explicit" }, g.admin.id);
  assert.equal(direct.method, "direct");
  await respondDirect(g.q.id, { ...await g.versions(), commitmentId: direct.id, response: "accepted", expectedCompanyId: g.partners[0].id },
    g.owner.id, g.partners[0].id, g.members[0].id);
  assert.equal((await requireSourcingForOffer(db, (await db.query.quotes.findFirst({ where: eq(quotes.id, g.q.id) }))!))!.id, direct.id);
});
test("invited-company authority, bid versioning, withdrawal and private data boundaries", async () => {
  const f = await fixture(1), r = await f.open();
  await assert.rejects(f.bid(r, {}, 1), /not found/);
  await assert.rejects(respondBid(f.q.id, f.bidBody(r), f.viewer.id, f.partners[0].id, f.members[2].id), /authority/);
  await assert.rejects(respondBid(f.q.id, f.bidBody(r), f.other.id, f.partners[1].id, f.members[1].id), /Company changed/);
  const body = f.bidBody(r);
  const bid = await respondBid(f.q.id, body, f.owner.id, f.partners[0].id, f.members[0].id);
  assert.deepEqual(await respondBid(f.q.id, body, f.owner.id, f.partners[0].id, f.members[0].id), bid);
  await assert.rejects(f.bid(r), /changed/);
  const own = await partnerBidInvitations(f.partners[0].id), other = await partnerBidInvitations(f.partners[1].id);
  assert.equal(other.invitations.length, 0); assert.equal(own.invitations.length, 1);
  for (const secret of ["secret-customer", "private personnel", f.admin.id, f.other.id, f.partners[1].id])
    assert.equal(JSON.stringify(own).includes(secret), false);
  const withdrawn = await f.bid(r, { action: "withdraw", expectedBidVersion: 1 });
  assert.equal(withdrawn.status, "withdrawn");
  await f.expire(r);
  await assert.rejects(selectBid(f.q.id, await f.selectBody(r, withdrawn), f.admin.id), /invalid|withdrawn/);
});
test("explicit winner, separate financial values, bidding-only partner acceptance and stale-source final-offer gate", async () => {
  const f = await fixture(), r = await f.open(), bid = await f.bid(r);
  await f.expire(r);
  const select = await f.selectBody(r, bid);
  const c = await selectBid(f.q.id, select, f.admin.id);
  assert.deepEqual(await selectBid(f.q.id, select, f.admin.id), c);
  assert.equal(c.status, "pending"); assert.equal(c.method, "bidding");
  assert.equal(c.packet.preliminaryRange.low, "1000.00"); assert.equal(c.packet.bid.amount, "2100.00"); assert.equal(c.compensation, "700");
  let q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  await assert.rejects(requireSourcingForOffer(db, q), /acceptance_pending/);
  await respondDirect(q.id, { ...await f.versions(), commitmentId: c.id, response: "accepted", expectedCompanyId: f.partners[0].id },
    f.owner.id, f.partners[0].id, f.members[0].id);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal((await requireSourcingForOffer(db, q))!.id, c.id);
  assert.equal(q.priceProposalAmount, null); assert.equal(q.commercialStage, "under_review"); assert.equal(q.assignedMoverProfileId, null);
  await assert.rejects(fallbackToDirect(q.id, { ...await f.versions(), roundId: r.id, reasonType: "other", reason: "Replace" }, f.admin.id), /Accepted/);
  await db.update(inventoryItems).set({ quantity: 2 }).where(eq(inventoryItems.quoteId, q.id));
  await assert.rejects(requireSourcingForOffer(db, q), /job_changed/);
});
test("expired, stale-revision, disabled-partner and mismatched-window bids cannot win", async () => {
  const f = await fixture(), r = await f.open(), bid = await f.bid(r);
  await f.expire(r);
  await assert.rejects(selectBid(f.q.id, await f.selectBody(r, bid, { expectedBidVersion: 999 }), f.admin.id), /stale/);
  await assert.rejects(selectBid(f.q.id, await f.selectBody(r, bid, { endsAt: new Date(+f.end + 1000) }), f.admin.id), /window/);
  await db.update(partnerParticipation).set({ bidding: false }).where(eq(partnerParticipation.moverProfileId, f.partners[0].id));
  await assert.rejects(selectBid(f.q.id, await f.selectBody(r, bid), f.admin.id), /reviewed and active/);
  await db.update(quotes).set({ estimatedCostHigh: "1700" }).where(eq(quotes.id, f.q.id));
  await assert.rejects(selectBid(f.q.id, await f.selectBody(r, bid), f.admin.id), /changed/);
});
test("winner/fallback and bid/fallback races cannot produce two current results", async () => {
  const f = await fixture(), r = await f.open(), b = await f.bid(r);
  await f.expire(r);
  const v = await f.versions();
  const results = await Promise.allSettled([
    selectBid(f.q.id, { ...await f.selectBody(r, b), ...v }, f.admin.id),
    fallbackToDirect(f.q.id, { ...v, key: randomUUID(), roundId: r.id, reasonType: "other", reason: "Direct fallback race" }, f.admin.id),
  ]);
  assert.equal(results.filter(x => x.status === "fulfilled").length, 1);
  assert.ok((await db.select().from(sourcingCommitments).where(and(eq(sourcingCommitments.quoteId, f.q.id), eq(sourcingCommitments.current, true)))).length <= 1);
  const g = await fixture(), s = await g.open();
  await Promise.allSettled([g.bid(s), fallbackToDirect(g.q.id, { ...await g.versions(), roundId: s.id, reasonType: "other", reason: "Race" }, g.admin.id)]);
  const live = (await biddingSummary(g.q.id)).rounds[0];
  if (!live.current) await assert.rejects(g.bid(s), /switched|replaced/);
});
test("legacy adapters and database writes cannot bypass round deadline or winner selection", async () => {
  const f = await fixture(), r = await f.open(), b = await f.bid(r);
  await assert.rejects(storage.createQuoteBid({ quoteId: f.q.id, invitationId: b.invitationId, moverProfileId: f.partners[0].id, amount: "1" }), /read-only/);
  await assert.rejects(storage.updateQuoteBid(b.id, { amount: "1" }), /read-only/);
  await assert.rejects(storage.acceptBid(b.id, f.q.id), /read-only/);
  await assert.rejects(db.update(quoteBids).set({ amount: "1" }).where(eq(quoteBids.id, b.id)), dbError(/authorized/));
  await f.expire(r);
  await assert.rejects(db.transaction(async tx => {
    await tx.execute(sql`select set_config('app.quote_reason','sourcing.bid_response',true)`);
    await tx.update(quoteBids).set({ amount: "1" }).where(eq(quoteBids.id, b.id));
  }), dbError(/deadline/));
});
test("frozen legacy bidding invitations cannot be rewritten or dispatched by the Spanish composer", async () => {
  const f = await fixture(1), round = await f.open(20000);
  const [invitation] = await db.select().from(quoteInvitations).where(eq(quoteInvitations.roundId, round.id));
  const evidence = { ...(invitation.deliveryEvidence as any), language: "en", communicationVersion: 1,
    subject: "Historical invitation", body: "<p>Frozen English body</p>" };
  await db.update(quoteInvitations).set({ emailStatus: "queued", deliveryEvidence: evidence }).where(eq(quoteInvitations.id, invitation.id));
  let calls = 0;
  await assert.rejects(sendBidInvitation(f.q.id, invitation.id, (async () => {
    calls++; return { state: "accepted", id: "unexpected" };
  }) as any), /nueva invitación autorizada en español/);
  assert.equal(calls, 0);
  const [saved] = await db.select().from(quoteInvitations).where(eq(quoteInvitations.id, invitation.id));
  assert.deepEqual(saved.deliveryEvidence, evidence);
  assert.equal(saved.emailStatus, "queued");
});
test("guarded invitation states: suppressed never replay; definitive failure, ambiguity and acceptance stay truthful", async () => {
  const f = await fixture(), r = await f.open(20000);
  const [i] = await db.select().from(quoteInvitations).where(eq(quoteInvitations.roundId, r.id));
  let calls = 0;
  const accepted: any = async (_to: string, subject: string, html: string) => {
    calls++;
    assert.match(subject, /Invitación a licitar/);
    assert.doesNotMatch(subject + html, /Bid invitation|Preliminary reference|Required services|Review the exact job|Inventory:/);
    assert.match(html, /alt="U-Storage Go"/);
    return { state: "accepted", id: "synthetic-message" };
  };
  await assert.rejects(sendBidInvitation(f.q.id, i.id, accepted), /suppressed/); assert.equal(calls, 0);
  await db.update(quoteInvitations).set({ emailStatus: "queued" }).where(eq(quoteInvitations.id, i.id));
  const failed: any = async () => { calls++; throw new DefinitiveRejection("Synthetic rejection"); };
  assert.equal((await sendBidInvitation(f.q.id, i.id, failed)).state, "failed");
  assert.equal((await sendBidInvitation(f.q.id, i.id, accepted)).state, "accepted");
  await assert.rejects(sendBidInvitation(f.q.id, i.id, accepted), /accepted/); assert.equal(calls, 2);
  const [, j] = await db.select().from(quoteInvitations).where(eq(quoteInvitations.roundId, r.id));
  await db.update(quoteInvitations).set({ emailStatus: "queued" }).where(eq(quoteInvitations.id, j.id));
  const ambiguous: any = async () => { throw new Error("Synthetic timeout"); };
  assert.equal((await sendBidInvitation(f.q.id, j.id, ambiguous)).state, "review");
  await assert.rejects(sendBidInvitation(f.q.id, j.id, accepted), /unresolved/);
  await db.update(quoteInvitations).set({ emailStatus: "sending" }).where(eq(quoteInvitations.id, j.id));
  assert.equal((await parkBidInvitation(f.q.id, j.id, f.admin.id)).state, "review");
  await assert.rejects(sendBidInvitation(f.q.id, j.id, accepted), /unresolved/);
  assert.equal(calls, 2);
});

test("a bid waiting on an eligibility lock cannot cross the deadline; expired bid cannot win", async () => {
  const f = await fixture(), r = await f.open();
  let release!: () => void, ready!: () => void;
  const acquired = new Promise<void>(resolve => { ready = resolve; });
  const held = db.transaction(async tx => {
    await lockPartnerParticipation(tx, f.partners[0].id); ready();
    await new Promise<void>(resolve => { release = resolve; });
  });
  await acquired;
  const waiting = f.bid(r);
  // Attach rejection before releasing to avoid an unhandled promise during test cleanup.
  const rejection = assert.rejects(waiting, /deadline|Deadline|closed/);
  await f.expire(r); release(); await held; await rejection;
  assert.equal((await db.select().from(quoteBids).where(eq(quoteBids.roundId, r.id))).length, 0);
  const g = await fixture(), expiry = new Date(Date.now() + 4000), s = await g.open(2500, { bidValidUntil: expiry });
  const b = await g.bid(s, { validUntil: expiry });
  await delay(Math.max(0, +expiry - Date.now()) + 20);
  await assert.rejects(selectBid(g.q.id, await g.selectBody(s, b), g.admin.id), /expired/);
});

test("winner selection, offer preparation, payment-link readiness and exact-revision sending are separate", async () => {
  const f = await fixture(), r = await f.open(), b = await f.bid(r);
  const offerInput = {
    ...cityAppointmentFixture, expectedReviewVersion: f.q.quoteReviewVersion, amount: "1160", subtotal: "1000", taxes: "160", fees: "0", currency: "MXN",
    pricingAgreement: { baseAmount: "1000", maneuverAdjustment: "0", reason: "Synthetic exact customer agreement" },
    terms: "Explicit reviewed customer terms, full payment and acknowledgment", exclusions: "No crane", policyVersion: "approved-commercial-v1",
    agreedServiceStart: f.start.toISOString(), agreedServiceLocal: localInput(f.start, "America/Mexico_City"),
    serviceTimezone: "America/Mexico_City",
    paymentInstructions: "Use the verified exact-revision link", paymentAuthorization: "Authorized exact request by Finance",
    deadline: new Date(Date.now() + 86400_000),
  };
  await assert.rejects(prepareFinalOffer(f.q.id, offerInput, f.admin.id), /missing_selection/);
  await f.expire(r);
  const c = await selectBid(f.q.id, await f.selectBody(r, b), f.admin.id);
  await assert.rejects(prepareFinalOffer(f.q.id, offerInput, f.admin.id), /acceptance_pending/);
  await respondDirect(f.q.id, { ...await f.versions(), commitmentId: c.id, response: "accepted", expectedCompanyId: f.partners[0].id },
    f.owner.id, f.partners[0].id, f.members[0].id);
  Object.assign(offerInput, await saveCustomerPrice(f, offerInput));
  const linkless = await prepareFinalOffer(f.q.id, offerInput, f.admin.id);
  let calls = 0;
  const transport: any = async () => { calls++; return { id: "synthetic-customer-message", state: "accepted" }; };
  // Collection setup is independent of quotation sending. Keep this draft
  // unsent for the price-drift checks below; do not restore the retired
  // mandatory-payment-link policy.
  await assertFinalOfferCurrent(db, (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!, linkless.id);
  assert.equal(calls, 0);
  const changedPrice = await saveCustomerPrice(f, { ...offerInput, amount: "1260", subtotal: "1100" });
  const changedQuote = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal((await requireSourcingForOffer(db, changedQuote))?.id, c.id, "price edits retain the same accepted partner commitment");
  await assert.rejects(assertFinalOfferCurrent(db, changedQuote, linkless.id), /Save the current final customer price/);
  await assert.rejects(prepareFinalOffer(f.q.id, { ...offerInput, expectedReviewVersion: changedPrice.expectedReviewVersion }, f.admin.id),
    /Save the current final customer price/);
  assert.equal((await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, linkless.id) }))!.amount, "1160.00");
  Object.assign(offerInput, await saveCustomerPrice(f, offerInput));
  const o = await prepareFinalOffer(f.q.id, { ...offerInput, hostedUrl: "https://payments.example.com/synthetic-only",
    linkVerification: "Synthetic recipient amount currency and expiry reviewed" }, f.admin.id);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!.commercialStage, "under_review");
  // Only the injected transport is usable. This toggles the dynamic artifact gate,
  // not the module-level migration/outbound guards; no provider receives a call.
  const migration = process.env.MIGRATION_MODE;
  process.env.MIGRATION_MODE = "false";
  try {
    const race = await Promise.allSettled([
      sendFinalOffer(f.q.id, o.id, f.admin.id, "es", transport),
      fallbackToDirect(f.q.id, { ...await f.versions(), roundId: r.id, reasonType: "other", reason: "Switch racing customer send" }, f.admin.id),
    ]);
    assert.equal(race[0].status, "fulfilled");
    assert.equal(race[1].status, "rejected", "accepted/sending customer obligations cannot be replaced by a competing fallback");
    assert.equal((await sourcingSummary(f.q.id)).current!.id, c.id);
    assert.equal(calls, 1);
    assert.equal((await sendFinalOffer(f.q.id, o.id, f.admin.id, "es", transport)).state, "accepted");
    assert.equal(calls, 1);
    const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
    assert.equal(q.commercialStage, "sent"); assert.equal(q.commercialConfirmedAt, null);
    assert.equal(q.priceProposalAmount, "1160.00"); assert.equal(c.compensation, "700");
    await assert.rejects(fallbackToDirect(q.id, { ...await f.versions(), roundId: r.id, reasonType: "other", reason: "Attempt silent replacement" }, f.admin.id), /sent|Sent/);
  } finally { process.env.MIGRATION_MODE = migration; }
  const g = await fixture(), s = await g.open(), bid = await g.bid(s);
  await g.expire(s);
  const chosen = await selectBid(g.q.id, await g.selectBody(s, bid), g.admin.id);
  await respondDirect(g.q.id, { ...await g.versions(), commitmentId: chosen.id, response: "accepted", expectedCompanyId: g.partners[0].id },
    g.owner.id, g.partners[0].id, g.members[0].id);
  const prepared = await prepareFinalOffer(g.q.id, await saveCustomerPrice(g, { ...offerInput, agreedServiceStart: g.start.toISOString() }), g.admin.id);
  await db.update(inventoryItems).set({ quantity: 2 }).where(eq(inventoryItems.quoteId, g.q.id));
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, g.q.id) }))!;
  await assert.rejects(assertFinalOfferCurrent(db, q, prepared.id), /job_changed/);
  await assert.rejects(sendFinalOffer(q.id, prepared.id, g.admin.id, "en", transport), /job_changed/);
  assert.equal(calls, 1);
});

test("historical send decisions without modern delivery state prohibit fallback, direct replacement and new bidding", async () => {
  for (const decision of ["offer_sent", "offer_resent"]) {
    const f = await fixture(), r = await f.open(), bid = await f.bid(r);
    await f.expire(r);
    const selected = await selectBid(f.q.id, await f.selectBody(r, bid), f.admin.id);
    const [legacy] = await db.insert(quoteOfferRevisions).values({
      quoteId: f.q.id, version: 1, amount: "3200", currency: "MXN", sentBy: f.admin.id,
    }).returning();
    await db.insert(quoteCustomerDecisions).values({ quoteId: f.q.id, offerRevisionId: legacy.id, decision, actorId: f.admin.id });
    const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
    assert.equal(q.commercialStage, "under_review");
    assert.equal((await commercialEvidence(db, q)).hasSentCommitment, true);
    assert.equal((await commercialEvidence(db, q)).currentSend, false, "a noncurrent legacy send still protects the customer");
    assert.equal((await db.select().from(quoteFinalOfferStates).where(eq(quoteFinalOfferStates.quoteId, q.id))).length, 0);
    await assert.rejects(fallbackToDirect(q.id, { ...await f.versions(), roundId: r.id, reasonType: "other", reason: "Silent replacement attempt" },
      f.admin.id), /Sent or paid obligations/);
    const direct = { ...await f.versions(), moverProfileId: f.partners[0].id, reason: "Silent direct replacement", compensation: "700",
      currency: "MXN", terms: "Explicit reviewed terms", startsAt: f.start, endsAt: f.end,
      timezone: "America/Mexico_City", validUntil: f.valid, validityEvidence: "Explicit validity" };
    await assert.rejects(selectDirect(q.id, direct, f.admin.id), /Sent or paid obligations/);
    await assert.rejects(cancelDirect(q.id, { ...await f.versions(), commitmentId: selected.id, reason: "Silent cancellation" }, f.admin.id),
      /Sent or paid obligations/);
    await assert.rejects(f.open(), /Sent or paid obligations/);
    const current = await sourcingSummary(q.id);
    assert.equal(current.current!.id, selected.id); assert.equal(current.current!.current, true); assert.equal(current.version, q.sourcingVersion);
    const [savedRound] = await db.select().from(sourcingRounds).where(eq(sourcingRounds.id, r.id));
    assert.equal(savedRound.current, true); assert.equal(savedRound.selectedBidId, bid.id);
    assert.ok((await db.select().from(quoteInvitations).where(eq(quoteInvitations.roundId, r.id))).every(i => i.status !== "withdrawn"));

    // No active round is necessary for the guard: ordinary direct selection and
    // a first new round are also blocked by the historical commitment alone.
    const g = await fixture();
    const [old] = await db.insert(quoteOfferRevisions).values({ quoteId: g.q.id, version: 1, amount: "3200", currency: "MXN", sentBy: g.admin.id }).returning();
    await db.insert(quoteCustomerDecisions).values({ quoteId: g.q.id, offerRevisionId: old.id, decision, actorId: g.admin.id });
    await assert.rejects(selectDirect(g.q.id, { ...direct, ...await g.versions(), moverProfileId: g.partners[0].id }, g.admin.id),
      /Sent or paid obligations/);
    await assert.rejects(g.open(), /Sent or paid obligations/);
    assert.equal((await sourcingSummary(g.q.id)).current, null);
  }
});

async function activateUnfinishedFixture(f: Awaited<ReturnType<typeof fixture>>) {
  const target = f.partners[0];
  // Existing identity, not self-service provisioning or a pre-set capability.
  const [pending] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, target.id));
  assert.equal(pending.partnerStatus, "pending");
  assert.equal(pending.onboardingComplete, false);
  await setMoverOperatingAccess(target.id, { userId: f.admin.id, role: "super_admin" }, {
    action: "activate", bypassRequirements: true, expectedVersion: 0,
    expectedUpdatedAt: pending.updatedAt.toISOString(), reason: "Synthetic connected journey activation",
  });
  const [stored] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, target.id));
  assert.equal(stored.onboardingComplete, false);
  assert.equal(stored.userId, f.owner.id);
  assert.equal(stored.operatingToolsOverride, true);
  const directory = (await listOperationsPartners()).find(row => row.id === target.id)!;
  const partner = await moverWork(target.id);
  assert.equal(directory.lifecycle, "active");
  assert.equal(directory.eligibleDirectAllocation, true);
  assert.equal(directory.eligibleBidding, true);
  assert.equal(partner.eligibility.directAllocation, directory.eligibleDirectAllocation);
  assert.equal(partner.eligibility.bidding, directory.eligibleBidding);
  return stored;
}

test("cross-portal direct, winning-bid and zero-bid fallback paid fulfillment retain one service and staffed assignment", async () => {
  const [missing] = await db.insert(documentTypes).values({ key: `paid-activation-${randomUUID()}`,
    nameEs: "Documento de empresa faltante", nameEn: "Missing company document", scope: "company", isRequired: true }).returning();
  try {
  for (const method of ["internal_direct", "external_direct", "bidding", "zero_bid_fallback"]) {
    const internal = method === "internal_direct";
    const f = await fixture(1, true);
    const partner = f.partners[0];
    await activateUnfinishedFixture(f);
    await db.update(moverProfiles).set({ isInternal: internal }).where(eq(moverProfiles.id, partner.id));
    await db.update(partnerParticipation).set({ directAllocation: true }).where(eq(partnerParticipation.moverProfileId, partner.id));
    await db.update(sourcingLaunch).set({ biddingEnabled: method === "bidding" || method === "zero_bid_fallback" }).where(eq(sourcingLaunch.id, "bidding"));
    await db.insert(userRoles).values({ userId: f.viewer.id, role: "client" });
    const selection = { ...await f.versions(), moverProfileId: partner.id, reason: "Synthetic direct-first launch",
      compensation: "700", currency: "MXN", terms: "Explicit reviewed partner terms, not payout authorization",
      startsAt: f.start, endsAt: f.end, timezone: "America/Mexico_City", validUntil: f.valid,
      validityEvidence: "Synthetic explicitly agreed validity" };
    let chosen;
    if (method === "bidding") {
      const round = await f.open(1800), bid = await f.bid(round);
      await f.expire(round);
      const body = await f.selectBody(round, bid);
      chosen = await Promise.all([selectBid(f.q.id, body, f.admin.id), selectBid(f.q.id, body, f.admin.id)]);
    } else {
      if (method === "zero_bid_fallback") {
        const round = await f.open(1800);
        await f.expire(round);
        await fallbackToDirect(f.q.id, { ...await f.versions(), roundId: round.id, reasonType: "no_bids",
          reason: "No bids received; explicitly review direct fulfillment" }, f.admin.id);
        Object.assign(selection, await f.versions());
      }
      chosen = await Promise.all([selectDirect(f.q.id, selection, f.admin.id), selectDirect(f.q.id, selection, f.admin.id)]);
    }
    assert.equal(chosen[0].id, chosen[1].id);
    const c = chosen[0];
    assert.equal(c.packet.partner.isInternal, internal);
    const acceptance = { ...await f.versions(), commitmentId: c.id, response: "accepted", expectedCompanyId: partner.id };
    if (internal) {
      const confirmation = { ...await f.versions(), commitmentId: c.id, note: "Administrator reviewed the exact internal job, terms and compensation" };
      const confirmed = await Promise.all([1, 2].map(() => confirmInternalAllocation(f.q.id, confirmation, f.admin.id)));
      assert.equal(confirmed[0].respondedBy, f.admin.id);
      assert.equal(confirmed[0].membershipId, null);
      assert.equal(confirmed[0].id, confirmed[1].id);
    } else {
      await Promise.all([1, 2].map(() => respondDirect(f.q.id, acceptance, f.owner.id, partner.id, f.members[0].id)));
    }
    assert.equal((await sourcingSummary(f.q.id)).resourceReadiness, "not_reserved");
    assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, f.q.id))).length, 0);

    const offer = await prepareFinalOffer(f.q.id, await saveCustomerPrice(f, {
      ...cityAppointmentFixture, expectedReviewVersion: f.q.quoteReviewVersion, amount: "1160", subtotal: "1000", taxes: "160", fees: "0", currency: "MXN",
      pricingAgreement: { baseAmount: "1000", maneuverAdjustment: "0", reason: "Synthetic exact customer agreement" },
      terms: "Reviewed full-payment customer terms", exclusions: "No crane", policyVersion: "approved-commercial-v1",
      agreedServiceStart: f.start.toISOString(), agreedServiceLocal: localInput(f.start, "America/Mexico_City"),
      serviceTimezone: "America/Mexico_City",
      paymentInstructions: "Synthetic authorized transfer instructions", paymentAuthorization: "Synthetic fixture only",
      ...(method === "bidding" ? { hostedUrl: "https://payments.example.com/bidding-synthetic-only",
        linkVerification: "Synthetic exact recipient amount currency and expiry reviewed" } : {}),
      deadline: new Date(Date.now() + 86400_000),
    }), f.admin.id);
    assert.equal(offer.snapshot!.sourcingCommitmentId, c.id);
    assert.equal(offer.snapshot!.appointmentContext!.pickup.cityId, cityAppointmentFixture.originCityId);
    assert.equal(offer.snapshot!.appointmentContext!.pickup.local, localInput(f.start, "America/Mexico_City"));
    assert.equal(offer.snapshot!.appointmentContext!.destination.timezone, "America/Cancun");
    assert.equal(offer.snapshot!.appointmentContext!.deliveryAppointment, null);
    assert.equal(offer.amount, "1160.00");
    assert.equal((offer.snapshot as any).compensation, undefined);
    let calls = 0;
    const prior = process.env.MIGRATION_MODE;
    try {
      // Only this injected transport can send; the preload still denies external traffic.
      process.env.MIGRATION_MODE = "false";
      const sends = await Promise.allSettled([1, 2].map(() => sendFinalOffer(f.q.id, offer.id, f.admin.id, internal ? "es" : "en",
        (async () => { calls++; return { state: "accepted", id: `synthetic-${offer.id}` }; }) as any)));
      assert.ok(sends.some(s => s.status === "fulfilled"), "a concurrent duplicate may see the durable in-flight intent");
      await sendFinalOffer(f.q.id, offer.id, f.admin.id, internal ? "es" : "en",
        (async () => { calls++; throw new Error("An accepted intent must not send again"); }) as any);
    } finally { process.env.MIGRATION_MODE = prior; }
    assert.equal(calls, 1);
    let q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
    assert.equal(q.commercialStage, "sent");
    await recordCustomerDecision({ quoteId: q.id, decision: "accepted", actorId: f.viewer.id, offerRevisionId: offer.id });
    assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, q.id))).length, 0);
    const receiptInput = { action: "receipt", key: randomUUID(), offerRevisionId: offer.id, amount: offer.amount,
      currency: "MXN", reference: randomUUID(), evidenceReference: "Synthetic statement", effectiveAt: new Date().toISOString(),
      transactionFee: "0", feeEvidence: "Synthetic zero fee" };
    const receipts = await Promise.all([1, 2].map(() => financeCommand(q.id, receiptInput, f.admin.id)));
    assert.equal(receipts[0].id, receipts[1].id);
    await Promise.all(receipts.map(r => financeCommand(q.id, { action: "verify", receiptId: r.id,
      reason: "Synthetic full payment verified", evidenceReference: "Synthetic bank statement" }, f.admin.id)));
    await financeCommand(q.id, { action: "confirm_booking", offerRevisionId: offer.id, reason: "Synthetic explicit confirmation" }, f.admin.id);
    q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    assert.equal(q.commercialStage, "confirmed");
    const services = await db.select().from(operationalServices).where(eq(operationalServices.quoteId, q.id));
    assert.equal(services.length, 1); assert.equal(services[0].assignmentId, null);
    assert.equal((await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, q.id))).length, 1);

    const { vehicle, driver: person } = f.capacityResources[0];
    const allocation = { quoteId: q.id, moverProfileId: partner.id, vehicleIds: [vehicle.id],
      startsAt: f.start, endsAt: f.end, actorId: f.admin.id };
    const assignments = await Promise.allSettled([proposeAssignment(allocation), proposeAssignment(allocation)]);
    assert.equal(assignments.filter(x => x.status === "fulfilled").length, 1);
    const assignment = (assignments.find(x => x.status === "fulfilled") as PromiseFulfilledResult<any>).value;
    await confirmSyntheticDriver(assignment, person.id, vehicle.id, f.admin.id);
    assert.equal(assignment.sourcingCommitmentId, c.id);
    assert.equal(c.method, method === "bidding" ? "bidding" : "direct");
    await respondToAssignment({ assignmentId: assignment.id, moverProfileId: partner.id, actorId: f.owner.id,
      companyId: partner.id, membershipId: f.members[0].id, response: "accepted" });
    const linked = (await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) }))!;
    assert.equal(linked.id, services[0].id); assert.equal(linked.assignmentId, assignment.id);
    assert.match(linked.serviceNumber!, /^USG-\d{6,}$/);
    const calendar = await partnerResourceCalendar(partner, new Date(f.start), new Date(f.end));
    const calendarJob = calendar.assignments.find(item => item.id === assignment.id);
    assert.equal(calendarJob?.serviceId, linked.id);
    assert.equal(calendarJob?.serviceNumber, linked.serviceNumber);
    assert.equal(calendarJob?.startsAt.toISOString(), assignment.startsAt.toISOString());
    assert.equal(calendarJob?.endsAt.toISOString(), assignment.endsAt.toISOString());
    for (const table of [assignmentReservations, crewAssignmentReservations]) {
      const rows = await db.select().from(table).where(eq(table.assignmentId, assignment.id));
      assert.equal(rows.length, 1); assert.equal(rows[0].status, "confirmed");
    }
    assert.equal((await sourcingSummary(q.id)).resourceReadiness, "confirmed");
    const { getServiceDetail } = await import("./services/serviceOperations");
    const operations = (await getServiceDetail(linked.id))!;
    assert.equal(operations.service.fulfillment.currentReservation.status, "confirmed");
    assert.equal(operations.service.fulfillment.commitment?.moverProfileId, partner.id);
    assert.equal(+operations.service.fulfillment.commitment!.startsAt, +f.start);
    assert.equal(+operations.service.fulfillment.commitment!.endsAt, +f.end);
    assert.equal(operations.service.fulfillment.vehicleReservations.filter(r => r.status === "confirmed").length, 1);
    assert.equal(operations.service.fulfillment.personnelReservations.filter(r => r.status === "confirmed").length, 1);
    await assert.rejects(cancelDirect(q.id, { ...await f.versions(), commitmentId: c.id, reason: "Cannot erase paid work" }, f.admin.id),
      /sent|Sent|paid/);
    assert.equal((await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) }))!.id, linked.id);
    assert.equal((await db.query.sourcingCommitments.findFirst({ where: eq(sourcingCommitments.id, c.id) }))!.compensation, "700");
    const selfWork = await moverWork(partner.id), adminWork = await moverWork(partner.id, true);
    assert.deepEqual(selfWork.facts, adminWork.facts);
    assert.ok(selfWork.items.some(item => item.id === linked.id && item.assignmentStatus === "accepted"));
    assert.equal(selfWork.facts.paidBookings, 1);
    const finance = await readMoverFinance(partner.id, {});
    assert.equal(finance.totals, null);
    for (const row of finance.rows) for (const field of ["earned", "due", "settled", "commission", "net"] as const)
      assert.equal(row[field], null, "activation/payment is not Mover earnings or payout evidence");
    assert.equal((await db.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, partner.id) }))!.onboardingComplete, false);
  }
  } finally { await db.delete(documentTypes).where(eq(documentTypes.id, missing.id)); }
});

test("one dual-eligible company and membership respond to distinct direct and bidding work without identity copying", async () => {
  const f = await fixture(1, true);
  const [missing] = await db.insert(documentTypes).values({ key: `dual-activation-${randomUUID()}`,
    nameEs: "Documento pendiente", nameEn: "Missing company document", scope: "company", isRequired: true }).returning();
  try {
  await activateUnfinishedFixture(f);
  // A second quote, not a second account or company, represents separate direct work.
  const [inserted] = await db.insert(quotes).values({ quoteNumber: `UG-${randomUUID().slice(0, 8)}`, userId: f.viewer.id, fromAddress: "Direct origin", toAddress: "Direct destination",
    homeSize: "studio", serviceMode: "general_point_to_point", workflowMode: "dispatch", estimatedCost: "900", estimatedCostHigh: "1400",
    estimatedCurrency: "MXN" }).returning();
  await directCapacityFixture(inserted.id, [], f.admin.id, f.start, f.end);
  const [directQuote] = await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review",
    finalReview: f.q.finalReview, requiredVehicleWeightKg: 500, requiredVehicleVolumeM3: "5", requiredCrewCount: 1 })
    .where(eq(quotes.id, inserted.id)).returning();
  const c = await selectDirect(directQuote.id, { key: randomUUID(), expectedVersion: directQuote.sourcingVersion,
    expectedReviewVersion: directQuote.quoteReviewVersion, expectedCommercialVersion: directQuote.commercialVersion,
    moverProfileId: f.partners[0].id, reason: "Separate direct job", compensation: "600", currency: "MXN", terms: "Direct terms",
    startsAt: f.start, endsAt: f.end, timezone: "America/Mexico_City", validUntil: f.valid, validityEvidence: "Explicit" }, f.admin.id);
  const current = (await db.query.quotes.findFirst({ where: eq(quotes.id, directQuote.id) }))!;
  const response = await respondDirect(directQuote.id, { key: randomUUID(), expectedVersion: current.sourcingVersion,
    expectedReviewVersion: current.quoteReviewVersion, expectedCommercialVersion: current.commercialVersion,
    commitmentId: c.id, response: "accepted", expectedCompanyId: f.partners[0].id }, f.owner.id, f.partners[0].id, f.members[0].id);
  const round = await f.open(2000), bid = await f.bid(round);
  assert.equal(response.moverProfileId, bid.moverProfileId);
  assert.equal(response.respondedBy, f.owner.id); assert.equal(response.membershipId, f.members[0].id);
  assert.equal((await db.select().from(moverProfiles).where(eq(moverProfiles.userId, f.owner.id))).length, 1);
  const invitations = await partnerBidInvitations(f.partners[0].id);
  assert.ok(invitations.invitations.some(i => i.roundId === round.id));
  await assert.rejects(respondBid(f.q.id, f.bidBody(round), f.other.id, f.partners[1].id, f.members[1].id), /Company changed/);
  assert.equal((await moverWork(f.partners[0].id)).facts.acceptedCommitments, 1, "a bid is not an accepted selection");
  await f.expire(round);
  const selected = await selectBid(f.q.id, await f.selectBody(round, bid), f.admin.id);
  assert.equal(selected.status, "pending", "Commercial selection still needs explicit partner acceptance");
  await respondDirect(f.q.id, { ...await f.versions(), commitmentId: selected.id,
    response: "accepted", expectedCompanyId: f.partners[0].id }, f.owner.id, f.partners[0].id, f.members[0].id);
  const work = await moverWork(f.partners[0].id);
  assert.equal(work.facts.acceptedCommitments, 2);
  assert.equal(work.facts.acceptedAssignments, 0);
  assert.equal(work.facts.paidBookings, 0);
  assert.deepEqual(work.facts, (await moverWork(f.partners[0].id, true)).facts);
  for (const q of [f.q, directQuote]) {
    assert.equal((await db.select().from(assignmentReservations)
      .innerJoin(dispatchAssignments, eq(assignmentReservations.assignmentId, dispatchAssignments.id))
      .where(eq(dispatchAssignments.quoteId, q.id))).length, 0);
    assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, q.id))).length, 0);
  }
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!.commercialStage, "under_review");
  } finally { await db.delete(documentTypes).where(eq(documentTypes.id, missing.id)); }
});

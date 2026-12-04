import assert from "node:assert/strict";
import { before } from "node:test";
import { historicalCatchup } from "@shared/historicalQuotation";
before(() => { historicalCatchup.enabled = false; }); // Strict-policy regressions.
import { seedChangedEstimateEvidence } from "../testSupport/estimateEvidenceFixture";
import test from "node:test";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, pool } from "../db";
import { cityAppointmentFixture, seedCityTimeFixture } from "../testSupport/cityTimeFixture";
import { seedReviewPricingFixture } from "../testSupport/reviewPricingFixture";
import { partnerParticipation } from "@shared/schema";
import { companies } from "@shared/schema";
import {
  assignmentReservations,
  assignmentVehicles,
  assignmentCrews,
  crewAssignmentReservations,
  dispatchAssignments,
  operationalServices,
  inventoryItems,
  partnerCrews,
  partnerVehicles,
  moverProfiles,
  quoteActivityLog,
  quoteStatusHistory,
  quoteCustomerDecisions,
  quoteOfferRevisions,
  quotes,
  serviceChecklistItems,
  serviceCollections,
  serviceCollectionEvents,
  serviceFeedbackRequests,
  serviceTimelineEvents,
  users,
  userRoles, adminPermissions,
  vehicleAvailabilityWindows,
  crewAvailabilityWindows,
  SERVICE_CHECKLIST_KEYS,
  SERVICE_STAGE,
  COLLECTION_STATUS,
} from "@shared/schema";
import { SERVICE_STAGE_V2 } from "@shared/workflowStages";
import {
  assertQuoteOfferDeliverable,
  expireCollections,
  handoffAcceptedQuote,
  markQuoteOfferDelivered,
  recordCustomerDecision,
  recordOfferRevision,
  recalculateReviewedQuoteEstimate,
  reopenQuoteForInventoryRevision,
  setChecklist,
  transitionQuoteStage,
  transitionService,
  updateCollection,
} from "./serviceOperations";
import { proposeAssignment, releaseAssignment, respondToAssignment } from "./dispatchService";

type Fixture = {
  admin: string;
  customer: string;
  mover: string;
  quote: string;
  partner?: string;
  vehicle?: string;
  crew?: string;
  assignment?: string;
  service?: string;
};

const fixtures: Fixture[] = [];

async function createQuote(overrides: Record<string, unknown> = {}) {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const [admin, customer, mover] = await db.insert(users).values([
    { email: `service-admin-${suffix}@example.test`, userType: "admin" },
    { email: `service-customer-${suffix}@example.test`, userType: "client", fullName: "Service Test Customer" },
    { email: `service-mover-${suffix}@example.test`, userType: "mover" },
  ]).returning();
  await db.insert(userRoles).values([{ userId: admin.id, role: "admin" }, { userId: admin.id, role: "super_admin" }]);
  await db.insert(adminPermissions).values({ userId: admin.id, isSuperAdmin: true });
  const [quote] = await db.insert(quotes).values({
    userId: customer.id,
    fromAddress: "Origin test address",
    toAddress: "Destination test address",
    homeSize: "medium",
    workflowMode: "dispatch",
    workflowStatus: "accepted_pending_booking_payment",
    serviceMode: "general_point_to_point",
    priceProposalAmount: "2500.00",
    priceProposalCurrency: "MXN",
    estimatedCost: "2000.00",
    estimatedCostHigh: "2800.00",
    priceClientResponse: "accepted",
    priceClientRespondedAt: new Date(),
    ...overrides,
  }).returning();
  if (["accepted_pending_booking_payment", "awaiting_decision", "sent"].includes(quote.workflowStatus || "")) {
    const version = Number(overrides.priceProposalVersion ?? 1);
    await db.update(quotes).set({ commercialStage: "sent", priceProposalVersion: version }).where(eq(quotes.id, quote.id));
    if (!Object.hasOwn(overrides, "quoteReviewVersion")) {
      const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: quote.id, version,
        amount: quote.priceProposalAmount || "2500.00", currency: quote.priceProposalCurrency || "MXN", sentBy: admin.id }).returning();
      await db.insert(quoteCustomerDecisions).values({ quoteId: quote.id, offerRevisionId: offer.id, decision: "offer_sent", actorId: admin.id });
    }
  }
  const fixture = { admin: admin.id, customer: customer.id, mover: mover.id, quote: quote.id };
  fixtures.push(fixture);
  return { ...fixture, quoteRow: quote };
}

async function addDispatchResources(fixture: Fixture) {
  const [partner] = await db.insert(moverProfiles).values({
    userId: fixture.mover,
    companyName: `Service test partner ${fixture.quote}`,
    partnerStatus: "active",
    onboardingComplete: true,
  }).returning();
  await db.insert(partnerParticipation).values({ moverProfileId: partner.id, enabled: true, directAllocation: true, bidding: false, reviewedBy: fixture.admin });
  await db.insert(companies).values({ id: partner.id, moverProfileId: partner.id, name: partner.companyName,
    ownerUserId: fixture.mover, classification: "partner" });
  const [vehicle] = await db.insert(partnerVehicles).values({
    moverProfileId: partner.id,
    name: `Service test van ${fixture.quote}`,
  }).returning();
  const [crew] = await db.insert(partnerCrews).values({
    moverProfileId: partner.id,
    name: `Service test crew ${fixture.quote}`,
    identityKind: "individual",
  }).returning();
  const startsAt = new Date("2042-02-01T08:00:00.000Z");
  const endsAt = new Date("2042-02-01T13:00:00.000Z");
  await db.insert(vehicleAvailabilityWindows).values({ vehicleId: vehicle.id, startsAt, endsAt });
  await db.insert(crewAvailabilityWindows).values({ crewId: crew.id, startsAt, endsAt });
  fixture.partner = partner.id;
  fixture.vehicle = vehicle.id;
  fixture.crew = crew.id;
  return { startsAt, endsAt };
}

// These cases exercise retained legacy collection/recovery behavior, not the
// current confirmation writer. Model an already-existing pre-numbering service.
async function retainedService(fixture: Fixture, amount = "2500.00") {
  return db.transaction(async tx => {
    const old = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, fixture.quote) });
    if (old) return old;
    const q = (await tx.query.quotes.findFirst({ where: eq(quotes.id, fixture.quote) }))!;
    const assignment = await tx.query.dispatchAssignments.findFirst({ where: and(eq(dispatchAssignments.quoteId, q.id),
      inArray(dispatchAssignments.status, ["accepted", "proposed"])) });
    await tx.execute(sql`ALTER TABLE operational_services DISABLE TRIGGER operational_service_number_guard`);
    const [service] = await tx.insert(operationalServices).values({ quoteId: q.id, customerId: q.userId, assignmentId: assignment?.id,
      snapshot: { quoteId: q.id, customerId: q.userId, quoteNumber: q.quoteNumber,
        contact: { name: "Service Test Customer" }, addresses: { from: q.fromAddress, to: q.toAddress },
        moveDate: q.moveDate, price: { amount, currency: "MXN" },
        capacity: { weightKg: q.requiredVehicleWeightKg, volumeM3: q.requiredVehicleVolumeM3, crewCount: q.requiredCrewCount } } }).returning();
    await tx.execute(sql`ALTER TABLE operational_services ENABLE TRIGGER operational_service_number_guard`);
    await tx.insert(serviceCollections).values({ serviceId: service.id, method: "manual",
      status: Number(amount) > 0 ? COLLECTION_STATUS.PENDING : COLLECTION_STATUS.WAIVED, amount, currency: "MXN" });
    await tx.insert(serviceChecklistItems).values(SERVICE_CHECKLIST_KEYS.map(key => ({ serviceId: service.id, key, required: true })));
    fixture.service = service.id;
    return service;
  });
}

async function createService(fixture: Fixture, amount = "2500.00") {
  await retainedService(fixture, amount);
  await db.update(quotes).set({
    priceProposalAmount: amount,
    priceClientResponse: "accepted",
    workflowStatus: "closed_won",
  }).where(eq(quotes.id, fixture.quote));
  const service = await handoffAcceptedQuote(fixture.quote, fixture.customer);
  fixture.service = service.id;
  return service;
}

async function createAssignedService(fixture: Fixture, options: { crew?: boolean } = {}) {
  const window = await addDispatchResources(fixture);
  const assignment = await proposeAssignment({
    quoteId: fixture.quote,
    moverProfileId: fixture.partner!,
    vehicleIds: [fixture.vehicle!],
    crewIds: options.crew ? [fixture.crew!] : [],
    startsAt: window.startsAt,
    endsAt: window.endsAt,
    actorId: fixture.admin,
  });
  fixture.assignment = assignment.id;
  await respondToAssignment({
    assignmentId: assignment.id,
    moverProfileId: fixture.partner!,
    response: "accepted",
    actorId: fixture.mover,
  });
  await createService(fixture);
  return assignment;
}

async function createProposedService(fixture: Fixture, options: { crew?: boolean } = {}) {
  const window = await addDispatchResources(fixture);
  const assignment = await proposeAssignment({
    quoteId: fixture.quote,
    moverProfileId: fixture.partner!,
    vehicleIds: [fixture.vehicle!],
    crewIds: options.crew ? [fixture.crew!] : [],
    startsAt: window.startsAt,
    endsAt: window.endsAt,
    actorId: fixture.admin,
  });
  fixture.assignment = assignment.id;
  return assignment;
}

async function cleanup() {
  const pending = fixtures.splice(0);
  const quoteIds = pending.map(fixture => fixture.quote);
  const userIds = pending.flatMap(fixture => [fixture.admin, fixture.customer, fixture.mover]);
  if (!quoteIds.length) return;

  // Discover all services from their quote ownership, rather than relying on
  // the fixture's returned service ID (which may be absent after a failed
  // concurrent handoff).
  const services = await db.select({ id: operationalServices.id, assignmentId: operationalServices.assignmentId })
    .from(operationalServices).where(inArray(operationalServices.quoteId, quoteIds));
  const assignmentRows = await db.select({ id: dispatchAssignments.id })
    .from(dispatchAssignments).where(inArray(dispatchAssignments.quoteId, quoteIds));
  const assignmentIds = [...new Set([
    ...services.flatMap(service => service.assignmentId ? [service.assignmentId] : []),
    ...assignmentRows.map(assignment => assignment.id),
  ])];

  if (services.length) {
    const serviceIds = services.map(service => service.id);
    const collections = await db.select({ id: serviceCollections.id })
      .from(serviceCollections).where(inArray(serviceCollections.serviceId, serviceIds));
    if (collections.length) {
      await db.delete(serviceCollectionEvents).where(inArray(serviceCollectionEvents.collectionId, collections.map(collection => collection.id)));
      await db.delete(serviceCollections).where(inArray(serviceCollections.id, collections.map(collection => collection.id)));
    }
    await db.delete(serviceFeedbackRequests).where(inArray(serviceFeedbackRequests.serviceId, serviceIds));
    await db.delete(serviceChecklistItems).where(inArray(serviceChecklistItems.serviceId, serviceIds));
    await db.delete(serviceTimelineEvents).where(inArray(serviceTimelineEvents.serviceId, serviceIds));
    await db.delete(operationalServices).where(inArray(operationalServices.id, serviceIds));
  }
  if (assignmentIds.length) {
    await db.delete(assignmentReservations).where(inArray(assignmentReservations.assignmentId, assignmentIds));
    await db.delete(crewAssignmentReservations).where(inArray(crewAssignmentReservations.assignmentId, assignmentIds));
    await db.delete(assignmentVehicles).where(inArray(assignmentVehicles.assignmentId, assignmentIds));
    await db.delete(assignmentCrews).where(inArray(assignmentCrews.assignmentId, assignmentIds));
    await db.delete(dispatchAssignments).where(inArray(dispatchAssignments.id, assignmentIds));
  }
  await db.delete(quoteCustomerDecisions).where(inArray(quoteCustomerDecisions.quoteId, quoteIds));
  await db.delete(quoteStatusHistory).where(inArray(quoteStatusHistory.quoteId, quoteIds));
  await db.delete(quoteOfferRevisions).where(inArray(quoteOfferRevisions.quoteId, quoteIds));
  await db.delete(quoteActivityLog).where(inArray(quoteActivityLog.quoteId, quoteIds));
  await db.delete(inventoryItems).where(inArray(inventoryItems.quoteId, quoteIds));
  await db.delete(quotes).where(inArray(quotes.id, quoteIds));
  const partners = await db.select({ id: moverProfiles.id }).from(moverProfiles).where(inArray(moverProfiles.userId, userIds));
  if (partners.length) {
    await db.delete(companies).where(inArray(companies.id, partners.map(partner => partner.id)));
    await db.delete(moverProfiles).where(inArray(moverProfiles.id, partners.map(partner => partner.id)));
  }
  await db.delete(users).where(inArray(users.id, userIds));
}

test.afterEach(cleanup);

for (const collectionStatus of [COLLECTION_STATUS.VERIFIED, COLLECTION_STATUS.WAIVED, COLLECTION_STATUS.DEFERRED]) {
  for (const order of ["partner_first", "payment_first", "concurrent"] as const) {
    test(`legacy two-van collection ${collectionStatus} cannot replace shared confirmation (${order})`, async () => {
      // Current booking authority is tested through the acknowledged-offer ledger suite.
      const fixture = await createQuote({ workflowStatus: "awaiting_decision", priceClientResponse: null });
      await recordCustomerDecision({ quoteId: fixture.quote, decision: "accepted", actorId: fixture.customer });
      await retainedService(fixture);
      const service = await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, fixture.quote) });
      assert.ok(service);
      fixture.service = service.id;
      const window = await addDispatchResources(fixture);
      const [secondVan] = await db.insert(partnerVehicles).values({
        moverProfileId: fixture.partner!, name: "Second booking van",
      }).returning();
      await db.insert(vehicleAvailabilityWindows).values({ vehicleId: secondVan.id, ...window });
      const assignment = await proposeAssignment({
        quoteId: fixture.quote, moverProfileId: fixture.partner!,
        vehicleIds: [fixture.vehicle!, secondVan.id], crewIds: [fixture.crew!],
        ...window, actorId: fixture.admin,
      });
      fixture.assignment = assignment.id;
      const accept = () => respondToAssignment({
        assignmentId: assignment.id, moverProfileId: fixture.partner!,
        response: "accepted", actorId: fixture.mover,
      });
      const pay = () => updateCollection(service.id, { status: collectionStatus, actorId: fixture.admin, evidenceReference: "synthetic-bank-statement" });
      const holds = () => db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, assignment.id));
      if (order === "concurrent") {
        await Promise.all([accept(), pay()]);
      } else {
        await (order === "partner_first" ? accept() : pay());
        const pendingQuote = await db.query.quotes.findFirst({ where: eq(quotes.id, fixture.quote) });
        assert.equal(pendingQuote?.workflowStatus, "sent");
        const pendingHolds = await holds();
        assert.equal(pendingHolds.length, 2);
        assert.ok(pendingHolds.every(row => row.status === "tentative"));
        const pendingCrew = await db.select().from(crewAssignmentReservations)
          .where(eq(crewAssignmentReservations.assignmentId, assignment.id));
        assert.equal(pendingCrew.length, 1);
        assert.equal(pendingCrew[0].status, "tentative");
        await (order === "partner_first" ? pay() : accept());
      }
      const won = await db.query.quotes.findFirst({ where: eq(quotes.id, fixture.quote) });
      assert.equal(won?.workflowStatus, "sent");
      assert.equal(won?.commercialStage, "sent");
      assert.equal(won?.assignedMoverProfileId, fixture.partner);
      const confirmedHolds = await holds();
      assert.equal(confirmedHolds.length, 2);
      assert.ok(confirmedHolds.every(row => row.status === "tentative"));
      const crewHolds = await db.select().from(crewAssignmentReservations)
        .where(eq(crewAssignmentReservations.assignmentId, assignment.id));
      assert.equal(crewHolds.length, 1);
      assert.equal(crewHolds[0].status, "tentative");
      await pay();
      const history = await db.select().from(quoteStatusHistory)
        .where(and(eq(quoteStatusHistory.quoteId, fixture.quote), eq(quoteStatusHistory.toStatus, "confirmed")));
      assert.equal(history.length, 0, "Legacy collection verification is not a commercial confirmation command");
      await assert.rejects(() => releaseAssignment(assignment.id), /Only a pending assignment/);
      await assert.rejects(accept, /no longer awaiting/);
    });
  }
}

test("retained legacy handoff is read-only, idempotent and preserves customer ownership without numbering history", async () => {
  const fixture = await createQuote();
  await retainedService(fixture);
  await db.update(quotes).set({ workflowStatus: "closed_won" }).where(eq(quotes.id, fixture.quote));
  const results = await Promise.all([
    handoffAcceptedQuote(fixture.quote, fixture.customer),
    handoffAcceptedQuote(fixture.quote, fixture.customer),
    handoffAcceptedQuote(fixture.quote, fixture.customer),
  ]);
  const services = await db.select().from(operationalServices).where(eq(operationalServices.quoteId, fixture.quote));
  const collections = await db.select().from(serviceCollections).where(eq(serviceCollections.serviceId, results[0].id));
  const checklist = await db.select().from(serviceChecklistItems).where(eq(serviceChecklistItems.serviceId, results[0].id));
  assert.equal(new Set(results.map(row => row.id)).size, 1);
  assert.equal(services.length, 1);
  assert.equal(collections.length, 1);
  assert.equal(checklist.length, SERVICE_CHECKLIST_KEYS.length);
  assert.equal((services[0].snapshot as any).customerId, fixture.customer);
  assert.equal(services[0].customerId, fixture.customer);
});

for (const failure of [
  COLLECTION_STATUS.CANCELLED, COLLECTION_STATUS.REJECTED, COLLECTION_STATUS.EXPIRED,
  COLLECTION_STATUS.FAILED,
]) {
  test(`collection ${failure} releases the booking and supports a replacement retry`, async () => {
    const fixture = await createQuote({ workflowStatus: "awaiting_decision", priceClientResponse: null });
    await recordCustomerDecision({ quoteId: fixture.quote, decision: "accepted", actorId: fixture.customer });
    await retainedService(fixture);
    const service = await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, fixture.quote) });
    assert.ok(service);
    fixture.service = service.id;
    const window = await addDispatchResources(fixture);
    const propose = () => proposeAssignment({
      quoteId: fixture.quote, moverProfileId: fixture.partner!, vehicleIds: [fixture.vehicle!],
      crewIds: [fixture.crew!], ...window, actorId: fixture.admin,
    });
    const original = await propose();
    fixture.assignment = original.id;
    await respondToAssignment({
      assignmentId: original.id, moverProfileId: fixture.partner!, response: "accepted", actorId: fixture.mover,
    });
    await updateCollection(service.id, { status: failure, actorId: fixture.admin, notes: "Synthetic collection failure" });
    const oldHolds = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, original.id));
    const oldCrew = await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, original.id));
    assert.equal(oldHolds.length, 1);
    assert.equal(oldCrew.length, 1);
    assert.equal(oldHolds[0].status, "released");
    assert.equal(oldCrew[0].status, "released");
    const held = await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, service.id) });
    assert.equal(held?.stage, service.stage, "collection recovery never enters the retired pause");
    assert.equal(held?.assignmentId, null);
    const pending = await db.query.quotes.findFirst({ where: eq(quotes.id, fixture.quote) });
    assert.equal(pending?.workflowStatus, "sent");
    assert.equal(pending?.assignedMoverProfileId, null);
    await assert.rejects(() => respondToAssignment({
      assignmentId: original.id, moverProfileId: fixture.partner!, response: "accepted", actorId: fixture.mover,
    }), /no longer awaiting/);
    const replacement = await propose();
    const retryCollection = await db.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, service.id) });
    assert.equal(retryCollection?.status, "pending");
    await respondToAssignment({
      assignmentId: replacement.id, moverProfileId: fixture.partner!, response: "accepted", actorId: fixture.mover,
    });
    await updateCollection(service.id, { status: COLLECTION_STATUS.VERIFIED, actorId: fixture.admin, evidenceReference: "synthetic-bank-statement" });
    const won = await db.query.quotes.findFirst({ where: eq(quotes.id, fixture.quote) });
    assert.equal(won?.workflowStatus, "sent");
    assert.notEqual(won?.status, "confirmed");
    const retried = await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, service.id) });
    assert.equal(retried?.assignmentId, replacement.id);
    assert.equal(retried?.exceptionReason, null);
    const newHolds = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, replacement.id));
    const newCrew = await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, replacement.id));
    assert.equal(newHolds[0].status, "tentative");
    assert.equal(newCrew[0].status, "tentative");
    const services = await db.select().from(operationalServices).where(eq(operationalServices.quoteId, fixture.quote));
    assert.equal(services.length, 1);
  });
}

test("concurrent legacy estimate-only preparation cannot bypass reviewed final offers", async () => {
  const fixture = await createQuote({ priceClientResponse: null, workflowStatus: "under_review" });
  const revisions = await Promise.allSettled(Array.from({ length: 5 }, (_, index) => recordOfferRevision({
    quoteId: fixture.quote,
    amount: 1000 + index,
    actorId: fixture.admin,
    note: `revision-${index}`,
  })));
  const rows = await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, fixture.quote));
  assert.equal(rows.length, 0);
  assert.ok(revisions.every(row => row.status === "rejected"));
  const [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  assert.equal(quote.workflowStatus, "under_review");
  const assignments = await db.select().from(dispatchAssignments).where(eq(dispatchAssignments.quoteId, fixture.quote));
  assert.equal(assignments.length, 0);
});

test("historical customer decisions remain bound to current revision; caller-asserted sends are rejected", async () => {
  const fixture = await createQuote({ priceClientResponse: null, workflowStatus: "under_review" });
  await assert.rejects(() => assertQuoteOfferDeliverable(fixture.quote), /Prepare a formal offer/);
  const [first, latest] = await db.insert(quoteOfferRevisions).values([
    { quoteId: fixture.quote, amount: "1800", version: 1, sentBy: fixture.admin },
    { quoteId: fixture.quote, amount: "1950", version: 2, sentBy: fixture.admin },
  ]).returning();
  await db.update(quotes).set({ priceProposalAmount: "1950", priceProposalVersion: 2 }).where(eq(quotes.id, fixture.quote));
  await assertQuoteOfferDeliverable(fixture.quote);
  let [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  assert.equal(quote.workflowStatus, "under_review");
  await assert.rejects(markQuoteOfferDelivered({ quoteId: fixture.quote, actorId: fixture.admin, recipient: "customer@example.test" }), /provider acceptance/);
  await db.insert(quoteCustomerDecisions).values({ quoteId: fixture.quote, offerRevisionId: latest.id, decision: "offer_sent", actorId: fixture.admin });
  await db.update(quotes).set({ commercialStage: "sent", workflowStatus: "sent" }).where(eq(quotes.id, fixture.quote));
  [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  assert.equal(quote.workflowStatus, "sent");
  await assert.rejects(() => recordCustomerDecision({
    quoteId: fixture.quote,
    decision: "accepted",
    actorId: fixture.customer,
    offerRevisionId: first.id,
    expectedProposalVersion: first.version,
  }), /changed while responding/);
  await recordCustomerDecision({
    quoteId: fixture.quote,
    decision: "accepted",
    actorId: fixture.customer,
    offerRevisionId: latest.id,
    expectedProposalVersion: latest.version,
  });
  [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  assert.equal(quote.workflowStatus, "sent");
  assert.equal(quote.priceClientResponse, "accepted");
  const [decision] = await db.select().from(quoteCustomerDecisions)
    .where(and(eq(quoteCustomerDecisions.quoteId, fixture.quote), eq(quoteCustomerDecisions.decision, "accepted")));
  assert.equal(decision.offerRevisionId, latest.id);
});

test("sent quote inventory revisions reopen safely without rewriting offer history", async () => {
  const fixture = await createQuote({
    workflowStatus: "sent",
    quoteReviewVersion: 4,
    priceClientResponse: null,
    priceProposalVersion: 1,
  });
  const firstOffer = await db.insert(quoteOfferRevisions).values({
    quoteId: fixture.quote, version: 1, amount: "2000.00", currency: "MXN", sentBy: fixture.admin,
  }).returning();
  await db.insert(quoteCustomerDecisions).values({
    quoteId: fixture.quote, offerRevisionId: firstOffer[0].id, decision: "offer_sent", actorId: fixture.admin,
  });
  const reopened = await reopenQuoteForInventoryRevision({
    quoteId: fixture.quote,
    expectedReviewVersion: 4,
    actorId: fixture.admin,
    reason: "Customer corrected the sofa quantity",
  });
  assert.equal(reopened.workflowStatus, "under_review");
  assert.equal(reopened.quoteReviewVersion, 5);
  assert.equal(reopened.estimatedCost, null);
  assert.equal(reopened.priceProposalAmount, null);
  assert.equal((await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, fixture.quote))).length, 1);
  assert.equal((await db.select().from(quoteCustomerDecisions).where(eq(quoteCustomerDecisions.quoteId, fixture.quote))).length, 1);
  await assert.rejects(() => recordOfferRevision({
    quoteId: fixture.quote, amount: "2200.00", actorId: fixture.admin,
  }), /final review/);
});

test("inventory revision reopening rejects stale versions, accepted quotes, and service-linked quotes", async () => {
  const sent = await createQuote({ workflowStatus: "awaiting_decision", quoteReviewVersion: 2, priceClientResponse: null });
  await assert.rejects(() => reopenQuoteForInventoryRevision({
    quoteId: sent.quote, expectedReviewVersion: 1, actorId: sent.admin, reason: "Correction",
  }), /changed while/);
  const accepted = await createQuote();
  await assert.rejects(() => reopenQuoteForInventoryRevision({
    quoteId: accepted.quote, expectedReviewVersion: 0, actorId: accepted.admin, reason: "Correction",
  }), /cannot be reopened/);
  const linked = await createQuote({ workflowStatus: "sent", priceClientResponse: null });
  await db.update(quotes).set({ workflowStatus: "closed_won" }).where(eq(quotes.id, linked.quote));
  await createService(linked);
  await db.update(quotes).set({ workflowStatus: "sent" }).where(eq(quotes.id, linked.quote));
  await assert.rejects(() => reopenQuoteForInventoryRevision({
    quoteId: linked.quote, expectedReviewVersion: 0, actorId: linked.admin, reason: "Correction",
  }), /operational service/);
});

test("reopening and a customer response serialize so a superseded offer cannot decide the quote", async () => {
  const fixture = await createQuote({
    workflowStatus: "awaiting_decision",
    quoteReviewVersion: 0,
    priceClientResponse: null,
    priceProposalVersion: 1,
  });
  const [offer] = await db.insert(quoteOfferRevisions).values({
    quoteId: fixture.quote, version: 1, amount: "2000.00", currency: "MXN", sentBy: fixture.admin,
  }).returning();
  const outcomes = await Promise.allSettled([
    reopenQuoteForInventoryRevision({
      quoteId: fixture.quote,
      expectedReviewVersion: 0,
      actorId: fixture.admin,
      reason: "Customer corrected inventory",
    }),
    recordCustomerDecision({
      quoteId: fixture.quote,
      decision: "rejected",
      note: "Customer declined the original offer",
      actorId: fixture.customer,
      offerRevisionId: offer.id,
      expectedProposalVersion: 1,
    }),
  ]);
  assert.equal(outcomes.filter(outcome => outcome.status === "fulfilled").length, 1);
  assert.equal(outcomes.filter(outcome => outcome.status === "rejected").length, 1);
  const [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  assert.ok(["under_review", "closed_lost"].includes(quote.workflowStatus!));
  if (quote.workflowStatus === "under_review") assert.equal(quote.priceClientResponse, null);
  if (quote.workflowStatus === "closed_lost") assert.equal(quote.quoteReviewVersion, 0);
});

test("inventory saves cannot leave a stale in-flight recalculation on the quote", async () => {
  await seedCityTimeFixture(pool);
  await seedReviewPricingFixture(pool);
  const fixture = await createQuote({
    workflowStatus: "under_review",
    quoteReviewVersion: 0,
    priceClientResponse: null,
    finalReview: { preparationDraft: cityAppointmentFixture },
  });
  const [item] = await db.insert(inventoryItems).values({
    quoteId: fixture.quote, itemName: "Sofa", category: "sofas_large", quantity: 1,
  }).returning();
  await seedChangedEstimateEvidence(db, (await db.query.quotes.findFirst({ where: eq(quotes.id, fixture.quote) }))!);
  const outcomes = await Promise.allSettled([
    recalculateReviewedQuoteEstimate({
      quoteId: fixture.quote,
      expectedReviewVersion: 0,
      actorId: fixture.admin,
    }),
    db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + fixture.quote}, 0))`);
      await tx.update(inventoryItems).set({ quantity: 2 }).where(eq(inventoryItems.id, item.id));
      await tx.update(quotes).set({
        estimatedCost: null,
        estimatedCostHigh: null,
        quoteReviewVersion: sql`${quotes.quoteReviewVersion} + 1`,
      }).where(eq(quotes.id, fixture.quote));
    }),
  ]);
  assert.equal(outcomes[1].status, "fulfilled");
  const [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  assert.equal(quote.quoteReviewVersion, outcomes[0].status === "fulfilled" ? 2 : 1);
  assert.equal(quote.estimatedCost, null);
  assert.equal(quote.estimatedCostHigh, null);
});

test("legacy collection verification is idempotent evidence, not reservation authority", async () => {
  const fixture = await createQuote();
  await createAssignedService(fixture);
  const [before] = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, fixture.assignment!));
  assert.equal(before.status, "tentative");
  await updateCollection(fixture.service!, {
    collectionId: (await db.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, fixture.service!) }))!.id,
    status: COLLECTION_STATUS.VERIFIED,
    actorId: fixture.admin,
    externalReference: "BANK-VERIFIED-1",
  });
  await updateCollection(fixture.service!, {
    status: COLLECTION_STATUS.VERIFIED,
    actorId: fixture.admin,
    externalReference: "BANK-VERIFIED-1",
  });
  const [reservation] = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, fixture.assignment!));
  const [service] = await db.select().from(operationalServices).where(eq(operationalServices.id, fixture.service!));
  const events = await db.select().from(serviceCollectionEvents).where(eq(serviceCollectionEvents.collectionId, (await db.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, fixture.service!) }))!.id));
  assert.equal(reservation.status, "tentative");
  assert.equal(service.stage, SERVICE_STAGE_V2.CONFIRMED);
  assert.equal(events.filter(event => event.toStatus === COLLECTION_STATUS.VERIFIED).length, 1);
});

test("expired and rejected collections release vehicle and crew holds", async () => {
  const expired = await createQuote();
  await createAssignedService(expired, { crew: true });
  await db.update(serviceCollections).set({ deadline: new Date("2000-01-01T00:00:00.000Z") }).where(eq(serviceCollections.serviceId, expired.service!));
  assert.equal(await expireCollections(new Date("2000-01-02T00:00:00.000Z"), expired.admin), 1);
  const expiredVehicle = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, expired.assignment!));
  const expiredCrew = await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, expired.assignment!));
  const [expiredService] = await db.select().from(operationalServices).where(eq(operationalServices.id, expired.service!));
  assert.ok(expiredVehicle.every(row => row.status === "released"));
  assert.ok(expiredCrew.every(row => row.status === "released"));
  assert.equal(expiredService.stage, SERVICE_STAGE_V2.CONFIRMED);

  const rejected = await createQuote();
  await createAssignedService(rejected, { crew: true });
  await updateCollection(rejected.service!, { status: COLLECTION_STATUS.REJECTED, actorId: rejected.admin, notes: "Evidence rejected" });
  const rejectedVehicle = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, rejected.assignment!));
  const rejectedCrew = await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, rejected.assignment!));
  assert.ok(rejectedVehicle.every(row => row.status === "released"));
  assert.ok(rejectedCrew.every(row => row.status === "released"));
});

test("generic progress remains disabled even with every legacy checklist item complete", async () => {
  const fixture = await createQuote({ priceProposalAmount: "0" });
  await createService(fixture, "0");
  await assert.rejects(() => transitionService(fixture.service!, SERVICE_STAGE_V2.SCHEDULED, fixture.admin), /dual readiness and guarded execution/);
  for (const key of SERVICE_CHECKLIST_KEYS) await setChecklist(fixture.service!, key, true, fixture.admin);
  for (const stage of ["team_assigned", "ready_for_service", "en_route", "in_progress", "finished", "closed", "unknown"]) {
    await assert.rejects(() => transitionService(fixture.service!, stage, fixture.admin, "override"), /dual readiness and guarded execution/);
  }
  const service = await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, fixture.service!) });
  assert.equal(service?.stage, "confirmed");
});

test("blocked finish does not issue feedback; historical finished work cannot reopen", async () => {
  const fixture = await createQuote({ priceProposalAmount: "0" });
  await createService(fixture, "0");
  await db.update(operationalServices).set({ stage: "in_progress" }).where(eq(operationalServices.id, fixture.service!));
  await assert.rejects(() => transitionService(fixture.service!, SERVICE_STAGE_V2.FINISHED, fixture.admin, "Finished"), /dual readiness and guarded execution/);
  const feedback = await db.select().from(serviceFeedbackRequests).where(eq(serviceFeedbackRequests.serviceId, fixture.service!));
  const timeline = await db.select().from(serviceTimelineEvents).where(and(eq(serviceTimelineEvents.serviceId, fixture.service!), eq(serviceTimelineEvents.type, "service.feedback_issued")));
  assert.equal(feedback.length, 0);
  assert.equal(timeline.length, 0);
  for (const stage of ["finished", "completed"]) {
    await db.update(operationalServices).set({ stage }).where(eq(operationalServices.id, fixture.service!));
    await assert.rejects(() => transitionService(fixture.service!, "confirmed", fixture.admin), /cannot be reopened/);
    await assert.rejects(() => transitionService(fixture.service!, "on_hold", fixture.admin, "reason"), /retired/i);
  }
});

test("collection IDs cannot be used across service ownership boundaries", async () => {
  const first = await createQuote();
  const second = await createQuote();
  await createService(first);
  await createService(second);
  const secondCollection = await db.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, second.service!) });
  await assert.rejects(() => updateCollection(first.service!, {
    collectionId: secondCollection!.id,
    status: COLLECTION_STATUS.VERIFIED,
    actorId: first.admin,
  }), /does not belong to service/);
});

test("offer revisions are rejected after handoff without mutating quote or service terms", async () => {
  const fixture = await createQuote({ priceProposalAmount: "2750.00", priceProposalVersion: 3 });
  await createService(fixture, "2750.00");
  const [beforeQuote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  const [beforeService] = await db.select().from(operationalServices).where(eq(operationalServices.id, fixture.service!));
  const [beforeCollection] = await db.select().from(serviceCollections).where(eq(serviceCollections.serviceId, fixture.service!));
  await assert.rejects(() => recordOfferRevision({
    quoteId: fixture.quote, amount: "9999.00", actorId: fixture.admin, note: "Must not revise",
  }), (error: any) => error?.status === 409);
  const [afterQuote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  const [afterService] = await db.select().from(operationalServices).where(eq(operationalServices.id, fixture.service!));
  const [afterCollection] = await db.select().from(serviceCollections).where(eq(serviceCollections.serviceId, fixture.service!));
  assert.equal(afterQuote.priceProposalVersion, beforeQuote.priceProposalVersion);
  assert.equal(afterQuote.priceClientResponse, beforeQuote.priceClientResponse);
  assert.equal(afterQuote.priceProposalAmount, beforeQuote.priceProposalAmount);
  assert.deepEqual(afterService.snapshot, beforeService.snapshot);
  assert.equal(afterCollection.amount, beforeCollection.amount);
});

test("collection rejection and expiry recover linked assignments and permit replacement proposals", async () => {
  const rejected = await createQuote();
  await createAssignedService(rejected, { crew: true });
  await updateCollection(rejected.service!, {
    status: COLLECTION_STATUS.AWAITING_VALIDATION, actorId: rejected.admin, externalReference: "receipt-before-verification",
  });
  await updateCollection(rejected.service!, {
    status: COLLECTION_STATUS.REJECTED, actorId: rejected.admin, notes: "Verification failed",
  });
  const [rejectedAssignment] = await db.select().from(dispatchAssignments).where(eq(dispatchAssignments.id, rejected.assignment!));
  const [rejectedService] = await db.select().from(operationalServices).where(eq(operationalServices.id, rejected.service!));
  const [rejectedQuote] = await db.select().from(quotes).where(eq(quotes.id, rejected.quote));
  const rejectedVehicle = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, rejected.assignment!));
  const rejectedCrew = await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, rejected.assignment!));
  assert.equal(rejectedAssignment.status, "cancelled");
  assert.equal(rejectedService.assignmentId, null);
  assert.equal(rejectedService.stage, SERVICE_STAGE_V2.CONFIRMED);
  assert.equal(rejectedQuote.workflowStatus, "closed_won");
  assert.equal(rejectedQuote.assignedMoverProfileId, null);
  assert.ok(rejectedVehicle.every(row => row.status === "released"));
  assert.ok(rejectedCrew.every(row => row.status === "released"));

  // Repeating the same terminal outcome must not create another recovery record.
  await updateCollection(rejected.service!, {
    status: COLLECTION_STATUS.REJECTED, actorId: rejected.admin, notes: "Verification failed",
  });
  const [collection] = await db.select().from(serviceCollections).where(eq(serviceCollections.serviceId, rejected.service!));
  const recoveryEvents = await db.select().from(serviceTimelineEvents).where(and(
    eq(serviceTimelineEvents.serviceId, rejected.service!), eq(serviceTimelineEvents.type, "collection.recovery"),
  ));
  const recoveryAudits = await db.select().from(quoteActivityLog).where(and(
    eq(quoteActivityLog.quoteId, rejected.quote!), eq(quoteActivityLog.actionType, "dispatch.collection_recovery"),
  ));
  const collectionEvents = await db.select().from(serviceCollectionEvents).where(and(
    eq(serviceCollectionEvents.collectionId, collection.id), eq(serviceCollectionEvents.toStatus, COLLECTION_STATUS.REJECTED),
  ));
  assert.equal(recoveryEvents.length, 1);
  assert.equal(recoveryAudits.length, 1);
  assert.equal(collectionEvents.length, 1);

  const replacement = await proposeAssignment({
    quoteId: rejected.quote,
    moverProfileId: rejected.partner!,
    vehicleIds: [rejected.vehicle!],
    crewIds: [rejected.crew!],
    startsAt: new Date("2042-02-01T08:00:00.000Z"),
    endsAt: new Date("2042-02-01T13:00:00.000Z"),
    actorId: rejected.admin,
  });
  const [relinkedService] = await db.select().from(operationalServices).where(eq(operationalServices.id, rejected.service!));
  const [pendingCollection] = await db.select().from(serviceCollections).where(eq(serviceCollections.serviceId, rejected.service!));
  assert.equal(replacement.id, relinkedService.assignmentId);
  assert.equal(relinkedService.stage, SERVICE_STAGE_V2.CONFIRMED);
  assert.equal(pendingCollection.status, COLLECTION_STATUS.PENDING);

  const expired = await createQuote();
  await createAssignedService(expired, { crew: true });
  await db.update(serviceCollections).set({ deadline: new Date("2000-01-01T00:00:00.000Z") })
    .where(eq(serviceCollections.serviceId, expired.service!));
  assert.equal(await expireCollections(new Date("2000-01-02T00:00:00.000Z"), expired.admin), 1);
  const [expiredAssignment] = await db.select().from(dispatchAssignments).where(eq(dispatchAssignments.id, expired.assignment!));
  const [expiredService] = await db.select().from(operationalServices).where(eq(operationalServices.id, expired.service!));
  const [expiredQuote] = await db.select().from(quotes).where(eq(quotes.id, expired.quote));
  assert.equal(expiredAssignment.status, "cancelled");
  assert.equal(expiredService.assignmentId, null);
  assert.equal(expiredService.stage, SERVICE_STAGE_V2.CONFIRMED);
  assert.equal(expiredQuote.workflowStatus, "closed_won");
  assert.equal(expiredQuote.assignedMoverProfileId, null);
});

test("admin cancellation releases proposed holds and detaches the service for replacement", async () => {
  const fixture = await createQuote();
  await createProposedService(fixture, { crew: true });
  await releaseAssignment(fixture.assignment!);
  const [oldAssignment] = await db.select().from(dispatchAssignments).where(eq(dispatchAssignments.id, fixture.assignment!));
  const vehicleHolds = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, fixture.assignment!));
  const crewHolds = await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, fixture.assignment!));
  assert.equal(oldAssignment.status, "cancelled");
  assert.ok(vehicleHolds.every(row => row.status === "released"));
  assert.ok(crewHolds.every(row => row.status === "released"));

  const replacement = await proposeAssignment({
    quoteId: fixture.quote, moverProfileId: fixture.partner!, vehicleIds: [fixture.vehicle!],
    crewIds: [fixture.crew!], startsAt: new Date("2042-02-01T08:00:00.000Z"),
    endsAt: new Date("2042-02-01T13:00:00.000Z"), actorId: fixture.admin,
  });
  assert.equal(replacement.quoteId, fixture.quote);
});

test("partner decline detaches the service and keeps replacement holds tentative until payment verification", async () => {
  const fixture = await createQuote();
  await createProposedService(fixture, { crew: true });
  await respondToAssignment({
    assignmentId: fixture.assignment!, moverProfileId: fixture.partner!, response: "declined",
    note: "Partner unavailable", actorId: fixture.mover,
  });
  const oldVehicleHolds = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, fixture.assignment!));
  const oldCrewHolds = await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, fixture.assignment!));
  assert.ok(oldVehicleHolds.every(row => row.status === "released"));
  assert.ok(oldCrewHolds.every(row => row.status === "released"));

  const replacement = await proposeAssignment({
    quoteId: fixture.quote, moverProfileId: fixture.partner!, vehicleIds: [fixture.vehicle!],
    crewIds: [fixture.crew!], startsAt: new Date("2042-02-01T08:00:00.000Z"),
    endsAt: new Date("2042-02-01T13:00:00.000Z"), actorId: fixture.admin,
  });
  await respondToAssignment({
    assignmentId: replacement.id, moverProfileId: fixture.partner!, response: "accepted", actorId: fixture.mover,
  });
  let [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  let replacementVehicleHolds = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, replacement.id));
  let replacementCrewHolds = await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, replacement.id));
  assert.equal(quote.workflowStatus, "accepted_pending_booking_payment");
  assert.ok(replacementVehicleHolds.every(row => row.status === "tentative"));
  assert.ok(replacementCrewHolds.every(row => row.status === "tentative"));

  await createService(fixture);
  await updateCollection(fixture.service!, { status: COLLECTION_STATUS.VERIFIED, actorId: fixture.admin, evidenceReference: "synthetic-bank-statement" });
  [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  replacementVehicleHolds = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, replacement.id));
  replacementCrewHolds = await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, replacement.id));
  assert.equal(quote.workflowStatus, "closed_won");
  assert.ok(replacementVehicleHolds.every(row => row.status === "tentative"));
  assert.ok(replacementCrewHolds.every(row => row.status === "tentative"));
  const oldVehicleAfter = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, fixture.assignment!));
  assert.ok(oldVehicleAfter.every(row => row.status === "released"));
});

test("payment verification preserves the canonical won quote stage", async () => {
  const fixture = await createQuote();
  const window = await addDispatchResources(fixture);
  const assignment = await proposeAssignment({
    quoteId: fixture.quote, moverProfileId: fixture.partner!, vehicleIds: [fixture.vehicle!],
    crewIds: [fixture.crew!], startsAt: window.startsAt, endsAt: window.endsAt, actorId: fixture.admin,
  });
  fixture.assignment = assignment.id;
  await respondToAssignment({
    assignmentId: assignment.id, moverProfileId: fixture.partner!, response: "accepted", actorId: fixture.mover,
  });
  await createService(fixture);
  await updateCollection(fixture.service!, { status: COLLECTION_STATUS.VERIFIED, actorId: fixture.admin, evidenceReference: "synthetic-bank-statement" });
  const [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  const vehicleHolds = await db.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, assignment.id));
  const crewHolds = await db.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, assignment.id));
  assert.equal(quote.workflowStatus, "closed_won");
  assert.ok(vehicleHolds.every(row => row.status === "tentative"));
  assert.ok(crewHolds.every(row => row.status === "tentative"));
});

test("legacy collection verification cannot replace the shared acknowledged-offer payment ledger", async () => {
  const fixture = await createQuote({
    workflowStatus: "awaiting_decision",
    priceClientResponse: null,
    priceProposalVersion: 1,
  });
  const window = await addDispatchResources(fixture);
  await retainedService(fixture);
  await recordCustomerDecision({
    quoteId: fixture.quote,
    decision: "accepted",
    actorId: fixture.customer,
    expectedProposalVersion: 1,
  });
  const service = await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, fixture.quote) });
  assert.ok(service);
  let [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  assert.equal(quote.workflowStatus, "sent");

  const assignment = await proposeAssignment({
    quoteId: fixture.quote,
    moverProfileId: fixture.partner!,
    vehicleIds: [fixture.vehicle!],
    crewIds: [fixture.crew!],
    startsAt: window.startsAt,
    endsAt: window.endsAt,
    actorId: fixture.admin,
  });
  await respondToAssignment({
    assignmentId: assignment.id,
    moverProfileId: fixture.partner!,
    response: "accepted",
    actorId: fixture.mover,
  });
  [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  assert.equal(quote.workflowStatus, "sent");

  await updateCollection(service!.id, { status: COLLECTION_STATUS.VERIFIED, actorId: fixture.admin, evidenceReference: "synthetic-bank-statement" });
  [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  assert.equal(quote.workflowStatus, "sent");
  const history = await db.select().from(quoteStatusHistory).where(eq(quoteStatusHistory.quoteId, fixture.quote));
  assert.equal(history.at(-1)?.toStatus, "sent");
});

test("historical customer acceptance cannot manufacture a service or payment record", async () => {
  const fixture = await createQuote({ workflowStatus: "awaiting_decision", priceClientResponse: null });
  await recordCustomerDecision({ quoteId: fixture.quote, decision: "accepted", actorId: fixture.customer });
  const [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  const services = await db.select().from(operationalServices).where(eq(operationalServices.quoteId, fixture.quote));
  const history = await db.select().from(quoteStatusHistory).where(eq(quoteStatusHistory.quoteId, fixture.quote));
  assert.equal(quote.workflowStatus, "sent");
  assert.equal(services.length, 0);
  assert.equal(history.at(-1)?.toStatus, "sent");
});

test("only one concurrent response can decide the current offer", async () => {
  const fixture = await createQuote({
    workflowStatus: "awaiting_decision",
    priceClientResponse: null,
    priceProposalVersion: 3,
  });
  const responses = await Promise.allSettled([
    recordCustomerDecision({
      quoteId: fixture.quote,
      decision: "accepted",
      actorId: fixture.customer,
      expectedProposalVersion: 3,
    }),
    recordCustomerDecision({
      quoteId: fixture.quote,
      decision: "change_requested",
      note: "Please adjust the date",
      actorId: fixture.customer,
      expectedProposalVersion: 3,
    }),
  ]);
  assert.equal(responses.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(responses.filter(result => result.status === "rejected").length, 1);
  const [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  const decisions = (await db.select().from(quoteCustomerDecisions).where(eq(quoteCustomerDecisions.quoteId, fixture.quote)))
    .filter(d => ["accepted", "change_requested", "rejected"].includes(d.decision));
  assert.equal(decisions.length, 1);
  assert.ok(["accepted", "change_requested"].includes(quote.priceClientResponse || ""));
});

test("customer rejection records evidence but requires supervised structured Lost closure", async () => {
  const fixture = await createQuote({ workflowStatus: "awaiting_decision", priceClientResponse: null });
  await assert.rejects(
    () => recordCustomerDecision({ quoteId: fixture.quote, decision: "rejected", actorId: fixture.customer }),
    /reason is required/,
  );
  await recordCustomerDecision({ quoteId: fixture.quote, decision: "rejected", note: "Budget was not approved", actorId: fixture.customer });
  const [quote] = await db.select().from(quotes).where(eq(quotes.id, fixture.quote));
  assert.equal(quote.workflowStatus, "sent");
  assert.equal(quote.priceClientResponse, "rejected");
});

test("handoff refuses accepted quotes until they are explicitly closed won", async () => {
  const fixture = await createQuote({ workflowStatus: "accepted_pending_booking_payment" });
  await assert.rejects(
    () => handoffAcceptedQuote(fixture.quote, fixture.admin),
    (error: any) => error?.status === 409,
  );
  const services = await db.select().from(operationalServices).where(eq(operationalServices.quoteId, fixture.quote));
  assert.equal(services.length, 0);
});

test("canonical admin transitions reject invalid jumps and require terminal reasons", async () => {
  const fixture = await createQuote({ workflowStatus: "draft", commercialStage: "submitted_new" });
  await assert.rejects(
    () => transitionQuoteStage({ quoteId: fixture.quote, toStage: "closed_won", actorId: fixture.admin }),
    (error: any) => error?.status === 409,
  );
  await assert.rejects(
    () => transitionQuoteStage({ quoteId: fixture.quote, toStage: "cancelled", actorId: fixture.admin }),
    /structured cancellation/,
  );
  const reviewFixture = await createQuote({ workflowStatus: "under_review", priceClientResponse: null });
  await assert.rejects(
    () => transitionQuoteStage({ quoteId: reviewFixture.quote, toStage: "sent", actorId: reviewFixture.admin }),
    /required business action/,
  );
  await assert.rejects(transitionQuoteStage({
    quoteId: fixture.quote,
    toStage: "cancelled",
    actorId: fixture.admin,
    reason: "Duplicate request",
  }), /structured cancellation/);
});

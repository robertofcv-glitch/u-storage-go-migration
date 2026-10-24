import assert from "node:assert/strict";
import test, { before, after } from "node:test";
import { readFile } from "node:fs/promises";
import { eq, and } from "drizzle-orm";
import { db, pool } from "../db";
import { users, userRoles, quotes, adminPermissions, inventoryItems, quoteFinalOfferStates,
  quoteOfferRevisions, quoteCustomerDecisions, operationalServices, serviceCollections } from "@shared/schema";
import { saveFinalReview, prepareFinalOffer, finalReviewContext, sendFinalOffer, assertFinalOfferCurrent, finalOfferRows } from "./finalOffers";
import { recalculateReviewedQuoteEstimate, reopenQuoteForInventoryRevision, recordCustomerDecision, markQuoteOfferDelivered, recordOfferRevision } from "./serviceOperations";
import { commercialEvidence } from "./quoteLifecycle";
import { finalOfferInput, REVIEW_KEYS } from "@shared/finalOffer";
import { DeliveryNeedsReview } from "./durableDelivery";
import { DefinitiveRejection } from "./durableDelivery";
import { reconcileFinalOffer } from "./finalOffers";
import express from "express";
import { registerFinalOfferRouter } from "../finalOfferRouter";

before(async () => {
  await pool.query(await readFile("migrations/0017_quote_commercial_foundation.sql", "utf8"));
  await pool.query(await readFile("migrations/0018_reviewed_final_offers.sql", "utf8"));
  await pool.query(await readFile("migrations/0020_quote_finance.sql", "utf8"));
});
after(() => pool.end());
const details = { originAccess: "Floor 1, elevator yes, parking reserved, entry unrestricted",
  destinationAccess: "Floor 0, elevator none, parking loading zone, entry unrestricted", agreedHours: "09:00–13:00 America/Mexico_City",
  specialRequirements: "No additional special requirements" };
async function fixture() {
  const [actor] = await db.insert(users).values({ email: `final-admin-${crypto.randomUUID()}@example.test`, userType: "admin" }).returning();
  const [customer] = await db.insert(users).values({ email: `final-customer-${crypto.randomUUID()}@example.test`, userType: "client" }).returning();
  await db.insert(adminPermissions).values({ userId: actor.id, isSuperAdmin: true, canManageQuotes: true });
  await db.insert(userRoles).values({ userId: actor.id, role: "admin" });
  await db.insert(userRoles).values({ userId: customer.id, role: "client" });
  const [inserted] = await db.insert(quotes).values({ userId: customer.id, fromAddress: "Origin synthetic address",
    toAddress: "Destination synthetic address", homeSize: "studio", serviceMode: "general_point_to_point", workflowMode: "dispatch",
    moveDate: new Date(Date.now() + 10 * 86400_000), contactName: "Synthetic Customer", contactEmail: customer.email,
    contactPhone: "5550000000", followUpOwnerId: actor.id }).returning();
  const [q] = await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" }).where(eq(quotes.id, inserted.id)).returning();
  await db.insert(inventoryItems).values({ quoteId: q.id, itemName: "Sofa <special>", quantity: 2, room: "Living room", notes: "Wrap carefully" });
  return { actor: actor.id, customer: customer.id, q };
}
async function ready(f: Awaited<ReturnType<typeof fixture>>) {
  await saveFinalReview(f.q.id, { expectedReviewVersion: f.q.quoteReviewVersion, details,
    contactOutcome: "Customer confirmed all details by phone at review", validate: ["inventory", "route", "timing", "contact", "scope"] }, f.actor);
  let q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  await recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor });
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details, contactOutcome: "Customer confirmed all details by phone at review", validate: ["pricing"] }, f.actor);
  return (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
}
function input(q: any, extra: any = {}) {
  return { expectedReviewVersion: q.quoteReviewVersion, amount: "1160.00", currency: "MXN",
    subtotal: "1000.00", taxes: "160.00", fees: "0.00", exclusions: "No crane or storage rental",
    pricingAgreement: { baseAmount: "1000.00", maneuverAdjustment: "0", reason: "Base and scope confirmed with the customer by telephone during review" },
    terms: "Reviewed full-payment terms. Customer acknowledgment required.", policyVersion: "approved-commercial-v1",
    agreedServiceStart: new Date(q.moveDate).toISOString(), serviceTimezone: "America/Mexico_City",
    paymentInstructions: "Use the previously authorized bank transfer instructions; include this quote version as reference.",
    paymentAuthorization: "Finance confirmed existing bank instructions and authorized this request.",
    deadline: new Date(Date.now() + 24 * 3600_000), ...extra };
}
const acceptedTransport = async () => ({ id: "synthetic-provider-accepted-message", state: "accepted" }) as any;
const rejectDb = (pattern: RegExp) => (e: any) => pattern.test(`${e.message} ${e.cause?.message}`);

test("completeness is mandatory and only affected review groups become invalid", async () => {
  const f = await fixture();
  await assert.rejects(prepareFinalOffer(f.q.id, input(f.q), f.actor), /Complete customer validation/);
  const q = await ready(f);
  const c = await finalReviewContext(db, q);
  assert.deepEqual(c.missing, []);
  assert.ok(REVIEW_KEYS.every(k => c.checklist[k]));
  await db.update(quotes).set({ contactPhone: "5551111111" }).where(eq(quotes.id, q.id));
  const changed = await finalReviewContext(db, await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }));
  assert.equal(changed.checklist.contact, false);
  assert.equal(changed.checklist.inventory, true);
  assert.equal(changed.checklist.route, true);
  assert.equal(changed.calculated, true);
  await db.update(inventoryItems).set({ quantity: 3 }).where(eq(inventoryItems.quoteId, q.id));
  const inventoryChanged = await finalReviewContext(db, await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }));
  assert.equal(inventoryChanged.checklist.inventory, false);
  assert.equal(inventoryChanged.checklist.pricing, false);
  assert.equal(inventoryChanged.checklist.contact, false);
  assert.equal(inventoryChanged.checklist.timing, true);
  assert.equal(inventoryChanged.calculated, false);
});

test("review preparation survives reload, is versioned, and phone follow-up never acknowledges a customer revision", async () => {
  const f = await fixture();
  await saveFinalReview(f.q.id, { expectedReviewVersion: 0, details,
    contactOutcome: "", validate: [], preparationDraft: { amount: "1160", taxes: "160",
      terms: "Work in progress", pricingReason: "Awaiting a return call", termsConfirmed: false } }, f.actor);
  let q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(q.finalReview?.preparationDraft.terms, "Work in progress");
  assert.equal(q.finalReview?.preparationDraft.termsConfirmed, false);
  assert.equal((await finalReviewContext(db, q)).checklist.contact, false);
  await assert.rejects(saveFinalReview(q.id, { expectedReviewVersion: 0, details,
    contactOutcome: "Stale caller", validate: [] }, f.actor), /changed/);
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
    contactOutcome: "No answer; follow up tomorrow", validate: [] }, f.actor);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(q.commercialStage, "under_review");
  assert.equal(q.finalReview?.preparationDraft.terms, "Work in progress");
  assert.equal(q.priceClientRespondedAt, null);
  const decisions = await db.select().from(quoteCustomerDecisions).where(eq(quoteCustomerDecisions.quoteId, q.id));
  assert.equal(decisions.length, 0);
});

test("exact maneuver agreements must reconcile to the base once and retain taxes and fees", async () => {
  const f = await fixture();
  const q = await ready(f);
  await assert.rejects(prepareFinalOffer(q.id, input(q, { pricingAgreement: undefined }), f.actor),
    /Document the exact pricing agreement/);
  await assert.rejects(prepareFinalOffer(q.id, input(q, {
    pricingAgreement: { baseAmount: "900", maneuverAdjustment: "200", reason: "Customer confirmed stairs by phone" },
  }), f.actor), /Base amount plus maneuver/);
  const offer = await prepareFinalOffer(q.id, input(q, {
    pricingAgreement: { baseAmount: "900", maneuverAdjustment: "100", reason: "Customer confirmed stairs by phone" },
  }), f.actor);
  assert.equal(offer.amount, "1160.00");
  assert.equal(offer.snapshot?.subtotal, "1000.00");
  assert.equal(offer.snapshot?.taxes, "160.00");
  assert.equal(offer.snapshot?.fees, "0.00");
  assert.equal(offer.snapshot?.pricingAgreement.maneuverAdjustment, "100");
  assert.equal(offer.snapshot?.fingerprintVersion, 2);
});

test("a final service instant cannot bypass blocked dates or the customer's saved window", async () => {
  const f = await fixture();
  let q = await ready(f);
  const day = new Date(q.moveDate!).toISOString().slice(0, 10);
  await db.update(quotes).set({ moveAvailabilityStart: day, moveAvailabilityEnd: day,
    blockedMoveDates: [] }).where(eq(quotes.id, q.id));
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  q = await ready({ ...f, q });
  // The service-day guard must apply even when an instant differs from the preliminary date.
  const date = new Date(q.moveDate!);
  date.setUTCDate(date.getUTCDate() + 2);
  await assert.rejects(prepareFinalOffer(q.id, input(q, { agreedServiceStart: date.toISOString() }), f.actor),
    /outside/);
  const { serviceDayProblem } = await import("@shared/reviewPreparation");
  assert.match(serviceDayProblem(q, date, "America/Mexico_City")!, /outside/);
});
test("prepared snapshots contain exact total, scope, timing, expiry and quote-scoped usable payment request", async () => {
  const f = await fixture(); const q = await ready(f);
  const o = await prepareFinalOffer(q.id, input(q), f.actor);
  assert.equal(o.snapshot!.inventory[0].quantity, 2);
  assert.equal(o.snapshot!.details.originAccess, details.originAccess);
  assert.equal(o.snapshot!.paymentRequirement, "full_payment");
  assert.equal(o.paymentRequest!.quoteId, q.id);
  assert.equal(o.paymentRequest!.amount, o.amount);
  assert.equal(o.paymentRequest!.expiry, o.deadline!.toISOString());
  const state = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }))!;
  assert.equal(state.acceptedAt, null);
  assert.equal(Buffer.from(state.pdfEs, "base64").subarray(0, 4).toString(), "%PDF");
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: Buffer.from(state.pdfEn, "base64") });
  try {
    const { text } = await parser.getText();
    for (const expected of ["1160.00 MXN", "160.00 MXN", "Sofa <special>", "No crane", details.agreedHours,
      o.deadline!.toISOString(), "100%", "approved-commercial-v1", "bank transfer"]) assert.ok(text.includes(expected), expected);
  } finally { await parser.destroy(); }
  assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, q.id))).length, 0);
  await assert.rejects(db.update(quoteOfferRevisions).set({ amount: "1.00" }).where(eq(quoteOfferRevisions.id, o.id)), rejectDb(/append-only/));
  await assert.rejects(db.update(quoteFinalOfferStates).set({ pdfEs: "fake" }).where(eq(quoteFinalOfferStates.offerRevisionId, o.id)), rejectDb(/immutable/));
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!.commercialStage, "under_review");
});
test("concurrent sends use one transport, immutable PDF and recipient; provider accepted is not delivery/read", async () => {
  const f = await fixture(); const q = await ready(f); const o = await prepareFinalOffer(q.id, input(q), f.actor);
  let calls = 0; let payload: any[];
  const transport: any = async (...args: any[]) => { calls++; payload = args; return acceptedTransport(); };
  const outcomes = await Promise.allSettled([sendFinalOffer(q.id, o.id, f.actor, "en", transport), sendFinalOffer(q.id, o.id, f.actor, "en", transport)]);
  assert.ok(outcomes.some(x => x.status === "fulfilled"));
  assert.equal(calls, 1);
  const s = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }))!;
  assert.equal(payload![0], q.contactEmail);
  assert.equal(payload![3].data, s.pdfEn);
  assert.ok(payload![2].includes(o.deadline!.toISOString()));
  assert.ok(payload![2].includes(o.amount));
  assert.ok(s.acceptedAt);
  const sent = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal(sent.commercialStage, "sent");
  assert.equal((await commercialEvidence(db, sent)).currentSend, true);
  await sendFinalOffer(q.id, o.id, f.actor, "en", transport);
  assert.equal(calls, 1);
  assert.equal((await db.select().from(quoteCustomerDecisions).where(eq(quoteCustomerDecisions.offerRevisionId, o.id))).length, 1);
});
test("ambiguous acceptance remains unresolved, blocks blind retries and reissue", async () => {
  const f = await fixture(); const q = await ready(f); const o = await prepareFinalOffer(q.id, input(q), f.actor);
  let calls = 0; const transport: any = async () => { calls++; throw new DeliveryNeedsReview(); };
  await assert.rejects(sendFinalOffer(q.id, o.id, f.actor, "es", transport));
  await assert.rejects(sendFinalOffer(q.id, o.id, f.actor, "es", transport), /unresolved/);
  await assert.rejects(prepareFinalOffer(q.id, input(q), f.actor), /Unresolved/);
  assert.equal(calls, 1);
  const [row] = await finalOfferRows(db, q.id);
  assert.equal(row.deliveryState, "review");
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!.commercialStage, "under_review");
});
test("changed inventory cannot be sent; replacement supersedes stale PDFs and checkout identity", async () => {
  const f = await fixture(); let q = await ready(f); const o = await prepareFinalOffer(q.id, input(q), f.actor);
  await db.update(inventoryItems).set({ quantity: 8 }).where(eq(inventoryItems.quoteId, q.id));
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  await assert.rejects(assertFinalOfferCurrent(db, q, o.id), /details changed/);
  // A stale prepared revision is not sent or charged; refresh affected validations.
  const c = await finalReviewContext(db, q);
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details, contactOutcome: "Customer confirmed eight units", validate: ["inventory", "contact"] }, f.actor);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  await recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor });
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details, contactOutcome: "Customer confirmed eight units", validate: ["pricing"] }, f.actor);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const next = await prepareFinalOffer(q.id, input(q), f.actor);
  assert.ok(next.version > o.version);
  assert.equal(next.snapshot!.inventory[0].quantity, 8);
  await assert.rejects(assertFinalOfferCurrent(db, q, o.id), /stale/);
  assert.ok((await finalOfferRows(db, q.id)).find(x => x.id === o.id).supersededAt);
});
test("hosted links require verification and deactivation/manual reconciliation before customer-requested revision", async () => {
  const f = await fixture(); const q = await ready(f);
  for (const hostedUrl of ["http://pay.example.com/checkout", "https://127.0.0.1/test", "https://user:pass@pay.example.com/x"]) {
    assert.equal(finalOfferInput.safeParse(input(q, { hostedUrl, linkVerification: "Verified recipient and total" })).success, false);
  }
  assert.equal(finalOfferInput.safeParse(input(q, { hostedUrl: "https://pay.example.com/x" })).success, false);
  const o = await prepareFinalOffer(q.id, input(q, { hostedUrl: "https://pay.example.com/x", linkVerification: "Provider account checked for matching recipient, amount, currency and expiry" }), f.actor);
  await sendFinalOffer(q.id, o.id, f.actor, "es", acceptedTransport);
  await assert.rejects(recordCustomerDecision({ quoteId: q.id, decision: "change_requested", note: "More boxes", actorId: f.customer, expectedProposalVersion: o.version }), /deactivation/);
  await db.update(quoteFinalOfferStates).set({ deactivationEvidence: "Provider confirmed link revoked; reviewed finance records show no funds" }).where(eq(quoteFinalOfferStates.offerRevisionId, o.id));
  await recordCustomerDecision({ quoteId: q.id, decision: "change_requested", note: "More boxes", actorId: f.customer, expectedProposalVersion: o.version });
  const changed = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal(changed.commercialStage, "under_review");
  assert.equal(changed.priceProposalAmount, null);
  assert.ok((await finalOfferRows(db, q.id))[0].supersededAt);
  await assert.rejects(assertFinalOfferCurrent(db, changed, o.id), /stale/);
});
test("accepted quote and funds cannot be silently moved to a reissued offer; partial/waived/deferred never confirm", async () => {
  const f = await fixture(); const q = await ready(f); const o = await prepareFinalOffer(q.id, input(q), f.actor);
  await sendFinalOffer(q.id, o.id, f.actor, "es", acceptedTransport);
  await recordCustomerDecision({ quoteId: q.id, decision: "accepted", actorId: f.customer, expectedProposalVersion: o.version });
  assert.equal(await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) }), undefined, "acceptance does not create an operational service");
  // A historical service collection cannot bypass quote-scoped evidence.
  const [service] = await db.insert(operationalServices).values({ quoteId: q.id, customerId: f.customer, snapshot: {}, stage: "on_hold" }).returning();
  await db.insert(serviceCollections).values({ serviceId: service.id, offerRevisionId: o.id, amount: "1160.00", currency: "MXN", method: "manual", status: "pending" });
  const collection = (await db.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, service.id) }))!;
  for (const status of ["waived", "deferred", "awaiting_validation"]) {
    await db.update(serviceCollections).set({ status }).where(eq(serviceCollections.id, collection.id));
    assert.equal((await commercialEvidence(db, await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))).fullyPaid, false);
  }
  await db.update(serviceCollections).set({ status: "verified", amount: "500.00", verifiedAt: new Date() }).where(eq(serviceCollections.id, collection.id));
  assert.equal((await commercialEvidence(db, await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))).fullyPaid, false);
  await assert.rejects(reopenQuoteForInventoryRevision({ quoteId: q.id, actorId: f.actor, expectedReviewVersion: q.quoteReviewVersion, reason: "Try reissue" }), /operational service/);
  assert.equal((await db.query.serviceCollections.findFirst({ where: eq(serviceCollections.id, collection.id) }))!.offerRevisionId, o.id);
});
test("estimate-only offers and caller-asserted sends cannot bypass final review", async () => {
  const f = await fixture();
  await assert.rejects(recordOfferRevision({ quoteId: f.q.id, amount: "100", actorId: f.actor }), /final review/);
  await assert.rejects(markQuoteOfferDelivered({ quoteId: f.q.id, actorId: f.actor, recipient: "other@example.test" }), /provider acceptance/);
});
test("definitive rejection can retry only its original intent; uncertainty cannot be manually accepted", async () => {
  const f = await fixture(); const q = await ready(f); const o = await prepareFinalOffer(q.id, input(q), f.actor);
  let calls = 0; let key: string | undefined;
  const transport: any = async (...args: any[]) => {
    calls++; if (key) assert.equal(args[4], key); key = args[4];
    if (calls === 1) throw new DefinitiveRejection("Synthetic rejection", 400);
    return acceptedTransport();
  };
  await assert.rejects(sendFinalOffer(q.id, o.id, f.actor, "es", transport));
  assert.equal((await finalOfferRows(db, q.id))[0].deliveryState, "failed");
  await assert.rejects(sendFinalOffer(q.id, o.id, f.actor, "en", transport), /original dispatch language/);
  await assert.rejects(reconcileFinalOffer(q.id, o.id, f.actor), /No durable provider acceptance/);
  await sendFinalOffer(q.id, o.id, f.actor, "es", transport);
  assert.equal(calls, 2);
});
test("concurrent preparations monotonically supersede earlier prepared revisions", async () => {
  const f = await fixture(); const q = await ready(f);
  const offers = await Promise.all([prepareFinalOffer(q.id, input(q), f.actor), prepareFinalOffer(q.id, input(q), f.actor)]);
  assert.equal(new Set(offers.map(o => o.version)).size, 2);
  const rows = await finalOfferRows(db, q.id);
  assert.equal(rows.filter(x => !x.supersededAt).length, 1);
});
test("customer agreement creates only a payment-pending booking, and expired offers cannot be accepted", async () => {
  const f = await fixture(); const q = await ready(f); const o = await prepareFinalOffer(q.id, input(q), f.actor);
  await sendFinalOffer(q.id, o.id, f.actor, "es", acceptedTransport);
  await recordCustomerDecision({ quoteId: q.id, actorId: f.customer, decision: "accepted", expectedProposalVersion: o.version });
  const evidence = await commercialEvidence(db, (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!);
  assert.equal(evidence.fullyPaid, false);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!.commercialStage, "sent");
  const other = await fixture(); const q2 = await ready(other);
  const soon = await prepareFinalOffer(q2.id, input(q2, { deadline: new Date(Date.now() + 2000) }), other.actor);
  await sendFinalOffer(q2.id, soon.id, other.actor, "es", acceptedTransport);
  await new Promise(resolve => setTimeout(resolve, 2100));
  await assert.rejects(recordCustomerDecision({ quoteId: q2.id, actorId: other.customer, decision: "accepted", expectedProposalVersion: soon.version }), /expired/);
});
test("customer APIs protect ownership, hide drafts and internal evidence, serve frozen PDFs and block old checkout", async () => {
  const f = await fixture(); const q = await ready(f);
  const o = await prepareFinalOffer(q.id, input(q, { hostedUrl: "https://pay.example.com/request", linkVerification: "Verified recipient, full amount, currency and matching expiry" }), f.actor);
  const app = express();
  // Test-only identities; real production authorization middleware remains active.
  app.use((req, _res, next) => { (req as any).clerkLocalUserId = req.get("x-fixture-user"); next(); });
  app.use("/api", registerFinalOfferRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const port = (server.address() as any).port;
  const get = (path: string, user = f.customer) => fetch(`http://127.0.0.1:${port}/api/client/quotes/${q.id}${path}`, {
    headers: user ? { "x-fixture-user": user } : {}, redirect: "manual",
  });
  try {
    assert.equal((await get("/final-offer", "")).status, 401);
    assert.equal((await get("/final-offer", f.actor)).status, 404);
    assert.equal((await (await get("/final-offer")).json()).offer, null);
    assert.equal((await get(`/final-offers/${o.id}/pdf`)).status, 409);
    await sendFinalOffer(q.id, o.id, f.actor, "en", acceptedTransport);
    const body = await (await get("/final-offer")).json();
    assert.equal(body.offer.version, o.version);
    assert.equal(body.offer.amount, o.amount);
    assert.equal(body.offer.snapshot.inventory[0].quantity, 2);
    assert.equal(body.offer.paymentRequest.linkVerification, undefined);
    assert.equal(body.offer.snapshot.fingerprints, undefined);
    const pdf = await get(`/final-offers/${o.id}/pdf?language=en`);
    assert.equal(pdf.status, 200);
    const state = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }))!;
    assert.equal(Buffer.from(await pdf.arrayBuffer()).toString("base64"), state.pdfEn);
    const checkout = await get(`/final-offers/${o.id}/checkout`);
    assert.equal(checkout.status, 303);
    assert.equal(checkout.headers.get("location"), o.paymentRequest!.hostedUrl);
    await db.update(quoteFinalOfferStates).set({ deactivationEvidence: "Provider revoked hosted request; finance reconciled absence of received funds" }).where(eq(quoteFinalOfferStates.offerRevisionId, o.id));
    assert.equal((await get(`/final-offers/${o.id}/checkout`)).status, 409);
    await reopenQuoteForInventoryRevision({ quoteId: q.id, actorId: f.actor, expectedReviewVersion: q.quoteReviewVersion, reason: "Customer revised inventory" });
    assert.equal((await get(`/final-offers/${o.id}/pdf`)).status, 409);
    assert.equal((await get(`/final-offers/${o.id}/checkout`)).status, 409);
    assert.equal((await (await get("/final-offer")).json()).offer, null);
  } finally { await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
});

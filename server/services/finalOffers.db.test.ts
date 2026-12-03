import assert from "node:assert/strict";
import { historicalCatchup } from "@shared/historicalQuotation";
import { createHash } from "node:crypto";
import test, { before, after, mock } from "node:test";
import { readFile } from "node:fs/promises";
import { eq, and, sql } from "drizzle-orm";
import { db, pool, closeQuoteDatabase } from "../db";
import { quoteAuditContext } from "../quoteAuditContext";
import { users, userRoles, quotes, adminPermissions, inventoryItems, quoteFinalOfferStates,
  quoteOfferRevisions, quoteOfferPaymentWindows, quoteCustomerDecisions, operationalServices, serviceCollections, tokuLinks, tokuOperations,
  platformRoles, platformRoleModules, quoteActivityLog, quoteFollowupAttempts, activityLogs } from "@shared/schema";
import { estimateInputs } from "@shared/estimateEvidence";
import { storage } from "../storage";
import { sharedMailboxKey } from "./supportInboxStore";
import { inboxEnvironment } from "./supportInboxRepository";
import { registerTokuRouter } from "../tokuRouter";
import { offerPayment, outgoingOffer, outgoingPdf, verifyBindingTerms, paymentReadiness } from "./finalOfferPayments";
import { approveOperation, publicLink, hashPayload } from "./toku/links";
import { deliverOperation } from "./toku/worker";
import { TokuError } from "./toku/adapter";
import { fingerprint } from "./durableDelivery";
import { saveReviewCall, saveFinalReview, prepareFinalOffer, finalReviewContext, sendFinalOffer, assertFinalOfferCurrent, finalOfferRows, guidedStandardDefaults, currentGuidedPriceEvidence } from "./finalOffers";
import { recordManualActivity } from "../quoteManualActivityRouter";
import { normalizeTimeline } from "./opportunityTimeline";
import { defaultEditorial, saveEditorial } from "./communicationEditorial";
import { recalculateReviewedQuoteEstimate, reopenQuoteForInventoryRevision, recordCustomerDecision, markQuoteOfferDelivered, recordOfferRevision } from "./serviceOperations";
import { commercialEvidence } from "./quoteLifecycle";
import { finalOfferInput, REVIEW_KEYS } from "@shared/finalOffer";
import { priceDateDraft } from "@shared/reviewPreparation";
import { DeliveryNeedsReview, BeforeProviderDispatch } from "./durableDelivery";
import { DefinitiveRejection } from "./durableDelivery";
import { reconcileFinalOffer } from "./finalOffers";
import express from "express";
import { registerFinalOfferRouter } from "../finalOfferRouter";
import { financeCommand } from "./quoteFinance";
import { cityAppointmentFixture, seedCityTimeFixture } from "../testSupport/cityTimeFixture";
import { seedReviewPricingFixture } from "../testSupport/reviewPricingFixture";
import { formatAppointment, localInput, resolveLocalTime } from "@shared/cityTime";
import { routeCityReview } from "./routeCityReview";
import { seedChangedEstimateEvidence } from "../testSupport/estimateEvidenceFixture";
import pg from "pg";
import { chooseManualSourcing, confirmManualSourcing, currentManualSourcing, manualSourcingSchemaReady,
  confirmManualAssignment, currentManualAssignment, checkManualAssignment, currentManualAssignmentCheck } from "./manualSourcing";
import { manualSourcingCommands, dispatchAssignments, sourcingCommitments, sourcingRounds } from "@shared/schema";
import { renderFinalOfferPreview } from "./finalOffers";
import { finalOfferPdf } from "../finalOfferPdf";
import { finalOfferTestReadiness, sendFinalOfferTest, quoteTestPayload, quoteTestFailure } from "./finalOfferTests";
import { sendAutomatedSupportEmail } from "./supportInboxSend";
import { SUPPORT_MAILBOX, SUPPORT_SENDER_NAME } from "@shared/emailInbox";
import { simpleParser } from "mailparser";
import { registerSourcingRouter } from "../sourcingRouter";
import { directCapacityFixture } from "../testSupport/directCapacityFixture";
import { moverProfiles, companies, partnerParticipation, sourcingLaunch } from "@shared/schema";
import { selectDirect, sourcingSummary, confirmInternalAllocation, cancelDirect, chooseSourcingRoute } from "./quoteSourcing";
import { proposeAssignment, respondToAssignment, releaseAssignment } from "./dispatchService";
import { confirmSyntheticDriver, installSyntheticAllocationGuards } from "../testSupport/serviceAllocationFixture";
import { selectQuoteVehicles } from "./quoteVehicleSelection";
import { salesStage } from "@shared/quoteSalesWorkspace";
import { administrativeProgression, advanceQuoteWithoutSending } from "./quoteAdministrativeProgression";
import { getSentQuoteFollowup } from "./sentQuoteFollowup";

before(async () => {
  // Keep strict-policy regressions active so disabling catch-up restores them.
  historicalCatchup.enabled = false;
  await seedCityTimeFixture(pool);
  await seedReviewPricingFixture(pool);
  await pool.query(`INSERT INTO inventory_categories
    (id,key,label_es,label_en,avg_weight_kg,avg_volume_m3)
    VALUES ('final-offer-load-fixture','final-offer-load-fixture','Inventario sintético','Synthetic inventory',45,2)
    ON CONFLICT (key) DO NOTHING`);
  // Only injected transports below can send: module-level migration isolation
  // remains active. Dynamic runtime gates are exercised explicitly per test.
  process.env.MIGRATION_MODE = "false";
  await pool.query(await readFile("migrations/0017_quote_commercial_foundation.sql", "utf8"));
  await pool.query(await readFile("migrations/0018_reviewed_final_offers.sql", "utf8"));
  await pool.query(await readFile("migrations/0020_quote_finance.sql", "utf8"));
  await pool.query(await readFile("migrations/0021_toku_payments.sql", "utf8"));
  await pool.query(await readFile("migrations/0028_final_offer_payment_binding.sql", "utf8"));
  await installSyntheticAllocationGuards();
});
after(() => pool.end());
const details = { originAccess: "Floor 1, elevator yes, parking reserved, entry unrestricted",
  destinationAccess: "Floor 0, elevator none, parking loading zone, entry unrestricted", agreedHours: "09:00–13:00 America/Mexico_City",
  specialRequirements: "No additional special requirements" };
async function fixture() {
  const [actor] = await db.insert(users).values({ email: `final-admin-${crypto.randomUUID()}@example.test`, userType: "admin" }).returning();
  const [customer] = await db.insert(users).values({ email: `final-customer-${crypto.randomUUID()}@example.test`, userType: "client" }).returning();
  await db.insert(adminPermissions).values({ userId: actor.id, isSuperAdmin: true, canManageQuotes: true });
  await db.insert(userRoles).values([{ userId: actor.id, role: "admin" }, { userId: actor.id, role: "super_admin" },
    { userId: actor.id, role: "client" }]);
  await db.insert(userRoles).values({ userId: customer.id, role: "client" });
  const [inserted] = await db.insert(quotes).values({ userId: customer.id, quoteNumber: `UG-${crypto.randomUUID().slice(0, 8)}`, fromAddress: "Origin synthetic address",
    toAddress: "Destination synthetic address", homeSize: "studio", serviceMode: "general_point_to_point", workflowMode: "dispatch",
    moveDate: new Date(Date.now() + 10 * 86400_000), contactName: "Synthetic Customer", contactEmail: customer.email,
    contactPhone: "+525512345678", followUpOwnerId: actor.id }).returning();
  const [q] = await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" }).where(eq(quotes.id, inserted.id)).returning();
  await db.insert(inventoryItems).values({ quoteId: q.id, itemName: "Sofa <special>", category: "final-offer-load-fixture",
    quantity: 2, room: "Living room", notes: "Wrap carefully" });
  await seedChangedEstimateEvidence(db, q);
  q.finalReview = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!.finalReview;
  return { actor: actor.id, customer: customer.id, q };
}
async function ready(f: Awaited<ReturnType<typeof fixture>>, reviewDetails = details,
  contactOutcome = "Customer confirmed all details by phone at review") {
  await saveFinalReview(f.q.id, { expectedReviewVersion: f.q.quoteReviewVersion, details: reviewDetails,
    preparationDraft: cityAppointmentFixture, contactOutcome, validate: ["inventory", "route", "timing", "contact", "scope"] }, f.actor);
  let q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  await recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor });
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details: reviewDetails, contactOutcome, validate: ["pricing"] }, f.actor);
  return (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
}
function input(q: any, extra: any = {}) {
  return { ...cityAppointmentFixture, expectedReviewVersion: q.quoteReviewVersion, amount: "1160.00", currency: "MXN",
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
async function duringCatchup(run: () => Promise<void>) {
  const previous = historicalCatchup.enabled;
  historicalCatchup.enabled = true;
  try { await run(); } finally { historicalCatchup.enabled = previous; }
}

test("past service dates warn but allow current preparation and duplicate-safe customer sending", async () => duringCatchup(async () => {
  const f = await fixture();
  const past = new Date(Date.now() - 7 * 86400_000);
  await db.update(quotes).set({ moveDate: past }).where(eq(quotes.id, f.q.id));
  f.q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const q = await ready(f);
  const body = input(q, { paymentInstructions: "", paymentAuthorization: undefined,
    deadline: new Date(Date.now() - 86400_000) });
  const before = Date.now();
  const offer = await prepareFinalOffer(q.id, body, f.actor);
  assert.equal(offer.snapshot.historicalService.serviceDate, past.toISOString());
  assert.ok(new Date(offer.snapshot.historicalService.preparedAt).getTime() >= before);
  assert.equal(offer.deadline!.getTime(), body.deadline.getTime());
  assert.match(renderFinalOfferPreview(offer, "es"), /fecha del servicio ya pasó/);
  let calls = 0;
  const transport = async () => { calls++; return acceptedTransport(); };
  await sendFinalOffer(q.id, offer.id, f.actor, "es", transport);
  await sendFinalOffer(q.id, offer.id, f.actor, "es", transport);
  assert.equal(calls, 1);
  const window = await db.query.quoteOfferPaymentWindows.findFirst({
    where: eq(quoteOfferPaymentWindows.offerRevisionId, offer.id),
  });
  assert.equal(window!.expiresAt.getTime(), offer.deadline!.getTime());
  const sent = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal(sent.moveDate!.getTime(), past.getTime());
  assert.ok(sent.priceProposedAt!.getTime() >= before);
  assert.equal(sent.commercialStage, "sent");
  assert.equal((await commercialEvidence(db, sent)).hasFundsOrUncertainty, false);
  assert.equal(await (await import("./quoteFinance")).expireQuotePayments(), 0,
    "Catch-up must not automatically expire or close the backfilled commercial record");
  assert.equal(await (await import("./serviceOperations")).expireCollections(), 0,
    "Catch-up must not automatically expire service collections");
  await assert.rejects(financeCommand(q.id, { action: "confirm_booking", offerRevisionId: offer.id,
    reason: "Cannot fabricate historical payment or customer consent" }, f.actor));
}));

test("expired historical revisions require an explicit fresh preparation without altering the old document", async () => {
  const f = await fixture();
  await db.update(quotes).set({ moveDate: new Date(Date.now() - 7 * 86400_000) }).where(eq(quotes.id, f.q.id));
  f.q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const q = await ready(f), body = input(q, { paymentInstructions: "", paymentAuthorization: undefined,
    deadline: new Date(Date.now() + 1500) });
  let old!: Awaited<ReturnType<typeof prepareFinalOffer>>;
  await duringCatchup(async () => { old = await prepareFinalOffer(q.id, body, f.actor); });
  const oldRows = (await finalOfferRows(db, q.id))[0];
  await new Promise(resolve => setTimeout(resolve, Math.max(0, old.deadline!.getTime() - Date.now()) + 25));
  const current = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  await assert.rejects(assertFinalOfferCurrent(db, current, old.id), /vigencia.*terminó/);
  let replacement!: Awaited<ReturnType<typeof prepareFinalOffer>>;
  await duringCatchup(async () => { replacement = await prepareFinalOffer(q.id,
    { ...body, deadline: new Date(Date.now() + 86400_000) }, f.actor); });
  assert.notEqual(replacement.id, old.id);
  assert.ok(replacement.version > old.version);
  const retained = (await finalOfferRows(db, q.id)).find(row => row.id === old.id)!;
  assert.equal(retained.pdfEs, oldRows.pdfEs);
  assert.equal(retained.pdfEn, oldRows.pdfEn);
  assert.ok(retained.supersededAt);
  await assert.rejects(sendFinalOffer(q.id, old.id, f.actor, "es", acceptedTransport), /reemplazada/);
});

test("route image preparation runs before freezing, replays without another lookup and preserves exact stored evidence", async () => {
  const f = await fixture(), q = await ready(f);
  const { default: sharp } = await import("sharp");
  const { createHash } = await import("node:crypto");
  const { routeInputHash } = await import("./finalOfferRouteImage");
  const png = await sharp({ create: { width: 1024, height: 512, channels: 3, background: "#dddddd" } }).png().toBuffer();
  let lookups = 0;
  const provider = async (from: string, to: string) => {
    lookups++;
    assert.equal(from, q.fromAddress); assert.equal(to, q.toAddress);
    assert.equal((await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, q.id))).length, 0);
    return { state: "ready" as const, provider: "geoapify" as const, dataUrl: `data:image/png;base64,${png.toString("base64")}`,
      sha256: createHash("sha256").update(png).digest("hex"), inputHash: routeInputHash(from, to),
      width: 1024, height: 512, attribution: "© OpenStreetMap contributors · Powered by Geoapify" };
  };
  const body = input(q, { paymentInstructions: "", paymentAuthorization: undefined });
  const offer = await prepareFinalOffer(q.id, body, f.actor, provider);
  const original = JSON.stringify(offer.snapshot);
  const stored = (await finalOfferRows(db, q.id))[0];
  assert.equal(offer.snapshot.presentation.routeImage, offer.snapshot.routeImage.dataUrl);
  assert.match(renderFinalOfferPreview(offer, "es"), /data-final-offer-route=/);
  assert.equal((await prepareFinalOffer(q.id, body, f.actor, provider)).id, offer.id);
  assert.equal(lookups, 1);
  await sendFinalOffer(q.id, offer.id, f.actor, "es", (async (_to: string, _subject: string, html: string) => {
    assert.match(html, /data-final-offer-route=/);
    return acceptedTransport();
  }) as any);
  const after = (await finalOfferRows(db, q.id))[0];
  assert.equal(JSON.stringify(after.snapshot), original);
  assert.equal(after.pdfEs, stored.pdfEs);
});

test("provider failure freezes a usable no-map revision, and missing phone does not block email", async () => {
  const f = await fixture();
  await db.update(quotes).set({ contactPhone: "" }).where(eq(quotes.id, f.q.id));
  const q = await ready(f);
  let lookups = 0;
  const provider = async () => { lookups++; throw new Error("synthetic provider timeout"); };
  const body = input(q, { paymentInstructions: "", paymentAuthorization: undefined });
  const offer = await prepareFinalOffer(q.id, body, f.actor, provider);
  assert.equal(offer.snapshot.routeImage.state, "unavailable");
  assert.equal(offer.snapshot.presentation.routeImage, null);
  const html = renderFinalOfferPreview(offer, "es");
  assert.match(html, /Imagen de ruta no disponible/);
  assert.match(html, /Origin synthetic address/);
  assert.match(html, /Destination synthetic address/);
  assert.equal((await prepareFinalOffer(q.id, body, f.actor, provider)).id, offer.id);
  assert.equal(lookups, 1, "provider recovery never retrofits an already frozen fallback");
  await sendFinalOffer(q.id, offer.id, f.actor, "es", acceptedTransport as any);
  assert.ok((await finalOfferRows(db, q.id))[0].acceptedAt);
});

test("contact edits during image preparation cannot freeze a silently replaced destination", async () => {
  const f = await fixture(), q = await ready(f);
  await assert.rejects(prepareFinalOffer(q.id, input(q), f.actor, async () => {
    // This update would block if preparation held its quote transaction over IO.
    await db.update(quotes).set({ contactEmail: "changed-during-route@example.test" }).where(eq(quotes.id, q.id));
    return { state: "unavailable", reason: "unavailable" };
  }), /changed|cambió|contact|missing|details/i);
  assert.equal((await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, q.id))).length, 0);
});

test("manual WhatsApp revalidates prepared or sent final revisions without fabricating delivery", async () => {
  const f = await fixture();
  const q = await ready(f);
  const o = await prepareFinalOffer(q.id, input(q, { paymentInstructions: "", paymentAuthorization: undefined }), f.actor);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as any).clerkLocalUserId = req.get("x-fixture-user"); next(); });
  app.use("/api", registerFinalOfferRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const call = (path: string, body?: any, actor = f.actor) => fetch(
    `${base}/api/admin/quotes/${q.id}/final-offers/${o.id}/${path}`, {
      method: body ? "POST" : "GET", headers: { "x-fixture-user": actor, Origin: base, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  try {
    assert.equal((await call("share", undefined, f.customer)).status, 403);
    const provisional = await call("share");
    assert.equal(provisional.status, 200);
    const preparedShare = await provisional.json();
    assert.equal(preparedShare.sentByApplication, false);
    assert.match(preparedShare.message, /PDF/);
    assert.doesNotMatch(preparedShare.message, /quote-access/);
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!.commercialStage, "under_review");
    assert.equal((await call("send", { language: "es" })).status, 400, "send confirmation must bind its reviewed recipient");
    const wrong = await call("send", { language: "es",
      recipientBinding: { name: "Wrong recipient", email: q.contactEmail, phone: q.contactPhone } });
    assert.equal(wrong.status, 409);
    let calls = 0;
    await assert.rejects(sendFinalOffer(q.id, o.id, f.actor, "es", async () => {
      calls++; return acceptedTransport();
    }, { name: "Wrong recipient", email: q.contactEmail!, phone: q.contactPhone! }), /contacto cambió/);
    assert.equal(calls, 0, "a changed confirmation cannot reach any transport");
    await sendFinalOffer(q.id, o.id, f.actor, "es", acceptedTransport);
    const before = {
      quote: await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }),
      offer: await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, o.id) }),
      state: await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }),
      decisions: await db.select().from(quoteCustomerDecisions).where(eq(quoteCustomerDecisions.quoteId, q.id)),
      activity: await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, q.id)),
    };
    const response = await call("share");
    assert.equal(response.status, 200);
    const preview = await response.json();
    assert.equal(preview.recipientName, q.contactName);
    assert.equal(preview.displayPhone, "+525512345678");
    assert.equal(new URL(preview.waUrl).pathname, "/525512345678");
    assert.equal(new URL(preview.waUrl).searchParams.get("text"), preview.message);
    assert.ok(preview.message.includes(`/quote-access?reference=${q.quoteNumber}`));
    assert.ok(!preview.message.includes(q.id));
    assert.ok(!preview.message.includes(q.contactEmail!));
    const confirmed = await call("share-check", { payloadHash: preview.payloadHash });
    assert.equal(confirmed.status, 200);
    assert.deepEqual(await confirmed.json(), preview);
    assert.equal((await call("share-check", { payloadHash: "0".repeat(64) })).status, 409);
    assert.deepEqual(await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }), before.quote);
    assert.deepEqual(await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, o.id) }), before.offer);
    assert.deepEqual(await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }), before.state);
    assert.deepEqual(await db.select().from(quoteCustomerDecisions).where(eq(quoteCustomerDecisions.quoteId, q.id)), before.decisions);
    assert.deepEqual(await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, q.id)), before.activity);
    await db.update(quotes).set({ contactPhone: "+525587654321" }).where(eq(quotes.id, q.id));
    const drift = await call("share-check", { payloadHash: preview.payloadHash });
    assert.equal(drift.status, 409);
    assert.match((await drift.json()).message, /contacto cambió/);
    assert.deepEqual(await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, o.id) }), before.offer);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("blank optional access, scope and call notes allow preparation and one explicit customer send", async () => {
  const f = await fixture();
  const q = await ready(f, { ...details, originAccess: "", destinationAccess: "", specialRequirements: "" }, "");
  const c = await finalReviewContext(db, q);
  assert.deepEqual(c.missing, []);
  assert.ok(REVIEW_KEYS.every(key => c.checklist[key]));
  const offer = await prepareFinalOffer(q.id, input(q, { terms: "", exclusions: "", policyVersion: undefined,
    paymentInstructions: "", paymentAuthorization: undefined }), f.actor);
  assert.equal(offer.snapshot.contractMode, "common_policy");
  assert.equal(offer.snapshot.terms, ""); assert.equal(offer.snapshot.exclusions, "");
  let sends = 0;
  const transport = async () => { sends++; return acceptedTransport(); };
  const results = await Promise.allSettled([1, 2, 3].map(() => sendFinalOffer(q.id, offer.id, f.actor, "es", transport)));
  assert.ok(results.some(result => result.status === "fulfilled" && result.value.state === "accepted"));
  for (const result of results) if (result.status === "rejected")
    assert.match(result.reason.message, /Send outcome unresolved/, "an in-flight exact claim blocks parallel dispatch");
  assert.equal((await sendFinalOffer(q.id, offer.id, f.actor, "es", transport)).state, "accepted",
    "a later retry returns retained acceptance without sending again");
  assert.equal(sends, 1);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!.commercialStage, "sent");
});

async function manualFixture(reviewDetails = details, contactOutcome?: string) {
  const f = await fixture();
  let q = await ready(f, reviewDetails, contactOutcome);
  const reload = async () => q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const fields = () => ({ key: crypto.randomUUID(), expectedVersion: q.sourcingVersion,
    expectedReviewVersion: q.quoteReviewVersion, expectedCommercialVersion: q.commercialVersion });
  await chooseManualSourcing(q.id, { ...fields(), route: "manual", reason: "Deliberately arrange Mover after payment" }, f.actor);
  q = await reload();
  const approved = input(q);
  const draft = { ...cityAppointmentFixture, amount: "1500.00", subtotal: "1500.00", baseAmount: "1500.00",
    baseSubtotal: "1500.00", currency: "MXN", taxes: "0", fees: "0", maneuverAdjustment: "0",
    pricingReason: "Reviewed explicit customer price outside preliminary range",
    terms: approved.terms, exclusions: approved.exclusions, paymentInstructions: approved.paymentInstructions,
    paymentAuthorization: approved.paymentAuthorization, paymentProvider: "existing", policyVersion: approved.policyVersion,
    termsConfirmed: true, agreedServiceStart: localInput(new Date(Date.now() + 15 * 86400000), "America/Mexico_City"),
    serviceTimezone: "America/Mexico_City", serviceDisambiguation: "" as const,
    scheduleDifferenceAcknowledged: true, scheduleDifferenceReason: "Customer explicitly agreed a date outside the original window" };
  const save = async (overrides = {}) => {
    await reload();
    let assignment = await currentManualAssignment(db, q);
    if (!assignment) {
      assignment = await confirmManualAssignment(q.id, { ...fields(), route: "manual",
        reason: "Commercial deliberately arranged assignment outside the platform" }, f.actor);
      await reload();
    }
    if (!await currentManualAssignmentCheck(db, q, assignment)) {
      await checkManualAssignment(q.id, { ...fields(), assignmentId: assignment.id, checked: true }, f.actor);
      await reload();
    }
    await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details: q.finalReview?.details || details, validate: [],
      guidedStep: "price", preparationDraft: { ...draft, ...overrides } }, f.actor);
    q = await reload(); return q;
  };
  const confirm = async (overrides = {}) => confirmManualSourcing(q.id, {
      ...fields(), agreementId: q.finalReview!.guidedPriceEvidence?.id || crypto.randomUUID(),
      reason: "Commercial deliberately authorized sending with Mover pending", acknowledged: true, ...overrides,
    }, f.actor);
  const payload = () => input(q, { guided: true, amount: draft.amount, subtotal: draft.amount,
    baseSubtotal: draft.baseSubtotal, taxes: "0", fees: "0",
    pricingAgreement: { baseAmount: draft.baseAmount, maneuverAdjustment: "0", reason: draft.pricingReason },
    agreedServiceStart: resolveLocalTime(draft.agreedServiceStart, draft.serviceTimezone).toISOString(),
    agreedServiceLocal: draft.agreedServiceStart, deadline: undefined });
  return { ...f, reload, save, confirm, fields, payload, get q() { return q; } };
}

test("manual appointment editing retains price, requires reconfirmation and freezes the new exact appointment", async () => {
  const f = await manualFixture();
  await f.save();
  const originalDraft = structuredClone(f.q.finalReview!.preparationDraft);
  await f.confirm();
  const original = await prepareFinalOffer(f.q.id, f.payload(), f.actor);
  await f.reload();
  const originalSnapshot = structuredClone(original.snapshot);
  const edit = (version: number) => saveFinalReview(f.q.id, {
    expectedReviewVersion: version, details: f.q.finalReview!.details, validate: [], agreementAction: "edit",
  }, f.actor);
  await assert.rejects(edit(f.q.quoteReviewVersion - 1), /changed/);
  await f.reload();
  assert.ok(f.q.finalReview!.guidedPriceEvidence);
  await edit(f.q.quoteReviewVersion);
  await f.reload();
  assert.equal(f.q.finalReview!.guidedPriceEvidence, null);
  assert.deepEqual(f.q.finalReview!.preparationDraft, originalDraft, "editing retires authority, not saved values");
  await assert.rejects(assertFinalOfferCurrent(db, f.q, original.id));
  const appointment = localInput(new Date(Date.now() + 17 * 86400000), "America/Mexico_City");
  await f.save({ agreedServiceStart: appointment });
  assert.equal(f.q.finalReview!.preparationDraft.amount, originalDraft.amount);
  const instant = resolveLocalTime(appointment, "America/Mexico_City").toISOString();
  assert.equal(f.q.finalReview!.guidedPriceEvidence.appointmentInstant, instant);
  await assert.rejects(assertFinalOfferCurrent(db, f.q, original.id), /./);
  await f.confirm();
  const renewed = await prepareFinalOffer(f.q.id, { ...f.payload(),
    agreedServiceStart: instant, agreedServiceLocal: appointment }, f.actor);
  assert.equal(renewed.amount, original.amount);
  assert.equal(renewed.snapshot.agreedServiceStart, instant);
  assert.notEqual(renewed.snapshot.guidedAgreementId, original.snapshot.guidedAgreementId);
  assert.deepEqual((await db.query.quoteOfferRevisions.findFirst({
    where: eq(quoteOfferRevisions.id, original.id),
  }))!.snapshot, originalSnapshot, "an earlier frozen offer is never rewritten");
  assert.match(renderFinalOfferPreview(renewed, "es"), new RegExp(formatAppointment(instant,
    { timezone: "America/Mexico_City" }, "es").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("historical contract and collection drafts are retained read-only without gating the current manual price or new offer", async () => {
  const f = await manualFixture();
  const archived = { terms: "Condiciones particulares históricas", exclusions: "Exclusión histórica",
    termsConfirmed: false, policyVersion: "previous-policy", paymentInstructions: "Old unverified account",
    paymentAuthorization: "", paymentProvider: "existing" };
  await db.update(quotes).set({ finalReview: { ...f.q.finalReview,
    preparationDraft: { ...f.q.finalReview?.preparationDraft, ...archived } } }).where(eq(quotes.id, f.q.id));
  await f.save({ terms: "Unwanted replacement", exclusions: "Unwanted replacement", termsConfirmed: true });
  for (const [key, value] of Object.entries(archived)) assert.equal(f.q.finalReview!.preparationDraft[key], value);
  assert.ok(currentGuidedPriceEvidence(f.q, await finalReviewContext(db, f.q)));
  const offer = await prepareFinalOffer(f.q.id, { ...f.payload(), terms: undefined, exclusions: undefined,
    policyVersion: "", paymentInstructions: "", paymentAuthorization: undefined,
    manualAgreementId: f.q.finalReview!.guidedPriceEvidence.id }, f.actor);
  assert.equal(offer.snapshot.contractMode, "common_policy");
  assert.equal(offer.snapshot.terms, ""); assert.equal(offer.snapshot.exclusions, "");
  assert.equal(offer.paymentRequest!.method, "no_link");
  assert.doesNotMatch(renderFinalOfferPreview(offer, "es"), /históric|Old unverified|<h2[^>]*>Exclusiones/);
  await f.reload();
  assert.equal(f.q.finalReview!.preparationDraft.termsConfirmed, false, "no historical approval is fabricated");
});

test("old unsent custom offers require explicit reprepare without rewriting their snapshot or original PDF", async () => {
  const f = await fixture(); let q = await ready(f);
  const original = await prepareFinalOffer(q.id, input(q, { paymentInstructions: "", paymentAuthorization: undefined }), f.actor);
  const snapshot = { ...original.snapshot, contractMode: undefined, terms: "Términos históricos particulares",
    exclusions: "Exclusión particular anterior" };
  const [legacy] = await db.insert(quoteOfferRevisions).values({ quoteId: q.id, version: original.version + 1,
    amount: original.amount, currency: original.currency, terms: snapshot.terms,
    paymentTerms: "", deadline: original.deadline, preparedAt: original.preparedAt,
    snapshot, paymentRequest: { ...original.paymentRequest, preparationHash: "historical-preparation" } }).returning();
  const [pdfEs, pdfEn] = await Promise.all([finalOfferPdf(legacy, "es"), finalOfferPdf(legacy, "en")]);
  await db.insert(quoteFinalOfferStates).values({ quoteId: q.id, offerRevisionId: legacy.id, sendKey: `final-offer:${legacy.id}`,
    pdfEs: pdfEs.toString("base64"), pdfEn: pdfEn.toString("base64") });
  await db.update(quotes).set({ priceProposalVersion: legacy.version }).where(eq(quotes.id, q.id));
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  await assert.rejects(assertFinalOfferCurrent(db, q, legacy.id), /Prepara una nueva revisión/);
  const renewed = await prepareFinalOffer(q.id, input(q, { paymentInstructions: "", paymentAuthorization: undefined }), f.actor);
  assert.equal(renewed.snapshot.contractMode, "common_policy");
  assert.ok(renewed.version > legacy.version);
  const retained = (await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, legacy.id) }))!;
  assert.deepEqual(retained.snapshot, JSON.parse(JSON.stringify(snapshot)));
  const state = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, legacy.id) }))!;
  assert.ok(state.supersededAt); assert.equal(state.acceptedAt, null);
  assert.equal(state.pdfEs, pdfEs.toString("base64")); assert.equal(state.pdfEn, pdfEn.toString("base64"));
});

const selfTestMailboxCutoff = new Date(Date.now() - 3600_000);
for (const historical of [false, true]) test(`send-to-self preserves the exact Spanish preview/PDF and every customer lifecycle field (${historical ? "historical expired" : "current"})`, async () => {
  const f = await fixture();
  if (historical) {
    await db.update(quotes).set({ moveDate: new Date(Date.now() - 7 * 86400_000) }).where(eq(quotes.id, f.q.id));
    f.q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  }
  const q = await ready(f);
  let o!: Awaited<ReturnType<typeof prepareFinalOffer>>;
  const prepare = async () => {
    o = await prepareFinalOffer(q.id, input(q, { paymentInstructions: "", paymentAuthorization: undefined,
      ...(historical ? { deadline: new Date(Date.now() - 86400_000) } : {}) }), f.actor);
  };
  if (historical) await duringCatchup(prepare); else await prepare();
  const account = (await db.query.users.findFirst({ where: eq(users.id, f.actor) }))!;
  const actor = { id: f.actor, verifiedEmail: account.email! };
  const originalState = await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) });
  const originalQuote = await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) });
  const originalOffer = await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, o.id) });
  let calls = 0;
  const raws: string[] = [];
  const provider: any = {
    connections: async () => [{ id: "quote-test-fixture" }],
    profile: async () => ({ emailAddress: SUPPORT_MAILBOX }),
    send: async (raw: string) => { calls++; raws.push(raw); return { id: `synthetic-test-${calls}`, threadId: `synthetic-thread-${calls}` }; },
  };
  const transport: typeof sendAutomatedSupportEmail = (to, subject, html, attachment, intent, context) => {
    assert.equal(html, renderFinalOfferPreview(outgoingOffer(o, originalState), "es"));
    assert.equal(context?.quoteId, undefined, "tests must not enter customer activity");
    assert.equal(context?.sourceQuoteId, q.id, "source cutoff policy remains independent of timeline linkage");
    return sendAutomatedSupportEmail(to, subject, html, attachment, intent, context, provider);
  };
  const oldMode = process.env.SUPPORT_INBOX_STORE_MODE;
  process.env.SUPPORT_INBOX_STORE_MODE = "replit-production";
  await pool.query(`INSERT INTO support_store_identity(id) VALUES('ustorage-go-support') ON CONFLICT DO NOTHING`);
  await pool.query(`INSERT INTO support_mailboxes(id,address,sender_name,connection_id,environment,cutoff,
    read_enabled,send_enabled,verified_at,transactional_policy,activation_recipient,approved_by,approval_digest)
    VALUES('email:development',$1,$2,'quote-test-fixture','development',$4,true,true,now(),'allow',$3,'fixture','fixture')
    ON CONFLICT(id) DO UPDATE SET activation_recipient=EXCLUDED.activation_recipient,
      send_enabled=true, read_enabled=true, verified_at=EXCLUDED.verified_at, transactional_policy='allow'`,
    [SUPPORT_MAILBOX, SUPPORT_SENDER_NAME, actor.verifiedEmail, selfTestMailboxCutoff]);
  const { mailboxTransaction, ensureSharedMailbox } = await import("./supportInboxRepository");
  await mailboxTransaction(async (c, m) => ensureSharedMailbox(c, m!));
  try {
    const readiness = await finalOfferTestReadiness(q.id, o.id, actor);
    assert.equal(readiness.ready, true, "customer is not the controlled recipient, but administrator is");
    assert.equal(readiness.recipient, actor.verifiedEmail);
    const command = { intent: readiness.intent, payloadHash: readiness.payloadHash };
    await pool.query("ALTER TABLE delivery_operations RENAME TO fixture_unavailable_delivery_operations");
    try {
      const unavailable = await sendFinalOfferTest(q.id, o.id, actor, command, transport);
      assert.equal(unavailable.state, "review", "unreadable prior evidence never proves a prior attempt unsent");
      assert.equal(calls, 0);
    } finally {
      await pool.query("ALTER TABLE fixture_unavailable_delivery_operations RENAME TO delivery_operations");
    }
    await pool.query(`CREATE FUNCTION fixture_test_intent_denied() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.provider='quote-email-test' THEN RAISE EXCEPTION 'private fixture' USING ERRCODE='42501'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER fixture_test_intent_denied BEFORE INSERT ON delivery_operations FOR EACH ROW EXECUTE FUNCTION fixture_test_intent_denied()`);
    try {
      const blocked = await sendFinalOfferTest(q.id, o.id, actor, command, transport);
      assert.equal(blocked.state, "blocked");
      assert.match((blocked as any).reason, /registro de entregas/);
      assert.match((blocked as any).supportReference, /^[a-f0-9-]{36}$/);
      assert.equal(calls, 0, "outer storage failure never reaches Gmail");
    } finally {
      await pool.query("DROP TRIGGER fixture_test_intent_denied ON delivery_operations; DROP FUNCTION fixture_test_intent_denied()");
    }
    const results = await Promise.all([1, 2, 3].map(() => sendFinalOfferTest(q.id, o.id, actor, command, transport)));
    assert.ok(results.every(r => r.state === "accepted"));
    assert.equal(calls, 1);
    const mime = await simpleParser(Buffer.from(raws[0], "base64url"));
    assert.deepEqual((mime.to as any).value.map((a: any) => a.address), [actor.verifiedEmail]);
    assert.equal(mime.cc, undefined); assert.equal(mime.bcc, undefined);
    const expected = quoteTestPayload(o, originalState, actor.verifiedEmail);
    assert.equal(mime.subject, expected.subject);
    assert.match(mime.subject!, /^\[PRUEBA\] Cotización final/);
    assert.equal(mime.from?.value[0].address, SUPPORT_MAILBOX);
    assert.equal(mime.replyTo?.value[0].address, SUPPORT_MAILBOX);
    const pdf = mime.attachments.find(a => a.contentType === "application/pdf")!;
    assert.equal(pdf.filename, expected.attachment.filename);
    assert.equal(pdf.content.toString("base64"), outgoingPdf(originalState, "es"));
    // MIME embeds the same brand logo; all remaining HTML is the reviewed version.
    assert.match(String(mime.html), /Synthetic Customer/);
    assert.doesNotMatch(String(mime.html), new RegExp(actor.verifiedEmail));
    assert.match(String(mime.html), /El enlace de pago se proporcionará por separado/);
    assert.equal((await pool.query("SELECT count(*)::int n FROM support_tickets WHERE quote_id=$1", [q.id])).rows[0].n, 0);
    assert.deepEqual(await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }), originalQuote);
    assert.deepEqual(await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, o.id) }), originalOffer);
    assert.deepEqual(await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }), originalState);
    assert.equal((await db.select().from(quoteCustomerDecisions).where(eq(quoteCustomerDecisions.quoteId, q.id))).length, 0);
    await pool.query("UPDATE delivery_operations SET state='review' WHERE key=$1", [readiness.intent]);
    await pool.query("UPDATE support_email_messages SET state='pending' WHERE template_key='quote_pdf_test'");
    assert.equal((await finalOfferTestReadiness(q.id, o.id, actor)).outcome?.state, "accepted",
      "nested committed Gmail acceptance resolves rolled-back support writes");
    await pool.query("UPDATE support_email_messages SET state='accepted' WHERE template_key='quote_pdf_test'");
    assert.equal((await finalOfferTestReadiness(q.id, o.id, actor)).outcome?.state, "accepted",
      "exact retained inbox acceptance resolves a lost local result without another provider call");
    assert.equal((await sendFinalOfferTest(q.id, o.id, actor, command, transport)).state, "accepted");
    assert.equal(calls, 1);
    // A deliberate repeat needs a separate next intent; the original stays idempotent.
    const next = await finalOfferTestReadiness(q.id, o.id, actor);
    assert.notEqual(next.intent, readiness.intent);
    await sendFinalOfferTest(q.id, o.id, actor, { intent: next.intent, payloadHash: next.payloadHash }, transport);
    assert.equal(calls, 2);
    await sendFinalOfferTest(q.id, o.id, actor, command, transport);
    assert.equal(calls, 2);
    await pool.query("UPDATE support_mailboxes SET activation_recipient=$1", [f.q.contactEmail]);
    assert.equal((await finalOfferTestReadiness(q.id, o.id, actor)).ready, false);
    assert.equal((await sendFinalOfferTest(q.id, o.id, actor,
      { intent: (await finalOfferTestReadiness(q.id, o.id, actor)).intent, payloadHash: next.payloadHash }, transport)).state, "blocked");
    assert.equal(calls, 2);
    await pool.query("UPDATE support_mailboxes SET activation_recipient=$1", [actor.verifiedEmail]);
    const attempt = async (send: typeof sendAutomatedSupportEmail) => {
      const r = await finalOfferTestReadiness(q.id, o.id, actor);
      return sendFinalOfferTest(q.id, o.id, actor, { intent: r.intent, payloadHash: r.payloadHash }, send);
    };
    let rejectedCalls = 0;
    assert.equal((await attempt(async () => { rejectedCalls++; throw new DefinitiveRejection(); })).state, "failed");
    assert.equal((await attempt(async () => { rejectedCalls++; throw Object.assign(new Error(), { code: "OUTBOUND_PAUSED" }); })).state, "blocked");
    assert.equal((await attempt(async () => { rejectedCalls++; throw new Error("socket outcome unknown"); })).state, "review");
    const uncertain = await finalOfferTestReadiness(q.id, o.id, actor);
    assert.equal(uncertain.ready, false);
    assert.equal(uncertain.outcome?.state, "review");
    await pool.query("UPDATE delivery_operations SET payload_hash=$2 WHERE key=$1", [uncertain.intent, "0".repeat(64)]);
    const retainedIdentity = await finalOfferTestReadiness(q.id, o.id, actor);
    assert.equal(retainedIdentity.intent, uncertain.intent);
    assert.equal(retainedIdentity.payloadHash, "0".repeat(64), "unknown outcomes retain the saved hash, not newly rendered content");
    await pool.query("UPDATE delivery_operations SET payload_hash=$2 WHERE key=$1", [uncertain.intent, uncertain.payloadHash]);
    assert.equal((await sendFinalOfferTest(q.id, o.id, actor,
      { intent: uncertain.intent, payloadHash: uncertain.payloadHash }, transport)).state, "review");
    await assert.rejects(sendFinalOfferTest(q.id, o.id, actor,
      { intent: uncertain.intent!.replace(/:\d+$/, ":6"), payloadHash: uncertain.payloadHash }, transport), /incierta/);
    assert.equal(rejectedCalls, 3); assert.equal(calls, 2);
    await pool.query("UPDATE delivery_operations SET state='sending',lease_until=now()+interval '1 minute' WHERE key=$1", [uncertain.intent]);
    assert.equal((await finalOfferTestReadiness(q.id, o.id, actor)).outcome?.state, "pending");
    await pool.query("UPDATE delivery_operations SET lease_until=now()-interval '1 minute' WHERE key=$1", [uncertain.intent]);
    assert.equal((await finalOfferTestReadiness(q.id, o.id, actor)).outcome?.state, "review");
    if (!historical) {
      // Actual customer delivery remains separate from administrator tests.
      await sendFinalOffer(q.id, o.id, f.actor, "es", acceptedTransport);
      const delivered = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
      assert.equal(delivered.commercialStage, "sent");
      const { salesStage } = await import("@shared/quoteSalesWorkspace");
      assert.equal(salesStage(delivered), "under_review", "team queue awaits manual confirmation");
      const { advanceQuoteWithoutSending } = await import("./quoteAdministrativeProgression");
      await advanceQuoteWithoutSending(q.id, f.actor, {
        key: globalThis.crypto.randomUUID(), action: "advance", acknowledgeNoSend: true,
      });
      const confirmed = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
      assert.equal(salesStage(confirmed), "sent");
      assert.equal(confirmed.commercialStage, "sent");
      assert.equal(confirmed.finalReview?.administrativeProgression?.kind, "delivery_confirmed");
    } else {
      assert.deepEqual(await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }), originalQuote,
        "Historical administrator tests do not need or fabricate a customer send");
    }
  } finally {
    await pool.query("DELETE FROM support_email_messages WHERE template_key='quote_pdf_test'");
    await pool.query("DELETE FROM support_tickets WHERE subject LIKE '[PRUEBA]%'");
    await pool.query("DELETE FROM support_mailboxes WHERE connection_id='quote-test-fixture'");
    if (oldMode === undefined) delete process.env.SUPPORT_INBOX_STORE_MODE; else process.env.SUPPORT_INBOX_STORE_MODE = oldMode;
  }
});

test("test classification requires dispatch-boundary proof, not a storage status alone", () => {
  const restricted = Object.assign(new Error("private SQL and recipient must not escape"), { code: "42501" });
  assert.equal(quoteTestFailure(restricted).state, "review", "post-acceptance permission failure is uncertain");
  const blocked = quoteTestFailure(new BeforeProviderDispatch(restricted));
  assert.equal(blocked.state, "blocked");
  assert.match(blocked.reason, /registro de entregas/);
  assert.doesNotMatch(blocked.reason, /private SQL/);
  assert.equal(quoteTestFailure(new DefinitiveRejection("private provider response", 403)).state, "failed");
});

test("test API denies unverified, unauthorized, CSRF, recipient overrides and stale reviewed payloads without dispatch", async () => {
  const f = await fixture(), q = await ready(f);
  const o = await prepareFinalOffer(q.id, input(q), f.actor);
  const account = (await db.query.users.findFirst({ where: eq(users.id, f.actor) }))!;
  const actor = { id: f.actor, verifiedEmail: account.email! };
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).clerkLocalUserId = req.get("x-user") || f.actor;
    if (req.get("x-verified") === "yes") (req as any).clerkVerifiedEmail = account.email;
    next();
  });
  app.use("/api", registerFinalOfferRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const root = `${origin}/api/admin/quotes/${q.id}/final-offers/${o.id}`;
  try {
    const get = async (headers = {}) => (await fetch(`${root}/test-readiness`, { headers })).json();
    assert.equal((await get()).ready, false);
    assert.match((await get()).reason, /Verifica el correo/);
    assert.equal((await fetch(`${root}/test-readiness`, { headers: { "x-user": f.customer } })).status, 403);
    const valid = await get({ "x-verified": "yes" });
    const preview = await (await fetch(`${root}/email-preview`, { headers: { "x-verified": "yes" } })).json();
    assert.equal(preview.testPayloadHash, valid.payloadHash, "review and test send bind the same exact payload");
    const body = { intent: valid.intent, payloadHash: valid.payloadHash };
    const post = (value: any, extra: any = {}) => fetch(`${root}/test-send`, { method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin, "x-verified": "yes", ...extra }, body: JSON.stringify(value) });
    assert.equal((await post({ ...body, to: "attacker@example.test" })).status, 400);
    assert.equal((await post({ ...body, cc: ["attacker@example.test"] })).status, 400);
    assert.equal((await post({ ...body, bcc: ["attacker@example.test"] })).status, 400);
    assert.equal((await post(body, { Origin: "https://evil.example.test" })).status, 403);
    assert.equal((await post(body, { "x-verified": "no" })).status, 403);
    assert.equal((await post({ ...body, payloadHash: "0".repeat(64) })).status, 409);
    assert.equal((await post({ ...body, intent: "different-actor-intent" })).status, 400);
    // Five distinct resolved intents across revisions still consume this actor's hourly allowance.
    const prefix = valid.intent.split(":").slice(0, 4).join(":") + ":";
    for (let i = 1; i <= 5; i++) await pool.query(`INSERT INTO delivery_operations(key,provider,payload_hash,state)
      VALUES($1,'quote-email-test',$2,'failed')`, [`${prefix}${i}`, valid.payloadHash]);
    const limited = await get({ "x-verified": "yes" });
    assert.equal((await post({ intent: limited.intent, payloadHash: limited.payloadHash })).status, 429);
    await pool.query("DELETE FROM delivery_operations WHERE key LIKE $1", [`${prefix}%`]);
    mock.timers.enable({ apis: ["Date"], now: new Date(o.deadline!).getTime() + 1 });
    try { assert.equal((await finalOfferTestReadiness(q.id, o.id, actor)).ready, false, "expired offers cannot be tested"); }
    finally { mock.timers.reset(); }
    await db.update(quotes).set({ contactName: "Changed since review" }).where(eq(quotes.id, q.id));
    assert.equal((await post(body)).status, 409);
    assert.equal((await get({ "x-verified": "yes" })).ready, false);
    assert.equal((await pool.query("SELECT count(*)::int n FROM delivery_operations WHERE key=$1", [body.intent])).rows[0].n, 0);
    await db.update(quotes).set({ contactName: q.contactName }).where(eq(quotes.id, q.id));
    const missing = await finalOfferTestReadiness(q.id, o.id, { id: f.actor, verifiedEmail: "unverified@example.test" });
    assert.equal(missing.ready, false);
    await db.update(quoteFinalOfferStates).set({ supersededAt: new Date() }).where(eq(quoteFinalOfferStates.offerRevisionId, o.id));
    assert.equal((await finalOfferTestReadiness(q.id, o.id, actor)).ready, false);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("manual assignment confirms before sibling checks or price, replays exactly, and never grants send authority", async () => {
  const f = await fixture();
  let q = f.q;
  const reload = async () => q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  await reload();
  const packet = () => ({ key: crypto.randomUUID(), expectedVersion: q.sourcingVersion,
    expectedReviewVersion: q.quoteReviewVersion, expectedCommercialVersion: q.commercialVersion,
    route: "manual" as const, reason: "Comercial coordina esta asignación fuera de la plataforma" });
  assert.equal(q.finalReview?.guidedPriceEvidence, undefined);
  assert.equal(await currentManualAssignment(db, q), null);
  await assert.rejects(confirmManualAssignment(q.id, { ...packet(), reason: "    " }, f.actor));
  await assert.rejects(confirmManualAssignment(q.id, { ...packet(), reason: "............" }, f.actor));
  await assert.rejects(confirmManualAssignment(q.id, packet(), f.customer), /authority/);
  await assert.rejects(confirmManualAssignment(q.id, { ...packet(), expectedVersion: 99 }, f.actor), /changed/);
  const b = packet();
  const [a, retry] = await Promise.all([confirmManualAssignment(q.id, b, f.actor), confirmManualAssignment(q.id, b, f.actor)]);
  assert.equal(a.id, retry.id);
  await reload();
  assert.equal((await currentManualAssignment(db, q))?.id, a.id);
  assert.equal(await currentManualSourcing(db, q), null);
  assert.equal(q.finalReview?.guidedPriceEvidence, undefined);
  assert.equal(a.actorId, f.actor);
  assert.equal(a.evidence.reason, b.reason);
  assert.ok(a.createdAt);
  await assert.rejects(confirmManualAssignment(q.id, { ...b, reason: "Changed note under the same command key" }, f.actor), /key already used/);
  assert.equal((await db.select().from(manualSourcingCommands).where(and(eq(manualSourcingCommands.quoteId, q.id),
    eq(manualSourcingCommands.kind, "assignment")))).length, 1);
  // Save sibling checks without creating an agreement, then save independent price.
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details: q.finalReview?.details || {
    originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "",
  }, validate: [], contactOutcome: "Cliente contactado", guidedStep: "contact" }, f.actor);
  await reload();
  assert.equal((await currentManualAssignment(db, q))?.id, a.id, "sibling check save retains confirmation");
  // A real job change and subsequent restoration cannot revive old confirmation.
  const address = q.fromAddress;
  await db.update(quotes).set({ fromAddress: "Changed synthetic origin", quoteReviewVersion: q.quoteReviewVersion + 1 }).where(eq(quotes.id, q.id));
  await reload(); assert.equal(await currentManualAssignment(db, q), null);
  await db.update(quotes).set({ fromAddress: address, quoteReviewVersion: q.quoteReviewVersion + 1 }).where(eq(quotes.id, q.id));
  await reload(); assert.equal(await currentManualAssignment(db, q), null);
});

test("assignment confirmation survives independent price saves and reuses its note for exact agreement authority", async () => {
  const f = await manualFixture();
  assert.equal(await currentManualAssignment(db, f.q), null, "legacy method-only receipt is not confirmation");
  const note = "La asignación se coordina fuera de la plataforma por Comercial";
  const confirmation = await confirmManualAssignment(f.q.id, { ...f.fields(), route: "manual", reason: note }, f.actor);
  // Refresh the fixture's sourcing counter before saving price.
  await f.save();
  assert.equal((await currentManualAssignment(db, f.q))?.id, confirmation.id);
  await assert.rejects(prepareFinalOffer(f.q.id, f.payload(), f.actor), /not a send authorization/);
  const authority = await f.confirm({ reason: undefined });
  assert.equal(authority.evidence.reason, note);
  assert.equal(authority.evidence.assignmentConfirmationId, confirmation.id);
  assert.notEqual(authority.id, confirmation.id);
  const offer = await prepareFinalOffer(f.q.id, f.payload(), f.actor);
  assert.equal(offer.snapshot.manualSourcingAuthorityId, authority.id);
  await assertFinalOfferCurrent(db, await f.reload(), offer.id);
});

test("manual checkbox is explicit, reversible, versioned and tied to saved assignment, not sibling checks", async () => {
  const f = await fixture();
  let q = f.q;
  const reload = async () => q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  await reload();
  const fields = () => ({ key: crypto.randomUUID(), expectedVersion: q.sourcingVersion,
    expectedReviewVersion: q.quoteReviewVersion, expectedCommercialVersion: q.commercialVersion });
  const save = async (reason: string) => {
    const row = await confirmManualAssignment(q.id, { ...fields(), route: "manual", reason }, f.actor);
    await reload(); return row;
  };
  const a = await save("Comercial coordina la asignación fuera de la plataforma");
  assert.equal(await currentManualAssignmentCheck(db, q), null, "old saved receipts never imply an explicit click");
  assert.equal(q.finalReview?.guidedPriceEvidence, undefined);
  const packet = { ...fields(), assignmentId: a.id, checked: true };
  await assert.rejects(checkManualAssignment(q.id, packet, f.customer), (e: any) => e.status === 403);
  await assert.rejects(checkManualAssignment(q.id, { ...packet, expectedReviewVersion: 999 }, f.actor), /changed/);
  const [check, retry] = await Promise.all([
    checkManualAssignment(q.id, packet, f.actor), checkManualAssignment(q.id, packet, f.actor),
  ]);
  assert.equal(check.id, retry.id);
  await reload();
  assert.equal((await currentManualAssignmentCheck(db, q))?.id, check.id);
  assert.equal((await currentManualAssignment(db, q))?.id, a.id);
  assert.equal(await currentManualSourcing(db, q), null, "checking does not grant agreement authority");
  await assert.rejects(checkManualAssignment(q.id, { ...packet, checked: false }, f.actor), /key already used/);
  const withdraw = { ...fields(), assignmentId: a.id, checked: false };
  await checkManualAssignment(q.id, withdraw, f.actor); await reload();
  assert.equal(await currentManualAssignmentCheck(db, q), null);
  assert.equal((await currentManualAssignment(db, q))?.evidence.reason, a.evidence.reason);
  await assert.rejects(checkManualAssignment(q.id, { ...withdraw, key: crypto.randomUUID(), checked: true }, f.actor), /changed/);
  await checkManualAssignment(q.id, { ...fields(), assignmentId: a.id, checked: true }, f.actor); await reload();
  assert.ok(await currentManualAssignmentCheck(db, q));
  const b = await save("Comercial actualizó la nota para coordinar el servicio fuera de línea");
  assert.notEqual(a.id, b.id);
  assert.equal(await currentManualAssignmentCheck(db, q), null, "changed note requires a new explicit check");
  await assert.rejects(checkManualAssignment(q.id, { ...fields(), assignmentId: a.id, checked: true }, f.actor), /cambió/);
  await checkManualAssignment(q.id, { ...fields(), assignmentId: b.id, checked: true }, f.actor); await reload();
  const before = await currentManualAssignmentCheck(db, q);
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details: q.finalReview?.details || {
    originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "",
  }, validate: [], guidedStep: "contact" }, f.actor); await reload();
  assert.equal((await currentManualAssignmentCheck(db, q))?.id, before!.id, "independent sibling save preserves check");
  const packets = await db.select().from(manualSourcingCommands).where(and(eq(manualSourcingCommands.quoteId, q.id),
    eq(manualSourcingCommands.kind, "assignment_check")));
  assert.equal(packets.length, 4, "checks and withdrawal are append-only, exact retries do not duplicate");
  const concurrent = await Promise.allSettled([
    checkManualAssignment(q.id, { ...fields(), assignmentId: b.id, checked: true }, f.actor),
    checkManualAssignment(q.id, { ...fields(), assignmentId: b.id, checked: true }, f.actor),
  ]);
  assert.equal(concurrent.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(concurrent.filter(r => r.status === "rejected" && r.reason.status === 409).length, 1);
  await reload();
  // Simulate a subsequently saved different method. Real direct/bidding command
  // admission (including their separately installed guards) has its own suite.
  await db.update(quotes).set({ sourcingVersion: q.sourcingVersion + 1,
    finalReview: { ...q.finalReview, sourcingRoute: "direct" } }).where(eq(quotes.id, q.id));
  await reload();
  assert.equal(await currentManualAssignmentCheck(db, q), null, "another method cannot inherit manual confirmation");
});

test("withdrawing and rechecking manual confirmation retires authority for unsent offers without deleting their evidence", async () => {
  const f = await manualFixture(); await f.save(); await f.confirm();
  const offer = await prepareFinalOffer(f.q.id, f.payload(), f.actor);
  let q = await f.reload();
  const assignment = (await currentManualAssignment(db, q))!;
  await checkManualAssignment(q.id, { ...f.fields(), assignmentId: assignment.id, checked: false }, f.actor);
  q = await f.reload();
  assert.equal(await currentManualSourcing(db, q), null);
  await assert.rejects(f.confirm(), /Marca Asignación confirmada/);
  assert.equal((await currentManualAssignment(db, q))?.id, assignment.id);
  await assert.rejects(prepareFinalOffer(q.id, f.payload(), f.actor), /not a send authorization/);
  assert.equal(await currentManualSourcing(db, q, offer.snapshot.manualSourcingAuthorityId, offer.id), null);
  await assert.rejects(assertFinalOfferCurrent(db, q, offer.id), /not a send authorization/);
  assert.deepEqual((await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, offer.id) }))!.snapshot,
    offer.snapshot, "withdrawal preserves saved offer evidence but cannot authorize sending it");
  await checkManualAssignment(q.id, { ...f.fields(), assignmentId: assignment.id, checked: true }, f.actor);
  q = await f.reload();
  assert.equal(await currentManualSourcing(db, q), null, "rechecking cannot revive an earlier agreement authorization");
});

test("manual assignment API confirms clean review evidence and returns it durably without agreement authority", async () => {
  const f = await fixture();
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-actor") === "admin" ? f.actor :
      req.header("x-actor") === "customer" ? f.customer : undefined;
    req.session = {}; next();
  });
  app.use("/api", registerSourcingRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const base = `${origin}/api/admin/quotes/${q.id}/manual-sourcing`;
  const packet = { key: crypto.randomUUID(), expectedVersion: q.sourcingVersion,
    expectedReviewVersion: q.quoteReviewVersion, expectedCommercialVersion: q.commercialVersion,
    route: "manual", reason: "Comercial coordina el servicio fuera de la plataforma" };
  const post = (actor: string, body = packet) => fetch(`${base}/assignment`, {
    method: "POST", headers: { "content-type": "application/json", "x-actor": actor, origin }, body: JSON.stringify(body),
  });
  try {
    assert.equal((await post("missing")).status, 401);
    assert.equal((await post("customer")).status, 403);
    assert.equal((await post("admin", { ...packet, reason: " " })).status, 400);
    assert.equal((await post("admin", { ...packet, expectedVersion: 123 })).status, 409);
    const response = await post("admin"); assert.equal(response.status, 200, await response.clone().text());
    const saved: any = await response.json();
    assert.equal((await (await post("admin")).json() as any).id, saved.id);
    const read = await fetch(base, { headers: { "x-actor": "admin" } });
    assert.equal(read.status, 200);
    const status: any = await read.json();
    assert.equal(status.confirmation.id, saved.id);
    assert.equal(status.confirmation.actorId, f.actor);
    assert.equal(status.confirmation.reason, packet.reason);
    assert.ok(status.confirmation.at);
    assert.equal(status.reviewConfirmation, null, "saving never invents a checkbox click");
    assert.equal(status.authority, null);
    assert.equal(status.agreementId, null);
    const checkPacket = { key: crypto.randomUUID(), expectedVersion: status.version,
      expectedReviewVersion: status.reviewVersion, expectedCommercialVersion: status.commercialVersion,
      assignmentId: saved.id, checked: true };
    const postCheck = (actor: string, body = checkPacket) => fetch(`${base}/assignment-check`, {
      method: "POST", headers: { "content-type": "application/json", "x-actor": actor, origin },
      body: JSON.stringify(body),
    });
    assert.equal((await postCheck("missing")).status, 401);
    assert.equal((await postCheck("customer")).status, 403);
    assert.equal((await postCheck("admin", { ...checkPacket, checked: "yes" as any })).status, 400);
    assert.equal((await postCheck("admin", { ...checkPacket, expectedReviewVersion: 999 })).status, 409);
    const explicit = await postCheck("admin");
    assert.equal(explicit.status, 200, await explicit.clone().text());
    const checkRow: any = await explicit.json();
    assert.equal((await (await postCheck("admin")).json() as any).id, checkRow.id);
    const checked: any = await (await fetch(base, { headers: { "x-actor": "admin" } })).json();
    assert.equal(checked.reviewConfirmation.id, checkRow.id);
    assert.equal(checked.confirmation.id, saved.id);
    assert.equal(checked.authority, null);
    assert.deepEqual(status.installation, { ready: true, missingColumns: [], guardReady: true, keyReady: true, primaryReady: true });
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("manual readiness detects missing and mismatched installation without caching a failed probe", async () => {
  assert.equal(await manualSourcingSchemaReady(), true);
  await pool.query("ALTER TABLE manual_sourcing_commands RENAME COLUMN evidence TO fixture_retained_manual_evidence");
  try { assert.equal(await manualSourcingSchemaReady(), false); }
  finally { await pool.query("ALTER TABLE manual_sourcing_commands RENAME COLUMN fixture_retained_manual_evidence TO evidence"); }
  assert.equal(await manualSourcingSchemaReady(), true);
  await pool.query("ALTER FUNCTION guard_manual_sourcing_command() RENAME TO fixture_retained_manual_guard");
  try { assert.equal(await manualSourcingSchemaReady(), false); }
  finally { await pool.query("ALTER FUNCTION fixture_retained_manual_guard() RENAME TO guard_manual_sourcing_command"); }
  assert.equal(await manualSourcingSchemaReady(), true);
  await pool.query("DROP INDEX manual_sourcing_command_key");
  try {
    await pool.query("CREATE UNIQUE INDEX fixture_partial_manual_key ON manual_sourcing_commands(quote_id,key) WHERE kind='assignment'");
    assert.equal(await manualSourcingSchemaReady(), false, "a partial key cannot protect all command kinds");
  } finally {
    await pool.query("DROP INDEX IF EXISTS fixture_partial_manual_key");
    await pool.query("CREATE UNIQUE INDEX manual_sourcing_command_key ON manual_sourcing_commands(quote_id,key)");
  }
  assert.equal(await manualSourcingSchemaReady(), true);
});

test("manual deferral requires separate exact confirmation, rejects uncertain different commands, and retains unknown duration", async () => {
  const f = await manualFixture();
  await assert.rejects(f.confirm(), /Save and review/);
  await f.save();
  await assert.rejects(prepareFinalOffer(f.q.id, f.payload(), f.actor), /not a send authorization/);
  const key = crypto.randomUUID();
  await assert.rejects(f.confirm({ acknowledged: false }));
  await assert.rejects(f.confirm({ expectedReviewVersion: f.q.quoteReviewVersion - 1 }), /changed/);
  const results = await Promise.all([f.confirm({ key }), f.confirm({ key })]);
  assert.equal(results[0].id, results[1].id);
  assert.equal(results[0].actorId, f.actor);
  assert.equal(results[0].evidence.serviceEnd, null);
  assert.equal(results[0].evidence.mover, "pending");
  assert.equal(results[0].evidence.resources, "not_reserved");
  assert.equal(results[0].evidence.agreementId, f.q.finalReview!.guidedPriceEvidence.id);
  await assert.rejects(f.confirm({ key, reason: "Changed terms under an uncertain retry key" }), /key already used/);
  await assert.rejects(() => db.update(manualSourcingCommands).set({ actorId: f.customer }).where(eq(manualSourcingCommands.id, results[0].id)));
  await assert.rejects(() => db.delete(manualSourcingCommands).where(eq(manualSourcingCommands.id, results[0].id)));
  const offer = await prepareFinalOffer(f.q.id, f.payload(), f.actor);
  const current = await f.reload();
  await assertFinalOfferCurrent(db, current, offer.id);
  assert.equal(offer.snapshot.manualSourcingAuthorityId, results[0].id);
  assert.equal(offer.snapshot.sourcingCommitmentId, undefined);
  assert.deepEqual(offer.snapshot.fulfillment, { version: 1, mode: "deferred_mover", mover: "pending", resources: "not_reserved", serviceEnd: null });
  assert.match(renderFinalOfferPreview(offer, "es"), /Mover pendiente de asignación/);
  assert.equal(offer.snapshot.agreedServiceStart, results[0].evidence.appointmentInstant);
  await sendFinalOffer(f.q.id, offer.id, f.actor, "es", acceptedTransport);
  for (const table of [sourcingCommitments, sourcingRounds, dispatchAssignments, operationalServices])
    assert.equal((await db.select().from(table).where(eq(table.quoteId, f.q.id))).length, 0);
  await assert.rejects(f.confirm(), /changed|Review|protected|obligations/);
});

test("deliberate guided preparation authorizes the checked exact manual agreement atomically and replays a lost response", async () => {
  const f = await manualFixture();
  await f.save();
  assert.equal(await currentManualSourcing(db, f.q), null, "subsection check is not agreement authority");
  const body = { ...f.payload(), manualAgreementId: f.q.finalReview!.guidedPriceEvidence.id };
  await assert.rejects(prepareFinalOffer(f.q.id, { ...body, manualAgreementId: crypto.randomUUID() }, f.actor), /acuerdo cambió/);
  await assert.rejects(prepareFinalOffer(f.q.id, body, f.customer), /authority/);
  await assert.rejects(prepareFinalOffer(f.q.id, { ...body, amount: "9999.00", subtotal: "9999.00" }, f.actor), /Save the current/);
  assert.equal(await currentManualSourcing(db, f.q), null, "rejected preparation rolls back its receipt");
  const [offer, duplicate] = await Promise.all([
    prepareFinalOffer(f.q.id, body, f.actor), prepareFinalOffer(f.q.id, body, f.actor),
  ]);
  assert.equal(offer.id, duplicate.id);
  const current = await f.reload();
  const authority = await currentManualSourcing(db, current, undefined, offer.id);
  assert.equal(authority!.id, offer.snapshot.manualSourcingAuthorityId);
  assert.equal(authority!.evidence.assignmentCheckId, (await currentManualAssignmentCheck(db, current))!.id);
  assert.equal(authority!.evidence.amount, offer.amount);
  assert.equal(authority!.evidence.appointmentInstant, offer.snapshot.agreedServiceStart);
  assert.equal(authority!.evidence.resources, "not_reserved");
  const retry = await prepareFinalOffer(f.q.id, body, f.actor);
  assert.equal(retry.id, offer.id, "exact lost-response retry reuses both revision and authority");
  assert.equal((await db.select().from(manualSourcingCommands).where(and(
    eq(manualSourcingCommands.quoteId, f.q.id), eq(manualSourcingCommands.kind, "confirm")))).length, 1);
  await assertFinalOfferCurrent(db, current, offer.id);
  await checkManualAssignment(f.q.id, { ...f.fields(), assignmentId: (await currentManualAssignment(db, current))!.id, checked: false }, f.actor);
  await f.reload();
  await assert.rejects(prepareFinalOffer(f.q.id, { ...body, expectedReviewVersion: f.q.quoteReviewVersion }, f.actor), /Asignación confirmada/);
  await assert.rejects(assertFinalOfferCurrent(db, f.q, offer.id), /not a send authorization/);
});

test("manual preparation ignores archived contracts but still rejects stale agreements and changed scope", async () => {
  const f = await manualFixture();
  for (const overrides of [{ terms: "" }, { exclusions: "" }, { termsConfirmed: false }, { policyVersion: "old-policy" }]) {
    await f.save(overrides);
    const { termsConfirmed, ...archivedInput } = overrides as any;
    const body = { ...f.payload(), ...archivedInput, manualAgreementId: f.q.finalReview!.guidedPriceEvidence.id };
    const offer = await prepareFinalOffer(f.q.id, { ...body, paymentInstructions: "", paymentAuthorization: undefined }, f.actor);
    assert.equal(offer.snapshot.contractMode, "common_policy");
    assert.equal(offer.snapshot.terms, ""); assert.equal(offer.snapshot.exclusions, "");
    assert.equal(offer.snapshot.policyVersion, "approved-commercial-v1");
    assert.ok(await currentManualSourcing(db, f.q));
  }
  await f.save();
  const old = { ...f.payload(), manualAgreementId: f.q.finalReview!.guidedPriceEvidence.id };
  await f.save({ amount: "1600.00", subtotal: "1600.00", baseSubtotal: "1600.00", baseAmount: "1600.00" });
  await assert.rejects(prepareFinalOffer(f.q.id, { ...old, expectedReviewVersion: f.q.quoteReviewVersion }, f.actor), /acuerdo cambió/);
  await db.update(quotes).set({ finalReview: { ...f.q.finalReview, details: { ...details, originAccess: "" } } }).where(eq(quotes.id, f.q.id));
  await f.reload();
  await assert.rejects(prepareFinalOffer(f.q.id, { ...f.payload(), manualAgreementId: f.q.finalReview!.guidedPriceEvidence.id }, f.actor), /Save and review|vigente|current|scope/);
});

test("checked manual review prepares, previews the real email and exact PDF, and sends only through explicit synthetic transport", async () => {
  const f = await manualFixture({ ...details, originAccess: "", destinationAccess: "", specialRequirements: "" }, "");
  const contract = { terms: "", exclusions: "",
    paymentInstructions: "", paymentAuthorization: "" };
  await f.save(contract);
  const o = await prepareFinalOffer(f.q.id, { ...f.payload(), ...contract, paymentAuthorization: undefined,
    manualAgreementId: f.q.finalReview!.guidedPriceEvidence.id }, f.actor);
  assert.equal(o.snapshot.communicationVersion, 6);
  let sends = 0;
  const captured: any[] = [];
  const app = express();
  app.use((req, _res, next) => { (req as any).clerkLocalUserId = req.get("x-fixture-user"); next(); });
  app.use("/api", registerFinalOfferRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const oldMode = process.env.SUPPORT_INBOX_STORE_MODE;
  try {
    const preview = await fetch(`${base}/api/admin/quotes/${f.q.id}/final-offers/${o.id}/email-preview`,
      { headers: { "x-fixture-user": f.actor } });
    assert.equal(preview.status, 200);
    const email = await preview.json();
    assert.equal(email.recipient, f.q.contactEmail);
    assert.match(email.html, /Mover pendiente de asignación/);
    assert.doesNotMatch(email.html, /Condiciones revisadas expresamente|<h2[^>]*>Exclusiones/);
    assert.match(email.html, /pago verificado del 100%/);
    const pdf = await fetch(`${base}${email.attachment.url}`, { headers: { "x-fixture-user": f.actor } });
    assert.equal(pdf.status, 200);
    const bytes = Buffer.from(await pdf.arrayBuffer());
    assert.equal(createHash("sha256").update(bytes).digest("hex"), email.attachment.sha256);
    assert.equal(sends, 0);
    const frozen = await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) });
    const originalQuote = await f.reload();
    const account = (await db.query.users.findFirst({ where: eq(users.id, f.actor) }))!;
    const actor = { id: f.actor, verifiedEmail: account.email! };
    // Synthetic mailbox control in the disposable DB only. The injected
    // transport cannot contact Gmail or enable outbound in the preview.
    process.env.SUPPORT_INBOX_STORE_MODE = "replit-production";
    await pool.query("INSERT INTO support_store_identity(id) VALUES('ustorage-go-support') ON CONFLICT DO NOTHING");
    await pool.query(`INSERT INTO support_mailboxes(id,address,sender_name,connection_id,environment,cutoff,
      read_enabled,send_enabled,verified_at,transactional_policy,activation_recipient,approved_by,approval_digest)
      VALUES('email:development',$1,$2,'quote-test-fixture','development',$4,true,true,now(),'allow',$3,'fixture','fixture')
      ON CONFLICT(id) DO UPDATE SET activation_recipient=EXCLUDED.activation_recipient,
        send_enabled=true,read_enabled=true,verified_at=EXCLUDED.verified_at,transactional_policy='allow'`,
      [SUPPORT_MAILBOX, SUPPORT_SENDER_NAME, actor.verifiedEmail, selfTestMailboxCutoff]);
    const { mailboxTransaction, ensureSharedMailbox } = await import("./supportInboxRepository");
    await mailboxTransaction(async (c, m) => ensureSharedMailbox(c, m!));
    const readiness = await finalOfferTestReadiness(f.q.id, o.id, actor);
    assert.equal(readiness.ready, true);
    let tests = 0;
    const testTransport: typeof sendAutomatedSupportEmail = async (to, subject, html, attachment) => {
      tests++;
      assert.equal(to, account.email);
      assert.equal(subject, `[PRUEBA] ${email.subject}`);
      assert.equal(html, email.html);
      assert.equal(attachment!.data, bytes.toString("base64"));
      return { state: "accepted", id: "synthetic-self-test" } as any;
    };
    const testCommand = { intent: readiness.intent, payloadHash: readiness.payloadHash };
    await sendFinalOfferTest(f.q.id, o.id, actor, testCommand, testTransport);
    await sendFinalOfferTest(f.q.id, o.id, actor, testCommand, testTransport);
    assert.equal(tests, 1);
    assert.deepEqual(await f.reload(), originalQuote);
    assert.deepEqual(await db.query.quoteFinalOfferStates.findFirst({
      where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }), frozen);
    // Customer policy is evaluated independently of test-to-self eligibility.
    await pool.query("UPDATE support_mailboxes SET activation_recipient=$1", [f.q.contactEmail]);
    const transport = (async (...args: any[]) => { sends++; captured.push(args); return acceptedTransport(); }) as any;
    await sendFinalOffer(f.q.id, o.id, f.actor, "en", transport);
    assert.equal(sends, 1);
    assert.equal(captured[0][0], email.recipient);
    assert.equal(captured[0][1], email.subject);
    assert.equal(captured[0][2], email.html, "actual delivery uses the reviewed Spanish renderer");
    assert.equal(captured[0][3].filename, email.attachment.filename);
    assert.equal(captured[0][3].data, bytes.toString("base64"), "actual attachment is the reviewed PDF byte for byte");
    await sendFinalOffer(f.q.id, o.id, f.actor, "es", transport);
    assert.equal(sends, 1);
    const q = await f.reload();
    assert.equal(q.commercialStage, "sent");
    assert.equal(salesStage(q), "under_review");
    assert.equal((await administrativeProgression(q.id)).advanced, false);
    const sentState = await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) });
    const progression = { key: crypto.randomUUID(), action: "advance", acknowledgeNoSend: true };
    const advanced = await advanceQuoteWithoutSending(q.id, f.actor, progression);
    assert.equal(advanced.evidence?.kind, "delivery_confirmed");
    assert.equal(advanced.evidence?.paymentVerified, false);
    assert.deepEqual(await advanceQuoteWithoutSending(q.id, f.actor, progression), JSON.parse(JSON.stringify(advanced)));
    assert.equal(salesStage(await f.reload()), "sent");
    assert.deepEqual(await db.query.quoteFinalOfferStates.findFirst({
      where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }), sentState);
    const followup = await getSentQuoteFollowup(q.id, f.actor);
    assert.equal(followup.finance.offer?.id, o.id);
    assert.equal(followup.finance.verified, "0.00");
    assert.equal(followup.acknowledgment, null);
    assert.equal(followup.sendEvidence?.currentSend, true);
    assert.equal(followup.artifactPath, `/api/admin/quotes/${q.id}/final-offers/${o.id}/pdf`);
    assert.equal(sends, 1); assert.equal(tests, 1);
    assert.equal(q.commercialConfirmedAt, null);
    for (const table of [dispatchAssignments, operationalServices])
      assert.equal((await db.select().from(table).where(eq(table.quoteId, q.id))).length, 0);
  } finally {
    if (oldMode === undefined) delete process.env.SUPPORT_INBOX_STORE_MODE; else process.env.SUPPORT_INBOX_STORE_MODE = oldMode;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("manual schedule acknowledges blocked/outside-window differences without rewriting preferences; edits retire authority and binding", async () => {
  const f = await manualFixture();
  const local = f.payload().agreedServiceLocal.slice(0, 10);
  await db.update(quotes).set({ moveAvailabilityStart: "2030-01-01", moveAvailabilityEnd: "2030-01-02",
    blockedMoveDates: [local] }).where(eq(quotes.id, f.q.id));
  const original = await f.reload();
  for (const overrides of [{ scheduleDifferenceAcknowledged: false }, { scheduleDifferenceReason: "" }])
    await assert.rejects(f.save(overrides), /Acknowledge/);
  await f.save(); const receipt = await f.confirm();
  assert.match(receipt.evidence.scheduleDifference, /blocked/);
  const offer = await prepareFinalOffer(f.q.id, f.payload(), f.actor);
  const saved = await f.reload();
  for (const key of ["moveDate", "moveAvailabilityStart", "moveAvailabilityEnd", "blockedMoveDates", "preferredMoveDates"] as const)
    assert.deepEqual(saved[key], original[key]);
  await f.save({ scheduleDifferenceReason: "A changed and separately reviewed appointment explanation" });
  assert.equal(await currentManualSourcing(db, f.q), null);
  await assert.rejects(assertFinalOfferCurrent(db, f.q, offer.id), /not a send authorization/);
  await assert.rejects(offerPayment(f.q.id, offer.id, f.actor, offer.version, "bind"), /not a send authorization/);
  let sends = 0;
  await assert.rejects(sendFinalOffer(f.q.id, offer.id, f.actor, "es", async () => { sends++; return acceptedTransport(); }));
  assert.equal(sends, 0);
  await f.save();
  assert.equal(await currentManualSourcing(db, f.q), null, "restoring values never revives an old approval");
  await f.confirm();
  await assert.rejects(assertFinalOfferCurrent(db, f.q, offer.id), /authorization|revision|precio|fecha/);
});

test("manual allocation authority survives sibling approvals but still needs exact agreement and job evidence", async () => {
  const f = await manualFixture();
  await f.save();
  const authority = await f.confirm();
  let q = await f.reload();
  const agreement = q.finalReview!.guidedPriceEvidence;
  for (const withdraw of ["contact", "inventory", "route", "pricing"] as const) {
    await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, withdraw }, f.actor);
    q = await f.reload();
    assert.equal((await currentManualSourcing(db, q))?.id, authority.id,
      "changing only a sibling checkbox cannot retire manual allocation authority");
    assert.deepEqual(q.finalReview!.guidedPriceEvidence, agreement);
    await assert.rejects(prepareFinalOffer(q.id, { ...f.payload(), expectedReviewVersion: q.quoteReviewVersion }, f.actor),
      /validation|Estimación|rango/i, "allocation authority alone cannot authorize an incomplete quote");
  }
  await recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor });
  q = await f.reload();
  assert.equal(await currentManualSourcing(db, q), null, "new calculation still requires a new price agreement and manual authority");
});

test("manual authority fails closed for missing guards, unreadable history, wrong actors and job drift; optional sourcing is not installed authority", async () => {
  const f = await manualFixture(); await f.save();
  const { manualRouteBlocker } = await import("./manualSourcing");
  const { sourcingWorkspaceSetup } = await import("./sourcingReadSchema");
  assert.equal(await manualSourcingSchemaReady(), true);
  assert.equal(await manualRouteBlocker(db, f.q), null);
  await pool.query("ALTER TABLE manual_sourcing_commands DISABLE TRIGGER manual_sourcing_command_guard");
  try {
    assert.equal(await manualSourcingSchemaReady(), false);
    assert.equal(await manualRouteBlocker(db, f.q), "manual_authority_setup_required");
    await assert.rejects(chooseManualSourcing(f.q.id, { ...f.fields(), route: "manual",
      reason: "Local exploration must not bypass protected persistence" }, f.actor), (e: any) => e.status === 503);
    await assert.rejects(f.confirm(), (e: any) => e.status === 503);
  } finally { await pool.query("ALTER TABLE manual_sourcing_commands ENABLE TRIGGER manual_sourcing_command_guard"); }
  await pool.query("ALTER TABLE sourcing_rounds RENAME TO fixture_unreadable_sourcing_rounds");
  try { await assert.rejects(f.confirm(), (e: any) => e.status === 503); }
  finally { await pool.query("ALTER TABLE fixture_unreadable_sourcing_rounds RENAME TO sourcing_rounds"); }
  await assert.rejects(confirmManualSourcing(f.q.id, { ...f.fields(), agreementId: f.q.finalReview!.guidedPriceEvidence.id,
    reason: "Unauthorized customer cannot self approve", acknowledged: true }, f.customer), (e: any) => e.status === 403);
  await f.confirm();
  await db.update(inventoryItems).set({ quantity: 3 }).where(eq(inventoryItems.quoteId, f.q.id));
  assert.equal(await currentManualSourcing(db, await f.reload()), null);
  await assert.rejects(prepareFinalOffer(f.q.id, f.payload(), f.actor), /not a send authorization/);
  // No direct/bidding launch record or guards are needed, but missing history
  // after an existing route was recorded cannot be reclassified as never used.
  const empty = await fixture(); const q = await ready(empty);
  await pool.query("ALTER TABLE sourcing_rounds RENAME TO fixture_optional_rounds");
  await pool.query("ALTER TABLE sourcing_commitments RENAME TO fixture_optional_commitments");
  try {
    const setup = await sourcingWorkspaceSetup(q.id, empty.actor);
    assert.equal(setup?.routeChoice.canChange, true, "manual intent remains selectable without optional sourcing tables");
    assert.equal(setup?.routeChoice.blockers.manual, null);
    assert.equal(setup?.routeChoice.blockers.direct, "partner_history_setup_required");
    await chooseManualSourcing(q.id, { key: crypto.randomUUID(), expectedVersion: q.sourcingVersion,
      expectedReviewVersion: q.quoteReviewVersion, expectedCommercialVersion: q.commercialVersion,
      route: "manual", reason: "New quote with proven unused optional sourcing" }, empty.actor);
    let saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    await saveFinalReview(q.id, { expectedReviewVersion: saved.quoteReviewVersion, details, validate: [],
      guidedStep: "price", preparationDraft: f.q.finalReview!.preparationDraft }, empty.actor);
    saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    const assignment = await confirmManualAssignment(q.id, { key: crypto.randomUUID(), expectedVersion: saved.sourcingVersion,
      expectedReviewVersion: saved.quoteReviewVersion, expectedCommercialVersion: saved.commercialVersion,
      route: "manual", reason: "Commercial saves manual assignment without optional sourcing" }, empty.actor);
    saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    await checkManualAssignment(q.id, { key: crypto.randomUUID(), expectedVersion: saved.sourcingVersion,
      expectedReviewVersion: saved.quoteReviewVersion, expectedCommercialVersion: saved.commercialVersion,
      assignmentId: assignment.id, checked: true }, empty.actor);
    saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    await saveFinalReview(q.id, { expectedReviewVersion: saved.quoteReviewVersion, details, validate: [],
      guidedStep: "price", preparationDraft: f.q.finalReview!.preparationDraft }, empty.actor);
    saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    const authority = await confirmManualSourcing(q.id, { key: crypto.randomUUID(), expectedVersion: saved.sourcingVersion,
      expectedReviewVersion: saved.quoteReviewVersion, expectedCommercialVersion: saved.commercialVersion,
      agreementId: saved.finalReview!.guidedPriceEvidence.id, acknowledged: true,
      reason: "Confirm exact clean manual journey without optional sourcing tables" }, empty.actor);
    assert.ok(authority.id);
    const offer = await prepareFinalOffer(q.id, { ...f.payload(), expectedReviewVersion: saved.quoteReviewVersion }, empty.actor);
    await assertFinalOfferCurrent(db, (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!, offer.id);
    await sendFinalOffer(q.id, offer.id, empty.actor, "es", acceptedTransport);
    assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, q.id))).length, 0);
  } finally {
    await pool.query("ALTER TABLE fixture_optional_rounds RENAME TO sourcing_rounds");
    await pool.query("ALTER TABLE fixture_optional_commitments RENAME TO sourcing_commitments");
  }
});

async function verifyDeferredPaidFulfillment() {
  for (const file of ["0064_direct_sourcing.sql", "0065_sourcing_bidding.sql"])
    await pool.query(await readFile(`migrations/${file}`, "utf8"));
  const f = await manualFixture();
  const [partner] = await db.insert(moverProfiles).values({ userId: f.actor, companyName: "Synthetic deferred internal",
    isInternal: true, partnerStatus: "active", onboardingComplete: true }).returning();
  await db.insert(companies).values({ id: partner.id, moverProfileId: partner.id, ownerUserId: f.actor,
    name: partner.companyName, classification: "partner" });
  await db.insert(partnerParticipation).values({ moverProfileId: partner.id, enabled: true, directAllocation: true, reviewedBy: f.actor });
  const start = new Date(f.payload().agreedServiceStart), end = new Date(+start + 3 * 3600000);
  const [resources] = await directCapacityFixture(f.q.id, [partner.id], f.actor, start, end);
  // Supply setup changes job requirements and scope; validate that new saved
  // snapshot before recording assignment evidence or the final agreement.
  await ready(f);
  await f.save(); await f.confirm();
  const offer = await prepareFinalOffer(f.q.id, f.payload(), f.actor);
  await sendFinalOffer(f.q.id, offer.id, f.actor, "es", acceptedTransport);
  const receipt: any = await financeCommand(f.q.id, { action: "receipt", key: crypto.randomUUID(),
    offerRevisionId: offer.id, amount: offer.amount, currency: offer.currency,
    reference: `synthetic-deferred-${crypto.randomUUID()}`, evidenceReference: "synthetic-bank-statement",
    effectiveAt: new Date().toISOString(), transactionFee: "0", feeEvidence: "No transaction fee on synthetic transfer" }, f.actor);
  await financeCommand(f.q.id, { action: "verify", receiptId: receipt.id, reason: "Verified synthetic transfer",
    evidenceReference: "synthetic-bank-statement" }, f.actor);
  assert.equal((await f.reload()).commercialStage, "sent");
  assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, f.q.id))).length, 0);
  await recordCustomerDecision({ quoteId: f.q.id, decision: "accepted", actorId: f.customer, offerRevisionId: offer.id });
  await financeCommand(f.q.id, { action: "confirm_booking", offerRevisionId: offer.id, reason: "Explicit paid deferred booking" }, f.actor);
  await financeCommand(f.q.id, { action: "confirm_booking", offerRevisionId: offer.id, reason: "Exact confirmation recovery" }, f.actor);
  const services = await db.select().from(operationalServices).where(eq(operationalServices.quoteId, f.q.id));
  assert.equal(services.length, 1);
  assert.equal(services[0].assignmentId, null);
  assert.ok(services[0].serviceNumber);
  assert.equal(services[0].snapshot.fulfillment.mode, "deferred_mover");
  assert.equal(services[0].snapshot.fulfillment.resources, "not_reserved");
  assert.equal(services[0].snapshot.serviceStart, offer.snapshot.agreedServiceStart);
  assert.equal((await db.select().from(dispatchAssignments).where(eq(dispatchAssignments.quoteId, f.q.id))).length, 0);
  assert.deepEqual(await (await import("./paidServiceReservations")).currentPaidReservation(db, services[0]),
    { status: "pending_operations", issues: ["missing_assignment"] });
  // Reproduce the real screen's preparation stage, not the formerly accepted
  // confirmed-only shortcut. These are synthetic service records, not live data.
  await db.update(operationalServices).set({ stage: "preparing" }).where(eq(operationalServices.id, services[0].id));
  const staff: Record<string, { id: string; role: string }> = {};
  for (const team of ["cx", "operations"]) {
    const [user] = await db.insert(users).values({ email: `deferred-${team}-${crypto.randomUUID()}@example.test` }).returning();
    const [role] = await db.insert(platformRoles).values({ slug: `deferred_${team}_${crypto.randomUUID().slice(0, 8)}`, name: team }).returning();
    await db.insert(userRoles).values([{ userId: user.id, role: "admin" }, { userId: user.id, role: role.slug }]);
    await db.insert(platformRoleModules).values(["capability:services:read", `capability:services:${team === "cx" ? "cx" : "operations"}_prepare`]
      .map(moduleKey => ({ roleId: role.id, moduleKey })));
    staff[team] = { id: user.id, role: role.slug };
  }
  const frozenOffer = JSON.parse(JSON.stringify(offer.snapshot)), frozenService = services[0].snapshot;
  await db.insert(sourcingLaunch).values({ id: "direct", directEnabled: true, reviewedBy: f.actor, evidenceReference: "Synthetic protected fulfillment only" })
    .onConflictDoUpdate({ target: sourcingLaunch.id, set: { directEnabled: true, reviewedBy: f.actor, evidenceReference: "Synthetic only" } });
  const summary = await sourcingSummary(f.q.id, f.actor);
  assert.equal(summary.fulfillment?.serviceId, services[0].id);
  await selectQuoteVehicles(f.q.id, { moverProfileId: partner.id, vehicleIds: [resources.vehicle.id],
    startsAt: start, endsAt: end, reason: "Explicit synthetic Operations selection for deferred fulfillment",
    key: crypto.randomUUID(), expectedVersion: 0 }, { userId: staff.cx.id, activeRole: staff.cx.role });
  const command = { ...f.fields(), ...{ expectedVersion: summary.version, expectedReviewVersion: summary.reviewVersion,
    expectedCommercialVersion: summary.commercialVersion }, moverProfileId: partner.id, reason: "Resolve confirmed deferred service",
    terms: "Explicit independently reviewed partner terms", compensation: "700", currency: "MXN", vehicleIds: [resources.vehicle.id],
    startsAt: start, endsAt: end, timezone: "America/Mexico_City",
    validUntil: new Date(+start + 86400000), validityEvidence: "Explicit synthetic approved deadline" };
  await assert.rejects(selectDirect(f.q.id, command, f.actor), /Review first/);
  await assert.rejects(selectDirect(f.q.id, { ...command, fulfillment: { serviceId: "unrelated", offerRevisionId: offer.id } }, f.actor), /Protected manual fulfillment/);
  const fulfillment = { serviceId: services[0].id, offerRevisionId: offer.id };
  await assert.rejects(selectDirect(f.q.id, { ...command, fulfillment, startsAt: new Date(+start + 60000) }, f.actor), /frozen customer appointment/);
  await assert.rejects(selectDirect(f.q.id, { ...command, fulfillment }, f.customer), (e: any) => e.status === 403);
  const pending = await quoteAuditContext.run({ actorId: staff.cx.id, platformRole: staff.cx.role,
    platformRequirements: new Set(["capability:services:read", "capability:services:cx_prepare"]) },
    () => selectDirect(f.q.id, { ...command, fulfillment }, staff.cx.id, staff.cx.role));
  assert.equal(pending.selectedBy, staff.cx.id);
  assert.deepEqual(await selectDirect(f.q.id, { ...command, fulfillment }, staff.cx.id, staff.cx.role), pending);
  const next = await sourcingSummary(f.q.id, f.actor);
  const fields = { key: crypto.randomUUID(), expectedVersion: next.version, expectedReviewVersion: next.reviewVersion,
    expectedCommercialVersion: next.commercialVersion };
  await assert.rejects(confirmInternalAllocation(f.q.id, { ...fields, commitmentId: pending.id,
    note: "CX preparation is not internal terms authority" }, staff.cx.id), (e: any) => e.status === 403);
  await confirmInternalAllocation(f.q.id, { ...fields, commitmentId: pending.id, note: "Reviewed exact deferred service and compensation" }, f.actor);
  const accepted = await sourcingSummary(f.q.id, f.actor);
  assert.equal(accepted.route, "manual", "frozen commercial route stays manual");
  assert.equal(accepted.current?.status, "accepted");
  await assert.rejects(cancelDirect(f.q.id, { ...fields, key: crypto.randomUUID(), expectedVersion: accepted.version,
    expectedCommercialVersion: accepted.commercialVersion, commitmentId: pending.id, reason: "Cannot cancel accepted fulfillment" }, f.actor), /Only unresolved/);
  await assert.rejects(chooseSourcingRoute(f.q.id, { ...fields, key: crypto.randomUUID(), expectedVersion: accepted.version,
    expectedCommercialVersion: accepted.commercialVersion, route: "direct", reason: "Cannot rewrite the frozen route" }, f.actor), /Review first/);
  assert.equal(accepted.issue, null, "paid manual authority is now the current accepted sourcing, not a missing review approval");
  const { getServiceDetail } = await import("./serviceOperations");
  const original = (await getServiceDetail(services[0].id))!;
  assert.equal(original.service.fulfillment.route, "manual");
  assert.equal(original.service.fulfillment.currentReservation.status, "pending_operations");
  const allocation = { quoteId: f.q.id, moverProfileId: partner.id, vehicleIds: [resources.vehicle.id],
    startsAt: start, endsAt: end, actorId: staff.operations.id, activeRole: staff.operations.role };
  await assert.rejects(proposeAssignment({ ...allocation, endsAt: new Date(+end + 60000) }), /exact service window/);
  const proposals = await quoteAuditContext.run({ actorId: staff.operations.id, platformRole: staff.operations.role,
    platformRequirements: new Set(["capability:services:read", "capability:services:operations_prepare"]) },
    () => Promise.allSettled([proposeAssignment(allocation), proposeAssignment(allocation)]));
  assert.equal(proposals.filter(r => r.status === "fulfilled").length, 1);
  const first = (proposals.find(r => r.status === "fulfilled") as PromiseFulfilledResult<any>).value;
  await releaseAssignment(first.id);
  assert.equal((await getServiceDetail(services[0].id))!.service.fulfillment.currentReservation.status, "pending_operations");
  const exactProposal = { ...allocation, key: crypto.randomUUID() };
  const assignment = await proposeAssignment(exactProposal);
  assert.equal((await proposeAssignment(exactProposal)).id, assignment.id, "uncertain proposal retries never duplicate reservations");
  await assert.rejects(proposeAssignment({ ...exactProposal, vehicleIds: ["foreign-unit"] }), /key reused/);
  await confirmSyntheticDriver(assignment, resources.driver.id, resources.vehicle.id, f.actor);
  const { serviceAllocationCommand, allocationView } = await import("./serviceAllocation");
  const cxActor = { userId: staff.cx.id, activeRole: staff.cx.role };
  let shared = await db.transaction(tx => allocationView(tx, assignment.id, cxActor, true));
  assert.equal(shared.canPrepare, true);
  assert.equal(shared.canReview, false, "preparation does not expand credential approval");
  shared = await serviceAllocationCommand(assignment.id, { command: "validate_vehicles", expectedVersion: shared.version,
    key: crypto.randomUUID(), vehicleIds: [resources.vehicle.id], reason: "CX shared preparation validates exact saved units" }, cxActor, true);
  await serviceAllocationCommand(assignment.id, { command: "confirm", expectedVersion: shared.version, key: crypto.randomUUID(),
    roster: [{ crewId: resources.driver.id, vehicleId: resources.vehicle.id, function: "driver" }],
    reason: "CX confirms the existing explicitly credentialed service roster" }, cxActor, true);
  assert.equal(assignment.sourcingCommitmentId, pending.id);
  await respondToAssignment({ assignmentId: assignment.id, moverProfileId: partner.id, response: "accepted", actorId: f.actor });
  await assert.rejects(respondToAssignment({ assignmentId: assignment.id, moverProfileId: partner.id, response: "accepted", actorId: f.actor }), /no longer awaiting/);
  const resolved = (await getServiceDetail(services[0].id))!;
  assert.equal(resolved.service.fulfillment.currentReservation.status, "confirmed");
  assert.equal(resolved.service.fulfillment.vehicleReservations.filter(r => r.status === "confirmed").length, 1);
  assert.equal(resolved.service.fulfillment.personnelReservations.filter(r => r.status === "confirmed").length, 1);
  assert.deepEqual(resolved.service.fulfillment.originalReservation, original.service.fulfillment.originalReservation);
  const { replacePersonnel } = await import("./personnel");
  const currentAssignment = (await db.query.dispatchAssignments.findFirst({ where: eq(dispatchAssignments.id, assignment.id) }))!;
  await assert.rejects(replacePersonnel({ assignmentId: assignment.id, actorId: f.actor, crewIds: [resources.driver.id],
    expectedUpdatedAt: currentAssignment.updatedAt, startsAt: new Date(+start + 60000), reason: "Cannot rewrite paid appointment" }), /vehicle and function/);
  const repair = { assignmentId: assignment.id, actorId: f.actor, crewIds: [resources.driver.id],
    expectedUpdatedAt: currentAssignment.updatedAt, reason: "Explicit same-interval staffing review" };
  await assert.rejects(replacePersonnel(repair), /vehicle and function/,
    "legacy crew-only replacement cannot bypass the explicit function contract");
  assert.equal((await getServiceDetail(services[0].id))!.service.fulfillment.currentReservation.status, "confirmed");
  const retained = (await db.select().from(operationalServices).where(eq(operationalServices.quoteId, f.q.id)));
  assert.equal(retained.length, 1);
  assert.equal(retained[0].id, services[0].id);
  assert.deepEqual(retained[0].snapshot, frozenService);
  assert.deepEqual((await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, offer.id) }))!.snapshot, frozenOffer);
}

test("manual confirmation API preserves actor, exact retry and version checks; uncertainty never authorizes another send", async () => {
  const f = await manualFixture(); await f.save();
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-actor") === "admin" ? f.actor :
      req.header("x-actor") === "customer" ? f.customer : undefined;
    req.session = {}; next();
  });
  app.use("/api", registerSourcingRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const packet = { ...f.fields(), agreementId: f.q.finalReview!.guidedPriceEvidence.id,
    reason: "Deliberate current administrator acknowledgment", acknowledged: true };
  const post = (actor: string, body = packet) => fetch(`${origin}/api/admin/quotes/${f.q.id}/manual-sourcing/confirm`, {
    method: "POST", headers: { "content-type": "application/json", "x-actor": actor, origin }, body: JSON.stringify(body),
  });
  try {
    assert.equal((await post("missing")).status, 401);
    assert.equal((await post("customer")).status, 403);
    assert.equal((await post("admin", { ...packet, acknowledged: false })).status, 400);
    assert.equal((await post("admin", { ...packet, expectedReviewVersion: f.q.quoteReviewVersion - 1 })).status, 409);
    const r = await post("admin"); assert.equal(r.status, 200);
    const saved: any = await r.json();
    assert.equal(saved.actorId, f.actor);
    assert.equal((await (await post("admin")).json() as any).id, saved.id);
    const offer = await prepareFinalOffer(f.q.id, f.payload(), f.actor);
    let sends = 0;
    await assert.rejects(sendFinalOffer(f.q.id, offer.id, f.actor, "es", async () => {
      sends++; throw new DeliveryNeedsReview();
    }));
    assert.equal(sends, 1);
    await assert.rejects(f.confirm(), /changed|delivery|obligations/);
    await assert.rejects(sendFinalOffer(f.q.id, offer.id, f.actor, "es", async () => { sends++; return acceptedTransport(); }));
    assert.equal(sends, 1);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("estimate approval is reversible, versioned and independent of the saved calculation", async () => {
  const f = await fixture();
  let q = await ready(f);
  const reload = async () => (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const calculation = q.finalReview!.calculation;
  const withdrawVersion = q.quoteReviewVersion;
  await saveFinalReview(q.id, { expectedReviewVersion: withdrawVersion, details, validate: [], estimateConfirmed: false }, f.actor);
  q = await reload();
  let c = await finalReviewContext(db, q);
  assert.equal(c.calculated, true);
  assert.equal(c.checklist.pricing, false);
  assert.deepEqual(q.finalReview!.calculation, calculation);
  await assert.rejects(prepareFinalOffer(q.id, input(q), f.actor), /Estimación confirmada/);
  await assert.rejects(saveFinalReview(q.id, { expectedReviewVersion: withdrawVersion, details,
    validate: [], estimateConfirmed: true }, f.actor), /changed/);
  q = await reload();
  assert.equal((await finalReviewContext(db, q)).checklist.pricing, false);
  await pool.query(`ALTER TABLE quotes ADD CONSTRAINT synthetic_estimate_approval_rollback CHECK (id <> '${q.id}' OR NOT COALESCE((final_review->'checks'->'pricing'->>'manualEstimateApproval')::boolean, false))`);
  try {
    await assert.rejects(saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
      validate: [], estimateConfirmed: true }, f.actor));
  } finally { await pool.query("ALTER TABLE quotes DROP CONSTRAINT synthetic_estimate_approval_rollback"); }
  assert.equal((await reload()).quoteReviewVersion, q.quoteReviewVersion);
  assert.equal((await finalReviewContext(db, await reload())).checklist.pricing, false);
  for (const confirmed of [true, false, true]) {
    await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
      validate: [], estimateConfirmed: confirmed }, f.actor);
    q = await reload();
    c = await finalReviewContext(db, q);
    assert.equal(c.checklist.pricing, confirmed);
    assert.deepEqual(q.finalReview!.calculation, calculation);
  }
  assert.equal(q.finalReview!.checks.pricing.actorId, f.actor);
  assert.ok(q.finalReview!.checks.pricing.at);
  await recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor });
  q = await reload();
  c = await finalReviewContext(db, q);
  assert.equal(c.calculated, true);
  assert.equal(c.checklist.pricing, false, "even identical-result refresh needs a new manual approval");
  assert.notEqual(q.finalReview!.calculation.id, calculation.id);
  assert.equal(c.estimateEvidence!.displayed!.metrics!.totalItemCount, 2);
  assert.ok(c.estimateEvidence!.displayed!.metrics!.recommendedTruck);
  await db.update(quotes).set({ finalReview: { ...q.finalReview,
    estimateRefreshFailure: { at: new Date().toISOString() } } }).where(eq(quotes.id, q.id));
  await assert.rejects(saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
    validate: [], estimateConfirmed: true }, f.actor), /Estimación/);
  assert.equal((await finalReviewContext(db, await reload())).checklist.pricing, false);
});

test("manual confirmations withdraw atomically, preserve data and block preparation and unsent delivery", async () => {
  const f = await fixture();
  let q = await ready(f);
  const reload = async () => (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const offer = await prepareFinalOffer(q.id, input(q), f.actor);
  const { sourcingJob, sourcingHash } = await import("./quoteSourcing");
  const jobHash = sourcingHash(await sourcingJob(db, q));
  const original = q.finalReview!;
  const items = await db.select().from(inventoryItems).where(eq(inventoryItems.quoteId, q.id));
  for (const withdraw of ["contact", "route", "inventory"] as const) {
    const version = q.quoteReviewVersion;
    const command = { expectedReviewVersion: version, withdraw };
    await assert.rejects(saveFinalReview(q.id, { ...command, details: { ...details, specialRequirements: "Unrelated draft" } }, f.actor),
      /unrecognized/i, "withdrawal cannot accidentally save unrelated form drafts");
    await assert.rejects(saveFinalReview(q.id, { ...command, withdraw: "unknown" }, f.actor));
    await saveFinalReview(q.id, command, f.actor);
    q = await reload();
    assert.equal(q.quoteReviewVersion, version + 1);
    const c = await finalReviewContext(db, q);
    const withdrawn = withdraw === "inventory" ? ["inventory", "scope"] : [withdraw];
    for (const key of REVIEW_KEYS) {
      assert.equal(c.checklist[key], !withdrawn.includes(key));
      if (!withdrawn.includes(key)) assert.deepEqual(q.finalReview!.checks[key], original.checks[key]);
    }
    assert.deepEqual(q.finalReview, { ...original, checks: q.finalReview!.checks });
    assert.equal(c.calculated, true);
    assert.equal(sourcingHash(await sourcingJob(db, q)), jobHash, "unchanged partner scope is not retired");
    assert.deepEqual(await db.select().from(inventoryItems).where(eq(inventoryItems.quoteId, q.id)), items);
    assert.equal(q.fromAddress, f.q.fromAddress);
    assert.equal(q.contactEmail, f.q.contactEmail);
    await assert.rejects(prepareFinalOffer(q.id, input(q), f.actor), /validation/);
    await assert.rejects(assertFinalOfferCurrent(db, q, offer.id));
    let sends = 0;
    await assert.rejects(sendFinalOffer(q.id, offer.id, f.actor, "es", async () => { sends++; return acceptedTransport(); }));
    assert.equal(sends, 0);
    await assert.rejects(saveFinalReview(q.id, command, f.actor), /changed/);
    await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details, validate: [], guidedStep: withdraw }, f.actor);
    q = await reload();
    assert.ok((await finalReviewContext(db, q)).checklist[withdraw]);
    if (withdraw === "inventory") assert.ok((await finalReviewContext(db, q)).checklist.scope);
    // Later iterations compare with the newly authored confirmation receipts.
    original.checks = q.finalReview!.checks;
  }
  const audit = (await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, q.id)))
    .filter(row => row.actionType === "quote.review_confirmation_withdrawn");
  assert.equal(audit.length, 3);
  assert.ok(audit.every(row => row.actorId === f.actor && row.createdAt && (row.metadata as any).at));
  assert.ok(audit.some(row => JSON.stringify((row.metadata as any).groups) === '["inventory","scope"]'));
  const beforeFailure = await reload();
  await pool.query(`ALTER TABLE quotes ADD CONSTRAINT synthetic_withdrawal_rollback
    CHECK (id <> '${q.id}' OR final_review->'checks' ? 'contact') NOT VALID`);
  try {
    await assert.rejects(saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, withdraw: "contact" }, f.actor));
  } finally { await pool.query("ALTER TABLE quotes DROP CONSTRAINT synthetic_withdrawal_rollback"); }
  assert.deepEqual(await reload(), beforeFailure, "failed persistence rolls back both check and version");
  const concurrent = await Promise.allSettled(["contact", "route"].map(withdraw =>
    saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, withdraw }, f.actor)));
  assert.equal(concurrent.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(concurrent.filter(result => result.status === "rejected").length, 1);
  q = await reload();
  for (const guidedStep of ["contact", "route"] as const) {
    await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details, validate: [], guidedStep }, f.actor);
    q = await reload();
  }
  const renewed = await prepareFinalOffer(q.id, input(q), f.actor);
  await sendFinalOffer(q.id, renewed.id, f.actor, "es", acceptedTransport);
  const protectedQuote = await reload();
  for (const withdraw of ["contact", "route", "inventory"]) {
    await assert.rejects(saveFinalReview(q.id, { expectedReviewVersion: protectedQuote.quoteReviewVersion, withdraw }, f.actor),
      /commitments|In review/);
  }
  assert.deepEqual(await reload(), protectedQuote);
  assert.deepEqual((await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.id, offer.id)))[0], offer,
    "immutable prepared snapshot was not rewritten by withdrawals");
});

test("withdrawal preserves an unsent agreement but removes its readiness, even with missing confirmation prerequisites", async () => {
  const f = await fixture();
  let q = await ready(f);
  const approved = input(q);
  const draft = { ...cityAppointmentFixture, amount: "1500.00", subtotal: "1500.00",
    baseAmount: "1500.00", baseSubtotal: "1500.00", currency: "MXN", taxes: "0", fees: "0",
    maneuverAdjustment: "0", pricingReason: "Explicit customer agreement outside the preliminary range",
    agreedServiceStart: localInput(q.moveDate!, "America/Mexico_City"), serviceTimezone: "America/Mexico_City",
    terms: approved.terms, exclusions: approved.exclusions, paymentInstructions: approved.paymentInstructions,
    paymentAuthorization: approved.paymentAuthorization, paymentProvider: "existing", policyVersion: approved.policyVersion,
    termsConfirmed: true };
  const reload = async () => (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
    guidedStep: "price", validate: [], preparationDraft: draft }, f.actor);
  q = await reload();
  const agreement = q.finalReview!.guidedPriceEvidence;
  assert.ok(currentGuidedPriceEvidence(q, await finalReviewContext(db, q)));
  // A withdrawal must not require data to qualify for a new confirmation.
  await db.update(quotes).set({ contactEmail: "" }).where(eq(quotes.id, q.id));
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, withdraw: "contact" }, f.actor);
  q = await reload();
  assert.deepEqual(q.finalReview!.guidedPriceEvidence, agreement);
  assert.deepEqual(q.finalReview!.preparationDraft, priceDateDraft(draft));
  assert.ok(currentGuidedPriceEvidence(q, await finalReviewContext(db, q)));
  assert.equal((await finalReviewContext(db, q)).checklist.contact, false,
    "missing customer details block customer confirmation and final readiness, not the saved price agreement");
  await assert.rejects(saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion,
    guidedStep: "contact", details, validate: [] }, f.actor), /missing contact/);
  await db.update(quotes).set({ contactEmail: f.q.contactEmail }).where(eq(quotes.id, q.id));
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, guidedStep: "contact", details, validate: [] }, f.actor);
  q = await reload();
  assert.deepEqual(q.finalReview!.guidedPriceEvidence, agreement);
  assert.ok(currentGuidedPriceEvidence(q, await finalReviewContext(db, q)),
    "sibling confirmation changes do not retire an unchanged saved agreement; final readiness is checked separately");
});

test("review sections approve independently while final preparation still requires every section", async () => {
  const f = await fixture();
  let q = f.q;
  const reload = async () => q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  // Saving authoritative calculation inputs is not approving Ruta or any sibling.
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
    preparationDraft: cityAppointmentFixture, validate: [] }, f.actor);
  await reload();
  assert.ok(Object.values((await finalReviewContext(db, q)).checklist).every(value => !value));
  await recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor });
  await reload();
  assert.ok(Object.values((await finalReviewContext(db, q)).checklist).every(value => !value));
  const draft = { ...cityAppointmentFixture, amount: "1500.00", subtotal: "1500.00",
    baseAmount: "1500.00", baseSubtotal: "1500.00", currency: "MXN", taxes: "0", fees: "0",
    maneuverAdjustment: "0", pricingReason: "Explicit customer agreement outside the preliminary range",
    agreedServiceStart: localInput(q.moveDate!, "America/Mexico_City"), serviceTimezone: "America/Mexico_City" };
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
    guidedStep: "price", preparationDraft: draft, validate: [] }, f.actor);
  await reload();
  const agreement = q.finalReview!.guidedPriceEvidence;
  assert.ok(currentGuidedPriceEvidence(q, await finalReviewContext(db, q)));
  assert.equal((await finalReviewContext(db, q)).checklist.pricing, false);
  await assert.rejects(prepareFinalOffer(q.id, input(q), f.actor), /review|range|Estimación|estimate/i);
  for (const step of ["inventory", "contact", "route"] as const) {
    await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
      guidedStep: step, validate: [] }, f.actor);
    await reload();
    assert.deepEqual(q.finalReview!.guidedPriceEvidence, agreement);
    assert.ok(currentGuidedPriceEvidence(q, await finalReviewContext(db, q)));
  }
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
    estimateConfirmed: true, validate: [] }, f.actor);
  await reload();
  for (const withdraw of ["route", "contact", "inventory", "pricing"] as const) {
    await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, withdraw }, f.actor);
    await reload();
    assert.ok(currentGuidedPriceEvidence(q, await finalReviewContext(db, q)));
    assert.deepEqual(q.finalReview!.guidedPriceEvidence, agreement);
  }
  const previousCalculation = q.finalReview!.calculation;
  await recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor });
  await reload();
  assert.notEqual(q.finalReview!.calculation.id, previousCalculation.id);
  assert.deepEqual(q.finalReview!.calculation.result, previousCalculation.result);
  assert.equal((await finalReviewContext(db, q)).checklist.pricing, false);
  assert.equal(currentGuidedPriceEvidence(q, await finalReviewContext(db, q)), null);
});

test("a saved pricing-city change makes the previous result historical, not approval evidence", async () => {
  const f = await fixture();
  let q = await ready(f);
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details, validate: [],
    preparationDraft: { ...q.finalReview!.preparationDraft, originCityId: cityAppointmentFixture.destinationCityId } }, f.actor);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const c = await finalReviewContext(db, q);
  assert.ok(c.estimateEvidence?.displayed);
  assert.equal(c.estimateEvidence?.applicability.range, null);
  assert.equal(c.checklist.pricing, false);
  await assert.rejects(saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
    validate: [], estimateConfirmed: true }, f.actor), /Recalcula/);
  // The destination fixture city has no approved city truck rates. Saving it
  // as origin does not authorize country/default truck-rate substitution.
  await assert.rejects(recalculateReviewedQuoteEstimate({ quoteId: q.id,
    expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor }), /pricing|rates|Precios y Tipos de camión/i);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const failed = await finalReviewContext(db, q);
  assert.ok(failed.estimateEvidence?.displayed, "missing pricing retains the historical range");
  assert.equal(failed.estimateEvidence?.applicability.range, null);
  assert.equal(failed.checklist.pricing, false);
});

test("agreement confirmation persists atomically without Finance, retires on editing, and binds exact preview and send", async () => {
  const f = await fixture();
  let q = await ready(f);
  await db.update(quotes).set({ blockedMoveDates: [q.moveDate!.toISOString().slice(0, 10)] }).where(eq(quotes.id, q.id));
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const requested = { moveDate: q.moveDate, moveAvailabilityStart: q.moveAvailabilityStart,
    moveAvailabilityEnd: q.moveAvailabilityEnd, preferredMoveDates: q.preferredMoveDates, blockedMoveDates: q.blockedMoveDates };
  const reload = async () => (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const approved = input(q);
  const draft = { ...cityAppointmentFixture, amount: "1500.00", subtotal: "1500.00",
    baseAmount: "1500.00", baseSubtotal: "1500.00", currency: "MXN", taxes: "0", fees: "0",
    maneuverAdjustment: "0", pricingReason: "Explicitly agreed with customer outside preliminary range",
    agreedServiceStart: localInput(new Date(Date.now() + 9 * 86400000), "America/Mexico_City"),
    serviceTimezone: "America/Mexico_City", serviceDisambiguation: "" as const };
  const confirm = (d: any = draft, version = q.quoteReviewVersion) =>
    saveFinalReview(q.id, { expectedReviewVersion: version, details, validate: [],
      guidedStep: "price", preparationDraft: d }, f.actor);
  const before = q.finalReview;
  for (const overrides of [{ amount: "" }, { agreedServiceStart: "" }, { serviceTimezone: "UTC" },
    { amount: "0", subtotal: "0" }, { agreedServiceStart: "2030-02-30T09:00" }]) {
    await assert.rejects(confirm({ ...draft, ...overrides }));
    assert.deepEqual((await reload()).finalReview, before);
  }
  await confirm();
  q = await reload();
  const firstEvidence = currentGuidedPriceEvidence(q, await finalReviewContext(db, q));
  assert.ok(firstEvidence?.id);
  assert.equal(firstEvidence.amount, "1500.00");
  assert.equal(firstEvidence.currency, "MXN");
  assert.equal(firstEvidence.reviewVersion, q.quoteReviewVersion);
  assert.equal(firstEvidence.actorId, f.actor);
  assert.equal(firstEvidence.appointmentInstant, resolveLocalTime(draft.agreedServiceStart, draft.serviceTimezone).toISOString());
  assert.equal(guidedStandardDefaults(q).policyVersion, "approved-commercial-v1");
  assert.equal(guidedStandardDefaults(q).terms, "");
  await assert.rejects(confirm(draft, q.quoteReviewVersion - 1), /changed/);
  assert.deepEqual((await reload()).finalReview.guidedPriceEvidence, firstEvidence);
  const payload = () => input(q, { guided: true, amount: draft.amount, subtotal: draft.amount,
    paymentInstructions: "", paymentAuthorization: undefined,
    baseSubtotal: draft.baseSubtotal, taxes: "0", fees: "0",
    pricingAgreement: { baseAmount: draft.baseAmount, maneuverAdjustment: "0", reason: draft.pricingReason },
    agreedServiceStart: resolveLocalTime(draft.agreedServiceStart, draft.serviceTimezone).toISOString(),
    agreedServiceLocal: draft.agreedServiceStart, deadline: undefined });
  const withoutCustomContract = await prepareFinalOffer(q.id, payload(), f.actor);
  assert.equal(withoutCustomContract.snapshot.contractMode, "common_policy");
  // Legacy contract inputs cannot replace the common policy.
  const complete = { ...draft, terms: approved.terms, exclusions: approved.exclusions,
    paymentInstructions: "", paymentAuthorization: "",
    policyVersion: approved.policyVersion, termsConfirmed: true, paymentProvider: "existing" };
  await confirm(complete);
  q = await reload();
  const offer = await prepareFinalOffer(q.id, payload(), f.actor);
  assert.equal(offer.amount, draft.amount);
  assert.equal(offer.snapshot.agreedServiceStart, q.finalReview.guidedPriceEvidence.appointmentInstant);
  assert.equal(offer.snapshot.serviceTimezone, draft.serviceTimezone);
  assert.equal(offer.snapshot.guidedAgreementId, q.finalReview.guidedPriceEvidence.id);
  for (const overrides of [
    { amount: "1501.00", subtotal: "1501.00" },
    { agreedServiceLocal: draft.agreedServiceStart.replace(/T.*/, "T20:00") },
    { serviceDisambiguation: "later" },
  ]) await assert.rejects(prepareFinalOffer(q.id, { ...payload(), ...overrides }, f.actor));
  // A failed edit must not retire valid evidence or mutate a frozen draft.
  const saved = (await reload()).finalReview;
  await pool.query(`ALTER TABLE quotes ADD CONSTRAINT synthetic_agreement_rollback
    CHECK (id <> '${q.id}' OR final_review->'guidedPriceEvidence' <> 'null'::jsonb) NOT VALID`);
  try {
    await assert.rejects(saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion,
      details, validate: [], agreementAction: "edit" }, f.actor));
  } finally { await pool.query("ALTER TABLE quotes DROP CONSTRAINT synthetic_agreement_rollback"); }
  assert.deepEqual((await reload()).finalReview, saved);
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion,
    details, validate: [], agreementAction: "edit" }, f.actor);
  q = await reload();
  assert.equal(currentGuidedPriceEvidence(q, await finalReviewContext(db, q)), null);
  await assert.rejects(assertFinalOfferCurrent(db, q, offer.id));
  let sends = 0;
  await assert.rejects(sendFinalOffer(q.id, offer.id, f.actor, "es", async () => { sends++; return acceptedTransport(); }));
  assert.equal(sends, 0);
  await confirm(complete);
  q = await reload();
  assert.notEqual(q.finalReview.guidedPriceEvidence.id, offer.snapshot.guidedAgreementId);
  await assert.rejects(assertFinalOfferCurrent(db, q, offer.id));
  const renewed = await prepareFinalOffer(q.id, payload(), f.actor);
  assert.notEqual(renewed.id, offer.id, "identical reconfirmed values still require a new preview");
  await sendFinalOffer(q.id, renewed.id, f.actor, "es", async (...args: any[]) => {
    sends++;
    assert.equal(renewed.amount, "1500.00");
    assert.equal(renewed.snapshot.agreedServiceStart, q.finalReview.guidedPriceEvidence.appointmentInstant);
    return acceptedTransport();
  });
  assert.equal(sends, 1);
  const after = await reload();
  assert.deepEqual({ moveDate: after.moveDate, moveAvailabilityStart: after.moveAvailabilityStart,
    moveAvailabilityEnd: after.moveAvailabilityEnd, preferredMoveDates: after.preferredMoveDates, blockedMoveDates: after.blockedMoveDates }, requested);
  assert.equal(after.finalReview.calculation.id, before.calculation.id, "appointment does not recalculate the preliminary range");
  await assert.rejects(confirm(complete), /commitments|changed|In review/);
});

test("linked unchanged intake range is reused through price/date, preview and send without pricing reads or calculation history", async () => {
  const f = await fixture();
  const items = await db.select().from(inventoryItems).where(eq(inventoryItems.quoteId, f.q.id));
  await db.update(quotes).set({ finalReview: null, estimatedCost: "99999", estimatedCostHigh: "199999" }).where(eq(quotes.id, f.q.id));
  const [log] = await db.insert(activityLogs).values({ action: "estimate.calculated", details: {
    linkedQuoteId: f.q.id, estimateInputs: estimateInputs(f.q, items),
    result: { estimatedCost: { low: 1000, high: 2000, currency: "MXN" }, recommendedTruck: "2× Truck A", truckCount: 2 },
    pricingBreakdown: { synchronizedHours: 3.5, baseTruckCostDetails: [{ includedMovers: 2 }, { includedMovers: 2 }] },
    input: { itemCount: 2 }, loadRequirements: { totalWeight: 100, totalVolume: 3 },
  } }).returning();
  const pricing = mock.method(storage, "getResolvedPricing", async () => { throw new Error("No pricing read permitted for unchanged inputs"); });
  try {
    let q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
    const initial = await finalReviewContext(db, q);
    assert.equal(initial.calculated, true);
    assert.equal(initial.estimateEvidence?.applicability.state, "original_reused");
    assert.equal(initial.estimateEvidence?.applicability.evidenceId, `intake:${log.id}`);
    assert.equal(initial.quote.estimatedCost, "1000.00", "mutable amounts are not relabeled original");
    assert.deepEqual(initial.estimateEvidence?.displayed?.metrics, {
      recommendedTruck: "2× Truck A", includedMovers: 4, estimatedHours: 3.5,
      totalItemCount: 2, totalWeightKg: 100, totalVolumeM3: 3,
    }, "original metrics match the historical customer projection without multiplying mixed-fleet labels");
    // Reuse is optional: reads and independent review confirmations do not calculate.
    assert.equal(q.quoteReviewVersion, 0);
    assert.equal(q.finalReview, null);
    await assert.rejects(prepareFinalOffer(q.id, input(q), f.actor), /Confirma el rango|Complete customer/);
    const approved = input(initial.quote);
    const amount = "1500.00";
    const draft = { ...cityAppointmentFixture, amount, subtotal: amount, baseSubtotal: amount, baseAmount: amount,
      currency: "MXN", taxes: "0", fees: "0", maneuverAdjustment: "0", pricingReason: "",
      terms: approved.terms, exclusions: approved.exclusions, paymentInstructions: approved.paymentInstructions,
      paymentAuthorization: approved.paymentAuthorization, paymentProvider: "existing",
      policyVersion: "approved-commercial-v1", termsConfirmed: true,
      agreedServiceStart: localInput(q.moveDate!, "America/Mexico_City"), serviceTimezone: "America/Mexico_City" };
    for (const guidedStep of ["contact", "route", "inventory", "price"] as const) {
      if (guidedStep === "price") {
        assert.equal((await finalReviewContext(db, q)).checklist.pricing, false);
      }
      await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
        contactOutcome: "Customer confirmed original request by telephone", validate: [], guidedStep,
        preparationDraft: draft }, f.actor);
      q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
      assert.equal((await finalReviewContext(db, q)).calculated, true);
    }
    assert.ok(currentGuidedPriceEvidence(q, await finalReviewContext(db, q)),
      "price/date confirmation is independent of estimate approval");
    await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
      validate: [], estimateConfirmed: true }, f.actor);
    q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    let c = await finalReviewContext(db, q);
    assert.ok(currentGuidedPriceEvidence(q, c));
    await db.update(quotes).set({ sourcingRequired: true }).where(eq(quotes.id, q.id));
    await assert.rejects(prepareFinalOffer(q.id, input(c.quote, { guided: true }), f.actor), /Resolve partner sourcing/);
    await db.update(quotes).set({ sourcingRequired: false }).where(eq(quotes.id, q.id));
    const offer = await prepareFinalOffer(q.id, input(c.quote, { guided: true, amount, subtotal: amount,
      taxes: "0", fees: "0", pricingAgreement: { baseAmount: amount, maneuverAdjustment: "0", reason: "" },
      agreedServiceStart: resolveLocalTime(draft.agreedServiceStart, draft.serviceTimezone).toISOString(),
      agreedServiceLocal: draft.agreedServiceStart, deadline: undefined }), f.actor);
    q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    await assertFinalOfferCurrent(db, q, offer.id);
    assert.equal(offer.snapshot!.estimateEvidence.applicability.state, "original_reused");
    await sendFinalOffer(q.id, offer.id, f.actor, "es", acceptedTransport);
    assert.equal(pricing.mock.callCount(), 0);
    const logs = await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, q.id));
    assert.equal(logs.filter(row => row.actionType === "quote.estimate_recalculated").length, 0);
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!.finalReview!.calculation, undefined);
    await db.delete(activityLogs).where(eq(activityLogs.id, log.id));
    q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    await assertFinalOfferCurrent(db, q, offer.id);
  } finally { pricing.mock.restore(); }
});

test("deliberate unchanged refresh creates one result for duplicate retries; revert cannot revive original", async () => {
  const f = await fixture();
  let q = await ready(f);
  const initial = q.finalReview!.calculation;
  const count = async () => (await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, q.id)))
    .filter(row => row.actionType === "quote.estimate_recalculated").length;
  const before = await count();
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion,
    details: { ...details, agreedHours: "New commercial hours", specialRequirements: "New scope confirmation" }, validate: [],
    preparationDraft: { ...cityAppointmentFixture, agreedServiceStart: "2031-01-01T09:00" } }, f.actor);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal((await finalReviewContext(db, q)).calculated, true);
  assert.equal((await finalReviewContext(db, q)).checklist.scope, false);
  await assert.rejects(prepareFinalOffer(q.id, input(q), f.actor), /validation/);
  await Promise.all([1, 2].map(() => recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor })));
  assert.equal(await count(), before + 1);
  assert.notEqual((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!.finalReview!.calculation.id, initial.id);
  await db.update(quotes).set({ fromAddress: "Synthetic original pickup before edit", estimatedCost: null, estimatedCostHigh: null })
    .where(eq(quotes.id, q.id));
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const reverted = await finalReviewContext(db, q);
  assert.equal(reverted.estimateEvidence?.applicability.state, "changed");
  assert.equal(reverted.calculated, false);
  assert.ok(reverted.estimateEvidence?.displayed);
  assert.equal(reverted.checklist.route, false, "reused preliminary evidence does not approve a changed route");
});

test("missing historical inputs permit a new verifiable calculation without inventing original evidence", async () => {
  const f = await fixture();
  await db.update(quotes).set({ finalReview: { preparationDraft: cityAppointmentFixture }, estimatedCost: "1000", estimatedCostHigh: "2000" }).where(eq(quotes.id, f.q.id));
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  const c = await finalReviewContext(db, q);
  assert.equal(c.calculated, false);
  assert.equal(c.estimateEvidence?.applicability.state, "unverifiable");
  const results = await Promise.all([1, 2].map(() => recalculateReviewedQuoteEstimate({
    quoteId: q.id, expectedReviewVersion: 0, actorId: f.actor })));
  assert.equal(results[0].quote.finalReview.calculation.id, results[1].quote.finalReview.calculation.id);
  const reloaded = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const fresh = await finalReviewContext(db, reloaded);
  assert.equal(fresh.calculated, true);
  assert.equal(fresh.estimateEvidence?.original, null);
  assert.equal(fresh.estimateEvidence?.applicability.state, "recalculated_current");
  await assert.rejects(prepareFinalOffer(reloaded.id, input(reloaded), f.actor), /Confirma el rango|Complete customer/);
});

test("unchanged refresh reads new city rates, repeats intentionally, and recovers only an exact lost acknowledgment", async () => {
  const f = await fixture();
  let q = await ready(f);
  const reload = async () => (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const before = q.finalReview!.calculation;
  const original = q.finalReview!.estimateHistory.original;
  const rates = await pool.query("SELECT * FROM city_truck_pricing WHERE city_id=$1", [cityAppointmentFixture.originCityId]);
  try {
    await pool.query("UPDATE city_truck_pricing SET base_rate=base_rate+500 WHERE city_id=$1", [cityAppointmentFixture.originCityId]);
    const read = await finalReviewContext(db, await reload());
    assert.equal(read.estimateEvidence?.applicability.evidenceId, before.id, "reads never reprice");
    assert.equal(Number(read.quote.estimatedCost), before.result.low);
    const request = { quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor };
    const [first, duplicate] = await Promise.all([recalculateReviewedQuoteEstimate(request), recalculateReviewedQuoteEstimate(request)]);
    assert.equal(first.quote.finalReview.calculation.id, duplicate.quote.finalReview.calculation.id);
    assert.ok(Number(first.estimate.low) > Number(before.result.low));
    q = await reload();
    assert.deepEqual(q.finalReview!.estimateHistory.original, original);
    const latest = await finalReviewContext(db, q);
    assert.equal(latest.estimateEvidence?.applicability.evidenceId, q.finalReview!.calculation.id);
    assert.equal(latest.estimateEvidence?.displayed?.low, first.estimate.low);
    assert.ok(q.finalReview!.calculation.pricingProvenance.fingerprint);
    assert.equal(q.finalReview!.calculation.actorId, f.actor);
    const firstId = q.finalReview!.calculation.id;
    // Existing audited connections bind their query method at connect time.
    // Reopen the isolated review pool so the simulated lost ACK is observed.
    await closeQuoteDatabase();
    let armed = true;
    const query = pg.Client.prototype.query;
    const lostAck = mock.method(pg.Client.prototype, "query", function(this: any, ...args: any[]) {
      const result = (query as any).apply(this, args);
      const statement = typeof args[0] === "string" ? args[0] : args[0]?.text;
      if (armed && statement?.trim().toLowerCase() === "commit") {
        armed = false;
        return result.then(() => { throw new Error("Synthetic lost commit acknowledgment"); });
      }
      return result;
    } as any);
    try {
      const recovered = await recalculateReviewedQuoteEstimate({ ...request, expectedReviewVersion: q.quoteReviewVersion });
      assert.equal(armed, false);
      assert.equal(recovered.replayed, true);
      assert.notEqual(recovered.quote.finalReview.calculation.id, firstId);
      assert.deepEqual(recovered.estimate, first.estimate, "a new intentional calculation may have identical amounts");
    } finally { lostAck.mock.restore(); await closeQuoteDatabase(); }
    q = await reload();
    const logs = await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, q.id));
    assert.equal(logs.filter(row => row.actionType === "quote.estimate_recalculated").length, 3);
    assert.equal(logs.filter(row => row.actionType === "quote.estimate_recalculation_failed").length, 0);
    await assert.rejects(recalculateReviewedQuoteEstimate(request), /changed/);
  } finally {
    for (const rate of rates.rows) await pool.query("UPDATE city_truck_pricing SET base_rate=$1 WHERE id=$2", [rate.base_rate, rate.id]);
  }
});

test("within-range considerations persist with the exact agreement without entering new customer PDFs", async () => {
  const f = await fixture();
  let q = await ready(f);
  const c = await finalReviewContext(db, q);
  const range = c.estimateEvidence!.applicability.range!;
  const amount = ((Number(range.low) + Number(range.high)) / 2).toFixed(2);
  const note = "PRIVATE_PRICE_RETENTION_CONSIDERATION";
  const draft = { ...cityAppointmentFixture, amount, subtotal: amount, baseAmount: amount,
    baseSubtotal: amount, currency: range.currency, taxes: "0", fees: "0",
    maneuverAdjustment: "0", pricingReason: note,
    agreedServiceStart: localInput(q.moveDate!, "America/Mexico_City"), serviceTimezone: "America/Mexico_City" };
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
    guidedStep: "price", validate: [], preparationDraft: draft }, f.actor);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal(q.finalReview!.preparationDraft.pricingReason, note);
  assert.ok(currentGuidedPriceEvidence(q, await finalReviewContext(db, q)));
  const offer = await prepareFinalOffer(q.id, input(q, { guided: true, amount, subtotal: amount,
    baseSubtotal: amount, taxes: "0", fees: "0",
    pricingAgreement: { baseAmount: amount, maneuverAdjustment: "0", reason: note },
    agreedServiceStart: resolveLocalTime(draft.agreedServiceStart, draft.serviceTimezone).toISOString(),
    agreedServiceLocal: draft.agreedServiceStart, deadline: undefined }), f.actor);
  assert.equal(offer.snapshot.pricingConsiderationsInternal, true);
  assert.doesNotMatch(renderFinalOfferPreview(offer, "es"), new RegExp(note));
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: await finalOfferPdf(offer, "es") });
  try { assert.doesNotMatch((await parser.getText()).text, new RegExp(note)); }
  finally { await parser.destroy(); }
});

test("same-amount refresh retires an unsent agreement and preview without changing the agreed draft", async () => {
  const f = await fixture();
  let q = await ready(f);
  const approved = input(q);
  const draft = { ...cityAppointmentFixture, amount: "1500.00", subtotal: "1500.00",
    baseAmount: "1500.00", baseSubtotal: "1500.00", currency: "MXN", taxes: "0", fees: "0",
    maneuverAdjustment: "0", pricingReason: "Explicit customer agreement outside the preliminary range",
    agreedServiceStart: localInput(q.moveDate!, "America/Mexico_City"), serviceTimezone: "America/Mexico_City",
    terms: approved.terms, exclusions: approved.exclusions, paymentInstructions: approved.paymentInstructions,
    paymentAuthorization: approved.paymentAuthorization, paymentProvider: "existing", policyVersion: approved.policyVersion,
    termsConfirmed: true };
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
    guidedStep: "price", validate: [], preparationDraft: draft }, f.actor);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const offer = await prepareFinalOffer(q.id, input(q, { guided: true, amount: draft.amount, subtotal: draft.amount,
    baseSubtotal: draft.baseSubtotal, taxes: "0", fees: "0",
    pricingAgreement: { baseAmount: draft.baseAmount, maneuverAdjustment: "0", reason: draft.pricingReason },
    agreedServiceStart: resolveLocalTime(draft.agreedServiceStart, draft.serviceTimezone).toISOString(),
    agreedServiceLocal: draft.agreedServiceStart, deadline: undefined }), f.actor);
  const old = q.finalReview!.calculation;
  await recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor });
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.deepEqual(q.finalReview!.calculation.result, old.result);
  assert.notEqual(q.finalReview!.calculation.id, old.id);
  assert.deepEqual(q.finalReview!.preparationDraft, priceDateDraft(draft));
  assert.equal(q.finalReview!.guidedPriceEvidence, null);
  assert.equal(currentGuidedPriceEvidence(q, await finalReviewContext(db, q)), null);
  await assert.rejects(assertFinalOfferCurrent(db, q, offer.id));
  let sends = 0;
  await assert.rejects(sendFinalOffer(q.id, offer.id, f.actor, "es", async () => { sends++; return acceptedTransport(); }));
  assert.equal(sends, 0);
});

test("saved addresses confirm without access prose, while city and operational authority stay separate", async () => {
  const f = await fixture();
  const blankAccess = { ...details, originAccess: "", destinationAccess: "" };
  const reload = async () => (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  await saveFinalReview(f.q.id, { expectedReviewVersion: 0, details: blankAccess,
    validate: [], guidedStep: "contact" }, f.actor);
  let q = await reload();
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details: blankAccess,
    validate: [], guidedStep: "route" }, f.actor);
  q = await reload();
  let c = await finalReviewContext(db, q);
  assert.equal(c.checklist.route, true);
  assert.equal(c.checklist.contact, true);
  assert.equal(c.missing.some(value => value.startsWith("route:")), false);
  assert.equal(c.missing.some(value => value.startsWith("operational_access:")), false);
  assert.equal(q.finalReview!.details.originAccess, "");
  assert.equal(q.finalReview!.preparationDraft, undefined, "acknowledgement cannot invent configured cities");
  await assert.rejects(recalculateReviewedQuoteEstimate({ quoteId: q.id,
    expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor }), /ciudad de origen/);
  assert.equal((await routeCityReview(db, q)).pickup.issue, "missing");
  await assert.rejects(saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details: blankAccess,
    validate: [], guidedStep: "route", preparationDraft: { originCityId: "unconfigured" } }, f.actor), /originCityId/);
  assert.deepEqual((await reload()).finalReview, q.finalReview, "failed confirmation is atomic");
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details: blankAccess,
    validate: [], guidedStep: "route", preparationDraft: cityAppointmentFixture }, f.actor);
  q = await reload();
  assert.equal((await routeCityReview(db, q)).pickup.source, "retained");
  const checks = q.finalReview!.checks;
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details: blankAccess, validate: [] }, f.actor);
  q = await reload();
  assert.deepEqual(q.finalReview!.checks, checks, "unchanged saves do not retire evidence");
  assert.equal((await finalReviewContext(db, q)).checklist.route, true);
  await assert.rejects(saveFinalReview(q.id, { expectedReviewVersion: 0, details: blankAccess,
    validate: [], guidedStep: "route" }, f.actor), /changed/);
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion,
    details: { ...blankAccess, originAccess: "Loading access note" }, validate: [] }, f.actor);
  q = await reload(); c = await finalReviewContext(db, q);
   assert.equal(c.checklist.route, true, "access notes do not change saved address confirmation");
  assert.equal(c.checklist.contact, true);
  assert.equal(q.finalReview!.details.destinationAccess, "");
   const routeCheck = q.finalReview!.checks.route;
   const applicability = c.estimateEvidence?.applicability;
   await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion,
     details: { ...blankAccess, originAccess: "Loading access note", destinationAccess: "25 m from parking; floor 3, elevator" },
     validate: [] }, f.actor);
   q = await reload(); c = await finalReviewContext(db, q);
   assert.deepEqual(q.finalReview!.checks.route, routeCheck);
   assert.deepEqual(c.estimateEvidence?.applicability, applicability, "notes do not change preliminary route/inventory applicability");
   assert.equal(c.checklist.route, true);
  const before = c.fingerprints;
  await db.update(quotes).set({ fromAddress: "A genuinely changed saved address" }).where(eq(quotes.id, q.id));
  assert.notEqual((await finalReviewContext(db, await reload())).fingerprints.route, before.route);
});

test("route city resolution reuses reliable address evidence but never replaces invalid retained authority", async () => {
  const f = await fixture();
  const q = { ...f.q, fromAddress: "Calle 100, Synthetic origin, México",
    toAddress: "Calle 200, Synthetic destination, México" };
  const resolved = await routeCityReview(db, q);
  assert.equal(resolved.pickup.cityId, cityAppointmentFixture.originCityId);
  assert.equal(resolved.pickup.source, "address");
  const invalid = await routeCityReview(db, { ...q, finalReview: {
    preparationDraft: { originCityId: "retired-city", destinationCityId: cityAppointmentFixture.destinationCityId },
  } });
  assert.equal(invalid.pickup.issue, "invalid");
  assert.equal(invalid.destination.source, "retained");
  await pool.query("UPDATE cities SET is_active=false WHERE id=$1", [cityAppointmentFixture.originCityId]);
  try {
    const inactive = await routeCityReview(db, { ...q, finalReview: { preparationDraft: cityAppointmentFixture } });
    assert.equal(inactive.pickup.issue, "invalid", "retained inactive configuration requires explicit recovery");
    await assert.rejects(saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion,
      details, validate: [], guidedStep: "route", preparationDraft: cityAppointmentFixture }, f.actor), /originCityId/);
  } finally {
    await pool.query("UPDATE cities SET is_active=true WHERE id=$1", [cityAppointmentFixture.originCityId]);
  }
  const duplicateName = `Ambiguous ${crypto.randomUUID()}`;
  await pool.query(`INSERT INTO cities (id,country_id,name,timezone) VALUES
    ($1,'city-time-country',$3,'America/Mexico_City'),($2,'city-time-country',$3,'America/Cancun')`,
  [crypto.randomUUID(), crypto.randomUUID(), duplicateName]);
  assert.equal((await routeCityReview(db, { ...q, fromAddress: `Street 100, ${duplicateName}, México` })).pickup.issue, "conflicting",
    "ambiguous addresses cannot supply a configured identity");
  await assert.rejects(routeCityReview({ select() { throw new Error("Synthetic city outage"); } }, q), /outage/);
});

test("local saved routes calculate and agree independently, persist city context only on commands, and reject stale edits", async () => {
  const f = await fixture();
  await db.update(quotes).set({ fromAddress: "Uno 100, Synthetic origin, México",
    toAddress: "Dos 200, Synthetic origin, México" }).where(eq(quotes.id, f.q.id));
  const reload = async () => (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  let q = await reload();
  const original = q.finalReview;
  assert.equal((await routeCityReview(db, q)).classification, "local");
  const projected = await finalReviewContext(db, q);
  assert.equal(projected.quote.finalReview.preparationDraft.originCityId, cityAppointmentFixture.originCityId);
  assert.deepEqual((await reload()).finalReview, original, "reads never save inferred configuration");
  await recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor });
  q = await reload();
  assert.equal(q.finalReview!.preparationDraft.originCityId, cityAppointmentFixture.originCityId);
  assert.equal(q.finalReview!.preparationDraft.destinationCityId, cityAppointmentFixture.originCityId);
  assert.equal(q.finalReview!.preparationDraft.serviceTimezone, "America/Mexico_City");
  assert.equal(q.finalReview!.checks?.route, undefined, "calculation never approves route");
  const calculated = q.finalReview!.calculation;
  const price = String(q.estimatedCost);
  // Even blank client city defaults cannot restore the obsolete city-save prerequisite.
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details, validate: [], guidedStep: "price",
    preparationDraft: { originCityId: "", destinationCityId: "", serviceTimezone: "",
      agreedServiceStart: localInput(new Date(Date.now() + 10 * 86400000), "America/Mexico_City"),
      amount: price, subtotal: price, baseAmount: price, baseSubtotal: price, currency: "MXN",
      taxes: "0", fees: "0", maneuverAdjustment: "0" } }, f.actor);
  q = await reload();
  assert.ok(q.finalReview!.guidedPriceEvidence);
  assert.equal((await finalReviewContext(db, q)).checklist.route, false);
  const agreement = q.finalReview!.guidedPriceEvidence;
  const version = q.quoteReviewVersion;
  await saveFinalReview(q.id, { expectedReviewVersion: version, details, validate: [], guidedStep: "route" }, f.actor);
  q = await reload();
  assert.deepEqual(q.finalReview!.calculation, calculated);
  assert.deepEqual(q.finalReview!.guidedPriceEvidence, agreement);
  assert.ok((await finalReviewContext(db, q)).checklist.route);
  assert.equal(q.finalReview!.checks.contact, undefined);
  assert.equal(q.finalReview!.checks.inventory, undefined);
  await assert.rejects(saveFinalReview(q.id, { expectedReviewVersion: version, details, validate: [], guidedStep: "route" }, f.actor), /changed/);
  assert.equal((await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, q.id))).length, 0);
});

test("local resolution distinguishes retained, storage, conflicting, missing and intercity endpoints", async () => {
  const f = await fixture();
  const local = { ...f.q, fromAddress: "Uno, Synthetic origin, México", toAddress: "Dos, Synthetic origin, México" };
  assert.equal((await routeCityReview(db, local)).classification, "local");
  assert.equal((await routeCityReview(db, { ...local, finalReview: { preparationDraft: {
    originCityId: cityAppointmentFixture.originCityId, destinationCityId: cityAppointmentFixture.originCityId,
  } } })).classification, "local");
  const conflict = await routeCityReview(db, { ...local, finalReview: { preparationDraft: cityAppointmentFixture } });
  assert.equal(conflict.classification, "unresolved");
  assert.equal(conflict.destination.issue, "conflicting");
  assert.equal((await routeCityReview(db, { ...local, toAddress: "Dos, Synthetic destination, México" })).classification, "intercity");
  assert.equal((await routeCityReview(db, { ...local, toAddress: "" })).classification, "unresolved");
  assert.equal((await routeCityReview(db, { ...local, toAddress: "Unknown destination" })).classification, "unresolved");
  for (const direction of ["into_storage", "out_of_storage"]) {
    const branch = { id: "synthetic-branch", brand: "U-Storage", name: "Storage",
      googlePlaceId: "synthetic-place", address: "Bodega, Synthetic origin, México" };
    const resolved = await routeCityReview(db, { ...local, serviceMode: "branch_connected",
      storageMoveType: direction, storageBranchSnapshot: branch,
      ...(direction === "into_storage" ? { toAddress: "Unknown branch label" } : { fromAddress: "Unknown branch label" }) });
    assert.equal(resolved.classification, "local", direction);
  }
});

test("confirming an inferred local route saves only city context and route approval; configuration outages are recoverable and atomic", async () => {
  const f = await fixture();
  await db.update(quotes).set({ fromAddress: "Uno, Synthetic origin, México",
    toAddress: "Dos, Synthetic origin, México" }).where(eq(quotes.id, f.q.id));
  const reload = async () => (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  let q = await reload();
  const before = q;
  await pool.query("ALTER TABLE cities RENAME TO synthetic_unavailable_cities");
  try {
    await assert.rejects(saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details: {
      originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "",
    }, validate: [], guidedStep: "route" }, f.actor), (error: any) => error.status === 503 && /City configuration/.test(error.message));
    await assert.rejects(recalculateReviewedQuoteEstimate({ quoteId: q.id,
      expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor }), (error: any) => error.status === 503);
  } finally { await pool.query("ALTER TABLE synthetic_unavailable_cities RENAME TO cities"); }
  assert.deepEqual(await reload(), before);
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details: {
    originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "",
  }, validate: [], guidedStep: "route" }, f.actor);
  q = await reload();
  assert.equal(q.finalReview!.preparationDraft.originCityId, cityAppointmentFixture.originCityId);
  assert.equal(q.finalReview!.preparationDraft.destinationCityId, cityAppointmentFixture.originCityId);
  assert.equal(q.finalReview!.preparationDraft.amount, undefined);
  assert.equal(q.finalReview!.calculation, undefined);
  assert.equal(q.finalReview!.guidedPriceEvidence, undefined);
  assert.deepEqual(Object.keys(q.finalReview!.checks), ["route"]);
  assert.equal(q.estimatedCost, before.estimatedCost);
  assert.ok((await finalReviewContext(db, q)).checklist.route);
});

test("retaining inferred local cities preserves an existing legacy address confirmation", async () => {
  const f = await fixture();
  const [local] = await db.update(quotes).set({ fromAddress: "Uno, Synthetic origin, México",
    toAddress: "Dos, Synthetic origin, México" }).where(eq(quotes.id, f.q.id)).returning();
  const before = await finalReviewContext(db, local);
  await db.update(quotes).set({ finalReview: { ...local.finalReview, checks: {
    route: { fingerprint: before.fingerprints.route, actorId: f.actor, at: new Date().toISOString() },
  } } }).where(eq(quotes.id, local.id));
  await saveFinalReview(local.id, { expectedReviewVersion: local.quoteReviewVersion,
    details: { originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "" },
    validate: ["contact"], preparationDraft: { originCityId: cityAppointmentFixture.originCityId,
      destinationCityId: cityAppointmentFixture.originCityId } }, f.actor);
  const saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, local.id) }))!;
  const after = await finalReviewContext(db, saved);
  assert.ok(after.checklist.route, "city retention alone is not an address change");
  assert.ok(after.checklist.contact);
  assert.equal(after.checklist.inventory, false);
  assert.equal(saved.finalReview!.checks.route.actorId, f.actor);
});

test("general call evidence is exact, atomic, retry-safe and independent of saved-data validation", async () => {
  const f = await fixture();
  const reload = async () => (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  await saveFinalReview(f.q.id, { expectedReviewVersion: 0, details, validate: [], guidedStep: "contact" }, f.actor);
  let q = await reload();
  assert.equal((await finalReviewContext(db, q)).checklist.contact, true, "no call required to validate customer data");
  assert.equal((await finalReviewContext(db, q)).missing.includes("general_call_summary"), false);
  const text = "  Revisamos cliente, ruta e inventario.\nAcordamos llamar mañana; enlace https://example.test/a.  ";
  const body = { key: crypto.randomUUID(), text, expectedReviewVersion: q.quoteReviewVersion, expectedCallId: null };
  const results = await Promise.all([saveReviewCall(q.id, body, f.actor), saveReviewCall(q.id, body, f.actor)]);
  assert.equal(results[0].callSummary.activityId, results[1].callSummary.activityId);
  q = await reload();
  assert.equal(q.finalReview!.callSummary.text, text);
  assert.equal(q.quoteReviewVersion, body.expectedReviewVersion, "informational notes do not version data checks");
  const rows = await db.select().from(quoteActivityLog).where(and(eq(quoteActivityLog.quoteId, q.id), eq(quoteActivityLog.actionType, "quote.manual_activity")));
  assert.equal(rows.length, 1);
  assert.equal((rows[0].metadata as any).notes, text);
  assert.equal((rows[0].metadata as any).customerId, f.customer);
  assert.equal(rows[0].actorId, f.actor);
  assert.equal(rows[0].createdAt!.toISOString(), q.finalReview!.callSummary.recordedAt);
  const timeline = normalizeTimeline(q, { activity: rows, history: [], audit: [], platform: [] }, [{ id: f.actor, fullName: "Synthetic reviewer" }]);
  assert.ok(timeline[0].details.some(value => value.en === text));
  assert.equal(timeline[0].actor.name, "Synthetic reviewer");
  await assert.rejects(saveReviewCall(q.id, { ...body, text: "Different text for same request" }, f.actor), /key already used/);
  await assert.rejects(saveReviewCall(q.id, { ...body, key: crypto.randomUUID(), expectedCallId: null }, f.actor), /CALL_SUMMARY_CHANGED/);
  await assert.rejects(saveReviewCall(q.id, { ...body, key: crypto.randomUUID(),
    expectedCallId: rows[0].id, expectedReviewVersion: 0 }, f.actor), /changed/);
  q = await ready({ ...f, q });
  const before = await finalReviewContext(db, q);
  const preserved = { calculation: q.finalReview!.calculation, sourcingVersion: q.sourcingVersion, checks: q.finalReview!.checks };
  const correction = await saveReviewCall(q.id, { key: crypto.randomUUID(), text: "Correction: agreed follow-up is next Monday.",
    expectedReviewVersion: q.quoteReviewVersion, expectedCallId: rows[0].id }, f.actor);
  q = await reload();
  const after = await finalReviewContext(db, q);
  assert.deepEqual(after.fingerprints, before.fingerprints);
  assert.deepEqual(after.checklist, before.checklist);
  assert.equal(after.calculated, true);
  assert.deepEqual({ calculation: q.finalReview!.calculation, sourcingVersion: q.sourcingVersion, checks: q.finalReview!.checks }, preserved);
  // A concurrent/stale section form must not restore its copy of a call note.
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
    contactOutcome: "Old text from a stale section form", validate: [], guidedStep: "contact" }, f.actor);
  q = await reload();
  assert.equal(q.finalReview!.callSummary.activityId, correction.callSummary.activityId);
  assert.equal(q.finalReview!.callSummary.text, "Correction: agreed follow-up is next Monday.");
  const corrected = await recordManualActivity(q.id, f.actor, { key: crypto.randomUUID(), operation: "correct",
    targetId: correction.callSummary.activityId, reason: "Correct the agreed follow-up date",
    activity: { type: "call", classification: "commercial", channel: "phone", outcome: "recorded",
      notes: "Corrected again: follow-up is Tuesday.", occurredAt: new Date().toISOString() } });
  q = await reload();
  assert.equal(q.finalReview!.callSummary.text, "Corrected again: follow-up is Tuesday.");
  assert.equal(q.finalReview!.callSummary.activityId, corrected.id);
  assert.equal((await db.query.quoteActivityLog.findFirst({ where: eq(quoteActivityLog.id, rows[0].id) }))!.metadata &&
    ((await db.query.quoteActivityLog.findFirst({ where: eq(quoteActivityLog.id, rows[0].id) }))!.metadata as any).notes, text);
  assert.equal((await db.select().from(quoteFollowupAttempts).where(eq(quoteFollowupAttempts.quoteId, q.id))).length, 0);
  await recordManualActivity(q.id, f.actor, { key: crypto.randomUUID(), operation: "void",
    targetId: corrected.id, reason: "The recorded call belonged to a different opportunity" });
  q = await reload();
  assert.equal((await finalReviewContext(db, q)).missing.includes("general_call_summary"), false,
    "voiding an optional activity never becomes a quote preparation prerequisite");
});

test("general call writes enforce authority and serialize concurrent section changes without losing evidence", async () => {
  const f = await fixture();
  const [viewer] = await db.insert(users).values({ fullName: "Read-only reviewer", userType: "admin" }).returning();
  const [role] = await db.insert(platformRoles).values({ slug: `call_reader_${crypto.randomUUID().slice(0, 8)}`,
    name: "Read-only quote reviewer", active: true }).returning();
  await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:quotes" });
  await db.insert(userRoles).values({ userId: viewer.id, role: role.slug });
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { (req as any).clerkLocalUserId = req.get("x-fixture-user"); next(); });
  app.use("/api", registerFinalOfferRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const body = { key: crypto.randomUUID(), text: "Reviewed the whole opportunity; agreed to call again.",
    expectedReviewVersion: f.q.quoteReviewVersion, expectedCallId: null };
  const post = (user: string, payload: object = body, source = origin) =>
    fetch(`${origin}/api/admin/quotes/${f.q.id}/final-review/call`, { method: "POST",
      headers: { "Content-Type": "application/json", Origin: source, ...(user ? { "x-fixture-user": user } : {}) },
      body: JSON.stringify(payload) });
  try {
    assert.equal((await post("")).status, 401);
    assert.equal((await post(f.customer)).status, 403);
    assert.equal((await post(viewer.id)).status, 403);
    assert.equal((await post(f.actor, body, "https://untrusted.example.test")).status, 403);
    assert.equal((await post(f.actor, { ...body, actorId: f.customer })).status, 400);
    const race = await Promise.allSettled([
      saveReviewCall(f.q.id, body, f.actor),
      saveFinalReview(f.q.id, { expectedReviewVersion: f.q.quoteReviewVersion, details, validate: [], guidedStep: "contact" }, f.actor),
    ]);
    assert.equal(race[1].status, "fulfilled");
    let q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
    if (race[0].status === "rejected") {
      assert.match(race[0].reason.message, /changed/);
      await saveReviewCall(q.id, { ...body, expectedReviewVersion: q.quoteReviewVersion }, f.actor);
      q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
    }
    assert.equal(q.finalReview!.callSummary.text, body.text);
    assert.equal((await finalReviewContext(db, q)).checklist.contact, true);
    const before = q.finalReview;
    // Force the quote update to fail *after* the activity insert, on synthetic data only.
    await pool.query(`ALTER TABLE quotes ADD CONSTRAINT synthetic_call_rollback
      CHECK (final_review->'callSummary'->>'text' IS DISTINCT FROM 'synthetic-forced-note-rollback') NOT VALID`);
    const failedKey = crypto.randomUUID();
    try {
      await assert.rejects(saveReviewCall(q.id, { ...body, key: failedKey, text: "synthetic-forced-note-rollback",
        expectedReviewVersion: q.quoteReviewVersion, expectedCallId: q.finalReview!.callSummary.activityId }, f.actor));
    } finally { await pool.query("ALTER TABLE quotes DROP CONSTRAINT synthetic_call_rollback"); }
    assert.deepEqual((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!.finalReview, before,
      "a quote write failure rolls back both the note and activity");
    const activity = await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, q.id));
    assert.equal(activity.some(row => (row.metadata as any)?.key === failedKey), false);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("general notes preserve historical fingerprints and never invent a historical reviewer", async () => {
  const f = await fixture();
  let q = await ready(f);
  const legacy = { ...q.finalReview }; delete legacy.contactDataOnly;
  const c = await finalReviewContext(db, { ...q, finalReview: legacy });
  legacy.checks = { ...legacy.checks, contact: { fingerprint: c.fingerprints.contact } };
  await db.update(quotes).set({ finalReview: legacy }).where(eq(quotes.id, q.id));
  await saveReviewCall(q.id, { key: crypto.randomUUID(), text: "New general note, without rewriting historical evidence.",
    expectedReviewVersion: q.quoteReviewVersion, expectedCallId: null }, f.actor);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.deepEqual((await finalReviewContext(db, q)).fingerprints, c.fingerprints);
  assert.equal((await finalReviewContext(db, q)).checklist.contact, true);
  assert.deepEqual(q.finalReview!.checks.contact, { fingerprint: c.fingerprints.contact });
});

test("guided review derives action evidence, tax-inclusive pricing and bounded 48-hour validity", async () => {
  const f = await fixture();
  assert.equal(guidedStandardDefaults(f.q).terms, "");
  await saveFinalReview(f.q.id, { expectedReviewVersion: 0, details,
    preparationDraft: cityAppointmentFixture, contactOutcome: "Cliente confirmó por teléfono",
    validate: [], guidedStep: "inventory" }, f.actor);
  let q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  let c = await finalReviewContext(db, q);
  assert.equal(c.checklist.inventory, true);
  assert.equal(c.checklist.scope, true);
  assert.equal(c.checklist.contact, false);
  for (const guidedStep of ["contact", "route"] as const) {
    await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
      contactOutcome: "Cliente confirmó por teléfono", validate: [], guidedStep }, f.actor);
    q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  }
  await recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: f.actor });
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal((await finalReviewContext(db, q)).checklist.pricing, false);
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
    validate: [], estimateConfirmed: true }, f.actor);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const serviceAmount = q.estimatedCost!;
  const approved = input(q);
  const draft = { ...cityAppointmentFixture, amount: serviceAmount, subtotal: serviceAmount,
    baseAmount: serviceAmount, baseSubtotal: serviceAmount, taxes: "0", fees: "0", maneuverAdjustment: "0",
    currency: "MXN", pricingReason: "", terms: approved.terms, exclusions: approved.exclusions,
    termsConfirmed: true, policyVersion: approved.policyVersion,
    paymentInstructions: approved.paymentInstructions, paymentAuthorization: approved.paymentAuthorization,
    paymentProvider: "existing", agreedServiceStart: localInput(q.moveDate!, "America/Mexico_City"),
    serviceTimezone: "America/Mexico_City" };
  const savePrice = (preparationDraft: any) => saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion,
    details, contactOutcome: "Cliente confirmó por teléfono", validate: [], guidedStep: "price", preparationDraft }, f.actor);
  await savePrice({ ...draft, termsConfirmed: false });
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.ok(currentGuidedPriceEvidence(q, await finalReviewContext(db, q)),
    "agreement confirmation is independent of approved sending defaults");
  await assert.rejects(savePrice({ ...draft, taxes: "1" }), /impuestos incluidos/);
  await assert.rejects(savePrice({ ...draft, amount: "99999999", subtotal: "99999999",
    baseAmount: "99999999", baseSubtotal: "99999999" }), /fuera del rango/);
  await savePrice(draft);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  c = await finalReviewContext(db, q);
  assert.equal(c.checklist.timing, true);
  assert.equal(currentGuidedPriceEvidence(q, c)?.actorId, f.actor);
  const priceEvidence = q.finalReview!.guidedPriceEvidence;
  await saveReviewCall(q.id, { key: crypto.randomUUID(), expectedCallId: null, expectedReviewVersion: q.quoteReviewVersion,
    text: "Confirmed the whole opportunity and agreed next steps." }, f.actor);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.deepEqual(currentGuidedPriceEvidence(q, await finalReviewContext(db, q)), priceEvidence);
  const before = Date.now();
  const guidedInput = () => input(q, { guided: true, amount: serviceAmount,
    subtotal: serviceAmount, baseSubtotal: serviceAmount, taxes: "0", fees: "0",
    pricingAgreement: { baseAmount: serviceAmount, maneuverAdjustment: "0", reason: "" },
    agreedServiceStart: resolveLocalTime(draft.agreedServiceStart, draft.serviceTimezone).toISOString(),
    agreedServiceLocal: draft.agreedServiceStart });
  const offer = await prepareFinalOffer(q.id, guidedInput(), f.actor);
  assert.equal(offer.amount, serviceAmount);
  assert.equal(offer.snapshot.taxes, "0");
  assert.equal(offer.snapshot.fees, "0");
  assert.equal(offer.snapshot.taxInclusiveTotal, true);
  assert.ok(offer.deadline!.getTime() >= before + 48 * 3600_000);
  assert.ok(offer.deadline!.getTime() <= Date.now() + 48 * 3600_000);
  const replay = await prepareFinalOffer(q.id, { ...guidedInput(), deadline: undefined }, f.actor);
  assert.equal(replay.id, offer.id, "retry keeps the exact prepared revision and its original deadline");
  const customValidity = localInput(new Date(Date.now() + 12 * 3600_000), draft.serviceTimezone);
  await savePrice({ ...draft, deadline: customValidity });
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const adjusted = await prepareFinalOffer(q.id, { ...guidedInput(), deadlineLocal: customValidity,
    deadline: resolveLocalTime(customValidity, draft.serviceTimezone).toISOString() }, f.actor);
  assert.equal(adjusted.deadline.getTime(), resolveLocalTime(customValidity, draft.serviceTimezone).getTime(),
    "a deliberately saved earlier administrator expiry is not silently replaced by 48 hours");
  await assert.rejects(prepareFinalOffer(q.id, { ...guidedInput(), deadlineLocal: customValidity,
    deadline: new Date(Date.now() + 24 * 3600_000).toISOString() }, f.actor), /disagree/);
  draft.agreedServiceStart = localInput(new Date(Date.now() + 36 * 3600_000), draft.serviceTimezone);
  await savePrice(draft);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  await assert.rejects(assertFinalOfferCurrent(db, q, adjusted.id), /cambiaron/);
  const urgent = await prepareFinalOffer(q.id, guidedInput(), f.actor);
  assert.equal(urgent.deadline!.getTime(),
    resolveLocalTime(draft.agreedServiceStart, draft.serviceTimezone).getTime() - 24 * 3600_000);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  await db.update(inventoryItems).set({ quantity: 7 }).where(eq(inventoryItems.quoteId, q.id));
  assert.equal(currentGuidedPriceEvidence(q, await finalReviewContext(db, q)), null);
  await assert.rejects(assertFinalOfferCurrent(db, q, urgent.id), /changed|Recheck|cambiaron/);
});

test("completeness is mandatory and only affected review groups become invalid", async () => {
  const f = await fixture();
  await assert.rejects(prepareFinalOffer(f.q.id, input(f.q), f.actor), /Confirma el rango|Complete customer/);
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
  await db.update(quotes).set({ finalReview: { ...f.q.finalReview,
    preparationDraft: { terms: "Work in progress", termsConfirmed: false } } }).where(eq(quotes.id, f.q.id));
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
  assert.equal(offer.snapshot?.fingerprintVersion, 5);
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
  await saveEditorial("reviewed_final_quote", { ...defaultEditorial, introEs: "Texto revisado antes de preparar" });
  const o = await prepareFinalOffer(q.id, input(q), f.actor);
  assert.equal(o.snapshot!.editorial.introEs, "Texto revisado antes de preparar");
  await saveEditorial("reviewed_final_quote", { ...defaultEditorial, introEs: "Texto para ofertas futuras" });
  const frozen = await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, o.id) });
  assert.equal(frozen!.snapshot!.editorial.introEs, "Texto revisado antes de preparar");
  await saveEditorial("reviewed_final_quote", defaultEditorial);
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
    assert.doesNotMatch(text, /No crane|Approved terms:|Exclusions:/);
    for (const expected of ["1,160.00 MXN", "160.00 MXN", "Sofa <special>", details.agreedHours,
      "America/Mexico_City", localInput(o.deadline!, "America/Mexico_City").slice(11), "100%", "approved-commercial-v1", "provided separately"]) assert.ok(text.includes(expected), expected);
  } finally { await parser.destroy(); }
  assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, q.id))).length, 0);
  await assert.rejects(db.update(quoteOfferRevisions).set({ amount: "1.00" }).where(eq(quoteOfferRevisions.id, o.id)), rejectDb(/append-only/));
  await assert.rejects(db.update(quoteFinalOfferStates).set({ pdfEs: "fake" }).where(eq(quoteFinalOfferStates.offerRevisionId, o.id)), rejectDb(/immutable/));
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!.commercialStage, "under_review");
});
test("new offers enforce configured city ownership and freeze it without rewriting existing instants", async () => {
  const f = await fixture(); const q = await ready(f);
  await assert.rejects(prepareFinalOffer(q.id, input(q, { originCityId: "unknown-city" }), f.actor), /Save and review/);
  await assert.rejects(prepareFinalOffer(q.id, input(q, { serviceTimezone: "Asia/Tokyo" }), f.actor), /configured origin city/);
  const instant = new Date(q.moveDate!);
  const local = localInput(instant, "America/Mexico_City");
  const rounded = resolveLocalTime(local, "America/Mexico_City").toISOString();
  await assert.rejects(prepareFinalOffer(q.id, input(q, {
    agreedServiceLocal: local, agreedServiceStart: new Date(Date.parse(rounded) + 60_000).toISOString(),
  }), f.actor), /disagree/);
  const offer = await prepareFinalOffer(q.id, input(q, { agreedServiceLocal: local, agreedServiceStart: rounded }), f.actor);
  assert.equal(offer.snapshot!.appointmentContext.pickup.cityId, cityAppointmentFixture.originCityId);
  assert.equal(offer.snapshot!.appointmentContext.destination.timezone, "America/Cancun");
  assert.equal(offer.snapshot!.appointmentContext.deliveryAppointment, null);
  await pool.query("UPDATE cities SET timezone='America/Hermosillo' WHERE id='city-time-origin'");
  try {
    const saved = (await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, offer.id) }))!;
    assert.equal(saved.snapshot!.agreedServiceStart, rounded);
    assert.equal(saved.snapshot!.serviceTimezone, "America/Mexico_City");
    await assert.rejects(prepareFinalOffer(q.id, input(q, { terms: "A newly changed revision with stale origin zone" }), f.actor), /configured origin city/);
  } finally { await pool.query("UPDATE cities SET timezone='America/Mexico_City' WHERE id='city-time-origin'"); }
});
test("reviewed city changes invalidate route/timing and calculation authority but retain historical display and prior snapshot", async () => {
  const f = await fixture(); const q = await ready(f);
  const prepared = await prepareFinalOffer(q.id, input(q), f.actor);
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details,
    contactOutcome: "Customer is reviewing a different origin city",
    preparationDraft: { ...cityAppointmentFixture, originCityId: cityAppointmentFixture.destinationCityId }, validate: [] }, f.actor);
  const current = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const review = await finalReviewContext(db, current);
  assert.equal(review.checklist.route, false);
  assert.equal(review.checklist.timing, false);
  assert.equal(review.calculated, false);
  assert.ok(review.estimateEvidence?.displayed);
  await assert.rejects(assertFinalOfferCurrent(db, current, prepared.id), /details changed/);
  const retained = (await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, prepared.id) }))!;
  assert.equal(retained.snapshot!.serviceTimezone, "America/Mexico_City");
  assert.equal(retained.snapshot!.appointmentContext.pickup.cityId, cityAppointmentFixture.originCityId);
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
   assert.equal(payload![3].data, s.pdfEs);
   assert.equal(s.deliveryLanguage, "es", "An explicit English parameter cannot enable English delivery");
   assert.ok(payload![2].includes(formatAppointment(o.deadline!, o.snapshot!.appointmentContext.pickup, "es")));
  assert.ok(payload![2].includes(o.snapshot.presentation.total));
  assert.ok(s.acceptedAt);
  const sent = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal(sent.commercialStage, "sent");
  assert.equal((await commercialEvidence(db, sent)).currentSend, true);
  await assert.rejects(saveReviewCall(sent.id, { key: crypto.randomUUID(), expectedCallId: null,
    expectedReviewVersion: sent.quoteReviewVersion, text: "Cannot modify protected sent evidence" }, f.actor), /review|protected/i);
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
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details, contactOutcome: "Customer confirmed eight units", validate: ["pricing"] }, f.actor);
  q = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const next = await prepareFinalOffer(q.id, input(q), f.actor);
  assert.ok(next.version > o.version);
  assert.equal(next.snapshot!.inventory[0].quantity, 8);
  await assert.rejects(assertFinalOfferCurrent(db, q, o.id), /reemplazada/);
  assert.ok((await finalOfferRows(db, q.id)).find(x => x.id === o.id).supersededAt);
});
test("paste-only hosted links retain URL safety and deactivation/manual reconciliation before customer-requested revision", async () => {
  const f = await fixture(); const q = await ready(f);
  for (const hostedUrl of ["http://pay.example.com/checkout", "https://127.0.0.1/test", "https://user:pass@pay.example.com/x"]) {
    assert.equal(finalOfferInput.safeParse(input(q, { hostedUrl, linkVerification: "Verified recipient and total" })).success, false);
  }
  assert.equal(finalOfferInput.safeParse(input(q, { hostedUrl: "https://pay.example.com/x",
    paymentInstructions: "", paymentAuthorization: undefined })).success, true);
  const o = await prepareFinalOffer(q.id, input(q, { hostedUrl: "https://pay.example.com/x",
    paymentInstructions: "", paymentAuthorization: undefined }), f.actor);
  assert.equal(o.paymentRequest.linkVerification, undefined, "attachment does not fabricate provider verification");
  await sendFinalOffer(q.id, o.id, f.actor, "es", acceptedTransport);
  await assert.rejects(recordCustomerDecision({ quoteId: q.id, decision: "change_requested", note: "More boxes", actorId: f.customer, expectedProposalVersion: o.version }), /deactivation/);
  await db.update(quoteFinalOfferStates).set({ deactivationEvidence: "Provider confirmed link revoked; reviewed finance records show no funds" }).where(eq(quoteFinalOfferStates.offerRevisionId, o.id));
  await recordCustomerDecision({ quoteId: q.id, decision: "change_requested", note: "More boxes", actorId: f.customer, expectedProposalVersion: o.version });
  const changed = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal(changed.commercialStage, "under_review");
  assert.equal(changed.priceProposalAmount, null);
  assert.ok((await finalOfferRows(db, q.id))[0].supersededAt);
  await assert.rejects(assertFinalOfferCurrent(db, changed, o.id), /reemplazada/);
});
test("an unsent external link is replaced only after reconciliation without rewriting its frozen evidence", async () => {
  const f = await fixture(), q = await ready(f);
  const original = await prepareFinalOffer(q.id, input(q, { hostedUrl: "https://pay.example.com/original",
    paymentInstructions: "", paymentAuthorization: undefined }), f.actor);
  const snapshot = structuredClone(original.snapshot);
  const stateBefore = await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, original.id) });
  const replacement = input(q, { hostedUrl: "https://pay.example.com/replacement",
    paymentInstructions: "", paymentAuthorization: undefined });
  await assert.rejects(prepareFinalOffer(q.id, replacement, f.actor), /deactivation|reconciliation/);
  assert.equal((await finalOfferRows(db, q.id)).length, 1);
  await db.update(quoteFinalOfferStates).set({
    deactivationEvidence: "Provider deactivation confirmed and external payment records reconciled with no funds.",
  }).where(eq(quoteFinalOfferStates.offerRevisionId, original.id));
  const next = await prepareFinalOffer(q.id, replacement, f.actor);
  assert.ok(next.version > original.version);
  assert.equal(next.paymentRequest.hostedUrl, "https://pay.example.com/replacement");
  assert.equal(next.paymentRequest.linkVerification, undefined);
  const retained = await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, original.id) });
  assert.deepEqual(retained!.snapshot, snapshot);
  assert.equal(retained!.paymentRequest!.hostedUrl, "https://pay.example.com/original");
  const stateAfter = await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, original.id) });
  assert.ok(stateAfter!.supersededAt);
  assert.deepEqual(stateAfter!.pdfEs, stateBefore!.pdfEs);
  assert.equal(stateAfter!.acceptedAt, null);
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
test("receipt racing a revision preserves money on its original offer without confirming or moving debt", async () => {
  const f = await fixture(), q = await ready(f);
  const offer = await prepareFinalOffer(q.id, input(q), f.actor);
  await sendFinalOffer(q.id, offer.id, f.actor, "es", acceptedTransport);
  const current = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  const outcomes = await Promise.allSettled([
    financeCommand(q.id, { action: "receipt", key: "synthetic-receipt-versus-revision", offerRevisionId: offer.id,
      amount: offer.amount, currency: offer.currency, reference: "synthetic-bank-racing-revision",
      evidenceReference: "synthetic-statement", effectiveAt: new Date().toISOString(),
      transactionFee: "0.00", feeEvidence: "synthetic-zero-fee-evidence" }, f.actor),
    reopenQuoteForInventoryRevision({ quoteId: q.id, actorId: f.actor,
      expectedReviewVersion: current.quoteReviewVersion, reason: "Customer requested a scope correction" }),
  ]);
  assert.equal(outcomes[0].status, "fulfilled", "incoming money is retained whichever command obtains the lock first");
  const { quotePaymentReceipts } = await import("@shared/schema");
  const receipts = await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, q.id));
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].offerRevisionId, offer.id);
  assert.equal(receipts[0].amount, offer.amount);
  const saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.notEqual(saved.commercialStage, "confirmed");
  if (outcomes[1].status === "fulfilled") assert.equal(receipts[0].exception, "superseded_revision");
  else assert.equal(saved.commercialStage, "sent", "funds lock the original revision against reopening");
  assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, q.id))).length, 0);
});
test("frozen English final-offer attempts require a new revision without altering the offer or PDFs", async () => {
  const f = await fixture(); const q = await ready(f); const o = await prepareFinalOffer(q.id, input(q), f.actor);
  await db.update(quoteFinalOfferStates).set({ deliveryLanguage: "en", deliveryState: "failed" }).where(eq(quoteFinalOfferStates.offerRevisionId, o.id));
  const before = await finalOfferRows(db, q.id);
  let calls = 0;
  await assert.rejects(sendFinalOffer(q.id, o.id, f.actor, "es", (async () => { calls++; return acceptedTransport(); }) as any), /nueva revisión autorizada/);
  assert.equal(calls, 0);
  assert.deepEqual(await finalOfferRows(db, q.id), before);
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
  await assert.rejects(reconcileFinalOffer(q.id, o.id, f.actor), /No durable provider acceptance/);
   await sendFinalOffer(q.id, o.id, f.actor, "en", transport);
  assert.equal(calls, 2);
});
test("concurrent preparations resume one revision; archived terms are ignored and changed payment content needs a new revision", async () => {
  const f = await fixture(); const q = await ready(f);
  const body = input(q);
  const offers = await Promise.all([prepareFinalOffer(q.id, body, f.actor), prepareFinalOffer(q.id, body, f.actor)]);
  assert.equal(new Set(offers.map(o => o.id)).size, 1);
  const archived = await prepareFinalOffer(q.id, { ...body, terms: "New reviewed terms for this exact service" }, f.actor);
  assert.equal(archived.id, offers[0].id, "unused contract edits cannot silently alter the offer");
  const changed = await prepareFinalOffer(q.id, { ...body, paymentInstructions: "Changed explicitly authorized collection reference" }, f.actor);
  assert.equal(changed.version, offers[0].version + 1);
  const rows = await finalOfferRows(db, q.id);
  assert.equal(rows.filter(x => !x.supersededAt).length, 1);
});

async function managedEnvironment(run: () => Promise<void>, mode = "live") {
  const env = { MIGRATION_MODE: mode === "migration" ? "true" : "false", TOKU_API_KEY: "synthetic-key",
    TOKU_OUTBOUND_APPROVED: "true", TOKU_ACTIVATION_EVIDENCE: "synthetic-owner-approved",
    TOKU_ACCOUNT_ID: "acc_synthetic", TOKU_ORGANIZATION_ID: "org_synthetic", TOKU_FLOW_NAME: "synthetic",
    TOKU_ENABLED_METHODS: "card,transfer_mx", TOKU_CANONICAL_ORIGIN: "https://payments.example.test",
    TOKU_REDIRECT_ORIGINS: "https://payments.example.test", TOKU_HOSTED_ORIGINS: "https://checkout.example.test" };
  const previous = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  try { await run(); } finally {
    for (const [k, v] of Object.entries(previous)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
async function managedFixture() {
  const f = await fixture(); const q = await ready(f);
  const o = await prepareFinalOffer(q.id, input(q, { paymentProvider: "toku", paymentAuthorization: undefined }), f.actor);
  await offerPayment(q.id, o.id, f.actor, o.version, "request");
  const link = (await db.query.tokuLinks.findFirst({ where: eq(tokuLinks.offerRevisionId, o.id) }))!;
  const op = (await db.query.tokuOperations.findFirst({ where: eq(tokuOperations.linkId, link.id) }))!;
  return { ...f, q, o, link, op };
}
const syntheticProvider = (counter: { calls: number }) => ({ call: async (_path: string, _method: string, body: any) => {
  counter.calls++;
  return { id_checkout_session: "session_" + body.external_id, state: "OPEN", url: "https://checkout.example.test/pay",
    unique_external_id: body.unique_external_id, billing_data: { id_account: "acc_synthetic",
      id_customer: "customer_synthetic", ids_invoice: ["invoice_" + body.external_id] } };
} });

test("manual deferral preserves Finance approval through managed request, exact binding, preview and send", async () => managedEnvironment(async () => {
  const f = await manualFixture();
  await f.save({ paymentProvider: "toku", paymentAuthorization: "" }); await f.confirm();
  const offer = await prepareFinalOffer(f.q.id, { ...f.payload(), paymentProvider: "toku", paymentAuthorization: undefined }, f.actor);
  await offerPayment(f.q.id, offer.id, f.actor, offer.version, "request");
  const link = (await db.query.tokuLinks.findFirst({ where: eq(tokuLinks.offerRevisionId, offer.id) }))!;
  const op = (await db.query.tokuOperations.findFirst({ where: eq(tokuOperations.linkId, link.id) }))!;
  await assert.rejects(offerPayment(f.q.id, offer.id, f.actor, offer.version, "bind"), /Finance approval/);
  await approveOperation(op.id, f.actor, op.payloadHash, "Synthetic Finance approval for exact manual offer");
  const counter = { calls: 0 };
  await deliverOperation(op.id, syntheticProvider(counter) as any);
  await offerPayment(f.q.id, offer.id, f.actor, offer.version, "bind");
  const { state } = await assertFinalOfferCurrent(db, await f.reload(), offer.id);
  assert.equal((await paymentReadiness(db, offer, state)).ready, true);
  assert.match(renderFinalOfferPreview(outgoingOffer(offer, state), "es"), /Mover pendiente de asignación/);
  await sendFinalOffer(f.q.id, offer.id, f.actor, "es", acceptedTransport);
  assert.equal(counter.calls, 1);
  assert.equal((await db.select().from(dispatchAssignments).where(eq(dispatchAssignments.quoteId, f.q.id))).length, 0);
}));

test("managed request/binding races preserve one debt, immutable terms and original PDFs; only exact bound outgoing artifact is sent", async () => managedEnvironment(async () => {
  const f = await managedFixture();
  const original = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, f.o.id) }))!;
  let sent = 0;
  assert.equal((await paymentReadiness(db, f.o, original)).dispatchReady, true,
    "an unbound pending request does not require a payment link to send the quotation");
  await Promise.all([1, 2, 3].map(() => offerPayment(f.q.id, f.o.id, f.actor, f.o.version, "request")));
  assert.equal((await db.select().from(tokuLinks).where(eq(tokuLinks.offerRevisionId, f.o.id))).length, 1);
  await assert.rejects(offerPayment(f.q.id, f.o.id, f.actor, f.o.version + 1, "bind"), /Reload/);
  await assert.rejects(offerPayment(f.q.id, f.o.id, f.actor, f.o.version, "bind"), /Finance approval/);
  await approveOperation(f.op.id, f.actor, f.op.payloadHash, "Synthetic approved exact operation");
  const counter = { calls: 0 };
  assert.equal((await deliverOperation(f.op.id, syntheticProvider(counter) as any)).state, "accepted");
  assert.equal(counter.calls, 1);
  assert.equal((await publicLink(f.link.token)).result.canPay, false, "pre-send debt is not publicly payable");
  await Promise.all([1, 2].map(() => offerPayment(f.q.id, f.o.id, f.actor, f.o.version, "bind")));
  const bound = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, f.o.id) }))!;
  assert.ok(bound.paymentBinding);
  assert.equal(bound.pdfEs, original.pdfEs);
  assert.notEqual(outgoingPdf(bound, "es"), original.pdfEs);
  assert.equal(bound.paymentBinding!.pdfEsHash, hashPayload(outgoingPdf(bound, "es")));
  const { finalOfferShare } = await import("@shared/finalOfferDelivery");
  const share = finalOfferShare(outgoingOffer(f.o, bound), "https://application.example.test", "es");
  assert.ok(share.message.includes(`/quote-access?reference=${encodeURIComponent(f.o.snapshot.quote.quoteNumber)}`));
  assert.ok(share.message.includes(bound.paymentBinding!.paymentRequest.hostedUrl),
    "manual WhatsApp includes the exact approved outgoing payment link");
  const { PDFParse } = await import("pdf-parse");
  const boundParser = new PDFParse({ data: Buffer.from(outgoingPdf(bound, "es"), "base64") });
  try {
    assert.ok((await boundParser.getText()).text.replace(/\s/g, "").includes(bound.paymentBinding!.paymentRequest.hostedUrl),
      "PDF line wrapping does not change the exact bound URL");
  } finally { await boundParser.destroy(); }
  for (const changed of [{ ...f.o, amount: "1.00" }, { ...f.o, version: f.o.version + 1 },
    { ...f.o, snapshot: { ...f.o.snapshot, terms: "Changed after binding" } }]) {
    const readiness = await paymentReadiness(db, changed, bound);
    assert.equal(readiness.ready, false);
    assert.equal(readiness.dispatchReady, false, "a mismatched bound link must not become a no-link send");
  }
  assert.equal((await paymentReadiness(db, f.o, { ...bound, deactivationEvidence: "Explicit collection hold" })).dispatchReady, false);
  assert.deepEqual((await db.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, f.o.id) }))!.snapshot, f.o.snapshot);
  await assert.rejects(db.update(quoteFinalOfferStates).set({ paymentBinding: { ...bound.paymentBinding, linkId: "replacement" } })
    .where(eq(quoteFinalOfferStates.offerRevisionId, f.o.id)), rejectDb(/immutable/i));
  await sendFinalOffer(f.q.id, f.o.id, f.actor, "es", (async (...args: any[]) => {
    sent++;
    assert.equal(args[3].data, outgoingPdf(bound, "es"));
    assert.ok(args[2].includes(bound.paymentBinding!.paymentRequest.hostedUrl));
    return acceptedTransport();
  }) as any);
  assert.equal(sent, 1);
  assert.equal((await publicLink(f.link.token)).result.canPay, true);
  const rows = await finalOfferRows(db, f.q.id);
  assert.equal(rows[0].paymentReadiness.ready, true);
  assert.equal(rows[0].paymentBinding, undefined, "PDF base64 and binding internals stay private");
  const reloaded = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, f.o.id) }))!;
  assert.ok(reloaded.providerEvidence!.bindingHash);
  assert.equal(outgoingOffer(f.o, reloaded).paymentRequest.linkId, f.link.id);
  const app = express(); app.use("/api", registerTokuRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api/public/toku/${f.link.token}`;
  try {
    const live = await fetch(base + "/hosted", { redirect: "manual" });
    assert.equal(live.status, 303);
    for (const [key, blockedValue] of [
      ["TOKU_ACCOUNT_ID", "acc_other"],
      ["TOKU_CANONICAL_ORIGIN", "https://other.example.test"],
      ["TOKU_HOSTED_ORIGINS", "https://other-checkout.example.test"],
    ]) {
      const prior = process.env[key]; process.env[key] = blockedValue;
      try {
        const held = await (await fetch(base)).json();
        assert.equal(held.canPay, false, key);
        assert.equal(held.hostedPath, undefined, key);
        assert.equal(held.card, undefined, key);
        const redirect = await fetch(base + "/hosted", { redirect: "manual" });
        assert.equal(redirect.status, 423, key);
        assert.equal(redirect.headers.get("location"), null, key);
      } finally { process.env[key] = prior; }
    }
    await db.update(tokuOperations).set({ state: "review" }).where(eq(tokuOperations.id, f.op.id));
    assert.equal((await (await fetch(base)).json()).canPay, false);
    assert.equal((await fetch(base + "/hosted", { redirect: "manual" })).status, 423);
    await db.update(tokuOperations).set({ state: "accepted" }).where(eq(tokuOperations.id, f.op.id));
    assert.equal((await (await fetch(base)).json()).canPay, true);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  process.env.MIGRATION_MODE = "true";
  const paused = (await finalOfferRows(db, f.q.id))[0];
  assert.equal(paused.paymentReadiness.ready, false);
  assert.equal(paused.paymentRequest.hostedUrl, undefined);
  assert.equal((await publicLink(f.link.token)).result.canPay, false);
}));

test("binding validates all exact financial/customer terms and rejects a changed link without rewriting preparation", async () => managedEnvironment(async () => {
  const f = await managedFixture();
  verifyBindingTerms(f.o, f.link);
  for (const patch of [{ amount: "1.00" }, { currency: "USD" }, { customerEmail: "other@example.test" },
    { customerPhone: "+525599999999" }, { customerName: "Other" }, { expiresAt: new Date(Date.now() + 10000) },
    { offerRevisionId: "other" }, { delivery: "email" }])
    assert.throws(() => verifyBindingTerms(f.o, { ...f.link, ...patch }), /exact revision/);
  await db.update(quoteFinalOfferStates).set({ deliveryState: "review" }).where(eq(quoteFinalOfferStates.offerRevisionId, f.o.id));
  await assert.rejects(offerPayment(f.q.id, f.o.id, f.actor, f.o.version, "bind"), /Binding is closed/);
}));

test("migration creates durable simulation only; a quotation can send without exposing a usable payment URL", async () => managedEnvironment(async () => {
  const f = await managedFixture();
  assert.equal(f.link.dryRun, true);
  let calls = 0;
  const api = { call: async () => { calls++; throw new Error("No outbound allowed"); } };
  assert.equal((await deliverOperation(f.op.id, api as any)).state, "blocked");
  await assert.rejects(approveOperation(f.op.id, f.actor, f.op.payloadHash, "Synthetic approval request"), /outbound_blocked/);
  await assert.rejects(offerPayment(f.q.id, f.o.id, f.actor, f.o.version, "bind"), /simulation/);
  await sendFinalOffer(f.q.id, f.o.id, f.actor, "es", (async (_to: string, _subject: string, html: string) => {
    assert.match(html, /El enlace de pago se proporcionará por separado/);
    assert.doesNotMatch(html, /Abrir enlace de pago/);
    return acceptedTransport();
  }) as any);
  const rows = await finalOfferRows(db, f.q.id);
  assert.equal(rows[0].paymentRequest.hostedUrl, undefined);
  assert.equal(rows[0].paymentReadiness.state, "simulation_blocked");
  assert.equal(calls, 0);
}, "migration"));

test("no-link quotation freezes its PDF and send evidence, advances only to sent, and never requests a provider debt", async () => {
  const f = await fixture();
  const q = await ready(f);
  const payload = input(q, { paymentInstructions: "", paymentAuthorization: undefined });
  assert.equal(finalOfferInput.safeParse(payload).success, true);
  for (const patch of [{ terms: "" }, { exclusions: "" }, { policyVersion: undefined }])
    assert.equal(finalOfferInput.safeParse({ ...payload, ...patch }).success, true);
  for (const patch of [{ hostedUrl: "not-a-url" }, { hostedUrl: "http://unsafe.example.com", linkVerification: "Documented evidence" },
    { paymentInstructions: "Cuenta no autorizada" }])
    assert.equal(finalOfferInput.safeParse({ ...payload, ...patch }).success, false);
  const o = await prepareFinalOffer(q.id, payload, f.actor);
  assert.equal(o.paymentRequest!.method, "no_link");
  const before = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }))!;
  assert.deepEqual(await paymentReadiness(db, o, before), { state: "no_link", ready: false, dispatchReady: true });
  const captured: any[] = [];
  const transport = (async (...args: any[]) => { captured.push(args); return acceptedTransport(); }) as any;
  await sendFinalOffer(q.id, o.id, f.actor, "es", transport);
  await sendFinalOffer(q.id, o.id, f.actor, "es", transport);
  assert.equal(captured.length, 1);
  assert.match(captured[0][2], /El enlace de pago se proporcionará por separado/);
  assert.doesNotMatch(captured[0][2], /Abrir enlace de pago|Cuenta no autorizada/);
  assert.equal(captured[0][3].data, before.pdfEs);
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: Buffer.from(before.pdfEs, "base64") });
  try {
    assert.match((await parser.getText()).text, /El enlace de pago se proporcionará por separado/);
  } finally { await parser.destroy(); }
  const after = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }))!;
  assert.ok(after.acceptedAt);
  assert.equal(after.pdfEs, before.pdfEs);
  assert.equal(after.sendKey, before.sendKey);
  assert.equal(after.paymentBinding, null);
  const sent = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal(sent.commercialStage, "sent");
  assert.equal(sent.commercialConfirmedAt, null);
  assert.equal((await db.select().from(tokuLinks).where(eq(tokuLinks.offerRevisionId, o.id))).length, 0);
  assert.equal((await db.select().from(operationalServices).where(eq(operationalServices.quoteId, q.id))).length, 0);
  const finance = await (await import("./quoteFinance")).getQuoteFinance(q.id, f.actor);
  assert.equal(finance.payable, false);
  assert.equal(finance.paymentLinkIncluded, false);
  assert.equal(finance.confirmation.eligible, false, "sending does not establish payment or acknowledgment");
  const app = express();
  app.use((req, _res, next) => { (req as any).clerkLocalUserId = req.get("x-fixture-user"); next(); });
  app.use("/api", registerFinalOfferRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  try {
    const adminGet = (suffix: string) => fetch(`${base}/admin/quotes/${q.id}/final-offers/${o.id}/${suffix}`,
      { headers: { "x-fixture-user": f.actor } });
    const shared = await adminGet("share");
    assert.equal(shared.status, 200, "sharing uses the approved app origin, not payment-provider configuration");
    assert.ok((await shared.json()).message.includes(`/quote-access?reference=${encodeURIComponent(q.quoteNumber!)}`));
    const preview = await adminGet("email-preview");
    assert.equal(preview.status, 200);
    const body = await preview.json();
    assert.equal(body.paymentLinkPending, true);
    assert.equal(body.dispatchReady, true);
    assert.equal(body.html, captured[0][2]);
    const attachmentResponse = await fetch(`${base.replace(/\/api$/, "")}${body.attachment.url}`, { headers: { "x-fixture-user": f.actor } });
    assert.equal(attachmentResponse.status, 200);
    const attachment = Buffer.from(await attachmentResponse.arrayBuffer());
    assert.equal(body.attachment.sha256, createHash("sha256").update(attachment).digest("hex"));
    assert.equal(attachment.toString("base64"), outgoingPdf((await db.query.quoteFinalOfferStates.findFirst({
      where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }))!, "es"));
    const clientHeaders = { "x-fixture-user": f.customer };
    const customer = await fetch(`${base}/client/quotes/${q.id}/final-offer`, { headers: clientHeaders });
    assert.equal(customer.status, 200);
    const customerOffer = (await customer.json()).offer;
    assert.equal(customerOffer.payable, false);
    assert.equal(customerOffer.paymentRequest.hostedUrl, undefined);
    const checkout = await fetch(`${base}/client/quotes/${q.id}/final-offers/${o.id}/checkout`, { headers: clientHeaders, redirect: "manual" });
    assert.equal(checkout.status, 409);
    assert.equal(checkout.headers.get("location"), null);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("missing provider setup permits an honest no-link send and later readiness never binds or resends historical artifacts", async () => managedEnvironment(async () => {
  const f = await fixture(); const q = await ready(f);
  const o = await prepareFinalOffer(q.id, input(q, { paymentProvider: "toku", paymentInstructions: "", paymentAuthorization: undefined }), f.actor);
  delete process.env.TOKU_API_KEY;
  const original = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }))!;
  const readiness = await paymentReadiness(db, o, original);
  assert.equal(readiness.ready, false);
  assert.equal(readiness.dispatchReady, true);
  let sends = 0;
  const transport = (async () => { sends++; return acceptedTransport(); }) as any;
  await sendFinalOffer(q.id, o.id, f.actor, "es", transport);
  process.env.TOKU_API_KEY = "synthetic-key";
  await assert.rejects(offerPayment(q.id, o.id, f.actor, o.version, "request"), /Binding is closed/);
  await assert.rejects(offerPayment(q.id, o.id, f.actor, o.version, "bind"), /Binding is closed/);
  await sendFinalOffer(q.id, o.id, f.actor, "es", transport);
  assert.equal(sends, 1);
  const retained = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }))!;
  assert.equal(retained.pdfEs, original.pdfEs);
  assert.equal(retained.paymentBinding, null);
  assert.equal((await db.select().from(tokuLinks).where(eq(tokuLinks.offerRevisionId, o.id))).length, 0);
}));

test("binding racing an explicit send cannot swap the chosen link or PDF, and later readiness never resends", async () => managedEnvironment(async () => {
  const f = await managedFixture();
  await approveOperation(f.op.id, f.actor, f.op.payloadHash, "Approved exact synthetic race operation");
  await deliverOperation(f.op.id, syntheticProvider({ calls: 0 }) as any);
  const captured: any[] = [];
  const transport = (async (...args: any[]) => { captured.push(args); return acceptedTransport(); }) as any;
  const [send, bind] = await Promise.allSettled([
    sendFinalOffer(f.q.id, f.o.id, f.actor, "es", transport),
    offerPayment(f.q.id, f.o.id, f.actor, f.o.version, "bind"),
  ]);
  assert.equal(send.status, "fulfilled");
  if (bind.status === "rejected") assert.match(bind.reason.message, /Binding is closed/);
  const s = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, f.o.id) }))!;
  assert.equal(captured.length, 1);
  assert.equal(captured[0][3].data, outgoingPdf(s, "es"));
  if (s.paymentBinding) assert.ok(captured[0][2].includes(s.paymentBinding.paymentRequest.hostedUrl));
  else {
    assert.match(captured[0][2], /El enlace de pago se proporcionará por separado/);
    assert.doesNotMatch(captured[0][2], /Abrir enlace de pago/);
    await assert.rejects(offerPayment(f.q.id, f.o.id, f.actor, f.o.version, "bind"), /Binding is closed/);
  }
  await sendFinalOffer(f.q.id, f.o.id, f.actor, "es", transport);
  assert.equal(captured.length, 1);
  assert.equal((await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, f.o.id) }))!.pdfEs, s.pdfEs);
}));

test("pending or rejected unbound links are optional, but explicit collection holds cannot degrade to a no-link send", async () => managedEnvironment(async () => {
  const f = await managedFixture();
  const s = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, f.o.id) }))!;
  for (const state of ["approval_required", "pending", "failed", "accepted"]) {
    await db.update(tokuOperations).set({ state }).where(eq(tokuOperations.id, f.op.id));
    assert.equal((await paymentReadiness(db, f.o, s)).dispatchReady, true, state);
    assert.equal((await paymentReadiness(db, f.o, s)).ready, false, state);
  }
  for (const state of ["review", "sending"]) {
    await db.update(tokuOperations).set({ state }).where(eq(tokuOperations.id, f.op.id));
    assert.equal((await paymentReadiness(db, f.o, s)).dispatchReady, false, state);
  }
  await db.update(tokuOperations).set({ state: "failed" }).where(eq(tokuOperations.id, f.op.id));
  const disclosed = { query: {
    tokuLinks: { findFirst: async () => ({ ...f.link, status: "open", delivery: "email" }) },
    tokuOperations: { findFirst: async () => ({ ...f.op, state: "failed" }) },
  } };
  assert.equal((await paymentReadiness(disclosed, f.o, s)).dispatchReady, false, "provider-disclosed links cannot silently become no-link sends");
  assert.equal((await paymentReadiness(db, f.o, { ...s, deactivationEvidence: "Explicit hold" })).dispatchReady, false);
  for (const status of ["expired", "cancelled", "blocked", "partial", "completed", "paid"]) {
    await db.update(tokuLinks).set({ status }).where(eq(tokuLinks.id, f.link.id));
    assert.equal((await paymentReadiness(db, f.o, s)).dispatchReady, false, status);
  }
}));

test("ambiguous/refused link creation never recreates a debt; local accepted evidence recovers without provider calls", async () => managedEnvironment(async () => {
  for (const code of ["ambiguous", "provider_rejected"]) {
    const f = await managedFixture();
    await approveOperation(f.op.id, f.actor, f.op.payloadHash, "Synthetic approved operation");
    let calls = 0;
    const api = { call: async () => { calls++; throw new TokuError(code); } };
    assert.equal((await deliverOperation(f.op.id, api as any)).state, code === "ambiguous" ? "review" : "failed");
    await offerPayment(f.q.id, f.o.id, f.actor, f.o.version, "request");
    await deliverOperation(f.op.id, api as any);
    assert.equal(calls, 1);
    await assert.rejects(offerPayment(f.q.id, f.o.id, f.actor, f.o.version, "recover"), /No locally/);
  }
  const f = await managedFixture();
  await approveOperation(f.op.id, f.actor, f.op.payloadHash, "Synthetic approved operation");
  const count = { calls: 0 };
  await deliverOperation(f.op.id, syntheticProvider(count) as any);
  await db.update(tokuOperations).set({ state: "review" }).where(eq(tokuOperations.id, f.op.id));
  await offerPayment(f.q.id, f.o.id, f.actor, f.o.version, "recover");
  await offerPayment(f.q.id, f.o.id, f.actor, f.o.version, "bind");
  assert.equal(count.calls, 1);
}));

test("supersession before dispatch and elapsed offer expiry cannot resurrect an approved managed operation", async () => managedEnvironment(async () => {
  const f = await managedFixture();
  await approveOperation(f.op.id, f.actor, f.op.payloadHash, "Synthetic approved operation");
  await prepareFinalOffer(f.q.id, input(f.q, { terms: "New reviewed terms", paymentProvider: "toku" }), f.actor);
  let calls = 0;
  await deliverOperation(f.op.id, { call: async () => { calls++; } } as any);
  assert.equal(calls, 0);
  await assert.rejects(offerPayment(f.q.id, f.o.id, f.actor, f.o.version, "bind"), /reemplazada/);
  assert.equal((await publicLink(f.link.token)).result.canPay, false);
  const f2 = await fixture(); const q = await ready(f2);
  const o = await prepareFinalOffer(q.id, input(q, { paymentProvider: "toku", deadline: new Date(Date.now() + 1200) }), f2.actor);
  await offerPayment(q.id, o.id, f2.actor, o.version, "request");
  const link = (await db.query.tokuLinks.findFirst({ where: eq(tokuLinks.offerRevisionId, o.id) }))!;
  const op = (await db.query.tokuOperations.findFirst({ where: eq(tokuOperations.linkId, link.id) }))!;
  await approveOperation(op.id, f2.actor, op.payloadHash, "Synthetic approved operation");
  await new Promise(resolve => setTimeout(resolve, 1300));
  await deliverOperation(op.id, { call: async () => { calls++; } } as any);
  await assert.rejects(offerPayment(q.id, o.id, f2.actor, o.version, "bind"), /expired|vigencia.*terminó/);
  assert.equal(calls, 0);
}));

test("accepted email with a lost final-offer commit reconciles only the bound PDF and exact durable intent without resend", async () => managedEnvironment(async () => {
  const f = await managedFixture();
  await approveOperation(f.op.id, f.actor, f.op.payloadHash, "Synthetic approved operation");
  await deliverOperation(f.op.id, syntheticProvider({ calls: 0 }) as any);
  await offerPayment(f.q.id, f.o.id, f.actor, f.o.version, "bind");
  const s = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, f.o.id) }))!;
  await pool.query(`INSERT INTO support_mailboxes
    (id,address,sender_name,connection_id,environment,cutoff,approved_by,approval_digest)
    VALUES($1,'fixture@example.test','Fixture','fixture','development',now(),'fixture','fixture')
    ON CONFLICT(id) DO NOTHING`, [sharedMailboxKey]);
  const { rows: [ticket] } = await pool.query(`INSERT INTO support_tickets(mailbox_id,subject,quote_id)
    VALUES($1,'Fixture',$2) RETURNING id`, [sharedMailboxKey, f.q.id]);
  const key = "fixture:" + fingerprint(s.sendKey);
  const payloadHash = fingerprint("synthetic exact outgoing payload");
  const { rows: [message] } = await pool.query(`INSERT INTO support_email_messages
    (mailbox_id,generation,ticket_id,rfc_message_id,intent_key,payload_hash,origin,direction,
      from_address,to_addresses,subject,body,attachments,state,dispatch_environment)
    VALUES($1,1,$2,$3,$4,$5,'system','outbound','fixture@example.test',$6,'Fixture','Fixture',$7,'review',$8) RETURNING id`,
    [sharedMailboxKey, ticket.id, `<fixture-${f.o.id}@example.test>`, key, payloadHash,
      JSON.stringify([f.q.contactEmail]), JSON.stringify([{ mimeType: "application/pdf", data: s.pdfEs }]), inboxEnvironment()]);
  await pool.query(`INSERT INTO delivery_operations(key,provider,payload_hash,state,provider_id)
    VALUES($1,'gmail',$2,'accepted',$3)`, [key, fingerprint({ hash: payloadHash }),
    JSON.stringify({ id: "synthetic-gmail-id", threadId: "synthetic-thread" })]);
  await db.update(quoteFinalOfferStates).set({ deliveryState: "review", deliveryLanguage: "es" })
    .where(eq(quoteFinalOfferStates.offerRevisionId, f.o.id));
  await assert.rejects(reconcileFinalOffer(f.q.id, f.o.id, f.actor), /No durable provider acceptance/,
    "the original unbound preparation PDF cannot satisfy reconciliation");
  await pool.query("UPDATE support_email_messages SET attachments=$2 WHERE id=$1",
    [message.id, JSON.stringify([{ mimeType: "application/pdf", data: outgoingPdf(s, "es") }])]);
  assert.equal((await reconcileFinalOffer(f.q.id, f.o.id, f.actor)).state, "accepted");
  const state = (await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, f.o.id) }))!;
  assert.equal(state.providerEvidence!.messageId, message.id);
  assert.ok(state.providerEvidence!.bindingHash);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!.commercialStage, "sent");
}));

test("quote-only operators request managed payment without Payments authority; auth, CSRF and Finance approval remain enforced", async () => managedEnvironment(async () => {
  const f = await fixture(); const q = await ready(f);
  const o = await prepareFinalOffer(q.id, input(q, { paymentProvider: "toku" }), f.actor);
  const [operator] = await db.insert(users).values({ email: `operator-${crypto.randomUUID()}@example.test`, userType: "admin" }).returning();
  const slug = "commercial_" + crypto.randomUUID().replaceAll("-", "");
  const [role] = await db.insert(platformRoles).values({ slug, name: "Synthetic Commercial" }).returning();
  await db.insert(platformRoleModules).values([{ roleId: role.id, moduleKey: "module:quotes" },
    { roleId: role.id, moduleKey: "action:quotes:manage" }]);
  await db.insert(userRoles).values([{ userId: operator.id, role: "admin" }, { userId: operator.id, role: slug }]);
  await db.insert(adminPermissions).values({ userId: operator.id, canManageQuotes: true, isSuperAdmin: false });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as any).clerkLocalUserId = req.get("x-fixture-user"); next(); });
  app.use("/api", registerFinalOfferRouter()); app.use("/api", registerTokuRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const post = (path: string, user = operator.id, csrf = true) => fetch(origin + path, { method: "POST",
    headers: { "Content-Type": "application/json", "x-fixture-user": user, ...(csrf ? { Origin: origin } : {}) },
    body: JSON.stringify({ expectedVersion: o.version }) });
  const path = `/api/admin/quotes/${q.id}/final-offers/${o.id}/payment/request`;
  try {
    assert.equal((await post(path, "")).status, 401);
    assert.equal((await post(path, f.customer)).status, 403);
    assert.equal((await post(path, operator.id, false)).status, 403);
    assert.equal((await post(path)).status, 200);
    const link = (await db.query.tokuLinks.findFirst({ where: eq(tokuLinks.offerRevisionId, o.id) }))!;
    const op = (await db.query.tokuOperations.findFirst({ where: eq(tokuOperations.linkId, link.id) }))!;
    assert.equal((await post(`/api/admin/toku/operations/${op.id}/approve`)).status, 403);
    await assert.rejects(approveOperation(op.id, operator.id, op.payloadHash, "Synthetic attempt without Finance"), /authority|permission|approv/i);
    const bound = await post(`/api/admin/quotes/${q.id}/final-offers/${o.id}/payment/bind`);
    assert.equal(bound.status, 409);
    assert.equal((await db.query.tokuOperations.findFirst({ where: eq(tokuOperations.id, op.id) }))!.state, "approval_required");
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
}));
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
    const archived = await get(`/final-offers/${o.id}/pdf`);
    assert.equal(archived.status, 200, "a superseded artifact remains exact historical evidence, not a payment authority");
    assert.equal(Buffer.from(await archived.arrayBuffer()).toString("base64"), state.pdfEs);
    assert.equal((await get(`/final-offers/${o.id}/checkout`)).status, 409);
    assert.equal((await (await get("/final-offer")).json()).offer, null);
  } finally { await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
});

// Install the direct sourcing guards only for this modern-contract fixture,
// after the retained pre-sourcing compatibility cases above.
test("confirmed manual services receive protected exact sourcing without changing their offer or service identity", verifyDeferredPaidFulfillment);

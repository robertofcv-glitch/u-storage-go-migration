import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { readFile } from "node:fs/promises";
import { eq, and, sql } from "drizzle-orm";
import { db, pool } from "../db";
import { quotes, users, userRoles, quoteActivityLog, quoteBusinessActions, quoteOfferRevisions,
  quoteCustomerDecisions, quoteFinalOfferStates, quotePaymentReceipts, operationalServices, sourcingCommitments,
  sourcingRounds, quoteInvitations, platformRoles } from "@shared/schema";
import { quoteCommand } from "./quoteLifecycle";
import { MANUAL_LOSS_REASONS } from "@shared/quoteFinance";
import { ensureManualLossGuard } from "../manualLossGuardInstall";

let legacyIds: string[] = [];
before(async () => {
  legacyIds = (await db.insert(quotes).values([false, true].map(() => ({
    fromAddress: "Historical synthetic origin", toAddress: "Historical synthetic destination", homeSize: "studio",
    serviceMode: "general_point_to_point", isPartial: false, commercialStage: null,
    workflowStatus: "unknown_historical_workflow",
  }))).returning()).map(q => q.id);
  for (const file of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0063_commercial_outcomes.sql", "0064_unresolved_quote_intake.sql", "0072_review_entry_ownership.sql",
    "0075_assisted_initial_owner.sql", "0077_current_platform_role_guards.sql"])
    await db.execute(sql.raw(await readFile(`migrations/${file}`, "utf8")));
  assert.equal(await ensureManualLossGuard(), "installed", "normal loss tests use the real startup repair, not an already-migrated fixture");
});
after(async () => { await pool.end(); });
async function fixture(stage = "submitted_new", role = "ventas") {
  await db.insert(platformRoles).values({ slug: role, name: role, isActive: true }).onConflictDoNothing();
  const [actor] = await db.insert(users).values({ fullName: "Synthetic quote operator", userType: "admin" }).returning();
  await db.insert(userRoles).values({ userId: actor.id, role });
  // The fixture grants quote management to this existing role, never to production.
  await db.execute(sql`insert into platform_role_modules(role_id,module_key)
    select id,'action:quotes:manage' from platform_roles where slug=${role} on conflict do nothing`);
  await db.execute(sql`insert into platform_role_modules(role_id,module_key)
    select id,'module:quotes' from platform_roles where slug=${role} on conflict do nothing`);
  let [q] = await db.insert(quotes).values({ fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
    homeSize: "studio", serviceMode: "general_point_to_point", isPartial: stage === "draft" }).returning();
  if (stage === "under_review" || stage === "sent") {
    [q] = await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review",
      priceProposalVersion: 1, priceProposalAmount: "100.00", priceProposalCurrency: "MXN" }).where(eq(quotes.id, q.id)).returning();
  }
  if (stage === "sent") {
    const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: q.id, version: 1, amount: "100.00", currency: "MXN" }).returning();
    await db.insert(quoteCustomerDecisions).values({ quoteId: q.id, offerRevisionId: offer.id, decision: "offer_sent" });
    [q] = await db.update(quotes).set({ commercialStage: "sent", workflowStatus: "sent" }).where(eq(quotes.id, q.id)).returning();
  }
  const input = { quoteId: q.id, actorId: actor.id, expectedVersion: q.commercialVersion, key: `close-loss-${q.id}`,
    command: "close_lost" as const, reasonCode: "other", reason: "Customer explained their plans changed in our conversation" };
  return { q, actor, input, run: (patch = {}) => quoteCommand({ ...input, ...patch }, role) };
}
for (const stage of ["draft", "submitted_new", "under_review", "sent"]) test(`manual loss from ${stage} is reasoned, durable, retry-safe and reactivatable`, async () => {
  const f = await fixture(stage);
  const result = await Promise.all([f.run(), f.run()]);
  assert.deepEqual(result[0], result[1]);
  const q = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(q.commercialStage, "lost");
  assert.equal(q.isPartial, stage === "draft", "closing a Started request never submits it");
  const history = await db.select().from(quoteActivityLog).where(and(eq(quoteActivityLog.quoteId, q.id), eq(quoteActivityLog.actionType, "commercial.lost")));
  assert.equal(history.length, 1);
  assert.equal(history[0].actorId, f.actor.id);
  assert.equal(history[0].metadata?.previousState, stage);
  assert.equal(history[0].metadata?.explanation, f.input.reason);
  assert.equal(history[0].metadata?.reasonCode, "other");
  assert.equal((await db.select().from(quoteBusinessActions).where(eq(quoteBusinessActions.quoteId, q.id))).length, 1);
  await assert.rejects(f.run({ key: "stale-second-close" }), /changed/);
  await assert.rejects(f.run({ reason: "Different payload" }), /different action/);
  await assert.rejects(quoteCommand({ ...f.input, command: "reopen", key: "reopen-missing-reason", expectedVersion: q.commercialVersion, reason: "" }, "ventas"), /reason/);
  await quoteCommand({ ...f.input, command: "reopen", key: "reopen-loss-reason", expectedVersion: q.commercialVersion, reason: "Customer has supplied a revised scope" }, "ventas");
  const reopened = (await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))!;
  assert.equal(reopened.commercialStage, stage === "draft" ? "draft" : "under_review");
  assert.equal(reopened.isPartial, stage === "draft");
  assert.equal(reopened.priceProposalVersion, q.priceProposalVersion + 1);
  assert.equal((await db.select().from(quoteActivityLog).where(and(eq(quoteActivityLog.quoteId, q.id), eq(quoteActivityLog.actionType, "commercial.lost")))).length, 1);
});
test("every manual category including unreachable is usable without inventing follow-up attempts", async () => {
  for (const reasonCode of MANUAL_LOSS_REASONS) {
    const f = await fixture("submitted_new", "ventas_us");
    assert.equal((await f.run({ reasonCode })).commercialStage, "lost");
  }
});
test("missing category/explanation, revoked roles and stale versions cannot close", async () => {
  const f = await fixture();
  for (const patch of [{ reasonCode: "" }, { reasonCode: "invented" }, { reason: "" }, { reason: " " }])
    await assert.rejects(f.run(patch), /category|explanation/);
  await assert.rejects(f.run({ expectedVersion: f.q.commercialVersion + 1 }), /changed/);
  await db.update(userRoles).set({ isActive: false }).where(eq(userRoles.userId, f.actor.id));
  await assert.rejects(f.run(), /capability/);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "submitted_new");
});
test("Started loss preserves capture and prevents editing or submission until controlled reopening", async () => {
  const f = await fixture("draft");
  await f.run({ reasonCode: "customer_no_longer_needs" });
  const closed = (await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))!;
  assert.equal(closed.isPartial, true);
  assert.equal(closed.commercialSentAt, null);
  assert.equal(closed.commercialConfirmedAt, null);
  assert.equal(closed.createdAt.getTime(), f.q.createdAt.getTime());
  assert.equal(closed.fromAddress, f.q.fromAddress);
  for (const patch of [{ fromAddress: "Silent edit" }, { isPartial: false }, { commercialStage: "under_review" }])
    await assert.rejects(db.update(quotes).set(patch).where(eq(quotes.id, f.q.id)), /./);
  assert.equal((await db.select().from(quoteActivityLog).where(and(eq(quoteActivityLog.quoteId, f.q.id),
    eq(quoteActivityLog.actionType, "commercial.classification_initialized")))).length, 0);
});
test("an idempotent closure replay never restores a revoked operator's authority", async () => {
  const f = await fixture();
  await f.run();
  await db.update(userRoles).set({ isActive: false }).where(eq(userRoles.userId, f.actor.id));
  await assert.rejects(f.run(), /capability/);
  assert.equal((await db.select().from(quoteActivityLog).where(and(
    eq(quoteActivityLog.quoteId, f.q.id), eq(quoteActivityLog.actionType, "commercial.lost")))).length, 1);
});
test("authoritative funds, linked service and live external links block loss without partial cleanup", async () => {
  for (const kind of ["funds", "service", "external_link"]) {
    const f = await fixture("under_review");
    const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: f.q.id, version: 1, amount: "100.00", currency: "MXN",
      snapshot: {}, paymentRequest: kind === "external_link" ? { hostedUrl: "https://payment.example.test/link" } : {} }).returning();
    await db.insert(quoteFinalOfferStates).values({ quoteId: f.q.id, offerRevisionId: offer.id,
      sendKey: `synthetic-${f.q.id}`, pdfEs: "synthetic", pdfEn: "synthetic" });
    if (kind === "funds") await db.insert(quotePaymentReceipts).values({ quoteId: f.q.id, offerRevisionId: offer.id,
      amount: "1.00", currency: "MXN", reference: "synthetic-partial", key: "synthetic-partial-key",
      fingerprint: "synthetic", actorId: f.actor.id, source: "bank_transfer", evidenceReference: "synthetic-bank",
      effectiveAt: new Date(), transactionFee: "0.00", feeEvidence: "", status: "reconciliation" });
    if (kind === "service") await db.insert(operationalServices).values({ quoteId: f.q.id, snapshot: {} });
    await assert.rejects(f.run(), /cannot be Lost|deactivation|reconciliation/);
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "under_review");
    assert.equal((await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, offer.id) }))?.supersededAt, null);
  }
});
test("live sourcing is retired without deleting bid history; accepted terms remain a blocker", async () => {
  for (const accepted of [false, true]) {
    const f = await fixture("under_review");
    const [c] = await db.insert(sourcingCommitments).values({
      quoteId: f.q.id, moverProfileId: "synthetic-partner", version: 1, status: accepted ? "accepted" : "pending",
      reviewVersion: 0, jobHash: "synthetic", packet: {}, terms: "Synthetic terms", compensation: "100.00",
      currency: "MXN", startsAt: new Date(Date.now() + 86400000), endsAt: new Date(Date.now() + 90000000),
      timezone: "America/Mexico_City", validUntil: new Date(Date.now() + 3600000), validityEvidence: "synthetic",
      selectedBy: f.actor.id, reason: "Synthetic direct selection",
    }).returning();
    const [round] = await db.insert(sourcingRounds).values({ quoteId: f.q.id, reviewVersion: 0, jobHash: "synthetic",
      packet: {}, deadline: new Date(Date.now() + 3600000), timezone: "America/Mexico_City", openedBy: f.actor.id }).returning();
    if (accepted) {
      await assert.rejects(f.run(), /sourcing|assignments/);
      assert.equal((await db.query.sourcingRounds.findFirst({ where: eq(sourcingRounds.id, round.id) }))?.current, true);
    } else {
      await f.run();
      const retired = (await db.query.sourcingCommitments.findFirst({ where: eq(sourcingCommitments.id, c.id) }))!;
      assert.equal(retired.current, false);
      assert.equal(retired.status, "cancelled");
      assert.equal(retired.terms, "Synthetic terms");
      assert.equal((await db.query.sourcingRounds.findFirst({ where: eq(sourcingRounds.id, round.id) }))?.current, false);
    }
  }
});
test("a payment arriving while closure waits for the quote lock blocks loss", async () => {
  const f = await fixture("under_review");
  const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: f.q.id, version: 1, amount: "100.00", currency: "MXN" }).returning();
  let waiting: Promise<any>;
  await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + f.q.id}, 0))`);
    waiting = f.run();
    // Attach the rejection handler immediately; it may settle as we release.
    waiting.catch(() => {});
    await tx.insert(quotePaymentReceipts).values({ quoteId: f.q.id, offerRevisionId: offer.id, amount: "1.00", currency: "MXN",
      reference: "synthetic-concurrent-payment", key: "synthetic-concurrent-payment", fingerprint: "synthetic",
      actorId: f.actor.id, source: "bank_transfer", evidenceReference: "synthetic-concurrent-bank", effectiveAt: new Date(),
      transactionFee: "0.00", feeEvidence: "", status: "reconciliation" });
  });
  await assert.rejects(waiting!, /cannot be Lost/);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, f.q.id) }))?.commercialStage, "under_review");
});
test("historical Nueva is checked for authoritative obligations; initialization is not a new submission", async () => {
  const f = await fixture();
  const legacy = (await db.query.quotes.findFirst({ where: eq(quotes.id, legacyIds[0]) }))!;
  const blocked = (await db.query.quotes.findFirst({ where: eq(quotes.id, legacyIds[1]) }))!;
  await db.insert(operationalServices).values({ quoteId: blocked.id, snapshot: {} });
  await assert.rejects(f.run({ quoteId: blocked.id, expectedVersion: blocked.commercialVersion }), /cannot be Lost/);
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, blocked.id) }))?.commercialStage, null);
  await f.run({ quoteId: legacy.id, expectedVersion: legacy.commercialVersion });
  const history = await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, legacy.id));
  assert.equal(history.filter(a => a.actionType === "commercial.lost").length, 1);
  const initialization = history.find(a => a.actionType === "commercial.classification_initialized");
  assert.equal(initialization?.metadata?.originalWorkflowStatus, "unknown_historical_workflow");
  assert.equal(initialization?.metadata?.originalCommercialStage, null);
  assert.ok(initialization?.metadata?.initializedVersion);
  assert.equal(history.filter(a => a.actionType === "quote_submitted").length, 0);
});

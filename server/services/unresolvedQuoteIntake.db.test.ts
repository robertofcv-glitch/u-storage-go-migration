import assert from "node:assert/strict";
import test, { after } from "node:test";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import { quotes, users, userRoles, adminPermissions, quoteOfferRevisions, quoteCustomerDecisions,
  operationalServices, serviceCollections, quoteActivityLog, quoteAuditEvents, quoteStatusHistory, quoteFinanceEvents } from "@shared/schema";
import { commercialEvidence, commercialQuoteReadProjection, quoteCommand } from "./quoteLifecycle";
import { classifyHistoricalQuote } from "@shared/quoteLifecycle";
import { storage } from "../storage";
import { getQuoteFunnel } from "./quoteFunnel";
import { getSalesAttribution } from "./quoteSalesAttribution";

after(async () => pool.end());

test("unresolved classification and guarded intake initialization retain obligations, cohorts and outcomes", async () => {
  const [actor, denied] = await db.insert(users).values([
    { fullName: "Synthetic reviewer", userType: "admin", isActive: true },
    { fullName: "Synthetic non-reviewer", userType: "client", isActive: true },
  ]).returning();
  await db.insert(userRoles).values({ userId: actor.id, role: "admin", isActive: true });
  await db.insert(adminPermissions).values({ userId: actor.id, isSuperAdmin: true, canManageQuotes: true });
  const oldTime = new Date("2020-01-02T12:00:00Z");
  // Before guard installation: these are synthetic legacy rows, not a backfill.
  const legacy = await db.insert(quotes).values(Array.from({ length: 17 }, (_, n) => ({
    id: `legacy-${n}`, fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
    homeSize: "studio", serviceMode: "general_point_to_point", isPartial: n === 3,
    commercialStage: n === 1 ? "invalid-stage" : null, workflowStatus: n === 2 ? "completed" : "unknown_legacy",
    quoteOrigin: "manual_admin",
    createdByAdminId: actor.id, actingEmployeeId: actor.id, createdAt: oldTime, updatedAt: oldTime,
    priceProposalVersion: 1, priceProposalAmount: "100.00", priceProposalCurrency: "MXN",
  }))).returning();
  const offerFor = async (q: any) => (await db.insert(quoteOfferRevisions).values({
    quoteId: q.id, version: 1, amount: "100.00", currency: "MXN", sentBy: actor.id,
  }).returning())[0];
  const sent = await offerFor(legacy[4]);
  await db.insert(quoteCustomerDecisions).values({ quoteId: legacy[4].id, offerRevisionId: sent.id, decision: "offer_sent", actorId: actor.id });
  for (const [index, status, amount] of [[5, "verified", "1.00"], [6, "awaiting_validation", "100.00"], [7, "verified", "100.00"]] as const) {
    const offer = await offerFor(legacy[index]);
    const [service] = await db.insert(operationalServices).values({ quoteId: legacy[index].id, snapshot: {} }).returning();
    await db.insert(serviceCollections).values({ serviceId: service.id, offerRevisionId: offer.id, status, amount, currency: "MXN",
      method: "bank_transfer", verifiedAt: status === "verified" ? new Date() : null });
  }
  await db.insert(operationalServices).values({ quoteId: legacy[8].id, snapshot: {} });
  await db.update(quotes).set({ isPartial: null }).where(eq(quotes.id, legacy[14].id));
  legacy[14] = (await db.query.quotes.findFirst({ where: eq(quotes.id, legacy[14].id) }))!;
  await db.insert(quoteOfferRevisions).values({ quoteId: legacy[15].id, version: 1, amount: "100.00",
    currency: "MXN", sentBy: actor.id, snapshot: { quote: { contactEmail: "synthetic@example.test" } } as any });
  await db.insert(quoteFinanceEvents).values({ quoteId: legacy[16].id, type: "toku.chargeback",
    reason: "synthetic-reversal-with-incomplete-receipt-history", data: {} });
  // A previous-version sent commitment must block a destructive intake restart.
  const oldOffer = await offerFor(legacy[9]);
  await db.insert(quoteCustomerDecisions).values({ quoteId: legacy[9].id, offerRevisionId: oldOffer.id, decision: "offer_sent", actorId: actor.id });
  await db.update(quotes).set({ priceProposalVersion: 2 }).where(eq(quotes.id, legacy[9].id));
  legacy[9] = (await db.query.quotes.findFirst({ where: eq(quotes.id, legacy[9].id) }))!;
  for (const file of ["0017_quote_commercial_foundation.sql", "0018_reviewed_final_offers.sql", "0020_quote_finance.sql",
    "0059_paid_service_handoff.sql", "0062_service_execution.sql", "0063_commercial_outcomes.sql", "0064_unresolved_quote_intake.sql"])
    await db.execute(sql.raw(await readFile(`migrations/${file}`, "utf8")));
  // Migration is idempotent and never rewrites any quote.
  await db.execute(sql.raw(await readFile("migrations/0064_unresolved_quote_intake.sql", "utf8")));
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, legacy[0].id) }))!.commercialStage, null);
  const state = async (q: any) => classifyHistoricalQuote(q, await commercialEvidence(db, q));
  for (const n of [0, 1, 2, 5, 6, 8, 9]) assert.equal((await state(legacy[n])).stage, "submitted_new", String(n));
  assert.equal((await state(legacy[3])).stage, "draft");
  assert.equal((await state(legacy[4])).stage, "sent");
  assert.equal((await state(legacy[7])).stage, "confirmed");
  assert.equal((await commercialQuoteReadProjection(legacy[0], false)).commercialState, "submitted_new",
    "missing optional evidence cannot strand an unstaged submitted quote outside Nueva");
  assert.equal((await commercialQuoteReadProjection(legacy[0], false)).commercialEvidenceUnavailable, true);
  assert.equal((await commercialQuoteReadProjection(legacy[0], false)).commercialClassificationFallback, true);
  assert.equal((await commercialQuoteReadProjection(legacy[3], false)).commercialState, "draft");
  const listing = await storage.getAdminQuotesList("submitted_new");
  for (const n of [0, 1, 2]) assert.ok(listing.some(q => q.id === legacy[n].id));
  assert.ok(!listing.some(q => [legacy[3].id, legacy[4].id, legacy[7].id].includes(q.id)));
  const command = (q: any, key: string, actorId = actor.id) => ({
    quoteId: q.id, actorId, command: "claim_review" as const, expectedVersion: q.commercialVersion, key, reason: "claim_to_review",
  });
  for (const n of [3, 4, 5, 6, 7, 8, 9, 15, 16]) {
    await assert.rejects(quoteCommand(command(legacy[n], `blocked-${n}`)));
    assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, legacy[n].id) }))!.commercialStage, null);
  }
  await assert.rejects(quoteCommand(command(legacy[0], "permission-denied", denied.id)), /capability/);
  await assert.rejects(quoteCommand({ ...command(legacy[0], "generic-bypass"), command: "transition", toStage: "under_review" }), /claim-to-review/);
  await assert.rejects(db.update(quotes).set({ commercialStage: "submitted_new" }).where(eq(quotes.id, legacy[0].id)));
  await assert.rejects(db.update(quotes).set({ commercialStage: "submitted_new" }).where(eq(quotes.id, legacy[14].id)),
    "nullable historical flags must not turn an unset initialization permission into SQL NULL authorization");
  const beforeReport = await getQuoteFunnel({});
  const attributionBefore = await getSalesAttribution(actor.id);
  assert.ok(!attributionBefore.mine.includes(legacy[0].id));
  assert.ok(attributionBefore.unknown.includes(legacy[0].id));
  const repeated = command(legacy[0], "initialize-once");
  const [first, replay] = await Promise.all([quoteCommand(repeated), quoteCommand(repeated)]);
  assert.deepEqual(first, replay);
  assert.equal(first.commercialStage, "under_review");
  const saved = (await db.query.quotes.findFirst({ where: eq(quotes.id, legacy[0].id) }))!;
  assert.equal(saved.commercialVersion, 2);
  assert.equal(+saved.createdAt!, +oldTime);
  assert.equal(saved.createdByAdminId, actor.id);
  assert.equal(saved.actingEmployeeId, actor.id);
  const activities = await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, saved.id));
  const initialization = activities.filter(a => a.actionType === "commercial.classification_initialized");
  assert.equal(initialization.length, 1);
  assert.equal((initialization[0].metadata as any).originalWorkflowStatus, "unknown_legacy");
  assert.equal(activities.some(a => /submit|conversion/.test(a.actionType)), false);
  const history = await db.select().from(quoteStatusHistory).where(eq(quoteStatusHistory.quoteId, saved.id));
  assert.deepEqual(history.map(h => h.toStatus), ["under_review"]);
  const audit = await db.select().from(quoteAuditEvents).where(eq(quoteAuditEvents.quoteId, saved.id));
  assert.ok(audit.some(a => (a.changes as any).commercial_stage?.before === null && (a.changes as any).commercial_stage?.after === "submitted_new"));
  const afterReport = await getQuoteFunnel({});
  const attributionAfter = await getSalesAttribution(actor.id);
  assert.deepEqual({ mine: attributionAfter.mine.sort(), unknown: attributionAfter.unknown.sort() },
    { mine: attributionBefore.mine.sort(), unknown: attributionBefore.unknown.sort() },
    "claiming as the manual-admin record's original creator cannot fabricate a submission or employee credit");
  assert.equal(afterReport.submitted, beforeReport.submitted);
  assert.equal(afterReport.stages.find(s => s.stage === "submitted_new")!.reached,
    beforeReport.stages.find(s => s.stage === "submitted_new")!.reached,
    "initialization does not create first-stage submission credit");
  assert.equal(afterReport.opportunities.find(q => q.id === saved.id)?.classificationFallback, true);
  const oldCohort = await getQuoteFunnel({ from: "2020-01-01", to: "2020-01-03" });
  assert.ok(oldCohort.opportunities.some(q => q.id === saved.id), "initialization must not move a historical cohort");
  await assert.rejects(quoteCommand({ ...repeated, key: "stale-command" }), /changed/);
  const concurrent = await Promise.allSettled([
    quoteCommand(command(legacy[1], "competing-one")), quoteCommand(command(legacy[1], "competing-two")),
  ]);
  assert.equal(concurrent.filter(r => r.status === "fulfilled").length, 1);
  assert.equal((await quoteCommand(command(legacy[14], "nullable-partial-flag"))).commercialStage, "under_review");
  assert.equal((await quoteCommand(command(legacy[2], "raw-completed-label-is-not-performance"))).commercialStage, "under_review");
  // Late stage and service evidence commit under the same lock before claim.
  for (const [n, stageChange] of [[10, false], [11, true]] as const) {
    let acquired!: () => void, release!: () => void;
    const ready = new Promise<void>(resolve => { acquired = resolve; });
    const wait = new Promise<void>(resolve => { release = resolve; });
    const change = db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + legacy[n].id},0))`);
      if (stageChange) await tx.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" }).where(eq(quotes.id, legacy[n].id));
      else await tx.insert(operationalServices).values({ quoteId: legacy[n].id, snapshot: {} });
      acquired(); await wait;
    });
    await ready;
    const claim = quoteCommand(command(legacy[n], `late-evidence-${n}`));
    release(); await change;
    await assert.rejects(claim, stageChange ? /changed/ : /obligations/);
  }
  let paymentAcquired!: () => void, releasePayment!: () => void;
  const paymentReady = new Promise<void>(r => { paymentAcquired = r; });
  const paymentWait = new Promise<void>(r => { releasePayment = r; });
  const latePayment = db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + legacy[13].id},0))`);
    const [service] = await tx.insert(operationalServices).values({ quoteId: legacy[13].id, snapshot: {} }).returning();
    await tx.insert(serviceCollections).values({ serviceId: service.id, amount: "1.00", currency: "MXN",
      status: "awaiting_validation", method: "bank_transfer" });
    paymentAcquired(); await paymentWait;
  });
  await paymentReady;
  const paymentClaim = quoteCommand(command(legacy[13], "late-payment-claim"));
  releasePayment(); await latePayment;
  await assert.rejects(paymentClaim, /obligations/);
  await db.execute(sql`ALTER TABLE quote_finance_events RENAME COLUMN type TO fixture_retained_type`);
  await assert.rejects(commercialEvidence(db, legacy[12]));
  assert.equal((await commercialQuoteReadProjection(legacy[12])).commercialState, "submitted_new");
  assert.equal((await commercialQuoteReadProjection(legacy[12])).commercialEvidenceUnavailable, true);
  await assert.rejects(quoteCommand(command(legacy[12], "incomplete-evidence")));
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, legacy[12].id) }))!.commercialStage, null);
  await db.execute(sql`ALTER TABLE quote_finance_events RENAME COLUMN fixture_retained_type TO type`);
  assert.equal((await quoteCommand(command(legacy[12], "retry-after-repair"))).commercialStage, "under_review");
});

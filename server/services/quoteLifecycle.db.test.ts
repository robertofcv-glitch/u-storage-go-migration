import assert from "node:assert/strict";
import test, { after } from "node:test";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import { quotes, users, userRoles, adminPermissions, quoteCancellationAuthorizations, quoteOfferRevisions, quoteCustomerDecisions, operationalServices, serviceCollections, quoteAuditEvents, quoteBusinessActions, inventoryItems, quoteActivityLog } from "@shared/schema";
import { financeCommand } from "./quoteFinance";
import { quoteCommand, commercialEvidence, setAuditActor } from "./quoteLifecycle";
import { markQuoteOfferDelivered, recordCustomerDecision, updateCollection } from "./serviceOperations";
after(async () => { await pool.end(); });
const dbError = (message: RegExp) => (error: any) => message.test(error.cause?.message || error.message);

test("commercial foundation guards all writers and atomically appends audit", async () => {
  const [legacy] = await db.insert(quotes).values({ fromAddress: "Historical origin", toAddress: "Historical destination",
    homeSize: "studio", serviceMode: "general_point_to_point", workflowStatus: "unknown_custom_legacy", isPartial: false }).returning();
  await db.execute(sql.raw(await readFile("migrations/0017_quote_commercial_foundation.sql", "utf8")));
  await db.execute(sql.raw(await readFile("migrations/0064_unresolved_quote_intake.sql", "utf8")));
  await db.execute(sql.raw(await readFile("migrations/0072_review_entry_ownership.sql", "utf8")));
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, legacy.id) }))?.commercialStage, null, "DDL never backfills historical truth");
  const [actor] = await db.insert(users).values({ fullName: "Synthetic admin", userType: "admin" }).returning();
  await db.insert(userRoles).values([{ userId: actor.id, role: "admin", isActive: true },
    { userId: actor.id, role: "super_admin", isActive: true }]);
  await db.insert(adminPermissions).values({ userId: actor.id, isSuperAdmin: true, canManageQuotes: true });
  const create = async (partial = false) => (await db.insert(quotes).values({
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio",
    serviceMode: "general_point_to_point", workflowMode: "dispatch", workflowStatus: "intake",
    isPartial: partial, createdByAdminId: actor.id,
  }).returning())[0];
  const q = await create();
  assert.equal(q.commercialStage, "submitted_new");
  const draft = await create(true);
  await assert.rejects(quoteCommand({ quoteId: draft.id, actorId: actor.id, expectedVersion: 0, key: "draft-review", command: "transition", toStage: "under_review", reason: "review" }), /Submit/);
  const command = { quoteId: q.id, actorId: actor.id, expectedVersion: 0, key: "review-once", command: "claim_review" as const, reason: "review" };
  const [r1, r2] = await Promise.all([quoteCommand(command), quoteCommand(command)]);
  assert.deepEqual(r1, r2);
  assert.equal((await db.select().from(quoteBusinessActions).where(eq(quoteBusinessActions.quoteId, q.id))).length, 1);
  await assert.rejects(quoteCommand({ ...command, reason: "changed reason" }), /different action/);
  await assert.rejects(quoteCommand({ ...command, key: "stale-write" }), /changed/);
  const before = await db.select().from(quoteAuditEvents).where(eq(quoteAuditEvents.quoteId, q.id));
  await assert.rejects(db.update(quotes).set({ workflowStatus: "sent" }).where(eq(quotes.id, q.id)), dbError(/delivery evidence/));
  await assert.rejects(db.update(quotes).set({ workflowStatus: "closed_won" }).where(eq(quotes.id, q.id)), dbError(/100 percent/));
  assert.equal((await db.select().from(quoteAuditEvents).where(eq(quoteAuditEvents.quoteId, q.id))).length, before.length);
  await db.update(quotes).set({ priceProposalVersion: 1, priceProposalAmount: "10000.00", priceProposalCurrency: "MXN" }).where(eq(quotes.id, q.id));
  const beforeAssignment = await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) });
  await quoteCommand({ quoteId: q.id, actorId: actor.id, command: "assign", ownerId: actor.id,
    expectedVersion: beforeAssignment!.commercialVersion, key: "assign-owner", reason: "initial_assignment" });
  const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: q.id, version: 1, amount: "10000.00", currency: "MXN", sentBy: actor.id }).returning();
  // Synthetic historical evidence; new outbound sends must use reviewed final offers.
  await db.insert(quoteCustomerDecisions).values({ quoteId: q.id, offerRevisionId: offer.id, decision: "offer_sent", actorId: actor.id });
  await db.update(quotes).set({ commercialStage: "sent", workflowStatus: "sent" }).where(eq(quotes.id, q.id));
  const sent = await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) });
  assert.equal(sent?.commercialStage, "sent");
  assert.equal(sent?.ownerAtSendId, actor.id);
  await quoteCommand({ quoteId: q.id, actorId: actor.id, command: "assign", ownerId: null,
    expectedVersion: sent!.commercialVersion, key: "unassign-owner", reason: "team_handoff" });
  await assert.rejects(markQuoteOfferDelivered({ quoteId: q.id, actorId: actor.id, offerRevisionId: offer.id }), /provider acceptance/);
  assert.equal((await db.select().from(quoteCustomerDecisions).where(and(eq(quoteCustomerDecisions.quoteId, q.id), eq(quoteCustomerDecisions.decision, "offer_sent")))).length, 1);
  await assert.rejects(db.insert(inventoryItems).values({ quoteId: q.id, itemName: "Changed scope", quantity: 1 }), dbError(/scope is locked/));
  await recordCustomerDecision({ quoteId: q.id, actorId: actor.id, decision: "accepted", expectedProposalVersion: 1 });
  const accepted = await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) });
  assert.equal(accepted?.commercialStage, "sent", "acceptance alone never confirms");
  assert.equal(await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) }), undefined,
    "acceptance does not create a service");
  // Exercise existing legacy collection obligations without asking the
  // current customer-acceptance command to manufacture a historical service.
  const [service] = await db.insert(operationalServices).values({ quoteId: q.id, snapshot: {} }).returning();
  await db.insert(serviceCollections).values({ serviceId: service.id, offerRevisionId: offer.id,
    status: "pending", amount: "10000.00", currency: "MXN", method: "bank_transfer" });
  await updateCollection(service.id, { actorId: actor.id, status: "waived" });
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))?.commercialStage, "sent");
  await db.update(serviceCollections).set({ amount: "9999.99", currency: "MXN" }).where(eq(serviceCollections.serviceId, service.id));
  await updateCollection(service.id, { actorId: actor.id, status: "verified", evidenceReference: "synthetic-bank-evidence" });
  assert.equal((await commercialEvidence(db, accepted)).fullyPaid, false);
  await assert.rejects(db.update(quotes).set({ commercialStage: "lost", commercialClosedReason: "no_reply" }).where(eq(quotes.id, q.id)), dbError(/finance/));
  await db.update(serviceCollections).set({ amount: "10000.00", currency: "USD" }).where(eq(serviceCollections.serviceId, service.id));
  assert.equal((await commercialEvidence(db, accepted)).fullyPaid, false);
  await db.update(serviceCollections).set({ currency: "MXN" }).where(eq(serviceCollections.serviceId, service.id));
  await updateCollection(service.id, { actorId: actor.id, status: "verified" });
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))?.commercialStage, "sent", "legacy collection status is not an alternate booking command");
  await assert.rejects(financeCommand(q.id, { action: "confirm_booking", offerRevisionId: offer.id, reason: "Missing reviewed terms" }, actor.id), /reviewed|Send|confirmation/i);
  // Historical confirmed rows still require immutable-evidence protection.
  // Seed that OLD shape through its original SQL guard (positive full legacy
  // collection/acknowledgment), not by rewriting its immutable offer or
  // pretending the current application accepts legacy status as ledger funds.
  // New manual-first booking and exactly-once handoff are tested against real
  // reviewed ledger fixtures in quoteFinance.db.test.ts.
  await db.transaction(async tx => {
    await setAuditActor(tx, actor.id, "synthetic pre-existing historical confirmation");
    await tx.update(quotes).set({ commercialStage: "confirmed", workflowStatus: "closed_won" }).where(eq(quotes.id, q.id));
  });
  const confirmed = await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) });
  assert.equal(confirmed?.commercialStage, "confirmed", "retained historical confirmation does not invent an assignment");
  assert.equal(confirmed?.ownerAtSendId, actor.id);
  assert.equal(confirmed?.ownerAtConfirmationId, null);
  await updateCollection(service.id, { actorId: actor.id, status: "verified", notes: "synthetic verification note" });
  const beforeRetry = (await db.select().from(quoteAuditEvents).where(eq(quoteAuditEvents.quoteId, q.id))).length;
  await updateCollection(service.id, { actorId: actor.id, status: "verified", notes: "synthetic verification note" });
  assert.equal((await db.select().from(quoteAuditEvents).where(eq(quoteAuditEvents.quoteId, q.id))).length, beforeRetry, "retried payment outcome does not duplicate audit");
  const collection = (await db.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, service.id) }))!;
  const otherQuote = await create();
  const [otherService] = await db.insert(operationalServices).values({ quoteId: otherQuote.id, snapshot: {} }).returning();
  const protectedChanges = [
    { amount: "9999.99" }, { currency: "USD" }, { offerRevisionId: null }, { serviceId: otherService.id },
    { verifiedAt: null }, { method: collection.method === "manual" ? "hosted_link" : "manual" }, { provider: "changed-provider" },
    { externalReference: "changed-reference" }, { evidenceReference: "changed-evidence" },
    ...["pending", "awaiting_validation", "rejected", "waived", "deferred", "refunded", "cancelled", "failed", "expired"].map(status => ({ status })),
  ];
  for (const change of protectedChanges) {
    await assert.rejects(db.update(serviceCollections).set(change).where(eq(serviceCollections.id, collection.id)), dbError(/Confirmed payment evidence is immutable/), JSON.stringify(change));
    const state = await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) });
    assert.equal(state?.commercialStage, "confirmed");
    assert.equal((await commercialEvidence(db, state)).fullyPaid, true);
  }
  await assert.rejects(db.delete(serviceCollections).where(eq(serviceCollections.id, collection.id)), dbError(/immutable/));
  await assert.rejects(db.delete(operationalServices).where(eq(operationalServices.id, service.id)), dbError(/linkage is immutable/));
  await assert.rejects(db.update(operationalServices).set({ quoteId: draft.id }).where(eq(operationalServices.id, service.id)), dbError(/linkage is immutable/));
  for (const change of [{ priceProposalVersion: 2 }, { priceProposalAmount: "10001.00" }, { priceProposalCurrency: "USD" }, { finalPrice: "9999.00" }])
    await assert.rejects(db.update(quotes).set(change).where(eq(quotes.id, q.id)), dbError(/financial evidence is immutable/));
  for (const change of [{ amount: "9999.99" }, { currency: "USD" }, { status: "refunded", notes: "synthetic refund" },
    { status: "awaiting_validation", amount: "10.00", method: "bank_transfer" }])
    await assert.rejects(updateCollection(service.id, { actorId: actor.id, status: "verified", ...change }), /Confirmed payment evidence is immutable|refund workflow/);
  assert.equal((await db.select().from(quoteAuditEvents).where(eq(quoteAuditEvents.quoteId, q.id))).length, beforeRetry, "blocked evidence rewrites leave no partial audit or mutation");
  await assert.rejects(db.update(quotes).set({ workflowStatus: "cancelled", commercialClosedReason: "customer_request" }).where(eq(quotes.id, q.id)), dbError(/policy-aware/));
  await assert.rejects(db.update(quoteAuditEvents).set({ eventType: "changed" }), dbError(/append-only/));
  const audit = await db.select().from(quoteAuditEvents).where(eq(quoteAuditEvents.quoteId, q.id));
  assert.ok(audit.some(e => e.actorId === actor.id));
  assert.ok(!JSON.stringify(audit).includes("private@example.test"));
  const count = audit.length;
  await assert.rejects(db.transaction(async tx => {
    await tx.update(quotes).set({ adminNotes: "sensitive-do-not-copy" }).where(eq(quotes.id, q.id));
    throw new Error("synthetic failure");
  }), /synthetic failure/);
  assert.equal((await db.select().from(quoteAuditEvents).where(eq(quoteAuditEvents.quoteId, q.id))).length, count);
  assert.ok(!JSON.stringify(audit).includes("sensitive-do-not-copy"));
  const [client] = await db.insert(users).values({ fullName: "Not an eligible admin", userType: "client" }).returning();
  await assert.rejects(quoteCommand({ quoteId: q.id, actorId: actor.id, command: "assign", ownerId: client.id,
    expectedVersion: confirmed!.commercialVersion, key: "invalid-owner", reason: "assignment" }), /active admin/);
  const [approval] = await db.insert(quoteCancellationAuthorizations).values({
    quoteId: q.id, expectedVersion: confirmed!.commercialVersion, approvedBy: actor.id, approvedAt: new Date(),
    policyVersion: "synthetic-approved-policy", reasonCode: "customer_cancellation",
    refundObligation: { status: "pending_super_admin_review" },
  }).returning();
  await assert.rejects(quoteCommand({ quoteId: q.id, actorId: actor.id, command: "cancel_paid", authorizationId: approval.id,
    expectedVersion: confirmed!.commercialVersion, key: "paid-cancel-once", reason: "customer_cancellation" }), /policy-calculated/);
  // Exercise historical database authorization separately from the removed API bypass.
  await db.transaction(async tx => {
    await tx.execute(sql`select set_config('app.quote_actor', ${actor.id}, true), set_config('app.quote_cancellation_authorization', ${approval.id}, true)`);
    await tx.update(quotes).set({ commercialStage: "cancelled", workflowStatus: "cancelled", commercialClosedReason: "customer_requested" }).where(eq(quotes.id, q.id));
  });
  const cancelled = await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) });
  assert.equal(cancelled?.commercialStage, "cancelled");
  const followup = { quoteId: q.id, actorId: actor.id, command: "followup" as const, expectedVersion: cancelled!.commercialVersion,
    key: "cancelled-followup-contact", reason: "Customer contacted about remaining refund obligations", channel: "phone" as const, evidenceReference: "synthetic-contact-reference" };
  await Promise.all([quoteCommand(followup), quoteCommand(followup)]);
  const contacts = await db.select().from(quoteActivityLog).where(and(eq(quoteActivityLog.quoteId, q.id), eq(quoteActivityLog.actionType, "followup")));
  assert.equal(contacts.length, 1, "follow-up is usable after cancellation and idempotent");
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))?.commercialStage, "cancelled", "contact never changes financial or commercial truth");
  await assert.rejects(quoteCommand({ ...followup, key: "invalid-followup-contact", evidenceReference: "" }), /contact evidence/);
  await assert.rejects(db.update(serviceCollections).set({ status: "refunded" }).where(eq(serviceCollections.id, collection.id)), dbError(/immutable/));
  await assert.rejects(updateCollection(service.id, { actorId: actor.id, status: "refunded", notes: "synthetic refund" }), /refund workflow/);
  await updateCollection(service.id, { actorId: actor.id, status: "verified", notes: "synthetic verification note" });
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }))?.commercialStage, "cancelled", "retried payment callbacks cannot reopen paid cancellation");
  const retained = await db.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, service.id) });
  assert.equal(retained?.status, "verified", "cancellation never silently refunds or erases money");
  await assert.rejects(quoteCommand({ quoteId: q.id, actorId: actor.id, command: "reopen", expectedVersion: cancelled!.commercialVersion,
    key: "paid-reopen-denied", reason: "reactivate" }), /obligations/);
  await assert.rejects(db.update(quotes).set({ commercialStage: null }).where(eq(quotes.id, q.id)), dbError(/Unsupported/));
  const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", "scripts/quote-lifecycle-dry-run.ts"]);
  const report = JSON.parse(stdout);
  assert.equal(report.writes, 0);
  assert.equal(report.records.find((r: any) => r.id === legacy.id).ambiguous, true);
  assert.equal(report.records.find((r: any) => r.id === draft.id).stage, "draft");
  assert.equal((await db.query.quotes.findFirst({ where: eq(quotes.id, legacy.id) }))?.workflowStatus, "unknown_custom_legacy");

  // A confirmation racing an economic evidence change must not leave a
  // Confirmed quote with a partial/wrong-currency payment, even for direct SQL.
  for (let attempt = 0; attempt < 4; attempt++) {
    const raceQuote = await create();
    await db.update(quotes).set({ priceProposalVersion: 1, priceProposalAmount: "100.00", priceProposalCurrency: "MXN" }).where(eq(quotes.id, raceQuote.id));
    const [raceOffer] = await db.insert(quoteOfferRevisions).values({ quoteId: raceQuote.id, version: 1, amount: "100.00", currency: "MXN", sentBy: actor.id }).returning();
    const [raceService] = await db.insert(operationalServices).values({ quoteId: raceQuote.id, snapshot: {} }).returning();
    const [raceCollection] = await db.insert(serviceCollections).values({ serviceId: raceService.id, offerRevisionId: raceOffer.id,
      status: "verified", verifiedAt: new Date(), method: "bank_transfer", amount: "100.00", currency: "MXN" }).returning();
    await Promise.allSettled([
      db.update(quotes).set({ commercialStage: "confirmed" }).where(eq(quotes.id, raceQuote.id)),
      db.update(serviceCollections).set({ amount: "1.00", currency: "USD" }).where(eq(serviceCollections.id, raceCollection.id)),
    ]);
    const state = await db.query.quotes.findFirst({ where: eq(quotes.id, raceQuote.id) });
    assert.ok(state?.commercialStage !== "confirmed" || (await commercialEvidence(db, state)).fullyPaid);
  }
});

import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db";
import { tokuTransactions, tokuRefunds, tokuLinks, tokuOperations, quoteCancellations, quoteRefunds } from "@shared/schema";
import { tokuMoney, minor } from "@shared/toku";
import { runtimeGate, TokuError } from "./adapter";
import { audit, hashPayload } from "./links";
import { requireFinanceAuthority, hasAdditionalFundsForReview } from "../quoteFinance";

export const refundInput = z.object({
  key: z.string().uuid(), amount: tokuMoney, reason: z.string().trim().min(1).max(500),
  confirmed: z.literal(true), policyApprovalId: z.string().min(1).max(150).optional(),
}).strict();
export async function remainingRefundable(tx: any, transaction: typeof tokuTransactions.$inferSelect) {
  const refunds = await tx.select().from(tokuRefunds).where(eq(tokuRefunds.transactionId, transaction.id));
  const reserved = refunds.filter((r: any) => !r.dryRun && r.status !== "failed").reduce((n: bigint, r: any) => n + minor(r.amount), 0n);
  const reversals = await tx.select().from(tokuTransactions).where(eq(tokuTransactions.originalProviderId, transaction.providerId));
  const disputed = reversals.reduce((n: bigint, t: any) => t.status === "chargeback" ? n+minor(t.amount) : t.status === "chargeback_reversed" ? n-minor(t.amount) : n, 0n);
  const remaining = minor(transaction.amount) - reserved - disputed;
  return remaining < 0n ? 0n : remaining;
}
export async function requestRefund(transactionId: string, input: unknown, actorId: string) {
  const b = refundInput.parse(input);
  // Module permission is checked by the router. Every refund additionally
  // requires existing active super-admin policy authority (even simulations).
  await requireFinanceAuthority(actorId, "approve");
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"toku-refund:" + transactionId},0))`);
    const transaction = await tx.query.tokuTransactions.findFirst({ where: eq(tokuTransactions.id, transactionId) });
    if (!transaction || transaction.status !== "succeeded") throw new TokuError("transaction_not_refundable");
    const link = await tx.query.tokuLinks.findFirst({ where: eq(tokuLinks.id, transaction.linkId) });
    if (!link) throw new TokuError("not_found", 404);
    const old = await tx.query.tokuRefunds.findFirst({ where: eq(tokuRefunds.key, b.key) });
    if (old) {
      if (old.transactionId !== transactionId || minor(old.amount) !== minor(b.amount) || old.reason !== b.reason || old.actorId !== actorId ||
        (old.policyApprovalId || undefined) !== b.policyApprovalId) throw new TokuError("identity_conflict");
      return old;
    }
    if (minor(b.amount) > await remainingRefundable(tx, transaction)) throw new TokuError("refund_limit");
    if (link.quoteId) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + link.quoteId},0))`);
      if (await hasAdditionalFundsForReview(tx, link.quoteId)) throw new TokuError("additional_funds_require_finance_review", 409);
      const approval = b.policyApprovalId ? await tx.query.quoteCancellations.findFirst({ where: and(eq(quoteCancellations.id, b.policyApprovalId), eq(quoteCancellations.quoteId, link.quoteId)) }) : null;
      if (!approval?.approvedAt || !approval.approvedBy || approval.status !== "cancelled") throw new TokuError("refund_policy_approval_required", 403);
      const all = await tx.select().from(tokuRefunds).where(eq(tokuRefunds.policyApprovalId, approval.id));
      const manual = await tx.select().from(quoteRefunds).where(eq(quoteRefunds.cancellationId, approval.id));
      const used = [...all.filter((r: any) => !r.dryRun && r.status !== "failed"), ...manual.filter((r: any) => r.status !== "failed" && !r.key.startsWith("toku:"))]
        .reduce((n: bigint, r: any) => n + minor(r.amount), 0n);
      if (minor(b.amount) + used > minor(approval.refundAmount)) throw new TokuError("refund_policy_limit");
    }
    const dryRun = transaction.dryRun || link.dryRun || !!runtimeGate();
    const [refund] = await tx.insert(tokuRefunds).values({
      key: b.key, transactionId, linkId: link.id, amount: b.amount, currency: transaction.currency,
      reason: b.reason, actorId, policyApprovalId: b.policyApprovalId, dryRun,
      status: dryRun ? "simulation_requested" : "requested",
    }).returning();
    const payload = { id_transaction: transaction.providerId, refund_amount: Number(b.amount), reason: b.reason,
      disable_automatic_payments: true, mark_invoices_as_unpaid: false, void_invoices: false };
    await tx.insert(tokuOperations).values({
      key: "refund:" + refund.id, refundId: refund.id, linkId: link.id, kind: "refund", payload,
      payloadHash: hashPayload(payload), state: dryRun ? "simulation_pending" : "approval_required", dryRun, actorId,
    });
    if (link.quoteId && b.policyApprovalId && !dryRun) {
      await tx.execute(sql`select set_config('app.quote_actor', ${actorId}, true), set_config('app.toku_refund_intent', ${refund.id}, true)`);
      await tx.insert(quoteRefunds).values({ quoteId: link.quoteId, cancellationId: b.policyApprovalId, key: "toku:"+refund.id,
        amount: b.amount, status: "approved_pending_execution", actorId });
    }
    await audit(tx, actorId, "refund_requested", refund.id);
    return refund;
  });
}

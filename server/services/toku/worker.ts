import { and, eq, lte, sql } from "drizzle-orm";
import { db } from "../../db";
import { tokuLinks, tokuOperations, tokuRefunds, quoteRefunds } from "@shared/schema";
import { requireFinanceAuthority, hasAdditionalFundsForReview } from "../quoteFinance";
import { durableDelivery, DefinitiveRejection } from "../durableDelivery";
import { exclusiveWorker } from "../workerExecution";
import { runtimeGate, tokuAdapter, TokuError, trustedUrl } from "./adapter";
import { executeOperation, checkoutPayload, assertLinkOffer, hashPayload } from "./links";
import { processEvents } from "./webhooks";
import { reconcile } from "./reconciliation";

export async function deliverOperation(id: string, api = tokuAdapter) {
  if (runtimeGate()) return { state: "blocked" };
  let checked;
  try { checked = await executeOperation(id); }
  catch(error) {
    await db.update(tokuOperations).set({state:"review",safeError:error instanceof TokuError?error.code:"eligibility_review",updatedAt:new Date()}).where(eq(tokuOperations.id,id));
    return {state:"review"};
  }
  if (checked.state !== "eligible" || !checked.op || !checked.link) return checked;
  const { op, link } = checked;
  try {
    await durableDelivery("toku", op.key, { hash: op.payloadHash }, async () => {
      // Persist dispatch intent before any call; crash after acceptance remains
      // sending/review, never automatically replayed.
      const eligible = await db.transaction(async tx => {
        const [row] = await tx.select().from(tokuOperations).where(eq(tokuOperations.id, op.id)).for("update");
        if (runtimeGate() || row?.state !== "pending" || row.dryRun || row.approvedHash !== row.payloadHash) throw new TokuError("outbound_blocked");
        await requireFinanceAuthority(row.approvedBy!, "approve");
        if (op.kind === "create") {
          const currentLink = await tx.query.tokuLinks.findFirst({ where: eq(tokuLinks.id, link.id) });
          if (!currentLink || currentLink.status !== "approval_required" || currentLink.expiresAt <= new Date()) throw new TokuError("link_expired");
          await assertLinkOffer(tx, currentLink);
          if (hashPayload(checkoutPayload(currentLink)) !== (row.payload as any).providerRequestHash) throw new TokuError("provider_payload_changed");
        }
        if (op.kind === "refund") {
          if (link.quoteId) {
            await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + link.quoteId},0))`);
            if (await hasAdditionalFundsForReview(tx, link.quoteId)) throw new TokuError("additional_funds_require_finance_review", 409);
          }
          await requireFinanceAuthority(op.approvedBy!, "approve");
          const refund = await tx.query.tokuRefunds.findFirst({where:eq(tokuRefunds.id,op.refundId!)});
          if (!refund || refund.dryRun || refund.status !== "requested") throw new TokuError("refund_review_required");
          await tx.execute(sql`select set_config('app.toku_refund_intent', ${refund.id}, true)`);
          await tx.update(quoteRefunds).set({status:"processing",reference:"toku_intent:"+op.id,evidenceReference:"toku_approved_hash:"+op.approvedHash})
            .where(eq(quoteRefunds.key,"toku:"+refund.id));
        }
        await tx.update(tokuOperations).set({ state: "sending", attempts: sql`${tokuOperations.attempts}+1`, leaseUntil: new Date(Date.now() + 60_000), updatedAt: new Date() }).where(eq(tokuOperations.id, op.id));
        return true;
      });
      if (!eligible || runtimeGate()) throw new TokuError("outbound_blocked");
      let providerId: string;
      if (op.kind === "create") {
        let response: any;
        try { response = await api.call("/mx/checkout-sessions", "POST", checkoutPayload(link)); }
        catch (error) {
          if (error instanceof TokuError && error.code === "rate_limited") throw new DefinitiveRejection("rate_limited", 429);
          throw error;
        }
        providerId = response.id_checkout_session;
        if (!providerId || response.state !== "OPEN" || response.billing_data?.id_account !== link.accountId ||
          response.unique_external_id !== "ruku:" + link.id || !response.billing_data?.id_customer) throw new TokuError("ambiguous");
        const url = trustedUrl(response.url, (process.env.TOKU_HOSTED_ORIGINS || "").split(",").filter(Boolean));
        await db.update(tokuLinks).set({ status: sql`case when ${tokuLinks.status}='expired' then 'expired' else 'open' end`, providerSessionId: providerId,
          providerUrl: url, providerState: response.state, providerCustomerId: response.billing_data.id_customer,
          providerInvoiceId: response.billing_data.ids_invoice?.length === 1 ? response.billing_data.ids_invoice[0] : null,
          deliveryStatus: link.delivery === "copy" ? "suppressed" : "provider_best_effort_unconfirmed",
        }).where(eq(tokuLinks.id, link.id));
      } else if (op.kind === "expire") {
        if (!link.providerSessionId) throw new TokuError("missing_session");
        await api.call("/mx/checkout-sessions/" + encodeURIComponent(link.providerSessionId) + "/expire", "POST");
        providerId = link.providerSessionId;
        // A delayed provider response must not overwrite newer receipt evidence.
        await db.update(tokuLinks).set({ providerState: "EXPIRED", status: "expired" })
          .where(and(eq(tokuLinks.id, link.id),sql`${tokuLinks.status} not in ('paid','partial','completed')`));
      } else if (op.kind === "refund") {
        const r = await api.call("/refund/transaction", "POST", op.payload);
        if (!r.id) throw new TokuError("ambiguous");
        providerId = r.id;
        // Even synchronous success is pending local authenticated webhook facts.
        await db.transaction(async tx=>{
          await tx.update(tokuRefunds).set({ providerId, status: r.error ? "failed" : "pending" })
            .where(and(eq(tokuRefunds.id, op.refundId!),sql`${tokuRefunds.status}<>'successful'`));
          if(r.error) {
            await tx.execute(sql`select set_config('app.toku_refund_intent', ${op.refundId!}, true)`);
            await tx.update(quoteRefunds).set({status:"failed",reference:providerId,evidenceReference:"toku_provider_declined:"+op.id}).where(eq(quoteRefunds.key,"toku:"+op.refundId));
          }
        });
      } else throw new TokuError("unsupported_operation");
      return providerId;
    });
    await db.update(tokuOperations).set({ state: "accepted", updatedAt: new Date() }).where(eq(tokuOperations.id, op.id));
    return { state: "accepted" };
  } catch (error) {
    // A non-idempotent refund is NEVER blindly retried. Only explicit
    // rate rejection is eligible for a delayed attempt on safe session creation.
    const retry = error instanceof DefinitiveRejection && error.status === 429 && op.kind === "create";
    const state = retry ? "pending" : error instanceof TokuError && error.code === "provider_rejected" ? "failed" : "review";
    await db.update(tokuOperations).set({ state, safeError: error instanceof TokuError ? error.code : "acceptance_unconfirmed",
      nextAttemptAt: retry ? new Date(Date.now() + Math.min(3600_000, 60_000 * 2 ** op.attempts)) : null,
      updatedAt: new Date() }).where(eq(tokuOperations.id, op.id));
    // A local policy hold before the committed dispatch intent is not an
    // ambiguous provider outcome. Keep the existing reservation for review.
    const localPolicyHold = error instanceof TokuError && error.code === "additional_funds_require_finance_review";
    if (op.refundId && !localPolicyHold) await db.transaction(async tx=>{
      await tx.update(tokuRefunds).set({ status: state === "failed" ? "failed" : "ambiguous" }).where(and(eq(tokuRefunds.id, op.refundId!),sql`${tokuRefunds.status}<>'successful'`));
      if(state==="failed"){
        await tx.execute(sql`select set_config('app.toku_refund_intent', ${op.refundId!}, true)`);
        await tx.update(quoteRefunds).set({status:"failed",reference:"toku_rejected:"+op.id,evidenceReference:"toku_provider_rejected:"+op.id}).where(and(eq(quoteRefunds.key,"toku:"+op.refundId),sql`${quoteRefunds.status} not in ('failed','succeeded')`));
      }
    });
    return { state };
  }
}
export async function runTokuWorker() {
  if (runtimeGate()) return { state: "blocked" };
  return exclusiveWorker("toku", async () => {
    await db.update(tokuOperations).set({ state: "review", safeError: "interrupted_dispatch" })
      .where(and(eq(tokuOperations.state, "sending"), lte(tokuOperations.leaseUntil, new Date())));
    const ops = await db.select().from(tokuOperations).where(and(eq(tokuOperations.state, "pending"), lte(tokuOperations.nextAttemptAt, new Date()))).limit(5);
    for (const op of ops) {
      if (runtimeGate()) break;
      await deliverOperation(op.id);
    }
    await processEvents();
    await reconcile();
    return { processed: ops.length };
  });
}
export function startTokuWorker() {
  const timer = setInterval(() => { if (!runtimeGate()) void runTokuWorker().catch(() => {}); }, 60_000);
  timer.unref();
}

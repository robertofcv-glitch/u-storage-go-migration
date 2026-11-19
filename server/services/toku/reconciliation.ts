import { and, eq, inArray } from "drizzle-orm";
import { db } from "../../db";
import { tokuReconciliation, tokuTransactions, tokuLinks } from "@shared/schema";
import { runtimeGate, tokuAdapter, TokuError } from "./adapter";
import { providerMoney } from "@shared/toku";
import { apiRecoveryReady, recoverTransaction } from "./recovery";

// Bounded, restart-safe pages with a 48h overlap. List evidence only queues
// discrepancies. Recovery uses independently fetched detail/fees, not the list.
export async function reconcile(api = tokuAdapter) {
  if (runtimeGate()) return { state: "blocked", discrepancies: 0 };
  let discrepancies = 0;
  for (const resource of ["transactions", "invoices"]) {
    if (runtimeGate()) break;
    const key = "checkpoint:" + resource;
    const previous = await db.query.tokuReconciliation.findFirst({ where: eq(tokuReconciliation.key, key) });
    const checkpoint: any = previous?.checkpoint || {};
    if (checkpoint.retryAfter && new Date(checkpoint.retryAfter)>new Date()) continue;
    const start = checkpoint.start || new Date(Date.now() - 48 * 3600_000).toISOString();
    const query = new URLSearchParams({ page_size: "50" });
    if (resource === "transactions") {
      query.set("page", String(checkpoint.page || 1)); query.set("start_date", start);
      query.set("end_date", checkpoint.end || new Date().toISOString());
    } else {
      query.set("account_id", process.env.TOKU_ACCOUNT_ID!);
      query.set("start_date",start);
      query.set("end_date",checkpoint.end || new Date().toISOString());
      if (checkpoint.cursor) query.set("next_cursor", checkpoint.cursor);
    }
    let page: any;
    try { page = await api.call("/" + resource + "?" + query); }
    catch {
      await db.insert(tokuReconciliation).values({key,resource,state:"checkpoint",detail:"Provider reconciliation paused; retry with backoff",
        checkpoint:{...checkpoint,attempts:Math.min(8,(checkpoint.attempts||0)+1),retryAfter:new Date(Date.now()+Math.min(3600_000,60_000*2**(checkpoint.attempts||0))).toISOString()}})
        .onConflictDoUpdate({target:tokuReconciliation.key,set:{checkpoint:{...checkpoint,attempts:Math.min(8,(checkpoint.attempts||0)+1),retryAfter:new Date(Date.now()+Math.min(3600_000,60_000*2**(checkpoint.attempts||0))).toISOString()}}});
      continue;
    }
    const items = page.items;
    if (!Array.isArray(items)) throw new Error("Unexpected Toku pagination");
    for (const item of items) {
      const r = item.transaction || item;
      const known = resource === "transactions"
        ? await db.query.tokuTransactions.findFirst({ where: eq(tokuTransactions.providerId, r.id) })
        : await db.query.tokuLinks.findFirst({ where: eq(tokuLinks.providerInvoiceId, r.id) });
      const expected = r.type==="REVERSED"||r.type==="VOID"?"refunded":r.type==="CHARGEBACK"?"chargeback":r.type==="CHARGEBACK_REVERSAL"?"chargeback_reversed":"succeeded";
      if (!known || resource === "transactions" && (r.status === "SUCCESS" && (known as any).status !== expected ||
        providerMoney(r.amount) !== (known as any).amount || r.currency !== (known as any).currency) ||
        resource==="invoices" && (r.is_paid || r.general_status==="paid") && (known as any).status!=="paid") {
        const inserted = await db.insert(tokuReconciliation).values({
          key: "missing-webhook:" + resource + ":" + r.id, resource, providerId: r.id,
          state: resource === "transactions" && r.status === "SUCCESS" && ["PAYMENT","ONETIME","CARD_ON_FILE_PAYMENT","CARDLESS_PAYMENT","PATPASS_PAYMENT"].includes(r.type)
            ? "recovery_pending" : "provider_replay_required",
          detail: "Provider list differs from ledger. Payment needs authenticated transaction detail and fees; invoice/list status alone is not payment.",
        }).onConflictDoNothing().returning();
        discrepancies += inserted.length;
      }
    }
    const more = resource === "transactions" ? Number(checkpoint.page || 1) * 50 < Number(page.total_results) : !!page.next_cursor;
    const next = more ? { start, end: checkpoint.end || new Date().toISOString(), page: Number(checkpoint.page || 1) + 1, cursor: page.next_cursor }
      : { start: new Date(Date.now() - 48 * 3600_000).toISOString(), page: 1 };
    await db.insert(tokuReconciliation).values({ key, resource, state: "checkpoint", detail: "Read-only reconciliation cursor", checkpoint: next })
      .onConflictDoUpdate({ target: tokuReconciliation.key, set: { checkpoint: next, createdAt: new Date() } });
  }
  let recovered = 0;
  if (!runtimeGate() && await apiRecoveryReady()) {
    const pending = await db.select().from(tokuReconciliation).where(and(
      eq(tokuReconciliation.resource, "transactions"),
      inArray(tokuReconciliation.state, ["recovery_pending","recovery_retry"]),
    )).limit(20);
    let attempts = 0;
    for (const row of pending) {
      const checkpoint: any = row.checkpoint || {};
      if (runtimeGate() || attempts >= 3) break;
      if (checkpoint.retryAfter && new Date(checkpoint.retryAfter) > new Date()) continue;
      attempts++;
      try {
        const result = await recoverTransaction(row.providerId!, api);
        if (result.state === "recovered") recovered++;
        await db.update(tokuReconciliation).set({state:"recovered",detail:"Recovered from authenticated Toku API detail and fees; not a webhook"})
          .where(eq(tokuReconciliation.id,row.id));
      } catch (error) {
        const count = Math.min(8, (checkpoint.attempts || 0) + 1);
        const transient = error instanceof TokuError && ["ambiguous","rate_limited"].includes(error.code);
        await db.update(tokuReconciliation).set({
          state: transient && count < 8 ? "recovery_retry" : "review",
          detail: error instanceof TokuError ? error.code : "recovery_failed",
          checkpoint: { attempts: count, retryAfter: new Date(Date.now()+Math.min(3600_000,60_000*2**count)).toISOString() },
        }).where(eq(tokuReconciliation.id,row.id));
      }
    }
  }
  return { state: "completed", discrepancies, recovered };
}

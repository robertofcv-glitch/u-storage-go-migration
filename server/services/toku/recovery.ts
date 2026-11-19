import { eq, sql } from "drizzle-orm";
import { db } from "../../db";
import { tokuReconciliation, tokuTransactions } from "@shared/schema";
import { providerMoney } from "@shared/toku";
import { runtimeGate, tokuAdapter, TokuError } from "./adapter";
import { applyEventFacts, fetchEventFacts } from "./webhooks";
import { hashPayload } from "./links";

// No DDL at runtime. Older installations stay blocked until the separately
// reviewed database evidence guard supports truthful API-recovery provenance.
export async function apiRecoveryReady() {
  const result = await db.execute(sql`select coalesce((
    select position('toku_api_recovery:' in pg_get_functiondef(p.oid)) > 0
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='guard_quote_receipt' and p.pronargs=0
  ), false)
  and exists(select 1 from pg_trigger t
    where t.tgrelid=to_regclass('public.quote_payment_receipts')
      and t.tgfoid=to_regprocedure('public.guard_quote_receipt()')
      and not t.tgisinternal and t.tgenabled in ('O','A') and t.tgtype=31)
  and exists(select 1 from pg_trigger t
    where t.tgrelid=to_regclass('public.toku_reconciliation')
      and t.tgname='toku_api_recovery_immutable'
      and t.tgfoid=to_regprocedure('public.guard_toku_api_recovery()')
      and t.tgenabled in ('O','A') and t.tgtype=31)
  as ready`);
  return result.rows[0]?.ready === true;
}

/** A list row is only a lookup hint. Fetch detail AND fees through the gated
 * authenticated adapter, then use the same locked settlement checks as events.
 * Retain a separate recovery record: never insert or simulate a signed webhook. */
export async function recoverTransaction(providerId: string, api = tokuAdapter) {
  if (runtimeGate()) throw new TokuError("outbound_blocked", 423);
  if (!await apiRecoveryReady()) throw new TokuError("recovery_setup_required", 423);
  const facts = await fetchEventFacts({ event_type: "transaction.success", transaction: { id: providerId } }, api);
  const t = facts.data.transaction;
  if (t.status !== "SUCCESS" || facts.data.verifiedFee === undefined)
    throw new TokuError("recovery_payment_evidence_required");
  const eventId = "api_recovery:" + providerId;
  const checkpoint = {
    providerId, accountId: t.id_account, customerId: facts.data.customer?.id,
    sessionId: t.id_checkout_session, amount: providerMoney(t.amount), currency: t.currency,
    fee: facts.data.verifiedFee, effectiveAt: t.transaction_date || t.initialization_date,
  };
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"toku-ledger"},0))`);
    if (runtimeGate()) throw new TokuError("outbound_blocked", 423);
    const known = await tx.query.tokuTransactions.findFirst({ where: eq(tokuTransactions.providerId, providerId) });
    if (known && ["succeeded", "refunded", "chargeback", "chargeback_reversed"].includes(known.status))
      return { state: "already_recorded" };
    await tx.insert(tokuReconciliation).values({
      key: eventId, resource: "transaction_recovery", providerId, state: "verifying",
      detail: "Authenticated Toku transaction detail and fee lookup; not a webhook",
      checkpoint: { ...checkpoint, fingerprint: hashPayload(checkpoint) },
    }).onConflictDoUpdate({ target: tokuReconciliation.key, set: {
      state: "verifying", checkpoint: { ...checkpoint, fingerprint: hashPayload(checkpoint) },
    } });
    await applyEventFacts(tx, { eventId, source: "api_recovery" }, facts);
    await tx.update(tokuTransactions).set({ reconciliation: sql`coalesce(${tokuTransactions.reconciliation},'recovered_from_toku_api')` })
      .where(eq(tokuTransactions.providerId, providerId));
    await tx.update(tokuReconciliation).set({ state: "recovered" }).where(eq(tokuReconciliation.key, eventId));
    return { state: "recovered" };
  });
}

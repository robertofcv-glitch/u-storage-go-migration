import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../db";
import { tokuEvents, tokuLinks, tokuTransactions, tokuRefunds, tokuBillingDocuments, tokuReconciliation, quoteRefunds, quoteCancellations,
  quotePaymentReceipts, quoteOfferRevisions, quotes, quoteFinanceEvents, quoteOfferPaymentWindows } from "@shared/schema";
import { TOKU_EVENTS, decimal, minor, providerMoney } from "@shared/toku";
import { bodyHash, verifyTokuSignature } from "./signature";
import { runtimeGate, tokuAdapter, TokuError, trustedUrl } from "./adapter";
import { hashPayload, assertLinkOffer } from "./links";
import { confirmQuoteFromLedger, financeQuoteLock } from "../quoteFinance";

export async function ingestEvent(raw: Buffer, signature: unknown) {
  if (raw.length > 256 * 1024) throw new TokuError("body_limit", 413);
  let body: any;
  try { body = JSON.parse(raw.toString("utf8")); } catch { throw new TokuError("invalid_json", 400); }
  const timestamp = verifyTokuSignature(signature, body?.id, process.env.TOKU_WEBHOOK_SECRET);
  if (timestamp === null) throw new TokuError("invalid_signature", 401);
  if (typeof body.event_type !== "string" || body.event_type.length > 120) throw new TokuError("invalid_event", 400);
  const rawBody = raw.toString("utf8"), payloadHash = bodyHash(rawBody);
  return db.transaction(async tx => {
    // Ingress only retains evidence; provider processing runs out of band.
    await tx.execute(sql`set local lock_timeout = '5s'`);
    await tx.execute(sql`set local statement_timeout = '15s'`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"toku-event:" + body.id},0))`);
    const old = await tx.query.tokuEvents.findFirst({ where: eq(tokuEvents.eventId, body.id) });
    if (old) {
      // Signed ID does not sign the body. Conflicting delivery never replaces
      // evidence; record conflict separately, allowing finance to inspect it.
      if (old.payloadHash !== payloadHash) {
        await tx.insert(tokuReconciliation).values({ key: "body-conflict:" + body.id + ":" + payloadHash, resource: "event", providerId: body.id, state: "review", detail: "Signed event ID reused with changed body" }).onConflictDoNothing();
        return { state: "body_conflict_review", duplicate: true };
      }
      return { state: old.state, duplicate: true };
    }
    const eventTime = typeof body.created_at === "string" && Number.isFinite(Date.parse(body.created_at)) ? new Date(body.created_at) : null;
    const state = runtimeGate() ? "quarantined" : (TOKU_EVENTS as readonly string[]).includes(body.event_type) ? "pending" : "unknown";
    await tx.insert(tokuEvents).values({ eventId: body.id, eventType: body.event_type, eventTime, signatureTime: new Date(timestamp * 1000), payloadHash, rawBody, state, nextAttemptAt: state === "pending" ? new Date() : null });
    return { state, duplicate: false };
  });
}
function resourceId(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{5,148}={0,2}$/.test(value)) throw new TokuError("resource_identity_missing");
  return value;
}
const paymentTypes = ["PAYMENT", "ONETIME", "CARD_ON_FILE_PAYMENT", "CARDLESS_PAYMENT", "PATPASS_PAYMENT"];
// Never use payload amount, customer, account, quote ID, status or URL. Only
// opaque lookup hints from the event cross this boundary.
export async function fetchEventFacts(body: any, api = tokuAdapter): Promise<{ kind: string; data: any }> {
  if (runtimeGate()) throw new TokuError("outbound_blocked", 423);
  const type = body.event_type;
  if (type.startsWith("transaction.")) {
    const id = resourceId(body.transaction?.id);
    const data = await api.call("/transactions/" + encodeURIComponent(id));
    if (data.transaction?.id !== id) throw new TokuError("resource_identity_mismatch");
    if (data.transaction.status === "SUCCESS" && paymentTypes.includes(data.transaction.type)) {
      // Fee lookup is authenticated and retained as a snapshot, not guessed
      // zero. It is part of verification before policy-backed confirmation.
      const fee = await api.call("/transactions/" + encodeURIComponent(id) + "/fees");
      if (fee.transaction_id !== id || providerMoney(fee.transaction_amount) !== providerMoney(data.transaction.amount) ||
        !Array.isArray(fee.fees) || fee.fees.some((f: any) => f.account_id !== data.transaction.id_account)) throw new TokuError("fee_identity_mismatch");
      data.verifiedFee = providerMoney(fee.fee_amount);
      if (minor(data.verifiedFee) > minor(providerMoney(data.transaction.amount))) throw new TokuError("invalid_fee");
    }
    return { kind: "transaction", data };
  }
  if (type.startsWith("invoice.")) {
    const id = resourceId(body.invoice?.id);
    const data = await api.call("/invoices/" + encodeURIComponent(id));
    if (data.id !== id) throw new TokuError("resource_identity_mismatch");
    return { kind: "invoice", data };
  }
  if (type.startsWith("checkout_session.")) {
    const id = resourceId(body.id_checkout_session);
    const data = await api.call("/mx/checkout-sessions/" + encodeURIComponent(id));
    if (data.id_checkout_session !== id) throw new TokuError("resource_identity_mismatch");
    return { kind: "session", data };
  }
  if (type === "billing_document.created") {
    // Query by invoice, then select authoritative document identity.
    const id = resourceId(body.id_billing_document);
    const invoice = resourceId(body.id_invoice);
    const docs = await api.call("/billing-documents?id_invoice=" + encodeURIComponent(invoice) + "&limit=100&offset=0");
    const data = (Array.isArray(docs) ? docs : docs.items || []).find((d: any) => d.id_billing_document === id);
    if (!data) throw new TokuError("billing_document_not_found");
    return { kind: "document", data };
  }
    // Status alone isn't money: require an authenticated financial transaction.
  if (type === "chargeback.status_update") {
    const transaction = body.transaction_chargeback_reversal || body.transaction_chargeback;
    const id = resourceId(typeof transaction === "string" ? transaction : transaction?.id);
    const data = await api.call("/transactions/" + encodeURIComponent(id));
    if (data.transaction?.id !== id || !["CHARGEBACK", "CHARGEBACK_REVERSAL"].includes(data.transaction?.type)) throw new TokuError("chargeback_review_required");
    return { kind: "transaction", data };
  }
  throw new TokuError("provider_replay_required");
}
async function discrepancy(tx: any, eventId: string, detail: string, providerId?: string) {
  await tx.insert(tokuReconciliation).values({ key: "event:" + eventId + ":" + detail, resource: "event", providerId, state: "review", detail }).onConflictDoNothing();
}
async function recordReceipt(tx: any, link: any, transaction: any, event: any) {
  const q = await financeQuoteLock(tx, link.quoteId);
  const revision = await tx.query.quoteOfferRevisions.findFirst({ where: eq(quoteOfferRevisions.id, link.offerRevisionId) });
  let exception: string | null = null;
  try { await assertLinkOffer(tx, link); } catch { exception = "stale_or_closed_offer"; }
  const window = await tx.query.quoteOfferPaymentWindows.findFirst({ where: eq(quoteOfferPaymentWindows.offerRevisionId, link.offerRevisionId) });
  if (!window || transaction.effectiveAt > window.expiresAt || transaction.effectiveAt < window.sentAt) exception = "late_or_outside_payment_window";
  if (transaction.currency !== "MXN" || revision?.currency !== "MXN") exception = "currency_mismatch";
  if (minor(transaction.amount) !== minor(revision?.amount || "0")) exception = minor(transaction.amount) < minor(revision?.amount || "0") ? "partial_payment" : "overpayment";
  if (transaction.verifiedFee === undefined) throw new TokuError("fee_evidence_required");
  const recovered = event.source === "api_recovery";
  const evidenceReference = recovered ? "toku_api_recovery:" + transaction.providerId : "toku_event:" + event.eventId;
  const receipt = { quoteId: link.quoteId, offerRevisionId: link.offerRevisionId, key: "toku:" + transaction.providerId,
    source: "toku_provider",
    amount: transaction.amount, currency: transaction.currency, reference: "toku:" + transaction.providerId,
    evidenceReference, effectiveAt: transaction.effectiveAt,
    transactionFee: transaction.verifiedFee, feeEvidence: "toku_authenticated_fees:" + transaction.providerId + ":" + event.eventId,
    actorId: link.creatorId, verifiedBy: exception ? null : link.creatorId, verifiedAt: exception ? null : new Date(),
    status: exception ? "reconciliation" : "verified", exception };
  await tx.execute(sql`select set_config('app.toku_verified_event', ${event.eventId}, true)`);
  await tx.insert(quotePaymentReceipts).values({ ...receipt, fingerprint: hashPayload(receipt) }).onConflictDoNothing();
  if (exception) {
    await tx.update(tokuTransactions).set({ reconciliation: exception }).where(eq(tokuTransactions.id, transaction.id));
    await discrepancy(tx, event.eventId, exception, transaction.providerId);
  }
  await tx.insert(quoteFinanceEvents).values({ quoteId: link.quoteId, type: recovered ? "toku.api_recovery_receipt" : "toku.webhook_receipt", actorId: link.creatorId, reason: exception || "authenticated_provider_receipt", evidenceReference: receipt.evidenceReference });
  if (!exception) await confirmQuoteFromLedger(tx, q, link.creatorId);
}
export async function applyEventFacts(tx: any, event: any, facts: { kind: string; data: any }) {
  const { kind, data } = facts;
  if (kind === "transaction") {
    const t = data.transaction;
    if (!t || (process.env.TOKU_ORGANIZATION_ID && t.id_organization !== process.env.TOKU_ORGANIZATION_ID) ||
      t.id_account !== process.env.TOKU_ACCOUNT_ID) throw new TokuError("provider_scope_mismatch");
    // Refund transactions may not carry the session; use the locally known
    // original transaction, never customer-provided quote metadata.
    const reversal = ["REVERSED", "CHARGEBACK", "CHARGEBACK_REVERSAL", "VOID"].includes(t.type);
    const originalId = t.additional_data?.transaction?.id;
    const original = reversal && originalId ? await tx.query.tokuTransactions.findFirst({ where: eq(tokuTransactions.providerId, originalId) }) : null;
    const link = await tx.query.tokuLinks.findFirst({ where: original ? eq(tokuLinks.id, original.linkId) : eq(tokuLinks.providerSessionId, t.id_checkout_session || "") });
    if (!link || link.dryRun || link.accountId !== t.id_account || data.customer?.id !== link.providerCustomerId) throw new TokuError("correlation_mismatch");
    if (t.id_checkout_session && t.id_checkout_session !== link.providerSessionId) throw new TokuError("session_mismatch");
    if (t.currency !== "MXN" || !Number.isFinite(Number(t.amount))) throw new TokuError("currency_or_amount_mismatch");
    const amount = providerMoney(t.amount);
    if (minor(amount) <= 0n) throw new TokuError("invalid_provider_amount");
    const effectiveAt = new Date(t.transaction_date || t.initialization_date);
    if (!Number.isFinite(effectiveAt.getTime()) || effectiveAt > new Date()) throw new TokuError("invalid_provider_time");
    let status = t.status === "SUCCESS" && paymentTypes.includes(t.type) ? "succeeded"
      : t.status === "FAILED" || t.status === "ABORTED" ? "failed" : "pending";
    if (reversal && t.status === "SUCCESS") status = t.type === "CHARGEBACK" ? "chargeback" : t.type === "CHARGEBACK_REVERSAL" ? "chargeback_reversed" : "refunded";
    const old = await tx.query.tokuTransactions.findFirst({ where: eq(tokuTransactions.providerId, t.id) });
    if (old && (minor(old.amount) !== minor(amount) || old.linkId !== link.id || old.currency !== t.currency)) throw new TokuError("immutable_transaction_conflict");
    // Authenticated late failures/accessed/expiry cannot weaken settled money.
    if (old && ["succeeded", "refunded", "chargeback", "chargeback_reversed"].includes(old.status)) return;
    const values = { providerId: t.id, linkId: link.id, eventId: event.eventId, invoiceId: link.providerInvoiceId,
      originalProviderId: original?.status === "chargeback" ? original.originalProviderId : original?.providerId,
      customerId: data.customer.id, accountId: t.id_account, amount, currency: t.currency,
      method: String(t.toku_product || t.gateway || "unknown").slice(0, 120), status,
      failureReason: status === "failed" ? String(t.response_code || "unclassified").slice(0, 50) : null, effectiveAt, dryRun: false };
    const [transaction] = old ? await tx.update(tokuTransactions).set(values).where(eq(tokuTransactions.id, old.id)).returning()
      : await tx.insert(tokuTransactions).values(values).returning();
    if (link.quoteId) {
      // Keep independently authenticated provider facts, even for a retired
      // opportunity. Never recreate its receipt, booking or outbound work.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + link.quoteId},0))`);
      const live = await tx.query.quotes.findFirst({ where: eq(quotes.id, link.quoteId) });
      if (!live) {
        await tx.update(tokuTransactions).set({ reconciliation: "retired_opportunity_requires_review" })
          .where(eq(tokuTransactions.id, transaction.id));
        await discrepancy(tx, event.eventId, "retired_opportunity_requires_review", transaction.providerId);
        return;
      }
    }
    if (status === "succeeded") {
      if (link.quoteId) await recordReceipt(tx, link, { ...transaction, verifiedFee: data.verifiedFee }, event);
      const nextStatus = minor(amount) >= minor(link.amount) ? "paid" : "partial";
      await tx.update(tokuLinks).set({ status: sql`case when ${tokuLinks.status}='paid' then 'paid' else ${nextStatus} end`, providerState: "COMPLETED" }).where(eq(tokuLinks.id, link.id));
    } else if (["refunded", "chargeback", "chargeback_reversed"].includes(status)) {
      if (!original || minor(amount) > minor(original.amount)) throw new TokuError("reversal_original_missing");
      const refund = await tx.query.tokuRefunds.findFirst({ where: eq(tokuRefunds.providerId, t.id) });
      if (status === "refunded") {
        if (refund) {
          if (refund.transactionId !== original.id || minor(refund.amount) !== minor(amount)) throw new TokuError("refund_amount_mismatch");
          await tx.update(tokuRefunds).set({ status: "successful", completedAt: effectiveAt }).where(eq(tokuRefunds.id, refund.id));
          if (refund.policyApprovalId && link.quoteId) {
            await tx.execute(sql`select set_config('app.toku_verified_event', ${event.eventId}, true)`);
            const mirror = await tx.query.quoteRefunds.findFirst({ where: eq(quoteRefunds.key, "toku:"+refund.id) });
            if (!mirror) throw new TokuError("refund_projection_missing");
            // Out-of-order refund webhooks may arrive before the API response.
            if (mirror.status === "approved_pending_execution") await tx.update(quoteRefunds).set({status:"processing",reference:t.id,evidenceReference:"toku_event:"+event.eventId}).where(eq(quoteRefunds.id,mirror.id));
            if (mirror.status !== "succeeded") await tx.update(quoteRefunds).set({status:"succeeded",reference:t.id,evidenceReference:"toku_event:"+event.eventId}).where(eq(quoteRefunds.id,mirror.id));
            const all = await tx.select().from(quoteRefunds).where(eq(quoteRefunds.cancellationId,refund.policyApprovalId));
            const approval = await tx.query.quoteCancellations.findFirst({where:eq(quoteCancellations.id,refund.policyApprovalId)});
            const returned = all.filter((r:any)=>r.status==="succeeded").reduce((n:bigint,r:any)=>n+minor(r.amount),0n);
            await tx.update(quoteCancellations).set({refundStatus:approval && returned===minor(approval.refundAmount)?"succeeded":"pending_remaining_refund"}).where(eq(quoteCancellations.id,refund.policyApprovalId));
          }
        } else await tx.insert(tokuRefunds).values({ key: "provider:" + t.id, providerId: t.id, transactionId: original.id, linkId: link.id,
          amount, currency: "MXN", reason: "Provider-originated verified refund / Reembolso verificado del proveedor", actorId: link.creatorId, status: "successful", dryRun: false, completedAt: effectiveAt });
      }
      await discrepancy(tx, event.eventId, status + "_finance_review", t.id);
      // Preserve original receipt history; financial reversal is a separate row.
      if (link.quoteId) await tx.insert(quoteFinanceEvents).values({ quoteId: link.quoteId, type: "toku." + status, reason: "verified_provider_reversal_requires_finance_review", entityId: transaction.id, evidenceReference: "toku_event:" + event.eventId });
    }
    return;
  }
  if (kind === "invoice") {
    const link = await tx.query.tokuLinks.findFirst({ where: eq(tokuLinks.providerInvoiceId, data.id) });
    if (!link || link.dryRun || data.account !== link.accountId || data.customer !== link.providerCustomerId || data.invoice_external_id !== "ruku:" + link.id) throw new TokuError("invoice_correlation_mismatch");
    // Invoice paid never creates another receipt. Request transaction webhook
    // replay if the actual receipt is missing.
    if (data.is_paid) await discrepancy(tx, event.eventId, "invoice_paid_check_transaction_webhook", data.id);
    if (data.is_void && !["paid", "partial"].includes(link.status)) await tx.update(tokuLinks).set({ status: "expired" }).where(eq(tokuLinks.id, link.id));
    return;
  }
  if (kind === "session") {
    const link = await tx.query.tokuLinks.findFirst({ where: eq(tokuLinks.providerSessionId, data.id_checkout_session) });
    if (!link || link.dryRun || data.billing_data?.id_account !== link.accountId || data.billing_data?.id_customer !== link.providerCustomerId ||
      data.external_id !== link.id) throw new TokuError("session_correlation_mismatch");
    if (!["paid", "partial"].includes(link.status)) await tx.update(tokuLinks).set({
      providerState: data.state, ...(data.state === "EXPIRED" ? { status: "expired" } : data.state === "COMPLETED" ? { status: "completed" } : {}),
    }).where(eq(tokuLinks.id, link.id));
    return;
  }
  if (kind === "document") {
    const link = await tx.query.tokuLinks.findFirst({ where: data.checkout_session_id
      ? eq(tokuLinks.providerSessionId, data.checkout_session_id) : eq(tokuLinks.providerInvoiceId, data.id_invoice || "") });
    if (!link || link.dryRun || data.id_account !== link.accountId || data.id_customer !== link.providerCustomerId ||
      (link.providerInvoiceId && data.id_invoice !== link.providerInvoiceId) || !["INVOICE", "COMPLEMENT", "CREDIT_NOTE"].includes(data.type)) throw new TokuError("document_correlation_mismatch");
    const safeUrl = (url: any) => {
      if (!url) return null;
      try { return trustedUrl(url, (process.env.TOKU_DOCUMENT_ORIGINS || "").split(",").filter(Boolean)); } catch { return null; }
    };
    await tx.insert(tokuBillingDocuments).values({ providerId: data.id_billing_document, linkId: link.id,
      invoiceId: data.id_invoice, transactionId: data.id_transaction, customerId: data.id_customer,
      type: data.type, status: data.status, folio: data.folio, satUuid: data.fiscal_billing_id,
      pdfUrl: safeUrl(data.public_pdf_url || data.pdf_url), xmlUrl: safeUrl(data.public_xml_url || data.xml_url),
      providerExternalId: data.provider_external_id, fiscalSnapshot: {
        ...(link.fiscal as object), rfc:data.tax_id, regimenFiscal:data.tax_regime,codigoPostalFiscal:data.tax_zip_code,
      }, eventId: event.eventId,
    }).onConflictDoNothing();
    return;
  }
  await discrepancy(tx, event.eventId, "chargeback_status_requires_authenticated_transaction_review");
}
export async function processEvents(api = tokuAdapter) {
  if (runtimeGate()) return { processed: 0 };
  const rows = await db.select().from(tokuEvents).where(and(eq(tokuEvents.state, "pending"),
    sql`${tokuEvents.nextAttemptAt} <= now()`)).limit(10);
  let processed = 0;
  for (const event of rows) {
    if (runtimeGate()) break;
    try {
      const facts = await fetchEventFacts(JSON.parse(event.rawBody), api);
      await db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"toku-ledger"},0))`);
        const [current] = await tx.select().from(tokuEvents).where(eq(tokuEvents.id, event.id)).for("update");
        if (runtimeGate() || current.state !== "pending") return;
        await applyEventFacts(tx, current, facts);
        await tx.update(tokuEvents).set({ state: "processed", processedAt: new Date(), attempts: sql`${tokuEvents.attempts}+1` }).where(eq(tokuEvents.id, event.id));
        processed++;
      });
    } catch (error) {
      const retry = error instanceof TokuError && ["rate_limited", "ambiguous", "resource_identity_missing"].includes(error.code) && event.attempts < 7;
      await db.update(tokuEvents).set({ state: retry ? "pending" : "review", attempts: sql`${tokuEvents.attempts}+1`,
        nextAttemptAt: retry ? new Date(Date.now() + Math.min(3600_000, 60_000 * 2 ** event.attempts)) : null,
        safeError: error instanceof TokuError ? error.code : "processing_failed" }).where(eq(tokuEvents.id, event.id));
    }
  }
  return { processed };
}

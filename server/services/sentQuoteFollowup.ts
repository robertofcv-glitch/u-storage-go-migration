import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { moneyMinor } from "@shared/quoteLifecycle";
import { z } from "zod";
import { db } from "../db";
import { quotes, quoteOfferRevisions, quoteReminderIntents, quoteFollowupAttempts, quoteFinalOfferStates, quoteCustomerDecisions,
  quoteFinanceEvents, quoteCancellations, tokuLinks, tokuEvents, tokuTransactions } from "@shared/schema";
import { financeQuoteLock, getQuoteFinance, paymentWindow, receiptTotals, requireFinanceAuthority } from "./quoteFinance";
import { additionalChargeAuthority } from "./quoteAdditionalCharges";
import { commercialEvidence, QuoteLifecycleError } from "./quoteLifecycle";
import { fingerprint, DefinitiveRejection } from "./durableDelivery";
import { sendAutomatedSupportEmail } from "./supportInboxSend";
import { mailboxStatus } from "./supportMailboxControl";
import { outgoingOffer, paymentReadiness } from "./finalOfferPayments";
import { runtimeGate, tokuAdapter, TokuError } from "./toku/adapter";
import { fetchEventFacts } from "./toku/webhooks";

function fail(message: string, status = 409): never { throw new QuoteLifecycleError(message, status); }
const identity = z.string().min(1).max(200);
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reminder"), key: z.string().min(8).max(150), offerRevisionId: identity,
    channel: z.enum(["email", "manual_whatsapp"]) }).strict(),
  z.object({ action: z.literal("dispatch"), reminderId: identity }).strict(),
  z.object({ action: z.literal("preview"), offerRevisionId: identity, channel: z.enum(["email", "manual_whatsapp"]) }).strict(),
  z.object({ action: z.literal("recover"), eventId: identity, reason: z.string().trim().min(1).max(2000) }).strict(),
]);
async function requireOperator(actorId: string) {
  if (!await additionalChargeAuthority(actorId)) fail("Active quote management authority required", 403);
}
const publicReminder = (r: any) => ({ id: r.id, offerRevisionId: r.offerRevisionId, channel: r.channel,
  status: r.status === "sending" ? "ambiguous" : r.status, providerId: r.providerId,
  safeError: r.status === "sending" ? "dispatch_in_progress_or_interrupted_do_not_resend" : r.safeError,
  createdAt: r.createdAt, updatedAt: r.updatedAt });

/** Rechecked while holding the SAME quote lock used by payment, acknowledgment,
 * cancellation and reopening. A failed read throws; it is never an unpaid check. */
async function dispatchFacts(tx: any, q: any, offerId: string, channel: string) {
  const e = await commercialEvidence(tx, q);
  const o = e.offer;
  const s = o ? await tx.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }) : null;
  const w = o ? await paymentWindow(tx, q.id, o.id) : null;
  const c = await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, q.id) });
  const totals = await receiptTotals(tx, q, o);
  let blocked: string | null = null;
  if (!o || o.id !== offerId || s?.supersededAt) blocked = "superseded_revision";
  else if (q.commercialStage !== "sent" || c) blocked = "closed_or_cancelled";
  else if (!e.currentSend || !s?.acceptedAt || !w) blocked = "send_or_payment_window_unavailable";
  else if (totals.hasFunds || e.hasFundsOrUncertainty || e.fullyPaid) blocked = "funds_recorded_review_before_contact";
  else if (channel === "email" && (Date.now() >= w.expiresAt.getTime() ||
    !["application_only", "external_unverified"].includes(w.deactivationStatus) || s.deactivationEvidence))
    blocked = "expired_or_deactivated_payment_cta";
  else if (channel === "email" && !(await paymentReadiness(tx, o, s)).ready)
    blocked = "provider_payment_readiness_unavailable";
  return { blocked, o, s, w };
}
function message(f: any) {
  const { o, s, w } = f;
  const expired = Date.now() >= w.expiresAt.getTime() || !!s.deactivationEvidence ||
    !["application_only", "external_unverified"].includes(w.deactivationStatus);
  const link = outgoingOffer(o, s).paymentRequest?.hostedUrl;
  // Never invent a host for a relative URL or include an unsafe external URL.
  const safeLink = typeof link === "string" && /^https:\/\//i.test(link) ? link : "";
  return expired
    ? `Seguimiento de oferta v${o.version}. La oferta venció o no admite pagos; contacta a nuestro equipo para revisar una nueva oferta. No realices pagos con el enlace anterior.`
    : `Seguimiento de oferta v${o.version}: ${o.amount} ${o.currency}. Vigente hasta ${w.expiresAt.toISOString()}. ${safeLink ? `Revisa tu solicitud: ${safeLink}` : "Revisa la oferta enviada y contacta a nuestro equipo antes de pagar."}`;
}
const escaped = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
type Transport = typeof sendAutomatedSupportEmail;

/** Read-only exact preview. It never creates an intent, sends, or claims contact. */
export async function previewSentReminder(quoteId: string, body: unknown, actorId: string) {
  await requireOperator(actorId);
  const b = input.parse(body);
  if (b.action !== "preview") fail("Preview input required", 400);
  return db.transaction(async tx => {
    const q = await financeQuoteLock(tx, quoteId);
    const f = await dispatchFacts(tx, q, b.offerRevisionId, b.channel);
    if (f.blocked) return { blocked: f.blocked, channel: b.channel };
    return { blocked: null, channel: b.channel, offerVersion: f.o.version, subject: `Seguimiento de oferta v${f.o.version}`,
      body: message(f), recipient: b.channel === "email" ? f.o.snapshot?.quote?.contactEmail || null : null,
      expiresAt: f.w.expiresAt, notice: "Vista previa: no se ha enviado ningún mensaje." };
  });
}
export function paymentState(finance: any): "pending" | "receipt_to_verify" | "partial" | "confirmed" | "exception" {
  if (finance.exceptions?.length || finance.providerReversals) return "exception";
  if (finance.commercialStage === "confirmed" || finance.confirmation?.confirmed) return "confirmed";
  const verified = moneyMinor(finance.verified) ?? 0n, total = moneyMinor(finance.offer?.amount) ?? 0n;
  if (total > 0n && verified >= total) return "confirmed";
  if (verified > 0n) return "partial";
  if (finance.receipts?.some((r: any) => ["pending", "awaiting_validation"].includes(r.status))) return "receipt_to_verify";
  return "pending";
}
export async function queueSentReminder(quoteId: string, body: unknown, actorId: string) {
  await requireOperator(actorId);
  const b = input.parse(body);
  if (b.action !== "reminder") fail("Reminder input required", 400);
  return db.transaction(async tx => {
    const q = await financeQuoteLock(tx, quoteId);
    const hash = fingerprint(b);
    const old = await tx.query.quoteReminderIntents.findFirst({ where: and(eq(quoteReminderIntents.quoteId, quoteId), eq(quoteReminderIntents.key, b.key)) });
    if (old) {
      if (old.fingerprint !== hash) fail("Reminder key reused with a different payload");
      return publicReminder(old);
    }
    const facts = await dispatchFacts(tx, q, b.offerRevisionId, b.channel);
    if (facts.blocked) fail(facts.blocked);
    const unresolved = await tx.query.quoteReminderIntents.findFirst({ where: and(eq(quoteReminderIntents.quoteId, quoteId),
      inArray(quoteReminderIntents.status, ["queued", "sending", "ambiguous"])) });
    if (unresolved) fail("Existing reminder needs dispatch or review; do not create another intent");
    const [row] = await tx.insert(quoteReminderIntents).values({ quoteId, offerRevisionId: b.offerRevisionId,
      channel: b.channel, actorId, key: b.key, fingerprint: hash }).returning();
    return publicReminder(row);
  });
}
/** A committed sending claim survives a crash. Unknown outcomes are never retried.
 * Network dispatch holds the quote lock, preventing payment from overtaking the
 * final local check; arriving provider facts serialize immediately afterward. */
export async function dispatchSentReminder(quoteId: string, reminderId: string, actorId: string,
  transport: Transport = sendAutomatedSupportEmail) {
  await requireOperator(actorId);
  const prepared = await db.transaction(async tx => {
    const q = await financeQuoteLock(tx, quoteId);
    const r = await tx.query.quoteReminderIntents.findFirst({ where: and(eq(quoteReminderIntents.id, reminderId), eq(quoteReminderIntents.quoteId, quoteId)) });
    if (!r) fail("Reminder not found", 404);
    if (r.status === "manual_share_only") {
      const f = await dispatchFacts(tx, q, r.offerRevisionId, r.channel);
      if (f.blocked) return { done: { ...publicReminder(r), safeError: f.blocked } };
      const phone = String(f.o.snapshot?.quote?.contactPhone || "").replace(/\D/g, "");
      if (!/^\d{10,15}$/.test(phone)) fail("Frozen customer phone unavailable for manual WhatsApp handoff");
      return { done: { ...publicReminder(r), manualUrl: `https://wa.me/${phone}?text=${encodeURIComponent(message(f))}` } };
    }
    if (r.status !== "queued") return { done: publicReminder(r) };
    const f = await dispatchFacts(tx, q, r.offerRevisionId, r.channel);
    if (f.blocked) {
      const [row] = await tx.update(quoteReminderIntents).set({ status: "suppressed", safeError: f.blocked, updatedAt: new Date() }).where(eq(quoteReminderIntents.id, r.id)).returning();
      return { done: publicReminder(row) };
    }
    if (r.channel === "manual_whatsapp") {
      const phone = String(f.o.snapshot?.quote?.contactPhone || "").replace(/\D/g, "");
      if (!/^\d{10,15}$/.test(phone)) fail("Frozen customer phone unavailable for manual WhatsApp handoff");
      const [row] = await tx.update(quoteReminderIntents).set({ status: "manual_share_only", updatedAt: new Date() }).where(eq(quoteReminderIntents.id, r.id)).returning();
      // Opening a composer is not evidence of sending, receipt or customer contact.
      return { done: { ...publicReminder(row), manualUrl: `https://wa.me/${phone}?text=${encodeURIComponent(message(f))}` } };
    }
    if (transport === sendAutomatedSupportEmail) {
      const mailbox = await mailboxStatus();
      if (!mailbox.sendReady || mailbox.transactionalPolicy !== "allow") fail("Approved email transport is unavailable; use manual contact");
    }
    await tx.update(quoteReminderIntents).set({ status: "sending", updatedAt: new Date() }).where(eq(quoteReminderIntents.id, r.id));
    return { reminder: r };
  });
  if (prepared.done) return prepared.done;
  try {
    return await db.transaction(async tx => {
      const q = await financeQuoteLock(tx, quoteId);
      const r = prepared.reminder!;
      const f = await dispatchFacts(tx, q, r.offerRevisionId, r.channel);
      if (f.blocked) {
        const [row] = await tx.update(quoteReminderIntents).set({ status: "suppressed", safeError: f.blocked, updatedAt: new Date() }).where(eq(quoteReminderIntents.id, r.id)).returning();
        return publicReminder(row);
      }
      const recipient = f.o.snapshot?.quote?.contactEmail;
      if (!recipient) fail("Frozen customer email unavailable");
      const evidence = await transport(recipient, `Seguimiento de oferta v${f.o.version}`,
        `<p>${escaped(message(f))}</p>`, undefined, `quote-reminder:${r.id}`,
        { policy: "transactional", quoteId, templateKey: "quote_payment_reminder" });
      if (evidence.state !== "accepted" || !evidence.id) fail("Provider acceptance unconfirmed");
      const [row] = await tx.update(quoteReminderIntents).set({ status: "provider_accepted", providerId: evidence.id,
        safeError: null, updatedAt: new Date() }).where(eq(quoteReminderIntents.id, r.id)).returning();
      await tx.insert(quoteFinanceEvents).values({ quoteId, entityId: r.id, type: "reminder.provider_accepted",
        actorId, reason: "provider_acceptance_not_delivery_or_read", evidenceReference: evidence.id });
      return publicReminder(row);
    });
  } catch (e: any) {
    const definitive = e instanceof DefinitiveRejection || ["OUTBOUND_PAUSED", "CONTROLLED_TEST_ONLY", "TRANSACTIONAL_POLICY_PAUSED",
      "MAILBOX_REQUIRED", "HISTORICAL_SOURCE_DENIED", "PRELAUNCH_PAUSED", "SHARED_STORE_REQUIRED"].includes(e.code);
    const [row] = await db.update(quoteReminderIntents).set({ status: definitive ? "failed" : "ambiguous",
      safeError: definitive ? "provider_rejected_or_transport_paused" : "acceptance_unconfirmed_do_not_resend", updatedAt: new Date() })
      .where(and(eq(quoteReminderIntents.id, reminderId), eq(quoteReminderIntents.status, "sending"))).returning();
    if (!row) throw e;
    return publicReminder(row);
  }
}

/** Correlate stored signed events using local provider identities only.
 * Manually entered references and provider list responses never qualify. */
async function quoteTokuEvidence(quoteId: string) {
  const links = await db.select().from(tokuLinks).where(eq(tokuLinks.quoteId, quoteId));
  const transactions = links.length ? await db.select().from(tokuTransactions).where(inArray(tokuTransactions.linkId, links.map(l => l.id))) : [];
  // Bound by this quote's known sessions/invoices/transactions, not a global UI list.
  const hints = links.flatMap(l => [l.providerSessionId, l.providerInvoiceId]).concat(transactions.map(t => t.providerId)).filter((v): v is string => !!v);
  const events = hints.length ? await db.select().from(tokuEvents).where(sql`
    (${tokuEvents.rawBody}::jsonb #>> '{transaction,id}' = any(${sql`ARRAY[${sql.join(hints.map(h => sql`${h}`), sql`, `)}]::text[]`})
    or ${tokuEvents.rawBody}::jsonb #>> '{invoice,id}' = any(${sql`ARRAY[${sql.join(hints.map(h => sql`${h}`), sql`, `)}]::text[]`})
    or ${tokuEvents.rawBody}::jsonb ->> 'id_checkout_session' = any(${sql`ARRAY[${sql.join(hints.map(h => sql`${h}`), sql`, `)}]::text[]`})
    or ${tokuEvents.rawBody}::jsonb #>> '{transaction,id_checkout_session}' = any(${sql`ARRAY[${sql.join(hints.map(h => sql`${h}`), sql`, `)}]::text[]`}))`)
    .orderBy(desc(tokuEvents.receivedAt)).limit(100) : [];
  return { links, events };
}
export async function getSentQuoteFollowup(quoteId: string, actorId: string) {
  await requireOperator(actorId);
  // This is an informational snapshot. Every command rechecks under the quote lock.
  const finance = await getQuoteFinance(quoteId, actorId);
  const o = finance.offer;
  const acknowledgment = o ? await db.query.quoteCustomerDecisions.findFirst({ where: and(
    eq(quoteCustomerDecisions.offerRevisionId, o.id), eq(quoteCustomerDecisions.decision, "accepted"),
    sql`${quoteCustomerDecisions.actorId} = (select user_id from quotes where id=${quoteId})`) }) : null;
  const state = o ? await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }) : null;
  const provider = await db.query.quoteFinanceEvents.findFirst({ where: and(eq(quoteFinanceEvents.quoteId, quoteId),
    inArray(quoteFinanceEvents.type, ["toku.webhook_receipt", "toku.refunded", "toku.chargeback", "toku.chargeback_reversed"])), orderBy: [desc(quoteFinanceEvents.createdAt)] });
  const reminders = await db.select().from(quoteReminderIntents).where(eq(quoteReminderIntents.quoteId, quoteId)).orderBy(desc(quoteReminderIntents.createdAt));
  const contactHistory = await db.select().from(quoteFollowupAttempts).where(eq(quoteFollowupAttempts.quoteId, quoteId)).orderBy(desc(quoteFollowupAttempts.createdAt));
  const toku = await quoteTokuEvidence(quoteId);
  const qEvidence = await db.transaction(async tx => commercialEvidence(tx, await financeQuoteLock(tx, quoteId)));
  let emailReady = false;
  try { const mailbox = await mailboxStatus(); emailReady = mailbox.sendReady && mailbox.transactionalPolicy === "allow"; } catch { /* unavailable, not verified */ }
  const quote = await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
  const revisions = await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, quoteId)).orderBy(desc(quoteOfferRevisions.version));
  const revisionStates = revisions.length ? await db.select().from(quoteFinalOfferStates).where(inArray(quoteFinalOfferStates.offerRevisionId, revisions.map(r => r.id))) : [];
  return { quoteNumber: quote?.quoteNumber || null, paymentState: paymentState(finance),
    customerDashboardPath: "/dashboard/quotes/" + quoteId,
    artifactPath: o ? `/api/admin/quotes/${quoteId}/final-offers/${o.id}/pdf` : null,
    revisions: revisions.map(r => { const st = revisionStates.find(x => x.offerRevisionId === r.id);
      return { id: r.id, version: r.version, amount: r.amount, currency: r.currency, sentAt: st?.acceptedAt || null,
        status: r.id === o?.id && !st?.supersededAt ? "current" : st?.supersededAt ? "superseded" : "not_current" }; }),
    finance: { ...finance, followups: contactHistory }, acknowledgment: acknowledgment ? { acceptedAt: acknowledgment.createdAt, offerRevisionId: o!.id } : null,
    sendEvidence: { currentSend: qEvidence.currentSend, acceptedAt: state?.acceptedAt || null,
      providerEvidence: state?.providerEvidence ? { ...state.providerEvidence as object, amount: o?.amount, currency: o?.currency } : null },
    lastProviderEvidence: provider ? { type: provider.type, reason: provider.reason, evidenceReference: provider.evidenceReference, createdAt: provider.createdAt } : null,
    reminders: reminders.map(publicReminder), canOperate: finance.canOperate, canRecover: finance.canVerify,
    emailReady, toku: { blocked: !!runtimeGate(), links: toku.links.map(l => ({ id: l.id, offerRevisionId: l.offerRevisionId, status: l.status, providerState: l.providerState })),
      events: toku.events.map(e => ({ eventId: e.eventId, eventType: e.eventType, state: e.state, safeError: e.safeError, receivedAt: e.receivedAt })) } };
}
export async function sentFollowupCommand(quoteId: string, body: unknown, actorId: string) {
  const b = input.parse(body);
  if (b.action === "reminder") return queueSentReminder(quoteId, b, actorId);
  if (b.action === "dispatch") return dispatchSentReminder(quoteId, b.reminderId, actorId);
  if (b.action === "preview") return previewSentReminder(quoteId, b, actorId);
  return requestSentTokuRecovery(quoteId, b.eventId, b.reason, actorId);
}
export async function requestSentTokuRecovery(quoteId: string, eventId: string, reason: string, actorId: string, api = tokuAdapter) {
  await requireOperator(actorId);
  await requireFinanceAuthority(actorId, "verify");
  if (runtimeGate()) fail("Toku recovery blocked by existing activation safeguards", 423);
  const evidence = await quoteTokuEvidence(quoteId);
  const e = await db.query.tokuEvents.findFirst({ where: eq(tokuEvents.eventId, eventId) });
  if (!e) fail("Stored signed event not found; a manually entered provider reference cannot establish settlement", 404);
  if (!evidence.events.some(row => row.id === e.id)) {
    // A failed transaction event may carry only an opaque transaction ID, before
    // any local transaction was recorded. Authenticated detail lookup may
    // establish correlation, but is NEVER applied as settlement on this path.
    let facts: Awaited<ReturnType<typeof fetchEventFacts>>;
    try { facts = await fetchEventFacts(JSON.parse(e.rawBody), api); }
    catch (error) { fail(error instanceof TokuError ? `Provider evidence unavailable: ${error.code}` : "Provider evidence unavailable; recovery remains unverified"); }
    const data = facts.data;
    const link = facts.kind === "transaction"
      ? evidence.links.find(l => l.providerSessionId && l.providerSessionId === data.transaction?.id_checkout_session &&
        l.providerCustomerId === data.customer?.id && l.accountId === data.transaction?.id_account)
      : facts.kind === "invoice"
        ? evidence.links.find(l => l.providerInvoiceId === data.id && l.accountId === data.account && l.providerCustomerId === data.customer)
        : facts.kind === "session"
          ? evidence.links.find(l => l.providerSessionId === data.id_checkout_session && l.accountId === data.billing_data?.id_account &&
            l.providerCustomerId === data.billing_data?.id_customer)
          : null;
    if (!link || link.dryRun) fail("Authenticated event does not belong to this quote; recovery denied");
  }
  return db.transaction(async tx => {
    // Same global lock as the event worker, before the shared quote lock.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"toku-ledger"},0))`);
    await financeQuoteLock(tx, quoteId);
    const current = await tx.query.tokuEvents.findFirst({ where: eq(tokuEvents.id, e.id) });
    if (!current || !["review", "quarantined", "pending"].includes(current.state)) fail("Event is not eligible for guarded recovery");
    if (runtimeGate()) fail("Toku recovery blocked", 423);
    await tx.update(tokuEvents).set({ state: "pending", nextAttemptAt: new Date(), safeError: null }).where(eq(tokuEvents.id, e.id));
    await tx.insert(quoteFinanceEvents).values({ quoteId, actorId, type: "toku.recovery_requested", reason,
      evidenceReference: "toku_event:" + e.eventId });
    return { state: "pending", message: "Authenticated event re-fetch queued; no settlement override" };
  });
}

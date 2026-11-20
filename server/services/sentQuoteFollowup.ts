import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { moneyMinor } from "@shared/quoteLifecycle";
import { administrativeWorkStage } from "@shared/quoteAdministrativeProgression";
import { whatsappRecipient, separatePaymentLinkText } from "@shared/finalOfferDelivery";
import { z } from "zod";
import { db } from "../db";
import { quotes, quoteOfferRevisions, quoteReminderIntents, quoteFollowupAttempts, quoteFinalOfferStates, quoteCustomerDecisions, quoteActivityLog,
  quoteFinanceEvents, quoteCancellations, tokuLinks, tokuEvents, tokuTransactions } from "@shared/schema";
import { administrativeUnsent, confirmationBlocker, financeQuoteLock, getSentQuoteFinance, getSentSettlementReadiness, paymentWindow, receiptTotals, requireFinanceAuthority } from "./quoteFinance";
import { projectSentFollowup, sentFollowupSections, type SentFollowupRead, type SentFollowupSection } from "@shared/sentFollowupRead";
import { sentSectionFailure } from "../quoteFeatureReadFailure";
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
const purpose = z.enum(["payment", "move"]);
type Purpose = z.infer<typeof purpose>;
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reminder"), key: z.string().min(8).max(150), offerRevisionId: identity,
    channel: z.enum(["email", "manual_whatsapp"]), purpose: purpose.optional(), previewToken: identity.optional() }).strict(),
  z.object({ action: z.literal("dispatch"), reminderId: identity }).strict(),
  z.object({ action: z.literal("preview"), offerRevisionId: identity, channel: z.enum(["email", "manual_whatsapp"]), purpose: purpose.optional() }).strict(),
  z.object({ action: z.literal("recover"), eventId: identity, reason: z.string().trim().min(1).max(2000) }).strict(),
]);
async function requireOperator(actorId: string, tx?: any) {
  if (!await additionalChargeAuthority(actorId, tx)) fail("Active quote management authority required", 403);
}
const publicReminder = (r: any) => ({ id: r.id, offerRevisionId: r.offerRevisionId, channel: r.channel,
  status: r.status === "sending" ? "ambiguous" : r.status, providerId: r.providerId,
  safeError: r.status === "sending" ? "dispatch_in_progress_or_interrupted_do_not_resend" : r.safeError,
  createdAt: r.createdAt, updatedAt: r.updatedAt });

/** Rechecked while holding the SAME quote lock used by payment, acknowledgment,
 * cancellation and reopening. A failed read throws; it is never an unpaid check. */
async function dispatchFacts(tx: any, q: any, offerId: string, channel: string, purpose?: Purpose) {
  const e = await commercialEvidence(tx, q);
  const o = e.offer;
  const s = o ? await tx.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }) : null;
  const w = o ? await paymentWindow(tx, q.id, o.id) : null;
  const c = await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, q.id) });
  const totals = await receiptTotals(tx, q, o);
  const historical = purpose === "move" && administrativeUnsent(q) && !e.hasSentCommitment && !e.currentSend &&
    !w && s?.deliveryState === "prepared" && !s?.acceptedAt && !s?.providerEvidence && !e.service && !e.hasOutcomeEvidence;
  let blocked: string | null = null;
  if (!o || o.id !== offerId || s?.supersededAt) blocked = "superseded_revision";
  else if ((q.commercialStage !== "sent" && !historical) || c ||
    administrativeWorkStage(q.commercialStage || "submitted_new", q) === "lost") blocked = "closed_or_cancelled";
  else if (!historical && (!e.currentSend || !s?.acceptedAt || !w)) blocked = "send_or_payment_window_unavailable";
  else if (purpose !== "move" && (totals.hasFunds || e.hasFundsOrUncertainty || e.fullyPaid)) blocked = "funds_recorded_review_before_contact";
  else if (purpose !== "move" && (purpose === "payment" || channel === "email") && (Date.now() >= w.expiresAt.getTime() ||
    !["application_only", "external_unverified"].includes(w.deactivationStatus) || s.deactivationEvidence))
    blocked = "expired_or_deactivated_payment_cta";
  const linkReady = !blocked && purpose !== "move" && s && (await paymentReadiness(tx, o, s)).ready;
  const intentionallyNoLink = purpose === "payment" && o?.paymentRequest?.method === "no_link" &&
    !o.paymentRequest.hostedUrl && !s?.paymentBinding;
  if (!blocked && purpose !== "move" && (purpose === "payment" || channel === "email") && !linkReady && !intentionallyNoLink)
    blocked = "provider_payment_readiness_unavailable";
  if (!blocked && historical && channel === "email") {
    const mailbox = await mailboxStatus().catch(() => null);
    if (mailbox?.cutoff && new Date(q.createdAt) < new Date(mailbox.cutoff)) blocked = "historical_email_cutoff";
  }
  const recipient = channel === "email" ? o?.snapshot?.quote?.contactEmail?.trim().toLowerCase() :
    whatsappRecipient(o?.snapshot?.quote?.contactPhone || "");
  // On explicit previews, never bind an absent or changed contact.
  if (!blocked && purpose) {
    const address = channel === "email" ? q.contactEmail : q.contactPhone;
    const live = channel === "email" ? address?.trim().toLowerCase() : whatsappRecipient(address || "");
    if (!recipient || live !== recipient || (channel === "email" && !z.string().email().safeParse(recipient).success))
      blocked = "contact_changed_or_unavailable";
  }
  return { blocked, o, s, w, purpose, recipient, linkReady };
}
function message(f: any) {
  if (f.purpose === "move")
    return "Hola, te contactamos de U-Storage Go para dar seguimiento a tu mudanza. Responde a este mensaje si quieres revisar los detalles con nuestro equipo.";
  const { o, s, w } = f;
  const expired = Date.now() >= w.expiresAt.getTime() || !!s.deactivationEvidence ||
    !["application_only", "external_unverified"].includes(w.deactivationStatus);
  const link = f.linkReady ? outgoingOffer(o, s).paymentRequest?.hostedUrl : null;
  // Never invent a host for a relative URL or include URL credentials.
  let safeLink = "";
  if (typeof link === "string") {
    try {
      const url = new URL(link);
      if (url.protocol === "https:" && !url.username && !url.password && url.hostname.includes(".") &&
          !/[\s<>"']/.test(link) && !/(^|\.)(localhost|local|internal)$/.test(url.hostname) &&
          !/^[\d.:]+$/.test(url.hostname)) safeLink = link;
    }
    catch { /* Contact-only wording if a legacy URL is not safely shareable. */ }
  }
  return expired
    ? `Seguimiento de oferta v${o.version}. La oferta venció o no admite pagos; contacta a nuestro equipo para revisar una nueva oferta. No realices pagos con el enlace anterior.`
    : `Seguimiento de oferta v${o.version}: ${o.amount} ${o.currency}. Vigente hasta ${w.expiresAt.toISOString()}. ${safeLink ? `Revisa tu solicitud: ${safeLink}` : "Revisa la oferta enviada y contacta a nuestro equipo antes de pagar."}${!safeLink && o.paymentRequest?.method === "no_link" ? " " + separatePaymentLinkText("es") : ""}`;
}
const reminderSubject = (f: any) => f.purpose === "move" ? "Seguimiento de tu mudanza" :
  `Seguimiento de oferta v${f.o.version}`;
const previewToken = (f: any, channel: string) => fingerprint({ channel, purpose: f.purpose,
  revisionId: f.o.id, recipient: f.recipient, subject: reminderSubject(f), body: message(f) });

async function reminderActivity(tx: any, r: any, actorId: string) {
  await tx.insert(quoteActivityLog).values({ quoteId: r.quoteId, actorId, actorType: "admin",
    actionType: `reminder.${r.status}`, description: "Recorded a reminder outcome",
    metadata: { reminderId: r.id, offerRevisionId: r.offerRevisionId, channel: r.channel, outcome: r.status } });
  return publicReminder(r);
}

async function persistedReminderFacts(tx: any, q: any, r: any) {
  const intent = await tx.query.quoteFinanceEvents.findFirst({ where: and(eq(quoteFinanceEvents.quoteId, q.id),
    eq(quoteFinanceEvents.entityId, r.id), eq(quoteFinanceEvents.type, "reminder.preview_bound")) });
  const proof = intent?.data as { purpose: Purpose; token: string } | undefined;
  const f = await dispatchFacts(tx, q, r.offerRevisionId, r.channel, proof?.purpose);
  if (!f.blocked && proof && previewToken(f, r.channel) !== proof.token) f.blocked = "reminder_preview_changed";
  return f;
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
    await requireOperator(actorId, tx);
    const f = await dispatchFacts(tx, q, b.offerRevisionId, b.channel, b.purpose);
    if (f.blocked) return { blocked: f.blocked, channel: b.channel };
    return { blocked: null, channel: b.channel, offerVersion: f.o.version, subject: reminderSubject(f),
      body: message(f), recipient: f.recipient || null, previewToken: b.purpose ? previewToken(f, b.channel) : null,
      expiresAt: b.purpose === "move" ? null : f.w?.expiresAt, notice: "Vista previa: no se ha enviado ningún mensaje." };
  });
}
export function paymentState(finance: any): "unknown" | "pending" | "receipt_to_verify" | "partial" | "confirmed" | "exception" {
  if (finance.exceptions?.length || finance.providerReversals || finance.additionalFundsReviewRequired || finance.fundsUnallocated) return "exception";
  if (finance.commercialStage === "confirmed" || finance.confirmation?.confirmed) return "confirmed";
  const verified = moneyMinor(finance.verified), total = moneyMinor(finance.offer?.amount);
  if (total == null || verified == null || total <= 0n || (finance.historicalUnsent && !finance.historicalPaymentEligible)) return "unknown";
  if (verified === total) return "confirmed";
  if (verified > total) return "exception";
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
    await requireOperator(actorId, tx);
    const hash = fingerprint(b);
    const old = await tx.query.quoteReminderIntents.findFirst({ where: and(eq(quoteReminderIntents.quoteId, quoteId), eq(quoteReminderIntents.key, b.key)) });
    if (old) {
      if (old.fingerprint !== hash) fail("Reminder key reused with a different payload");
      return publicReminder(old);
    }
    const facts = await dispatchFacts(tx, q, b.offerRevisionId, b.channel, b.purpose);
    if (facts.blocked) fail(facts.blocked);
    if (b.purpose && b.previewToken !== previewToken(facts, b.channel)) fail("reminder_preview_changed");
    const unresolved = await tx.query.quoteReminderIntents.findFirst({ where: and(eq(quoteReminderIntents.quoteId, quoteId),
      inArray(quoteReminderIntents.status, ["queued", "sending", "ambiguous"])) });
    if (unresolved) fail("Existing reminder needs dispatch or review; do not create another intent");
    if (b.purpose && await tx.query.quoteReminderIntents.findFirst({ where: and(
      eq(quoteReminderIntents.quoteId, quoteId), eq(quoteReminderIntents.offerRevisionId, b.offerRevisionId),
      eq(quoteReminderIntents.channel, b.channel), inArray(quoteReminderIntents.status, ["provider_accepted", "manual_share_only", "delivered"]),
      sql`${quoteReminderIntents.updatedAt} > now() - interval '5 minutes'`) }))
      fail("recent_reminder_already_recorded");
    const [row] = await tx.insert(quoteReminderIntents).values({ quoteId, offerRevisionId: b.offerRevisionId,
      channel: b.channel, actorId, key: b.key, fingerprint: hash }).returning();
    if (b.purpose) await tx.insert(quoteFinanceEvents).values({ quoteId, actorId, entityId: row.id,
      type: "reminder.preview_bound", reason: b.purpose, data: { purpose: b.purpose, token: b.previewToken } });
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
    await requireOperator(actorId, tx);
    const r = await tx.query.quoteReminderIntents.findFirst({ where: and(eq(quoteReminderIntents.id, reminderId), eq(quoteReminderIntents.quoteId, quoteId)) });
    if (!r) fail("Reminder not found", 404);
    if (r.status === "manual_share_only") {
      const f = await persistedReminderFacts(tx, q, r);
      if (f.blocked) return { done: { ...publicReminder(r), safeError: f.blocked } };
      const phone = f.recipient;
      if (!phone) fail("contact_changed_or_unavailable");
      return { done: { ...publicReminder(r), manualUrl: `https://wa.me/${phone}?text=${encodeURIComponent(message(f))}` } };
    }
    if (r.status !== "queued") return { done: publicReminder(r) };
    const f = await persistedReminderFacts(tx, q, r);
    if (f.blocked) {
      const [row] = await tx.update(quoteReminderIntents).set({ status: "suppressed", safeError: f.blocked, updatedAt: new Date() }).where(eq(quoteReminderIntents.id, r.id)).returning();
      return { done: await reminderActivity(tx, row, actorId) };
    }
    if (r.channel === "manual_whatsapp") {
      const phone = f.recipient;
      if (!phone) fail("contact_changed_or_unavailable");
      const [row] = await tx.update(quoteReminderIntents).set({ status: "manual_share_only", updatedAt: new Date() }).where(eq(quoteReminderIntents.id, r.id)).returning();
      // Opening a composer is not evidence of sending, receipt or customer contact.
      return { done: { ...await reminderActivity(tx, row, actorId), manualUrl: `https://wa.me/${phone}?text=${encodeURIComponent(message(f))}` } };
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
      await requireOperator(actorId, tx);
      const r = prepared.reminder!;
      const f = await persistedReminderFacts(tx, q, r);
      if (f.blocked) {
        const [row] = await tx.update(quoteReminderIntents).set({ status: "suppressed", safeError: f.blocked, updatedAt: new Date() }).where(eq(quoteReminderIntents.id, r.id)).returning();
        return reminderActivity(tx, row, actorId);
      }
      const recipient = f.recipient;
      if (!recipient) fail("Frozen customer email unavailable");
      const exactText = message(f);
      const evidence = await transport(recipient, reminderSubject(f),
        `<p>${escaped(exactText)}</p>`, undefined, `quote-reminder:${r.id}`,
        { policy: "transactional", quoteId, plainText: exactText,
          templateKey: f.purpose === "move" ? "quote_move_followup" : "quote_payment_reminder" });
      if (evidence.state !== "accepted" || !evidence.id) fail("Provider acceptance unconfirmed");
      const [row] = await tx.update(quoteReminderIntents).set({ status: "provider_accepted", providerId: evidence.id,
        safeError: null, updatedAt: new Date() }).where(eq(quoteReminderIntents.id, r.id)).returning();
      await tx.insert(quoteFinanceEvents).values({ quoteId, entityId: r.id, type: "reminder.provider_accepted",
        actorId, reason: "provider_acceptance_not_delivery_or_read", evidenceReference: evidence.id });
      return reminderActivity(tx, row, actorId);
    });
  } catch (e: any) {
    const definitive = e instanceof DefinitiveRejection || ["OUTBOUND_PAUSED", "CONTROLLED_TEST_ONLY", "TRANSACTIONAL_POLICY_PAUSED",
      "MAILBOX_REQUIRED", "HISTORICAL_SOURCE_DENIED", "PRELAUNCH_PAUSED", "SHARED_STORE_REQUIRED"].includes(e.code);
    return db.transaction(async tx => {
      const [row] = await tx.update(quoteReminderIntents).set({ status: definitive ? "failed" : "ambiguous",
        safeError: definitive ? "provider_rejected_or_transport_paused" : "acceptance_unconfirmed_do_not_resend", updatedAt: new Date() })
        .where(and(eq(quoteReminderIntents.id, reminderId), eq(quoteReminderIntents.status, "sending"))).returning();
      if (!row) throw e;
      return reminderActivity(tx, row, actorId);
    });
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
export async function getSentQuoteFollowup(quoteId: string, actorId: string, section?: SentFollowupSection) {
  await requireOperator(actorId);
  // Authorization and quote/revision identity remain mandatory, including on retries.
  const quote = await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
  if (!quote) fail("Quote not found", 404);
  const o = await db.query.quoteOfferRevisions.findFirst({ where: and(
    eq(quoteOfferRevisions.quoteId, quoteId), eq(quoteOfferRevisions.version, quote.priceProposalVersion)) });
  const readers: Record<SentFollowupSection, () => Promise<any>> = {
    finance: async () => {
      const finance = await getSentQuoteFinance(quote, o, actorId);
      return { ...finance, paymentState: finance.legacyEvidenceRequired ? "unknown" : paymentState({ ...finance, offer: o }) };
    },
    readiness: () => getSentSettlementReadiness(quote, o),
    contacts: () => db.select().from(quoteFollowupAttempts).where(eq(quoteFollowupAttempts.quoteId, quoteId)).orderBy(desc(quoteFollowupAttempts.createdAt)),
    reminders: async () => (await db.select().from(quoteReminderIntents).where(eq(quoteReminderIntents.quoteId, quoteId)).orderBy(desc(quoteReminderIntents.createdAt))).map(publicReminder),
    delivery: async () => {
      const acknowledgment = o ? await db.query.quoteCustomerDecisions.findFirst({ where: and(
    eq(quoteCustomerDecisions.offerRevisionId, o.id), eq(quoteCustomerDecisions.decision, "accepted"),
    sql`${quoteCustomerDecisions.actorId} = (select user_id from quotes where id=${quoteId})`) }) : null;
      const state = o ? await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }) : null;
      const evidence = await db.transaction(async tx => commercialEvidence(tx, await financeQuoteLock(tx, quoteId)));
      return { acceptanceFromPayment: evidence.acceptanceFromPayment,
        acknowledgment: acknowledgment ? { acceptedAt: acknowledgment.createdAt, offerRevisionId: o!.id } : null,
        sendEvidence: { currentSend: evidence.currentSend, acceptedAt: state?.acceptedAt || null,
          providerEvidence: state?.providerEvidence ? { ...state.providerEvidence as object, amount: o?.amount, currency: o?.currency } : null } };
    },
    provider: async () => {
      const p = await db.query.quoteFinanceEvents.findFirst({ where: and(eq(quoteFinanceEvents.quoteId, quoteId),
        inArray(quoteFinanceEvents.type, ["toku.webhook_receipt", "toku.refunded", "toku.chargeback", "toku.chargeback_reversed"])), orderBy: [desc(quoteFinanceEvents.createdAt)] });
      return p ? { type: p.type, reason: p.reason, evidenceReference: p.evidenceReference, createdAt: p.createdAt } : null;
    },
    toku: async () => {
      const toku = await quoteTokuEvidence(quoteId);
      return { blocked: !!runtimeGate(), links: toku.links.map(l => ({ id: l.id, offerRevisionId: l.offerRevisionId, status: l.status, providerState: l.providerState })),
        events: toku.events.map(e => ({ eventId: e.eventId, eventType: e.eventType, state: e.state, safeError: e.safeError, receivedAt: e.receivedAt })) };
    },
    email: async () => { const mailbox = await mailboxStatus(); return mailbox.sendReady && mailbox.transactionalPolicy === "allow"; },
    confirmation: async () => {
      const blocker = quote.commercialStage === "sent" ? await confirmationBlocker(db, quote) : "Only a sent offer can be confirmed";
      return { confirmed: quote.commercialStage === "confirmed", eligible: quote.commercialStage === "sent" && !blocker, blocker };
    },
    revisions: async () => {
      const revisions = await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, quoteId)).orderBy(desc(quoteOfferRevisions.version));
      const states = revisions.length ? await db.select().from(quoteFinalOfferStates).where(inArray(quoteFinalOfferStates.offerRevisionId, revisions.map(r => r.id))) : [];
      return revisions.map(r => { const st = states.find(x => x.offerRevisionId === r.id);
        return { id: r.id, version: r.version, amount: r.amount, currency: r.currency, sentAt: st?.acceptedAt || null,
          status: r.id === o?.id && !st?.supersededAt ? "current" : st?.supersededAt ? "superseded" : "not_current" }; });
    },
  };
  const sections: SentFollowupRead["sections"] = {};
  await Promise.all((section ? [section] : sentFollowupSections).map(async name => {
    try { sections[name] = { status: "available", data: await readers[name]() }; }
    catch (error) { sections[name] = sentSectionFailure(error, `sent-${name}`); }
  }));
  const latest = await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId),
    columns: { priceProposalVersion: true, commercialVersion: true } });
  if (!latest) fail("Quote not found", 404);
  if (latest.priceProposalVersion !== quote.priceProposalVersion || latest.commercialVersion !== quote.commercialVersion)
    fail("La cotización cambió durante la consulta. Actualiza Enviada antes de continuar.");
  return projectSentFollowup({ quoteNumber: quote.quoteNumber || null, offer: o || null,
    revisionId: o?.id || null, revisionVersion: o?.version || null, historicalUnsent: administrativeUnsent(quote),
    canOperate: true, customerDashboardPath: "/dashboard/quotes/" + quoteId,
    artifactPath: o ? `/api/admin/quotes/${quoteId}/final-offers/${o.id}/pdf` : null,
    sections });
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

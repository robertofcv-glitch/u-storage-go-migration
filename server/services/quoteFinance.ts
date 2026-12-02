import { and, eq, lte, sql } from "drizzle-orm";
import { administrativelyAdvanced, administrativeWorkStage } from "@shared/quoteAdministrativeProgression";
import { explicitInstant } from "@shared/cityTime";
import { historicalCatchup } from "@shared/historicalQuotation";
import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "../db";
import { quotes, quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions, quotePaymentReceipts,
  quoteOfferPaymentWindows, quoteFinanceEvents, quoteFollowupAttempts, quoteCancellations, quoteRefunds, quotePriceAdjustments,
  quoteCancellationAuthorizations, operationalServices, dispatchAssignments, assignmentReservations,
   crewAssignmentReservations, serviceTimelineEvents, quoteStatusHistory, users, quoteActivityLog,
   quoteAdditionalChargeReceipts, quoteAdditionalCharges } from "@shared/schema";
import { canonical } from "@shared/finalOffer";
import { COMMERCIAL_POLICY, LOST_REASONS, CANCELLATION_REASONS, decimalMoney, refundCalculation } from "@shared/quoteFinance";
import { moneyMinor, hasReviewedFullPayment } from "@shared/quoteLifecycle";
import { getPlatformAdminAccess } from "../authMiddleware";
import { applyCommercialStage, commercialEvidence, setAuditActor, QuoteLifecycleError } from "./quoteLifecycle";
import { adjustmentStorageReady, requireAdjustmentStorage, paymentSetupFailure } from "./quotePaymentReadiness";
import { sentSectionFailure } from "../quoteFeatureReadFailure";

function fail(message: string, status = 409): never { throw new QuoteLifecycleError(message, status); }
const required = z.string().trim().min(1).max(2000);
const id = z.string().min(1);
const key = z.string().min(8).max(150);
const amount = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/);
const verification = z.object({ reason: required, historicalTermsEvidence: required.optional() }).strict();
export const financeInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("mark_paid"), key, offerRevisionId: id, receiptId: id.optional(),
    evidenceReference: z.string().trim().max(2000).optional(),
    effectiveAt: z.string().datetime({ offset: true }).transform(value => new Date(value)).optional() }).strict(),
  z.object({ action: z.literal("receipt"), key, offerRevisionId: id, amount, currency: z.string().regex(/^[A-Z]{3}$/),
    source: z.enum(["bank_transfer", "external_other", "toku_declaration"]).default("bank_transfer"),
    reference: required, evidenceReference: required, effectiveAt: z.union([z.date(), z.string().datetime({ offset: true }).transform(value => new Date(value))]), transactionFee: amount,
     feeEvidence: z.string().trim().max(2000).default(""), verification: verification.optional() }).strict(),
   z.object({ action: z.enum(["verify", "reconcile"]), receiptId: id, reason: required, evidenceReference: required,
     settlement: z.object({ historicalTermsEvidence: required.optional() }).strict().optional() }).strict(),
  z.object({ action: z.literal("confirm_booking"), offerRevisionId: id, reason: required }).strict(),
  z.object({ action: z.literal("followup"), key, offerRevisionId: id, channel: z.enum(["email", "phone", "sms", "whatsapp"]),
    outcome: z.enum(["no_response", "contacted", "declined", "postponed"]), evidenceReference: required }).strict(),
  z.object({ action: z.literal("lost"), reasonCode: z.enum(LOST_REASONS), notes: required, evidenceReference: required }).strict(),
  z.object({ action: z.literal("cancel"), reasonCode: z.enum(CANCELLATION_REASONS), reason: required,
    initiator: z.enum(["customer", "admin", "provider"]), evidenceReference: required }).strict(),
  z.object({ action: z.literal("approve_cancel"), cancellationId: id, reason: required }).strict(),
  z.object({ action: z.literal("refund"), cancellationId: id, key, amount }).strict(),
  z.object({ action: z.literal("refund_status"), refundId: id, status: z.enum(["processing", "succeeded", "failed"]),
    reference: required, evidenceReference: required, reason: required }).strict(),
]).superRefine((input, ctx) => {
  if (input.action === "receipt" && moneyMinor(input.transactionFee)! > 0n && !input.feeEvidence)
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["feeEvidence"], message: "Positive transaction fees require evidence" });
});
export async function requireFinanceAuthority(actorId: string, kind: "verify" | "supervisor" | "approve", tx?: any) {
  const { resolvePlatformContext } = await import("../platformAccessPolicy");
  const { access: a } = await resolvePlatformContext(actorId, undefined, tx);
  const superAdmin = a.activePlatformRole === "super_admin" && a.effectivePermissions.includes("*");
  const permission = kind === "verify" ? "capability:quotes:finance" : "capability:quotes:supervise";
  if (!superAdmin && (kind === "approve" || !a.effectivePermissions.includes(permission)))
    fail(kind === "approve" ? "Every refund requires active super-admin approval" : "Separate finance or sales-supervisor authority is required", 403);
}
async function event(tx: any, quoteId: string, type: string, actorId: string | null, reason: string, entityId?: string, evidenceReference?: string, data: any = {}) {
  await tx.insert(quoteFinanceEvents).values({ quoteId, type, actorId, reason, entityId, evidenceReference, data });
  if (type.startsWith("refund.")) await tx.insert(quoteActivityLog).values({ quoteId, actorId,
    actorType: actorId ? "admin" : "automation", actionType: type, description: type, metadata: { entityId } });
}
export async function financeQuoteLock(tx: any, quoteId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + quoteId}, 0))`);
  const q = await tx.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
  if (!q) fail("Quote not found", 404);
  return q;
}
export async function paymentWindow(tx: any, quoteId: string, offerId: string) {
  return tx.query.quoteOfferPaymentWindows.findFirst({ where: and(eq(quoteOfferPaymentWindows.quoteId, quoteId),
    eq(quoteOfferPaymentWindows.offerRevisionId, offerId)) });
}
/** Call under the shared quote lock before any new financial approval/intent.
 * No supplemental-funds resolution policy is approved; every recorded receipt
 * remains an obligation requiring individual review, including late evidence. */
export async function hasAdditionalFundsForReview(tx: any, quoteId: string) {
  return !!await tx.query.quoteAdditionalChargeReceipts.findFirst({ where: eq(quoteAdditionalChargeReceipts.quoteId, quoteId) });
}
async function assertAdditionalFundsReviewed(tx: any, quoteId: string) {
  if (await hasAdditionalFundsForReview(tx, quoteId))
    fail("Additional-charge obligations require individual finance review before cancellation approval or refund authorization; the original-offer policy cannot dispose of those funds");
}
export async function receiptTotals(tx: any, q: any, offer: any) {
  const receipts = await tx.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, q.id));
  const sum = (rows: any[]) => rows.reduce((n, r) => n + (moneyMinor(r.amount) || 0n), 0n);
  const valid = receipts.filter((r: any) => r.offerRevisionId === offer?.id && r.currency === offer?.currency && r.status === "verified");
  const verified = sum(valid);
  const total = moneyMinor(offer?.amount) || 0n;
  return { receipts, valid, verified, received: sum(receipts.filter((r: any) => r.currency === offer?.currency && r.offerRevisionId === offer?.id)),
    balance: total > verified ? total - verified : 0n, total,
    unresolved: receipts.some((r: any) => r.status !== "verified" && r.status !== "duplicate_replay"),
    hasFunds: receipts.length > 0 };
}
export async function quoteLedgerEvidence(tx: any, q: any, offer: any) {
  const totals = await receiptTotals(tx, q, offer);
  const acknowledged = offer ? await tx.query.quoteCustomerDecisions.findFirst({ where: and(
    eq(quoteCustomerDecisions.quoteId, q.id), eq(quoteCustomerDecisions.offerRevisionId, offer.id),
    eq(quoteCustomerDecisions.decision, "accepted"),
    q.userId ? eq(quoteCustomerDecisions.actorId, q.userId) : sql`false`) }) : null;
  const reversal = await tx.query.quoteFinanceEvents.findFirst({ where: and(eq(quoteFinanceEvents.quoteId, q.id),
    sql`${quoteFinanceEvents.type} in ('toku.refunded','toku.chargeback','toku.chargeback_reversed')`) });
  const manualAcceptance = offer && await tx.query.quoteFinanceEvents.findFirst({ where: and(
    eq(quoteFinanceEvents.quoteId, q.id), eq(quoteFinanceEvents.entityId, offer.id),
    eq(quoteFinanceEvents.type, "payment.commercial_acceptance")) });
  const exactExternal = totals.valid.length > 0 && totals.valid.every(externalReceipt);
  const acceptanceFromPayment = !!manualAcceptance && exactExternal;
  return { fullyPaid: !reversal && hasReviewedFullPayment(offer, totals.receipts, !!acknowledged || acceptanceFromPayment),
    acceptanceFromPayment, acknowledged: !!acknowledged, hasReversal: !!reversal, totals };
}
export type ConfirmationOrigin = "manual_command" | "provider_evidence" | "ledger_recovery";
const providerReceipt = (r: any) => r.source === "toku_provider" && /^toku:/.test(r.key || "");
const externalReceipt = (r: any) => ["bank_transfer", "external_other"].includes(r.source) &&
  !/^toku[:_]/i.test(r.key || "") && !/^toku[:_]/i.test(r.reference || "");

export const administrativeUnsent = (q: any) => q.commercialStage !== "sent" &&
  administrativelyAdvanced(q) && q.finalReview?.administrativeProgression?.kind === "advanced_without_sending";

export async function settlementContractReady(tx: any) {
  const result = await tx.execute(sql`select to_regprocedure('quote_historical_payment_terms(quotes,quote_offer_revisions)') is not null
    and position('quote_historical_payment_terms' in coalesce(pg_get_functiondef(to_regprocedure('guard_quote_receipt()')), '')) > 0
    and position('payment.commercial_acceptance' in coalesce(pg_get_functiondef(to_regprocedure('quote_has_full_payment(quotes)')), '')) > 0
    and exists(select 1 from pg_trigger where tgrelid=to_regclass('quote_payment_receipts') and tgname='quote_receipt_guard'
      and tgfoid=to_regprocedure('guard_quote_receipt()') and tgtype=31
      and tgenabled='O' and not tgisinternal) as ready`);
  return result.rows[0]?.ready === true;
}

async function historicalTerms(tx: any, q: any, o: any) {
  if (!administrativeUnsent(q) || !explicitInstant(o?.snapshot?.agreedServiceStart) || !await settlementContractReady(tx)) return false;
  const result = await tx.execute(sql`select quote_historical_payment_terms(q,o) as eligible
    from quotes q cross join quote_offer_revisions o where q.id=${q.id} and o.id=${o.id}`);
  return result.rows[0]?.eligible === true;
}
/** Why the shared booking transition cannot run now, or null when every existing
 * guard holds. Pure read: reminders, refreshes and provider initiation never call the writer. */
export async function confirmationBlocker(tx: any, q: any, allowHistoricalDates = historicalCatchup.enabled): Promise<string | null> {
  if (administrativeWorkStage(q.commercialStage || "submitted_new", q) === "lost")
    return "Administrative loss requires review before confirming a booking";
  if (!["sent", "confirmed"].includes(q.commercialStage)) return "Only a sent offer can be confirmed";
  if (!await adjustmentStorageReady(tx)) return "No se puede verificar el historial de ajustes; solicita a soporte completar la configuración antes de confirmar la reserva.";
  const e = await commercialEvidence(tx, q);
  if (!e.currentSend) return "Current-version delivery evidence is required";
  if (!e.fullyPaid || await hasAdditionalFundsForReview(tx, q.id)) return "Verified payment must cover 100% of the final total without unresolved funds, with commercial acceptance";
  const window = await paymentWindow(tx, q.id, e.offer!.id);
  const cancellation = await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, q.id) });
  if (!window || cancellation) return "Payment window or cancellation state blocks confirmation";
  if (!allowHistoricalDates && q.commercialStage === "sent" && new Date() >= window.expiresAt) return "The offer expired; late payment requires finance reconciliation";
  return null;
}
/** The single, idempotent booking transition. Manual verification never calls it;
 * only the explicit command, authenticated provider ingestion or acknowledgment
 * recovery over provider-verified funds do, all through this contract. */
export async function confirmQuoteFromLedger(tx: any, q: any, actorId: string, origin: ConfirmationOrigin = "provider_evidence") {
  // Catch-up is an explicit staff workflow, not permission for an automatic
  // provider callback to book late money against an expired payment window.
  if (await confirmationBlocker(tx, q, origin === "manual_command" && historicalCatchup.enabled)) return;
  const e = await commercialEvidence(tx, q);
  if (origin !== "manual_command" && !(await quoteLedgerEvidence(tx, q, e.offer)).acknowledged) return;
  if (origin === "ledger_recovery") {
    const t = await receiptTotals(tx, q, e.offer);
    if (!t.valid.length || !t.valid.every(providerReceipt)) return;
  }
  const alreadyConfirmed = q.commercialStage === "confirmed";
  const updated = alreadyConfirmed ? q : await applyCommercialStage(tx, q, "confirmed", actorId,
    e.acceptanceFromPayment ? "verified_full_external_payment" : "verified_full_payment_and_acknowledgment");
  if (!alreadyConfirmed) await tx.update(quotes).set({ status: "confirmed",
    ...(!updated.commercialConfirmedAt ? { commercialConfirmedAt: new Date(), ownerAtConfirmationId: q.followUpOwnerId } : {}) }).where(eq(quotes.id, q.id));
  const { ensureAcceptedServiceTx } = await import("./serviceOperations");
  const service = await ensureAcceptedServiceTx(tx, { ...updated, commercialStage: "confirmed" }, actorId);
  const { serviceConfirmations } = await import("@shared/schema");
  const previous = await tx.query.serviceConfirmations.findFirst({ where: eq(serviceConfirmations.serviceId, service.id) });
  if (!previous) {
    const { promotePaidReservations } = await import("./paidServiceReservations");
    const reservation = await promotePaidReservations(tx, q, service, e.offer);
    await tx.insert(serviceTimelineEvents).values({ serviceId: service.id, type: "service.paid_handoff", actorId,
      note: reservation.status, metadata: { ...reservation, offerRevisionId: e.offer!.id } });
    await (await import("./paidServiceConfirmation")).queueServiceConfirmation(tx, q, service, e.offer!, reservation);
  }
  if (!alreadyConfirmed) await event(tx, q.id, "payment.confirmed", actorId, "full_verified_payment", service.id, undefined, {
    // Commercial responsibility is not the payment verifier/automated actor.
    // These snapshots are new event-time evidence, never a historical backfill.
    evidenceVersion: "verified-booking-v1", bookingSalespersonId: q.commercialConfirmedAt
      ? q.ownerAtConfirmationId ?? null : q.followUpOwnerId ?? null,
    offerRevisionId: e.offer!.id, amount: e.offer!.amount, currency: e.offer!.currency,
  });
  return service;
}
async function current(tx: any, q: any) {
  return tx.query.quoteOfferRevisions.findFirst({ where: and(eq(quoteOfferRevisions.quoteId, q.id), eq(quoteOfferRevisions.version, q.priceProposalVersion)) });
}
/** Both manual entry points run this contract inside the shared quote lock.
 * It never verifies money, supplies acceptance, or sends a second confirmation. */
export async function confirmBookingTx(tx: any, q: any, actorId: string, offerRevisionId: string | undefined, reason: string) {
  await requireFinanceAuthority(actorId, "verify", tx);
  if (!reason?.trim() || reason.trim().length > 2000) fail("A confirmation reason is required", 400);
  const offer = await current(tx, q);
  if (!offer || offerRevisionId !== offer.id) fail("The offer changed; refresh before confirming this booking");
  const blocker = await confirmationBlocker(tx, q);
  if (blocker) fail(blocker);
  const was = q.commercialStage === "confirmed";
  const service = await confirmQuoteFromLedger(tx, q, actorId, "manual_command");
  if (!service) fail("Booking service linkage could not be verified");
  const saved = await tx.query.quotes.findFirst({ where: eq(quotes.id, q.id) });
  if (!was) await event(tx, q.id, "booking.confirmation_commanded", actorId, reason.trim());
  return { confirmed: saved?.commercialStage === "confirmed", alreadyConfirmed: was,
    service: { id: service.id, serviceNumber: service.serviceNumber }, quote: saved };
}
async function eligibleReceipt(tx: any, q: any, r: any, now: Date) {
  const o = await current(tx, q);
  const w = o ? await paymentWindow(tx, q.id, o.id) : null;
  const state = o ? await tx.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }) : null;
  if (!o || o.id !== r.offerRevisionId || state?.supersededAt) return "superseded_revision";
  const historical = await historicalTerms(tx, q, o);
  if (q.commercialStage !== "sent" && !historical) return "closed_opportunity";
  if (await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, q.id) })) return "cancellation_pending";
  if (!historical && (!w || !state?.acceptedAt)) return "missing_send_or_timing";
  if (r.currency !== o.currency) return "wrong_currency";
  if (!historical && (r.effectiveAt < w.sentAt || r.effectiveAt >= w.expiresAt || now >= w.expiresAt)) return "late_payment";
  if (r.effectiveAt > now) return "future_effective_time";
  const totals = await receiptTotals(tx, q, o);
  const other = totals.receipts.filter((x: any) => x.id !== r.id && x.currency === o.currency && x.offerRevisionId === o.id && x.status === "verified");
  const paid = other.reduce((n: bigint, x: any) => n + moneyMinor(x.amount)!, 0n) + moneyMinor(r.amount)!;
  if (paid > moneyMinor(o.amount)!) return "overpayment";
  if (paid < moneyMinor(o.amount)!) return "partial_payment";
  return null;
}

async function verifyExternalReceipt(tx: any, q: any, r: any, actorId: string, now: Date, opts: {
  reason: string; evidenceReference: string; reconcile: boolean;
  guided: boolean; historicalTermsEvidence?: string;
}) {
  if (!externalReceipt(r)) fail("Toku settlement requires authenticated provider evidence; human override is disabled");
  if (r.status === "verified") return r;
  const offer = await current(tx, q);
  const historical = await historicalTerms(tx, q, offer);
  if (administrativeUnsent(q) && (!historical || !opts.historicalTermsEvidence))
    fail("Documenta el acuerdo histórico exacto de la revisión vigente antes de verificar el pago.");
  const exception = await eligibleReceipt(tx, q, r, now);
  const duplicate = await tx.select({ id: quotePaymentReceipts.id }).from(quotePaymentReceipts)
    .where(and(eq(quotePaymentReceipts.quoteId, q.id), eq(quotePaymentReceipts.reference, r.reference)));
  const blocked = duplicate.length > 1 ? "duplicate_reference" : exception;
  if (blocked && !(opts.reconcile && blocked === "partial_payment")) {
    if (r.status === "reconciliation" && r.exception === blocked) return r;
    const [held] = await tx.update(quotePaymentReceipts).set({ status: "reconciliation", exception: blocked }).where(eq(quotePaymentReceipts.id, r.id)).returning();
    await event(tx, q.id, "receipt.reconciliation_required", actorId, blocked, r.id, opts.evidenceReference);
    return held;
  }
  if (r.status === "reconciliation" && !opts.reconcile && !opts.guided) fail("Finance must explicitly reconcile this receipt");
  // The trigger checks historical terms evidence in the same transaction.
  await event(tx, q.id, "receipt.verified", actorId, opts.reason, r.id, opts.evidenceReference, {
    offerRevisionId: r.offerRevisionId, amount: r.amount, currency: r.currency,
    ...(historical ? { historicalTermsEvidence: opts.historicalTermsEvidence,
      progressionRecordedAt: q.finalReview.administrativeProgression.recordedAt } : {}),
  });
  const [verified] = await tx.update(quotePaymentReceipts).set({ status: "verified", exception: null, verifiedAt: now, verifiedBy: actorId }).where(eq(quotePaymentReceipts.id, r.id)).returning();
  await tx.insert(quoteActivityLog).values({ quoteId: q.id, actorId, actorType: "admin",
    actionType: historical ? "payment.historical_verified" : "payment.external_verified",
    description: "Verified an external payment receipt",
    metadata: { receiptId: r.id, offerRevisionId: r.offerRevisionId, amount: r.amount, currency: r.currency } });
  if (!historical && opts.guided && await settlementContractReady(tx)) {
    const commercial = await commercialEvidence(tx, q);
    const totals = await receiptTotals(tx, q, offer);
    if (commercial.currentSend && !commercial.acceptanceFromPayment &&
        totals.valid.every(externalReceipt) && hasReviewedFullPayment(offer, totals.receipts, true)) {
      await event(tx, q.id, "payment.commercial_acceptance", actorId, "verified_full_external_payment", offer.id,
        opts.evidenceReference, { receiptId: r.id, amount: offer.amount, currency: offer.currency });
    }
  }
  return verified;
}

/** Explicit human attestation, not fabricated bank/provider evidence. Supporting
 * documents are optional; actor, exact revision, timestamp and ledger remain audited. */
async function markPaidTx(tx: any, q: any, actorId: string,
  input: Extract<z.infer<typeof financeInput>, { action: "mark_paid" }>, now: Date) {
  const signature = createHash("sha256").update(canonical(input)).digest("hex");
  const prior = await tx.query.quoteFinanceEvents.findFirst({ where: and(
    eq(quoteFinanceEvents.quoteId, q.id), eq(quoteFinanceEvents.type, "payment.manual_attestation"),
    eq(quoteFinanceEvents.entityId, input.key)) });
  if (prior) {
    const saved = prior.data as any;
    if (prior.actorId !== actorId || saved.requestFingerprint !== signature) fail("Payment key reused with a different confirmation");
    return tx.query.quotePaymentReceipts.findFirst({ where: eq(quotePaymentReceipts.id, saved.receiptId) });
  }
  const offer = await current(tx, q);
  if (!offer || offer.id !== input.offerRevisionId) fail("La cotización cambió. Actualiza antes de confirmar el pago.");
  if (!await settlementContractReady(tx)) paymentSetupFailure("settlement");
  if (q.commercialStage !== "sent" && !administrativeUnsent(q)) fail("Confirma el pago desde Enviada al cliente.");
  const totals = await receiptTotals(tx, q, offer);
  let receipt = input.receiptId ? totals.receipts.find((r: any) => r.id === input.receiptId) : null;
  if (input.receiptId && (!receipt || receipt.offerRevisionId !== offer.id || !externalReceipt(receipt)))
    fail("El comprobante no corresponde a esta revisión o requiere confirmación del proveedor.");
  if (receipt?.status === "verified") return receipt;
  if (!receipt && totals.receipts.length) {
    const paid = totals.valid.find((r: any) => r.offerRevisionId === offer.id && r.amount === offer.amount);
    if (paid && hasReviewedFullPayment(offer, totals.receipts, true)) return paid;
    fail("Ya hay pagos registrados. Verifica el comprobante existente o revisa Ofertas y pagos; no registres el importe otra vez.");
  }
  const attestation = `admin-attestation:${q.id}:${input.key}`;
  const supportingEvidence = input.evidenceReference || attestation;
  if (!receipt) {
    const effectiveAt = input.effectiveAt || now;
    const values = { quoteId: q.id, key: input.key, offerRevisionId: offer.id,
      source: "external_other", amount: offer.amount, currency: offer.currency,
      reference: `manual-payment:${q.id}:${offer.id}`, evidenceReference: supportingEvidence,
      effectiveAt, transactionFee: "0", feeEvidence: "", actorId, fingerprint: signature };
    const exception = await eligibleReceipt(tx, q, { ...values, id: "" }, now);
    [receipt] = await tx.insert(quotePaymentReceipts).values({
      ...values, status: exception ? "reconciliation" : "awaiting_validation", exception,
    }).returning();
    await event(tx, q.id, "receipt.recorded", actorId, "manual_payment_attestation", receipt.id, supportingEvidence);
  }
  await event(tx, q.id, "payment.manual_attestation", actorId,
    "Administrator explicitly confirmed receipt of payment for this exact quote revision",
    input.key, attestation, { requestFingerprint: signature, receiptId: receipt.id,
      offerRevisionId: offer.id, amount: offer.amount, currency: offer.currency,
      agreedServiceStart: (offer.snapshot as any)?.agreedServiceStart || null,
      supportingEvidenceProvided: !!input.evidenceReference });
  return verifyExternalReceipt(tx, q, receipt, actorId, now, {
    reason: "Explicit administrator payment confirmation", evidenceReference: supportingEvidence,
    reconcile: false, guided: true,
    ...(administrativeUnsent(q) ? { historicalTermsEvidence: attestation } : {}),
  });
}
async function cleanupOperations(tx: any, q: any, actorId: string) {
  const services = await tx.select().from(operationalServices).where(eq(operationalServices.quoteId, q.id));
  if (services.some((s: any) => s.startedAt || s.finishedAt || s.completedAt || ["in_progress", "finished", "completed", "post_service", "service_performed", "closed"].includes(s.stage))) fail("Started or finished services require an approved claims exception");
  const assignments = await tx.select().from(dispatchAssignments).where(eq(dispatchAssignments.quoteId, q.id));
  for (const a of assignments) {
    await tx.update(assignmentReservations).set({ status: "released", releasedAt: new Date() }).where(and(eq(assignmentReservations.assignmentId, a.id), sql`${assignmentReservations.status} in ('tentative','confirmed')`));
    await tx.update(crewAssignmentReservations).set({ status: "released", releasedAt: new Date() }).where(and(eq(crewAssignmentReservations.assignmentId, a.id), sql`${crewAssignmentReservations.status} in ('tentative','confirmed')`));
    await tx.update(dispatchAssignments).set({ status: "cancelled", updatedAt: new Date() }).where(and(eq(dispatchAssignments.id, a.id), sql`${dispatchAssignments.status} in ('accepted','proposed')`));
  }
  for (const s of services) {
    await tx.update(operationalServices).set({ stage: "cancelled", cancelledAt: new Date(), cancellationReason: "commercial_cancellation", updatedAt: new Date() }).where(eq(operationalServices.id, s.id));
    await tx.insert(serviceTimelineEvents).values({ serviceId: s.id, type: "service.commercial_cancellation", actorId, note: "Financial obligations preserved in quote ledger" });
  }
}
export async function closeLost(tx: any, q: any, actorId: string | null, reasonCode: string, notes: string, evidenceReference?: string) {
  const e = await commercialEvidence(tx, q);
    if (e.hasFundsOrUncertainty || q.commercialConfirmedAt || e.service)
      throw new QuoteLifecycleError("Paid, linked-service or uncertain funds cannot be Lost", 409, { code: "LOSS_EXISTING_OBLIGATIONS" });
   if (e.hasOutcomeEvidence)
     throw new QuoteLifecycleError("Existing completion or cancellation evidence requires Finance / Operations reconciliation", 409, { code: "LOSS_EXISTING_OUTCOME" });
  const previousState = (await import("@shared/quoteLifecycle")).classifyHistoricalQuote(q, e).stage;
  if (!["draft", "submitted_new", "under_review", "sent"].includes(previousState))
     throw new QuoteLifecycleError("Only open opportunities can be marked Lost", 409, { code: "LOSS_NOT_ELIGIBLE" });
  if (previousState === "draft") {
    const { startedQuoteLossGuardReady } = await import("../startedQuoteLossGuard");
    if (!actorId || !await startedQuoteLossGuardReady(tx))
      throw new QuoteLifecycleError("Started loss closure setup is incomplete. No changes were saved.", 503, { code: "LOSS_SETUP_REQUIRED" });
  }
  if (reasonCode === "expired_offer_closed") {
    const w = e.offer ? await paymentWindow(tx, q.id, e.offer.id) : null;
    const attempts = w ? await tx.select().from(quoteFollowupAttempts).where(and(eq(quoteFollowupAttempts.offerRevisionId, w.offerRevisionId), sql`${quoteFollowupAttempts.createdAt} >= ${w.expiresAt}`)) : [];
    if (!w || Date.now() < w.expiresAt.getTime() + 24 * 3600_000 || attempts.length < 2) fail("Expiry plus 24 hours and two evidenced follow-ups are required");
  }
  if (reasonCode === "no_response_after_followup") {
    const attempts = await tx.select().from(quoteFollowupAttempts).where(eq(quoteFollowupAttempts.quoteId, q.id));
    if (!attempts.some((a: any) => a.offerRevisionId === e.offer?.id)) fail("No-response closure requires recorded follow-up evidence for this revision");
  }
  const { supersedeFinalOffers } = await import("./finalOffers");
  await supersedeFinalOffers(tx, q);
  // No new provider cancellation or resource-release policy is implied by loss.
  // Existing unaccepted sourcing can be retired; accepted terms stay explicit.
  const { retireUnacceptedSourcingForLoss } = await import("./quoteSourcing");
  try { await retireUnacceptedSourcingForLoss(tx, q, actorId); }
  catch (error) {
    const { SourcingError } = await import("./quoteSourcing");
    if (error instanceof SourcingError) throw new QuoteLifecycleError(error.message, error.status, {
      code: "LOSS_SOURCING_RECONCILIATION_REQUIRED", workspace: "details",
    });
    throw error;
  }
  await tx.execute(sql`select set_config('app.quote_loss_command', ${reasonCode}, true)`);
  // Unresolved Nueva is only a workflow classification, not proof of no
  // obligations. Initialize it only after all authoritative checks above.
  if (previousState !== "draft" && (!q.commercialStage || !["submitted_new", "under_review", "sent"].includes(q.commercialStage))) {
    await tx.execute(sql`select set_config('app.quote_initialize_unresolved', ${q.id}, true)`);
    const original = q;
    [q] = await tx.update(quotes).set({ commercialStage: "submitted_new" }).where(eq(quotes.id, q.id)).returning();
    await tx.insert(quoteActivityLog).values({ quoteId: q.id, actorId, actorType: actorId ? "admin" : "automation",
      actionType: "commercial.classification_initialized", description: "Unresolved workflow initialized for deliberate loss",
      descriptionEs: "Flujo sin resolver inicializado para cierre deliberado por pérdida",
      metadata: { originalCommercialStage: original.commercialStage, originalWorkflowStatus: original.workflowStatus,
        classification: "submitted_new", initializedVersion: q.commercialVersion, reason: "unresolved_workflow_classification" } });
  }
  const updated = await applyCommercialStage(tx, q, "lost", actorId, reasonCode, previousState === "draft");
  const metadata = { notes, explanation: notes, previousState, offerRevisionId: e.offer?.id || null,
    offerVersion: e.offer?.version || null, reasonCode };
  await event(tx, q.id, "quote.lost", actorId, reasonCode, e.offer?.id, evidenceReference, metadata);
  await tx.insert(quoteActivityLog).values({ quoteId: q.id, actorId, actorType: actorId ? "admin" : "automation",
    actionType: "commercial.lost", description: "Opportunity deliberately closed as lost",
    descriptionEs: "Oportunidad cerrada como perdida", metadata });
  return updated;
}
export async function financeCommand(quoteId: string, input: unknown, actorId: string) {
  const b = financeInput.parse(input);
  const { additionalChargeAuthority } = await import("./quoteAdditionalCharges");
  if (!await additionalChargeAuthority(actorId)) fail("Active quote management authority required", 403);
  const verifies = ["mark_paid", "verify", "reconcile", "confirm_booking"].includes(b.action) || (b.action === "receipt" && !!b.verification);
  if (verifies) await requireFinanceAuthority(actorId, "verify");
  if (["lost", "cancel"].includes(b.action)) await requireFinanceAuthority(actorId, "supervisor");
  if (["approve_cancel", "refund", "refund_status"].includes(b.action)) await requireFinanceAuthority(actorId, "approve");
  return db.transaction(async tx => {
    const q = await financeQuoteLock(tx, quoteId);
    // Waiting for an outcome/payment lock is not a permission lease.
    if (!await additionalChargeAuthority(actorId, tx)) fail("Active quote management authority required", 403);
    if (verifies) await requireFinanceAuthority(actorId, "verify", tx);
    if (["lost", "cancel"].includes(b.action)) await requireFinanceAuthority(actorId, "supervisor", tx);
    if (["approve_cancel", "refund", "refund_status"].includes(b.action)) await requireFinanceAuthority(actorId, "approve", tx);
    if (b.action !== "followup") await requireAdjustmentStorage(tx);
    const now = new Date();
    await setAuditActor(tx, actorId, b.action);
    if (b.action === "mark_paid") return markPaidTx(tx, q, actorId, b, now);
    if (b.action === "receipt") {
      if (moneyMinor(b.amount)! <= 0n || moneyMinor(b.transactionFee)! > moneyMinor(b.amount)!) fail("Invalid receipt amount or fee", 400);
      const o = await tx.query.quoteOfferRevisions.findFirst({ where: and(eq(quoteOfferRevisions.id, b.offerRevisionId), eq(quoteOfferRevisions.quoteId, q.id)) });
      if (!o) fail("Receipt offer must belong to this quote");
      const fingerprint = createHash("sha256").update(canonical(b)).digest("hex");
      const previous = await tx.query.quotePaymentReceipts.findFirst({ where: and(eq(quotePaymentReceipts.quoteId, q.id), eq(quotePaymentReceipts.key, b.key)) });
      if (previous) {
        if (previous.fingerprint !== fingerprint) fail("Receipt key reused with a different payload");
        return previous;
      }
      if (administrativeUnsent(q) && !await historicalTerms(tx, q, o))
        fail("Se requieren términos históricos exactos y una revisión preparada vigente.");
      if (b.verification) {
        if (!await settlementContractReady(tx)) paymentSetupFailure("settlement");
        if (q.commercialStage !== "sent" && !administrativeUnsent(q)) fail("Solo se admite una oferta enviada o un avance histórico autorizado.");
        if (!externalReceipt(b)) fail("Provider-managed payments require authenticated evidence");
      }
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"payment-reference:" + b.reference}, 0))`);
      if (await tx.query.quoteAdditionalChargeReceipts.findFirst({ where: eq(quoteAdditionalChargeReceipts.reference, b.reference) }))
        fail("Reference already belongs to an additional-charge receipt");
      const duplicate = await tx.query.quotePaymentReceipts.findFirst({ where: and(eq(quotePaymentReceipts.quoteId, q.id), eq(quotePaymentReceipts.reference, b.reference)) });
      const exception = b.source === "toku_declaration" || /^toku[:_]/i.test(b.reference)
        ? "provider_evidence_required" : duplicate ? "duplicate_reference" : await eligibleReceipt(tx, q, { ...b, id: "" }, now);
      const { action, verification, ...values } = b;
      const [r] = await tx.insert(quotePaymentReceipts).values({ ...values, quoteId, fingerprint, actorId,
        status: exception ? "reconciliation" : "awaiting_validation", exception }).returning();
      await event(tx, quoteId, "receipt.recorded", actorId, exception || "awaiting_validation", r.id, b.evidenceReference);
      if (verification) return verifyExternalReceipt(tx, q, r, actorId, now, {
        ...verification, evidenceReference: b.evidenceReference, guided: true, reconcile: false,
      });
      return r;
    }
    if (b.action === "verify" || b.action === "reconcile") {
      const r = await tx.query.quotePaymentReceipts.findFirst({ where: and(eq(quotePaymentReceipts.id, b.receiptId), eq(quotePaymentReceipts.quoteId, quoteId)) });
      if (!r) fail("Receipt not found", 404);
      if (b.settlement && !await settlementContractReady(tx))
        paymentSetupFailure("settlement");
      return verifyExternalReceipt(tx, q, r, actorId, now, { reason: b.reason, evidenceReference: b.evidenceReference,
        guided: !!b.settlement, reconcile: b.action === "reconcile", ...b.settlement });
    }
    if (b.action === "confirm_booking") {
      const { quote: _quote, ...result } = await confirmBookingTx(tx, q, actorId, b.offerRevisionId, b.reason);
      return result;
    }
    if (b.action === "followup") {
      const o = await current(tx, q);
      if (!o || b.offerRevisionId !== o.id || q.commercialStage !== "sent") fail("Follow-up must refer to the current Sent revision");
      const old = await tx.query.quoteFollowupAttempts.findFirst({ where: and(eq(quoteFollowupAttempts.quoteId, quoteId), eq(quoteFollowupAttempts.key, b.key)) });
      if (old) {
        if (old.offerRevisionId !== b.offerRevisionId || old.evidenceReference !== b.evidenceReference || old.outcome !== b.outcome || old.channel !== b.channel) fail("Follow-up key reused");
        return old;
      }
      const repeated = await tx.query.quoteFollowupAttempts.findFirst({ where: and(eq(quoteFollowupAttempts.offerRevisionId, o.id), eq(quoteFollowupAttempts.evidenceReference, b.evidenceReference)) });
      if (repeated) fail("Each follow-up needs distinct actual contact evidence");
      const { action, ...values } = b;
      const [row] = await tx.insert(quoteFollowupAttempts).values({ ...values, quoteId, actorId }).returning();
      await event(tx, quoteId, "followup.recorded", actorId, b.outcome, row.id, b.evidenceReference);
      return row;
    }
    if (b.action === "lost") { await closeLost(tx, q, actorId, b.reasonCode, b.notes, b.evidenceReference); return { status: "lost" }; }
    if (b.action === "cancel") {
      const settledAdjustment = await tx.query.quotePriceAdjustments.findFirst({ where: and(eq(quotePriceAdjustments.quoteId, quoteId),
        eq(quotePriceAdjustments.status, "settled"), sql`${quotePriceAdjustments.kind} <> 'none'`) });
      if (await tx.query.quotePriceAdjustments.findFirst({ where: and(eq(quotePriceAdjustments.quoteId, quoteId),
        sql`${quotePriceAdjustments.status} in ('draft','proposed','awaiting_settlement')`) }))
        fail("Resolve or decline the pending price adjustment before paid cancellation");
      const existing = await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, quoteId) });
      if (existing) return existing;
      await assertAdditionalFundsReviewed(tx, quoteId);
       if (q.commercialStage !== "confirmed" || !q.commercialConfirmedAt) fail("Cancellation requires a previously confirmed service; unpaid withdrawals use structured Lost and unresolved funds require Finance review");
      const o = await current(tx, q), e = await commercialEvidence(tx, q);
       if (!e.service) fail("Confirmed service link is missing; individual review required");
      const totals = await receiptTotals(tx, q, o);
      const w = o ? await paymentWindow(tx, quoteId, o.id) : null;
      let calculation: any = { eligible: "0.00", paid: "0.00", fee: "0.00", taxes: "0.00", alreadyReturned: "0.00", nonRefundable: "0.00", band: "unpaid", currency: o?.currency || q.priceProposalCurrency };
      const financial = totals.hasFunds || e.hasFundsOrUncertainty || !!q.commercialConfirmedAt;
      if (financial) {
        if (!w || !o?.snapshot) fail("Legacy funds require policy-pinned individual finance review");
        if (now >= w.serviceStart) fail("Service start has passed; use an approved claims exception");
        const fees = totals.valid.reduce((n: bigint, r: any) => n + moneyMinor(r.transactionFee)!, 0n);
        const reversal = await tx.query.quoteFinanceEvents.findFirst({ where: and(eq(quoteFinanceEvents.quoteId, q.id),
          sql`${quoteFinanceEvents.type} in ('toku.refunded','toku.chargeback','toku.chargeback_reversed')`) });
         if (settledAdjustment || b.initiator !== "customer" || (o.snapshot as any)?.paymentPolicy?.version !== COMMERCIAL_POLICY.version ||
             reversal || !q.commercialConfirmedAt || totals.unresolved || totals.verified !== totals.total || !totals.valid.length) {
          calculation = { ...calculation, paid: decimalMoney(totals.verified), received: decimalMoney(totals.received), fee: decimalMoney(fees),
            eligible: null, nonRefundable: null, band: "individual_finance_review", eligibility: "pending_finance_review",
            receiptEvidence: totals.receipts.map((r: any) => ({ id: r.id, status: r.status, currency: r.currency, amount: r.amount, exception: r.exception })),
             explanation: "Funds preserved. Price-adjustment settlement, exceptional receipts and company/provider cancellation entitlement require individual determination; no new cancellation formula is inferred." };
        } else calculation = refundCalculation({ paid: decimalMoney(totals.verified), total: o.amount, fee: decimalMoney(fees), alreadyReturned: "0.00",
          taxes: (o.snapshot as any)?.taxes || "0.00", currency: o.currency, requestedAt: now, fullyPaidAt: q.commercialConfirmedAt, serviceStart: w.serviceStart });
      }
      const services = await tx.select().from(operationalServices).where(eq(operationalServices.quoteId, q.id));
      if (services.some(s => s.startedAt || s.finishedAt || s.completedAt || ["in_progress", "finished", "completed", "post_service", "service_performed", "closed"].includes(s.stage))) fail("Started services require an approved claims process");
      const [row] = await tx.insert(quoteCancellations).values({ quoteId, status: financial ? "pending_approval" : "requested",
        reasonCode: b.reasonCode, reason: b.reason, initiator: b.initiator, requestedBy: actorId, evidenceReference: b.evidenceReference,
        policy: (o?.snapshot as any)?.paymentPolicy || COMMERCIAL_POLICY, calculation,
        refundStatus: calculation.eligibility || (financial ? "pending_super_admin_review" : "no_refund_due"), refundAmount: calculation.eligible || "0.00" }).returning();
      if (!financial) await executeCancellation(tx, q, row, actorId);
      await event(tx, quoteId, "cancellation.requested", actorId, b.reasonCode, row.id, b.evidenceReference);
      return row;
    }
    if (b.action === "approve_cancel") {
      const c = await tx.query.quoteCancellations.findFirst({ where: and(eq(quoteCancellations.id, b.cancellationId), eq(quoteCancellations.quoteId, quoteId)) });
      if (!c) fail("Cancellation not found", 404);
      await assertAdditionalFundsReviewed(tx, quoteId);
      if (c.status === "cancelled") return c;
      // Incoming funds after request must never be omitted from approval.
      const o = await current(tx, q), totals = await receiptTotals(tx, q, o);
      const calculation = c.calculation as any;
       if (calculation.eligibility !== "pending_finance_review" &&
         await tx.query.quoteFinanceEvents.findFirst({ where: and(eq(quoteFinanceEvents.quoteId, quoteId),
           sql`${quoteFinanceEvents.type} in ('toku.refunded','toku.chargeback','toku.chargeback_reversed')`) }))
         fail("Provider reversals changed the financial determination; individual Finance review required");
      if (calculation.eligibility === "pending_finance_review") {
        const evidence = totals.receipts.map((r: any) => ({ id: r.id, status: r.status, currency: r.currency, amount: r.amount, exception: r.exception }));
        if (calculation.receiptEvidence.length !== evidence.length || evidence.some((r: any) =>
          !calculation.receiptEvidence.some((s: any) => ["id", "status", "currency", "amount", "exception"].every(key => s[key] === r[key]))))
          fail("Funds changed; reconcile before approval");
      } else if (totals.unresolved || decimalMoney(totals.verified) !== calculation.paid) fail("Funds changed; reconcile before approval");
      await executeCancellation(tx, q, c, actorId);
      await event(tx, quoteId, "cancellation.approved", actorId, b.reason, c.id);
      return { status: "cancelled" };
    }
    if (b.action === "refund") {
      const c = await tx.query.quoteCancellations.findFirst({ where: and(eq(quoteCancellations.id, b.cancellationId), eq(quoteCancellations.quoteId, quoteId)) });
      if (!c || c.status !== "cancelled" || !c.approvedBy) fail("Approved cancellation is required");
      await assertAdditionalFundsReviewed(tx, quoteId);
      const rows = await tx.select().from(quoteRefunds).where(eq(quoteRefunds.quoteId, quoteId));
      const previous = rows.find(r => r.key === b.key);
      if (previous) {
        if (previous.amount !== decimalMoney(moneyMinor(b.amount)!) || previous.cancellationId !== c.id) fail("Refund key reused");
        return previous;
      }
      const reserved = rows.filter(r => r.status !== "failed").reduce((n, r) => n + moneyMinor(r.amount)!, 0n);
      if (moneyMinor(b.amount)! <= 0n || reserved + moneyMinor(b.amount)! > moneyMinor(c.refundAmount)!) fail("Refund exceeds approved remaining refundable funds");
      const ledger = await receiptTotals(tx, q, await current(tx, q));
      if (await tx.query.quoteFinanceEvents.findFirst({ where: and(eq(quoteFinanceEvents.quoteId, quoteId),
        sql`${quoteFinanceEvents.type} in ('toku.refunded','toku.chargeback','toku.chargeback_reversed')`) }))
        fail("Provider reversals require individual finance review before refunds");
      if (ledger.unresolved || decimalMoney(ledger.verified) !== (c.calculation as any)?.paid)
        fail("Funds changed; reconcile before authorizing a refund");
      if (ledger.valid.some((r: any) => r.key?.startsWith("toku:") || r.reference?.startsWith("toku:")))
        fail("Managed-provider receipts require the provider refund workspace and verified provider outcomes");
      const [r] = await tx.insert(quoteRefunds).values({ quoteId, cancellationId: c.id, key: b.key, amount: b.amount, status: "approved_pending_execution", actorId }).returning();
      await tx.update(quoteCancellations).set({ refundStatus: "approved_pending_execution" }).where(eq(quoteCancellations.id, c.id));
      await event(tx, quoteId, "refund.authorized", actorId, "no_provider_operation_performed", r.id);
      return r;
    }
    if (b.action === "refund_status") {
      const r = await tx.query.quoteRefunds.findFirst({ where: and(eq(quoteRefunds.id, b.refundId), eq(quoteRefunds.quoteId, quoteId)) });
      if (!r) fail("Refund not found", 404);
      if (r.key.startsWith("toku:")) fail("Managed-provider refund outcomes require verified provider evidence; use the provider workspace");
      if (r.status === b.status) {
        if (r.reference !== b.reference || r.evidenceReference !== b.evidenceReference) fail("Refund outcome evidence differs");
        return r;
      }
      if (b.status === "processing") await assertAdditionalFundsReviewed(tx, quoteId);
      if (b.status !== "failed") {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"refund-reference:" + b.reference}, 0))`);
        const duplicate = await tx.query.quoteRefunds.findFirst({ where: and(eq(quoteRefunds.reference, b.reference),
          sql`${quoteRefunds.id} <> ${r.id} and ${quoteRefunds.status} in ('processing','succeeded')`) });
        if (duplicate) fail("External refund execution reference already belongs to another refund");
      }
      if (r.status === "succeeded" || r.status === "failed" || (b.status === "succeeded" && r.status !== "processing")) fail("Invalid refund outcome transition");
      const [updated] = await tx.update(quoteRefunds).set({ status: b.status, reference: b.reference, evidenceReference: b.evidenceReference }).where(eq(quoteRefunds.id, r.id)).returning();
      const refunds = await tx.select().from(quoteRefunds).where(eq(quoteRefunds.cancellationId, r.cancellationId));
      const c = await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.id, r.cancellationId) });
      const returned = refunds.filter(x => x.status === "succeeded").reduce((n, x) => n + moneyMinor(x.amount)!, 0n);
      await tx.update(quoteCancellations).set({ refundStatus: returned === moneyMinor(c!.refundAmount)! ? "succeeded" : b.status === "failed" ? "failed" : "pending_remaining_refund" }).where(eq(quoteCancellations.id, r.cancellationId));
      await event(tx, quoteId, `refund.${b.status}`, actorId, b.reason, r.id, b.evidenceReference, { reference: b.reference });
      return updated;
    }
  });
}
async function executeCancellation(tx: any, q: any, c: any, actorId: string) {
   if (q.commercialStage !== "confirmed" || !q.commercialConfirmedAt ||
       !await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) }))
     fail("Only a previously confirmed linked service can be cancelled");
  await cleanupOperations(tx, q, actorId);
  await tx.execute(sql`select set_config('app.quote_cancellation_id', ${c.id}, true)`);
  const pendingEligibility = c.calculation?.eligibility === "pending_finance_review";
  const paid = (moneyMinor((c.calculation as any).paid) || 0n) > 0n || pendingEligibility;
  if (paid) {
    const [authorization] = await tx.insert(quoteCancellationAuthorizations).values({ quoteId: q.id,
      expectedVersion: q.commercialVersion, policyVersion: (c.policy as any).version, approvedBy: actorId,
      approvedAt: sql`transaction_timestamp()`, reasonCode: c.reasonCode,
      refundObligation: { status: pendingEligibility ? "pending_super_admin_review" : moneyMinor(c.refundAmount)! > 0n ? "approved_pending_execution" : "no_refund_due", cancellationId: c.id, amount: pendingEligibility ? null : c.refundAmount } }).returning();
    await tx.execute(sql`select set_config('app.quote_cancellation_authorization', ${authorization.id}, true)`);
    await tx.update(quotes).set({ commercialStage: "cancelled", workflowStatus: "cancelled", commercialClosedReason: c.reasonCode, updatedAt: new Date() }).where(eq(quotes.id, q.id));
    await tx.insert(quoteStatusHistory).values({ quoteId: q.id, fromStatus: q.commercialStage, toStatus: "cancelled", actorType: "admin", actorId, note: c.reasonCode });
  } else await applyCommercialStage(tx, q, "cancelled", actorId, c.reasonCode);
  await tx.update(quoteCancellations).set({ status: "cancelled", approvedBy: actorId, approvedAt: new Date(),
    refundStatus: pendingEligibility ? "pending_finance_review" : moneyMinor(c.refundAmount)! > 0n ? "approved_pending_execution" : "no_refund_due" }).where(eq(quoteCancellations.id, c.id));
  const offers = await tx.select().from(quoteOfferPaymentWindows).where(eq(quoteOfferPaymentWindows.quoteId, q.id));
  for (const w of offers) await tx.update(quoteOfferPaymentWindows).set({ deactivationStatus: "disabled_external_reconciliation_required" }).where(eq(quoteOfferPaymentWindows.offerRevisionId, w.offerRevisionId));
  await event(tx, q.id, "payment_requests.disabled", actorId, "cancelled_external_deactivation_not_assumed", c.id);
}
/** Narrow Enviada ledger: no contact history, refunds, adjustments or operational reads.
 * Confirmation is a separate advisory projection; commands still use the full guards. */
export async function getSentQuoteFinance(q: any, o: any, actorId: string) {
  const totals = await receiptTotals(db, q, o);
  const w = o ? await paymentWindow(db, q.id, o.id) : null;
  const state = o ? await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }) : null;
  const reversals = await db.select().from(quoteFinanceEvents).where(and(eq(quoteFinanceEvents.quoteId, q.id),
    inReversalTypes()));
  const additionalFundsReviewRequired = await hasAdditionalFundsForReview(db, q.id);
  const a = await getPlatformAdminAccess(actorId);
  const user = await db.query.users.findFirst({ where: eq(users.id, actorId) });
  const obligationsAvailable = await adjustmentStorageReady(db);
  const canVerify = obligationsAvailable && user?.isActive === true && (a.activePlatformRole === "super_admin" && a.effectivePermissions.includes("*") ||
    a.effectivePermissions.includes("capability:quotes:finance"));
  return {
    received: decimalMoney(totals.received), verified: decimalMoney(totals.verified), balance: decimalMoney(totals.balance),
    receipts: totals.receipts.map((r: any) => ({ ...r,
      providerManaged: /^toku[:_]/i.test(r.key) || r.source === "toku_declaration" || /^toku[:_]/i.test(r.reference) })),
    exceptions: totals.receipts.filter((r: any) => r.exception),
    providerReversals: reversals.length > 0, additionalFundsReviewRequired,
    fundsUnallocated: totals.receipts.some((r: any) => r.status === "verified" && (r.offerRevisionId !== o?.id || r.currency !== o?.currency)),
    // A legacy service collection is not an empty modern ledger. Do not infer unpaid money from it.
    legacyEvidenceRequired: !!o && !o.snapshot,
    payable: administrativeUnsent(q) ? false : undefined,
    deadline: w?.expiresAt || o?.deadline || null, timezone: w?.timezone || o?.snapshot?.serviceTimezone || null,
    paymentLinkIncluded: !!(state?.paymentBinding as any)?.paymentRequest?.hostedUrl || !!o?.paymentRequest?.hostedUrl,
    canOperate: true, canVerify, obligationsAvailable,
  };
}
const inReversalTypes = () => sql`${quoteFinanceEvents.type} in ('toku.refunded','toku.chargeback','toku.chargeback_reversed')`;
export async function getSentSettlementReadiness(q: any, o: any) {
  return { guidedVerificationReady: await settlementContractReady(db),
    historicalPaymentEligible: administrativeUnsent(q) && await historicalTerms(db, q, o) };
}

export async function getQuoteFinance(quoteId: string, actorId: string) {
  const q = await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
  if (!q) fail("Quote not found", 404);
  const o = await current(db, q), totals = await receiptTotals(db, q, o);
  const w = o ? await paymentWindow(db, quoteId, o.id) : null;
  const a = await getPlatformAdminAccess(actorId);
  const user = await db.query.users.findFirst({ where: eq(users.id, actorId) });
  const superAdmin = user?.isActive === true && a.activePlatformRole === "super_admin" && a.effectivePermissions.includes("*");
  const followups = o ? await db.select().from(quoteFollowupAttempts).where(eq(quoteFollowupAttempts.offerRevisionId, o.id)) : [];
  const cancellation = await db.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, quoteId) });
  const refunds = await db.select().from(quoteRefunds).where(eq(quoteRefunds.quoteId, quoteId));
  const returned = refunds.filter(r => r.status === "succeeded").reduce((n, r) => n + moneyMinor(r.amount)!, 0n);
  const reserved = refunds.filter(r => r.status !== "failed").reduce((n, r) => n + moneyMinor(r.amount)!, 0n);
  const obligation = cancellation ? { ...cancellation, calculation: { ...(cancellation.calculation as any),
    alreadyReturned: decimalMoney(returned), eligible: (cancellation.calculation as any)?.eligibility === "pending_finance_review" ? null : decimalMoney(moneyMinor(cancellation.refundAmount)! - returned) },
    remainingRefundable: decimalMoney(moneyMinor(cancellation.refundAmount)! - reserved) } : null;
  const now = new Date();
  const additionalFundsReviewRequired = await hasAdditionalFundsForReview(db, quoteId);
  const state = o ? await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }) : null;
  const commercial = await commercialEvidence(db, q);
  const { additionalChargeRows, additionalChargeAuthority } = await import("./quoteAdditionalCharges");
  const active = user?.isActive === true;
  const providerReversals = await db.select().from(quoteFinanceEvents).where(and(eq(quoteFinanceEvents.quoteId, quoteId),
    sql`${quoteFinanceEvents.type} in ('toku.refunded','toku.chargeback','toku.chargeback_reversed')`));
  const providerManaged = totals.valid.some((r: any) => r.key?.startsWith("toku:") || r.reference?.startsWith("toku:"));
  const fundsUnallocated = totals.receipts.some((r: any) => r.status === "verified" &&
    (r.offerRevisionId !== o?.id || r.currency !== o?.currency)) ||
    (!totals.hasFunds && q.commercialStage !== "confirmed" && commercial.hasFundsOrUncertainty);
  const verifiedAt = totals.valid.reduce((latest: Date | null, r: any) => r.verifiedAt && (!latest || r.verifiedAt > latest) ? r.verifiedAt : latest, null);
  const fees = totals.valid.reduce((n: bigint, r: any) => n + moneyMinor(r.transactionFee)!, 0n);
  // Optional adjustment evidence must not erase the original-offer ledger.
  // No empty history, zero balance or inferred authority is supplied on failure.
  let adjustments: Awaited<ReturnType<typeof import("./quoteAdjustments").getQuoteAdjustments>> | null = null;
  let adjustmentAvailability: ReturnType<typeof sentSectionFailure> | { status: "available" };
  try {
    if (!await adjustmentStorageReady(db)) throw { code: "42P01" };
    adjustments = await (await import("./quoteAdjustments")).getQuoteAdjustments(quoteId);
    adjustmentAvailability = { status: "available" };
  } catch (error) {
    adjustmentAvailability = sentSectionFailure(error, "quote-adjustments");
  }
  const obligationsAvailable = adjustmentAvailability.status === "available";
  const refundPreview = !cancellation && o ? {
    policy: (o.snapshot as any)?.paymentPolicy || null,
    calculation: q.commercialConfirmedAt && totals.verified === totals.total && !totals.unresolved &&
      obligationsAvailable && !providerReversals.length && !adjustments!.items.some((x: any) => x.status === "settled" && x.kind !== "none") &&
      w && now < w.serviceStart && (o.snapshot as any)?.paymentPolicy?.version === COMMERCIAL_POLICY.version
      ? refundCalculation({ paid: decimalMoney(totals.verified), total: o.amount, fee: decimalMoney(fees),
          alreadyReturned: decimalMoney(returned), taxes: (o.snapshot as any)?.taxes || "0.00", currency: o.currency,
          requestedAt: now, fullyPaidAt: q.commercialConfirmedAt, serviceStart: w.serviceStart })
      : { paid: decimalMoney(totals.verified), fee: decimalMoney(fees), currency: o.currency,
          eligible: null, eligibility: "pending_finance_review" },
    authorized: false,
  } : null;
  const confirmationBlock = q.commercialStage === "sent" ? await confirmationBlocker(db, q) : null;
  const historicalUnsent = administrativeUnsent(q);
  const guidedVerificationReady = await settlementContractReady(db);
  const historicalPaymentEligible = historicalUnsent && await historicalTerms(db, q, o);
  const canAmend = obligationsAvailable && active && q.commercialStage === "confirmed" && !!q.commercialConfirmedAt && !cancellation && !adjustments!.pending &&
    await additionalChargeAuthority(actorId);
  const canManageAdjustments = obligationsAvailable && active && await additionalChargeAuthority(actorId);
  const paymentLinkIncluded = !!(state?.paymentBinding as any)?.paymentRequest?.hostedUrl || !!o?.paymentRequest?.hostedUrl;
  const paymentLinkReady = o && state && paymentLinkIncluded
    ? (await (await import("./finalOfferPayments")).paymentReadiness(db, o, state)).ready : false;
  return { offer: o, paymentLinkIncluded, adjustments, adjustmentAvailability, obligationsAvailable, canAmend, canManageAdjustments, quoteReviewVersion: q.quoteReviewVersion,
    historicalUnsent, historicalPaymentEligible, guidedVerificationReady,
    confirmation: { confirmed: q.commercialStage === "confirmed", eligible: obligationsAvailable && q.commercialStage === "sent" && !confirmationBlock, blocker: confirmationBlock },
    commercialStage: q.commercialStage, deadline: w?.expiresAt || o?.deadline || null, timezone: w?.timezone || (o?.snapshot as any)?.serviceTimezone || null,
    canCancel: obligationsAvailable && q.commercialStage === "confirmed" && !!q.commercialConfirmedAt &&
      !!await db.query.operationalServices.findFirst({ where: and(eq(operationalServices.quoteId, q.id),
        sql`${operationalServices.stage} not in ('in_progress','finished','completed','cancelled')`) }),
    canCloseLost: obligationsAvailable && ["submitted_new", "under_review", "sent"].includes(q.commercialStage || "") &&
      !commercial.hasFundsOrUncertainty &&
      !await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, q.id) }),
    refundPreview,
    state: state ? { deliveryState: state.deliveryState, acceptedAt: state.acceptedAt, supersededAt: state.supersededAt } : null,
    sentAt: state?.acceptedAt || w?.sentAt || null, verifiedAt,
    additionalFundsReviewRequired, fundsUnallocated,
    remainingRefundable: obligationsAvailable && !additionalFundsReviewRequired && cancellation?.status === "cancelled" && (cancellation.calculation as any)?.eligibility !== "pending_finance_review"
      ? obligation?.remainingRefundable ?? null : null,
    canCreateCharge: obligationsAvailable && active && ["sent", "confirmed"].includes(q.commercialStage || "") && !q.isPartial &&
      !!state?.acceptedAt && !state.supersededAt && !cancellation && await additionalChargeAuthority(actorId),
    charges: obligationsAvailable ? await additionalChargeRows(db, quoteId) : null, refundPath: "evidence_based_manual",
    refundProviderManaged: providerManaged, providerReversals: providerReversals.length > 0,
    refundNotice: "Cancellation and super-admin approval are required. Manual execution requires external bank evidence. Managed-provider refunds must use their existing authorized workspace.",
    payable: obligationsAvailable && q.commercialStage === "sent" && !!w && now >= w.sentAt && now < w.expiresAt && !cancellation &&
      paymentLinkReady &&
      ["application_only", "external_unverified"].includes(w.deactivationStatus),
    paymentRequestStatus: w?.deactivationStatus || "missing_send_or_timing",
    received: decimalMoney(totals.received), verified: decimalMoney(totals.verified), balance: decimalMoney(totals.balance),
    receipts: totals.receipts.map((r: any) => {
      const providerReceipt = /^toku[:_]/i.test(r.key);
      return { ...r, source: providerReceipt ? "toku_provider" : r.source,
        providerManaged: providerReceipt || r.source === "toku_declaration" || /^toku[:_]/i.test(r.reference) };
    }), exceptions: totals.receipts.filter((r: any) => r.exception), followups, cancellation: obligation,
    refunds: refunds.map(r => ({ ...r, providerManaged: r.key.startsWith("toku:") })),
    nextFollowUpAt: q.commercialStage === "sent" ? w?.expiresAt || null : null,
    canRecordFollowup: await additionalChargeAuthority(actorId),
    canOperate: obligationsAvailable && await additionalChargeAuthority(actorId),
    canSupervise: obligationsAvailable && active && (superAdmin || a.effectivePermissions.includes("capability:quotes:supervise")),
    canVerify: obligationsAvailable && active && (superAdmin || a.effectivePermissions.includes("capability:quotes:finance")), canApprove: obligationsAvailable && superAdmin };
}
/** Database scan is restart safe. Quote locks recheck payment and closure at execution. */
export async function expireQuotePayments(now = new Date()) {
  if (historicalCatchup.enabled) return 0;
  const windows = await db.select().from(quoteOfferPaymentWindows).where(lte(quoteOfferPaymentWindows.expiresAt, now));
  let expired = 0;
  for (const w of windows) await db.transaction(async tx => {
    const q = await financeQuoteLock(tx, w.quoteId);
    if (q.commercialStage !== "sent" || (await current(tx, q))?.id !== w.offerRevisionId) return;
    const locked = await paymentWindow(tx, q.id, w.offerRevisionId);
    if (!locked?.expiredAt) {
      await tx.update(quoteOfferPaymentWindows).set({ expiredAt: now, deactivationStatus: "expired_external_reconciliation_required" }).where(eq(quoteOfferPaymentWindows.offerRevisionId, w.offerRevisionId));
      await event(tx, q.id, "offer.expired", null, "deadline_reached_followup_required", w.offerRevisionId);
      expired++;
    }
    const e = await commercialEvidence(tx, q);
    if (e.hasFundsOrUncertainty || now.getTime() < w.expiresAt.getTime() + 24 * 3600_000) return;
    const attempts = await tx.select().from(quoteFollowupAttempts).where(and(eq(quoteFollowupAttempts.offerRevisionId, w.offerRevisionId), sql`${quoteFollowupAttempts.createdAt} >= ${w.expiresAt}`));
    if (attempts.length < 2) return;
    const o = e.offer;
    const state = o ? await tx.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) }) : null;
    if (o?.paymentRequest?.hostedUrl && !state?.deactivationEvidence) return;
    await closeLost(tx, q, null, "expired_offer_closed", "Expired plus 24 hours and two evidenced contact attempts", attempts[1].evidenceReference);
  });
  return expired;
}

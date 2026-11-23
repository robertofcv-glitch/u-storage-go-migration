import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "../db";
import { quotes, quoteOfferRevisions, quoteFinalOfferStates, quoteCancellations, quoteAdditionalCharges,
  quoteAdditionalChargeReceipts, quoteFinanceEvents, quoteActivityLog, quotePriceAdjustments, quoteAdjustmentRefunds,
  quoteRefunds, quotePaymentReceipts } from "@shared/schema";
import { canonical } from "@shared/finalOffer";
import { moneyMinor } from "@shared/quoteLifecycle";
import { decimalMoney } from "@shared/quoteFinance";
import { adjustmentTermsSchema, adjustmentPreview, signedMoney, OPEN_ADJUSTMENT_STATUSES, REFUND_ACTIVE_STATUSES, type AdjustmentPreview } from "@shared/quoteAdjustment";
import { financeQuoteLock, requireFinanceAuthority } from "./quoteFinance";
import { QuoteLifecycleError, setAuditActor } from "./quoteLifecycle";
import { requireAdjustmentStorage } from "./quotePaymentReadiness";

function fail(message: string, status = 409): never { throw new QuoteLifecycleError(message, status); }
const text = z.string().trim().min(1).max(2000);
const key = z.string().min(8).max(150);
const id = z.string().min(1).max(200);
const money = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).refine(v => moneyMinor(v)! > 0n, "Amount must be positive");
const when = z.union([z.date(), z.string().datetime({ offset: true }).transform(v => new Date(v))]);
export const adjustmentInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("draft"), key, reason: text, changes: text, revisedTotal: money, terms: adjustmentTermsSchema.optional(), expectedReviewVersion: z.number().int().nonnegative() }).strict(),
  z.object({ action: z.literal("revise"), adjustmentId: id, reason: text, changes: text, revisedTotal: money, terms: adjustmentTermsSchema, expectedAdjustmentVersion: z.number().int().positive(), expectedReviewVersion: z.number().int().nonnegative() }).strict(),
  z.object({ action: z.literal("prepare"), adjustmentId: id, expectedAdjustmentVersion: z.number().int().positive(), expectedReviewVersion: z.number().int().nonnegative() }).strict(),
  z.object({ action: z.literal("preview"), adjustmentId: id }).strict(),
  z.object({ action: z.literal("send"), adjustmentId: id, expectedAdjustmentVersion: z.number().int().positive() }).strict(),
  z.object({ action: z.literal("reconcile_send"), adjustmentId: id }).strict(),
  z.object({ action: z.literal("record_sent"), adjustmentId: id, channel: z.enum(["email", "phone", "whatsapp_manual", "other"]), evidenceReference: text }).strict(),
  z.object({ action: z.literal("request_charge"), adjustmentId: id, key, paymentInstructions: text, expiresAt: when }).strict(),
  z.object({ action: z.literal("propose_refund"), adjustmentId: id, key, amount: money.optional() }).strict(),
  z.object({ action: z.literal("approve_refund"), refundId: id, reason: text }).strict(),
  z.object({ action: z.literal("deny_refund"), refundId: id, reason: text }).strict(),
  z.object({ action: z.literal("refund_status"), refundId: id, status: z.enum(["processing", "succeeded", "failed"]), reference: text, evidenceReference: text, reason: text }).strict(),
  z.object({ action: z.literal("settle"), adjustmentId: id }).strict(),
  z.object({ action: z.literal("decline"), adjustmentId: id, reason: text }).strict(),
]);

async function authority(actorId: string, tx?: any) {
  const { additionalChargeAuthority } = await import("./quoteAdditionalCharges");
  if (!await additionalChargeAuthority(actorId, tx)) fail("Active quote management authority required", 403);
}
const sum = (rows: any[]): bigint => rows.reduce<bigint>((n, r) => n + moneyMinor(r.amount)!, 0n);

/** Authoritative ledger read under the quote lock. Anything with unclear provenance blocks. */
export async function adjustmentLedger(tx: any, q: any, revisedTotal: string): Promise<{ preview: AdjustmentPreview; baseOfferId: string }> {
  if (q.commercialStage !== "confirmed" || !q.commercialConfirmedAt) fail("Only a confirmed paid booking can be amended; unpaid quotes use Volver a revisión");
  if (await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, q.id) }))
    fail("Cancellation obligations are handled by the cancellation policy, not a price adjustment");
  const offer = await tx.query.quoteOfferRevisions.findFirst({ where: and(eq(quoteOfferRevisions.quoteId, q.id), eq(quoteOfferRevisions.version, q.priceProposalVersion)) });
  const state = offer ? await tx.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, offer.id) }) : null;
  if (!offer || !state?.acceptedAt || state.supersededAt) fail("The original sent offer is unavailable");
  if (await tx.query.quoteFinanceEvents.findFirst({ where: and(eq(quoteFinanceEvents.quoteId, q.id),
    sql`${quoteFinanceEvents.type} in ('toku.refunded','toku.chargeback','toku.chargeback_reversed')`) }))
    fail("Provider reversals or disputes require individual finance review before an adjustment");
  const originals = await tx.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, q.id));
  if (originals.some((r: any) => r.status !== "verified" && r.status !== "duplicate_replay")) fail("Unresolved original receipts require finance reconciliation first");
  if (originals.some((r: any) => r.status === "verified" && (r.currency !== offer.currency || r.offerRevisionId !== offer.id)))
    fail("Verified funds in another currency or revision block the adjustment; no conversion is inferred");
  const verifiedOriginal = sum(originals.filter((r: any) => r.status === "verified"));
  const adjustments = await tx.select().from(quotePriceAdjustments).where(eq(quotePriceAdjustments.quoteId, q.id));
  const charges = await tx.select().from(quoteAdditionalCharges).where(eq(quoteAdditionalCharges.quoteId, q.id));
  const owned = new Set(adjustments.map((a: any) => a.chargeId).filter(Boolean));
  if (charges.some((c: any) => !owned.has(c.id))) fail("Additional charges outside a price adjustment have unclear provenance; finance review required");
  if (charges.some((c: any) => c.currency !== offer.currency)) fail("Mixed currencies are blocked; no conversion is inferred");
  const chargeReceipts = await tx.select().from(quoteAdditionalChargeReceipts).where(eq(quoteAdditionalChargeReceipts.quoteId, q.id));
  if (chargeReceipts.some((r: any) => r.status !== "verified")) fail("Unverified supplemental receipts must be verified or reviewed before a new adjustment");
  const refunds = await tx.select().from(quoteAdjustmentRefunds).where(eq(quoteAdjustmentRefunds.quoteId, q.id));
  if (refunds.some((r: any) => ["processing", "approved_pending_execution", "pending_approval"].includes(r.status)))
    fail("A refund is still unresolved; finish it before changing the agreement again");
  if (await tx.query.quoteRefunds.findFirst({ where: eq(quoteRefunds.quoteId, q.id) })) fail("Cancellation refunds exist; finance review required");
  const settled = adjustments.filter((a: any) => a.status === "settled");
  let preview: AdjustmentPreview;
  try {
    preview = adjustmentPreview({ currency: offer.currency, originalTotal: offer.amount, settledDifferences: settled.map((a: any) => a.difference),
      revisedTotal, verifiedOriginal: decimalMoney(verifiedOriginal),
      verifiedAdditional: decimalMoney(sum(chargeReceipts.filter((r: any) => r.status === "verified"))),
      executedRefunds: decimalMoney(sum(refunds.filter((r: any) => r.status === "succeeded"))) });
  } catch (e: any) { fail(e.message); }
  return { preview, baseOfferId: offer.id };
}
const openRow = (tx: any, quoteId: string, adjustmentId: string) => tx.query.quotePriceAdjustments.findFirst({
  where: and(eq(quotePriceAdjustments.id, adjustmentId), eq(quotePriceAdjustments.quoteId, quoteId)) });
async function audit(tx: any, quoteId: string, type: string, actorId: string, entityId: string, reason: string, evidence?: string | null, data: any = {}) {
  await tx.insert(quoteFinanceEvents).values({ quoteId, entityId, type, actorId, reason, evidenceReference: evidence ?? null, data });
  await tx.insert(quoteActivityLog).values({ quoteId, actorId, actorType: "admin", actionType: type, description: type, metadata: { entityId } });
}
/** Recheck at execution/settlement, not just initial approval. A reversal or
 * unrelated receipt arriving meanwhile must never be consumed by an amendment. */
async function currentFunds(tx: any, q: any, adj: any) {
  if (q.commercialStage !== "confirmed" || !q.commercialConfirmedAt) fail("The original booking is no longer confirmed; finance review required");
  if (await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, q.id) }) ||
      await tx.query.quoteRefunds.findFirst({ where: eq(quoteRefunds.quoteId, q.id) }))
    fail("Cancellation funds require separate finance reconciliation");
  if (await tx.query.quoteFinanceEvents.findFirst({ where: and(eq(quoteFinanceEvents.quoteId, q.id),
    sql`${quoteFinanceEvents.type} in ('toku.refunded','toku.chargeback','toku.chargeback_reversed')`) }))
    fail("Provider reversals or disputes require individual finance review");
  const originals = await tx.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, q.id));
  if (originals.some((r: any) => r.status !== "duplicate_replay" &&
    (r.status !== "verified" || r.currency !== adj.currency || r.offerRevisionId !== adj.baseOfferRevisionId)))
    fail("Unresolved original payment provenance requires finance review");
  const adjustments = await tx.select().from(quotePriceAdjustments).where(eq(quotePriceAdjustments.quoteId, q.id));
  const owned = new Set(adjustments.map((a: any) => a.chargeId).filter(Boolean));
  const charges = await tx.select().from(quoteAdditionalCharges).where(eq(quoteAdditionalCharges.quoteId, q.id));
  if (charges.some((c: any) => c.currency !== adj.currency || !owned.has(c.id))) fail("Unclear supplemental-payment provenance");
  const receipts = await tx.select().from(quoteAdditionalChargeReceipts).where(eq(quoteAdditionalChargeReceipts.quoteId, q.id));
  if (receipts.some((r: any) => r.status !== "verified" || r.currency !== adj.currency || !owned.has(r.chargeId)))
    fail("Unresolved supplemental funds require finance review");
  const refunds = await tx.select().from(quoteAdjustmentRefunds).where(eq(quoteAdjustmentRefunds.quoteId, q.id));
  if (refunds.some((r: any) => r.currency !== adj.currency)) fail("Mixed refund currencies require finance review");
  return sum(originals.filter((r: any) => r.status === "verified")) + sum(receipts) -
    sum(refunds.filter((r: any) => r.status === "succeeded"));
}
async function adjustmentFunds(tx: any, adj: any) {
  const refunds = await tx.select().from(quoteAdjustmentRefunds).where(eq(quoteAdjustmentRefunds.adjustmentId, adj.id));
  const charge = adj.chargeId ? (await (await import("./quoteAdditionalCharges")).additionalChargeRows(tx, adj.quoteId)).find((c: any) => c.id === adj.chargeId) : null;
  return { refunds, charge };
}

export async function adjustmentCommand(quoteId: string, input: unknown, actorId: string) {
  const b = adjustmentInput.parse(input);
  await authority(actorId);
  await requireAdjustmentStorage(db);
  if (["approve_refund", "deny_refund", "refund_status"].includes(b.action)) await requireFinanceAuthority(actorId, "approve");
  if (b.action === "request_charge") return requestCharge(quoteId, b, actorId);
  if (b.action === "send" || b.action === "reconcile_send") {
    const delivery = await import("./quoteAdjustmentDelivery");
    return b.action === "send" ? delivery.sendAdjustment(quoteId, b.adjustmentId, b.expectedAdjustmentVersion, actorId)
      : delivery.reconcileAdjustmentSend(quoteId, b.adjustmentId, actorId);
  }
  return db.transaction(async tx => {
    const q = await financeQuoteLock(tx, quoteId);
    await authority(actorId, tx);
    await requireAdjustmentStorage(tx);
    if (["approve_refund", "deny_refund", "refund_status"].includes(b.action)) await requireFinanceAuthority(actorId, "approve", tx);
    await setAuditActor(tx, actorId, "price_adjustment." + b.action);
    const now = new Date();
    if (b.action === "draft") {
      const fingerprint = createHash("sha256").update(canonical(b)).digest("hex");
      const old = await tx.query.quotePriceAdjustments.findFirst({ where: and(eq(quotePriceAdjustments.quoteId, quoteId), eq(quotePriceAdjustments.key, b.key)) });
      if (old) { if (old.fingerprint !== fingerprint) fail("Adjustment key reused with a different payload"); return old; }
      if (q.quoteReviewVersion !== b.expectedReviewVersion) fail("The review changed; refresh before drafting an adjustment");
      if (await tx.query.quotePriceAdjustments.findFirst({ where: and(eq(quotePriceAdjustments.quoteId, quoteId),
        inArray(quotePriceAdjustments.status, [...OPEN_ADJUSTMENT_STATUSES])) })) fail("Another adjustment is already pending; resolve or decline it first");
      const { preview, baseOfferId } = await adjustmentLedger(tx, q, b.revisedTotal);
      const [row] = await tx.insert(quotePriceAdjustments).values({ quoteId, baseOfferRevisionId: baseOfferId, key: b.key, fingerprint,
        reviewVersion: q.quoteReviewVersion, reason: b.reason, changes: b.changes, currency: preview.currency,
        originalTotal: preview.originalTotal, agreedTotal: preview.agreedTotal, revisedTotal: preview.revisedTotal,
        difference: preview.difference, kind: preview.kind,
        amountDue: preview.kind === "increase" ? preview.amountToCollect : preview.amountToReturn, preview, terms: b.terms || {}, actorId }).returning();
      await audit(tx, quoteId, "price_adjustment.drafted", actorId, row.id, b.reason, null,
        { version: row.version, terms: row.terms, changes: row.changes, revisedTotal: row.revisedTotal, preview });
      return row;
    }
    if (b.action === "refund_status" || b.action === "approve_refund" || b.action === "deny_refund") {
      const r = await tx.query.quoteAdjustmentRefunds.findFirst({ where: and(eq(quoteAdjustmentRefunds.id, b.refundId), eq(quoteAdjustmentRefunds.quoteId, quoteId)) });
      if (!r) fail("Refund not found", 404);
      const adj = await openRow(tx, quoteId, r.adjustmentId);
      if (!adj) fail("Adjustment not found", 404);
      if (b.action === "deny_refund") {
        if (r.status !== "pending_approval") fail("Only a pending refund proposal can be denied");
        const [u] = await tx.update(quoteAdjustmentRefunds).set({ status: "declined", reason: b.reason, decidedBy: actorId, decidedAt: now, updatedAt: now })
          .where(eq(quoteAdjustmentRefunds.id, r.id)).returning();
        await audit(tx, quoteId, "price_adjustment.refund_denied", actorId, r.id, b.reason);
        return u;
      }
      if (b.action === "approve_refund") {
        if (r.status === "approved_pending_execution") return r;
        if (r.status !== "pending_approval") fail("Only a pending refund proposal can be approved");
        if (adj.status !== "awaiting_settlement") fail("The adjustment is no longer awaiting settlement");
        if (await tx.query.quoteFinanceEvents.findFirst({ where: and(eq(quoteFinanceEvents.quoteId, quoteId),
          sql`${quoteFinanceEvents.type} in ('toku.refunded','toku.chargeback','toku.chargeback_reversed')`) }))
          fail("Provider reversals require individual finance review before refunds");
        // Actual funds limit: verified payments minus executed refunds must still cover this refund on top of the revised total.
        const available = await currentFunds(tx, q, adj);
        if (available - moneyMinor(r.amount)! < moneyMinor(adj.revisedTotal)!) fail("Funds changed; refund would exceed actual refundable funds");
        const [u] = await tx.update(quoteAdjustmentRefunds).set({ status: "approved_pending_execution", reason: b.reason, decidedBy: actorId, decidedAt: now, updatedAt: now })
          .where(eq(quoteAdjustmentRefunds.id, r.id)).returning();
        await audit(tx, quoteId, "price_adjustment.refund_approved", actorId, r.id, b.reason);
        return u;
      }
      if (r.status === b.status) {
        if (r.reference !== b.reference || r.evidenceReference !== b.evidenceReference) fail("Refund outcome evidence differs");
        return r;
      }
      const allowed: Record<string, string[]> = { approved_pending_execution: ["processing", "failed"], processing: ["succeeded", "failed"] };
      if (!allowed[r.status]?.includes(b.status)) fail(`Refund cannot move from ${r.status} to ${b.status}`);
      if (b.status !== "failed") {
        if (adj.status !== "awaiting_settlement") fail("The adjustment is no longer awaiting settlement");
        const available = await currentFunds(tx, q, adj);
        if (available - moneyMinor(r.amount)! < moneyMinor(adj.revisedTotal)!) fail("Funds changed; reconcile before executing a refund");
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"refund-reference:" + b.reference}, 0))`);
        const dup = await tx.query.quoteAdjustmentRefunds.findFirst({ where: and(eq(quoteAdjustmentRefunds.reference, b.reference), sql`${quoteAdjustmentRefunds.id} <> ${r.id}`) });
        const dupCancel = await tx.query.quoteRefunds.findFirst({ where: eq(quoteRefunds.reference, b.reference) });
        if (dup || dupCancel) fail("Refund reference is already recorded");
      }
      const [u] = await tx.update(quoteAdjustmentRefunds).set({ status: b.status, reference: b.reference, evidenceReference: b.evidenceReference,
        reason: b.reason, updatedAt: now }).where(eq(quoteAdjustmentRefunds.id, r.id)).returning();
      await audit(tx, quoteId, `price_adjustment.refund_${b.status}`, actorId, r.id, b.reason, b.evidenceReference);
      return u;
    }
    const adj = await openRow(tx, quoteId, b.adjustmentId);
    if (!adj) fail("Adjustment not found", 404);
    if (b.action === "preview") {
      if (!adj.preparedDocument) fail("Prepare the adjusted proposal first");
      const doc = adj.preparedDocument as any;
      return { html: doc.html, subject: doc.subject, recipient: doc.recipient, reference: doc.reference, version: adj.version };
    }
    if (b.action === "revise") {
      if (adj.status !== "draft") fail("Only a draft can be revised; decline and draft again");
      if (q.quoteReviewVersion !== b.expectedReviewVersion || adj.reviewVersion !== b.expectedReviewVersion) fail("The review changed; refresh before revising");
      if (adj.version !== b.expectedAdjustmentVersion) fail("The amendment changed; refresh before revising");
      const { preview } = await adjustmentLedger(tx, q, b.revisedTotal);
      const [u] = await tx.update(quotePriceAdjustments).set({ reason: b.reason, changes: b.changes, revisedTotal: preview.revisedTotal,
        agreedTotal: preview.agreedTotal, difference: preview.difference, kind: preview.kind, preview,
        amountDue: preview.kind === "increase" ? preview.amountToCollect : preview.amountToReturn,
        terms: b.terms, version: adj.version + 1, updatedAt: now })
        .where(eq(quotePriceAdjustments.id, adj.id)).returning();
      await audit(tx, quoteId, "price_adjustment.revised", actorId, adj.id, b.reason, null,
        { previousVersion: adj.version, version: u.version, terms: u.terms, changes: u.changes, revisedTotal: u.revisedTotal, preview });
      return u;
    }
    if (b.action === "prepare") {
      if (adj.version !== b.expectedAdjustmentVersion) fail("The amendment changed; refresh before preparing");
      if (adj.status === "proposed") return adj;
      if (adj.status !== "draft") fail("Only a draft can be prepared");
      if (q.quoteReviewVersion !== b.expectedReviewVersion || adj.reviewVersion !== b.expectedReviewVersion) fail("The review changed; refresh before preparing");
      const { preview } = await adjustmentLedger(tx, q, adj.revisedTotal);
      const terms = adjustmentTermsSchema.parse(adj.terms);
      if (moneyMinor(terms.subtotal)! + moneyMinor(terms.taxes)! + moneyMinor(terms.fees)! !== moneyMinor(adj.revisedTotal))
        fail("Recalculate the exact subtotal, taxes and fees; they must equal the revised total");
      const { prepareAdjustmentDocument } = await import("./quoteAdjustmentDelivery");
      const preparedDocument = await prepareAdjustmentDocument(tx, q, adj, preview, terms);
      const [u] = await tx.update(quotePriceAdjustments).set({ status: "proposed", preview, difference: preview.difference, kind: preview.kind,
        preparedDocument, amountDue: preview.kind === "increase" ? preview.amountToCollect : preview.amountToReturn, updatedAt: now })
        .where(eq(quotePriceAdjustments.id, adj.id)).returning();
      await audit(tx, quoteId, "price_adjustment.prepared", actorId, adj.id, adj.reason);
      return u;
    }
    if (b.action === "record_sent") {
      if (adj.status === "awaiting_settlement" || adj.status === "settled") return adj;
      if (adj.status !== "proposed") fail("Prepare the adjusted proposal before recording that it was sent");
      if (["sending", "review"].includes(adj.deliveryState)) fail("Reconcile the unresolved connected-email send first; external notes cannot override it");
      const { preview } = await adjustmentLedger(tx, q, adj.revisedTotal);
      if (preview.difference !== adj.difference) fail("Funds changed since preparation; prepare the proposal again");
      // Recording evidence is not a claim that any notification was delivered.
      const noMoney = adj.kind === "none";
      const [u] = await tx.update(quotePriceAdjustments).set({ status: noMoney ? "settled" : "awaiting_settlement",
        sentChannel: b.channel, sentEvidence: b.evidenceReference, sentAt: now, sentBy: actorId,
        ...(noMoney ? { resolvedAt: now, resolvedBy: actorId, resolution: "no_price_difference" } : {}), updatedAt: now })
        .where(eq(quotePriceAdjustments.id, adj.id)).returning();
      await audit(tx, quoteId, "price_adjustment.sent_recorded", actorId, adj.id, b.channel, b.evidenceReference);
      return u;
    }
    if (b.action === "propose_refund") {
      if (adj.kind !== "decrease" || adj.status !== "awaiting_settlement") fail("A refund can only be proposed for a sent decrease");
      const previous = await tx.query.quoteAdjustmentRefunds.findFirst({ where: and(eq(quoteAdjustmentRefunds.quoteId, quoteId), eq(quoteAdjustmentRefunds.key, b.key)) });
      const { refunds } = await adjustmentFunds(tx, adj);
      const amount = moneyMinor(b.amount ?? adj.amountDue)!;
      if (previous) { if (previous.amount !== decimalMoney(amount) || previous.adjustmentId !== adj.id) fail("Refund key reused"); return previous; }
      const reserved = sum(refunds.filter((r: any) => (REFUND_ACTIVE_STATUSES as readonly string[]).includes(r.status)));
      if (reserved + amount > moneyMinor(adj.amountDue)!) fail("Refund exceeds the remaining adjustment difference");
      const [r] = await tx.insert(quoteAdjustmentRefunds).values({ quoteId, adjustmentId: adj.id, key: b.key,
        amount: decimalMoney(amount), currency: adj.currency, actorId }).returning();
      await audit(tx, quoteId, "price_adjustment.refund_proposed", actorId, r.id, "proposal_only_no_funds_moved");
      return r;
    }
    if (b.action === "settle") {
      if (adj.status === "settled") return adj;
      if (adj.status !== "awaiting_settlement") fail("Only a sent adjustment can be settled");
      if (await currentFunds(tx, q, adj) !== moneyMinor(adj.revisedTotal)) fail("The current ledger does not reconcile with the revised total");
      const { refunds, charge } = await adjustmentFunds(tx, adj);
      if (adj.kind === "increase" && (!charge || charge.balance !== "0.00")) fail("The additional payment is not fully verified");
      if (adj.kind === "decrease" && sum(refunds.filter((r: any) => r.status === "succeeded")) !== moneyMinor(adj.amountDue)!)
        fail("The refund has not succeeded in full");
      const [u] = await tx.update(quotePriceAdjustments).set({ status: "settled", resolvedAt: now, resolvedBy: actorId,
        resolution: "settled_with_evidence", updatedAt: now }).where(eq(quotePriceAdjustments.id, adj.id)).returning();
      await audit(tx, quoteId, "price_adjustment.settled", actorId, adj.id, "settled_with_evidence");
      return u;
    }
    if (b.action === "decline") {
      if (!(OPEN_ADJUSTMENT_STATUSES as readonly string[]).includes(adj.status)) fail("The adjustment is already resolved");
      if (["sending", "review"].includes(adj.deliveryState)) fail("Unresolved send: reconcile connected-email evidence before declining this adjustment");
      const { refunds, charge } = await adjustmentFunds(tx, adj);
      if (charge && (charge.receipts.length || charge.verified !== "0.00")) fail("Funds were recorded against this adjustment; finance review is required");
      if (refunds.some((r: any) => ["processing", "succeeded"].includes(r.status))) fail("A refund is in progress or executed; finance review is required");
      for (const r of refunds.filter((x: any) => ["pending_approval", "approved_pending_execution"].includes(x.status)))
        await tx.update(quoteAdjustmentRefunds).set({ status: "declined", reason: b.reason, updatedAt: now }).where(eq(quoteAdjustmentRefunds.id, r.id));
      const [u] = await tx.update(quotePriceAdjustments).set({ status: "declined", resolvedAt: now, resolvedBy: actorId,
        resolution: b.reason, updatedAt: now }).where(eq(quotePriceAdjustments.id, adj.id)).returning();
      await audit(tx, quoteId, "price_adjustment.declined", actorId, adj.id, b.reason);
      return u;
    }
    return fail("Unsupported action", 400);
  });
}

/** Increase settlement reuses the additional-charge ledger; no hosted URL is invented. */
async function requestCharge(quoteId: string, b: Extract<z.infer<typeof adjustmentInput>, { action: "request_charge" }>, actorId: string) {
  const { additionalChargeCommand } = await import("./quoteAdditionalCharges");
  return db.transaction(async tx => {
    const q = await financeQuoteLock(tx, quoteId);
    await authority(actorId, tx);
    await setAuditActor(tx, actorId, "price_adjustment.request_charge");
    const adj = await openRow(tx, quoteId, b.adjustmentId);
    if (!adj) fail("Adjustment not found", 404);
    if (adj.chargeId) {
      const rows = await (await import("./quoteAdditionalCharges")).additionalChargeRows(tx, quoteId);
      return rows.find((c: any) => c.id === adj.chargeId);
    }
    if (adj.kind !== "increase" || adj.status !== "awaiting_settlement") fail("A payment request requires a sent price increase");
    const { preview } = await adjustmentLedgerForCharge(tx, q, adj);
    if (preview.amountToCollect !== adj.amountDue) fail("Funds changed since the proposal; prepare it again");
    // One quote-locked transaction covers creation, manual instructions and binding.
    // Different request keys cannot create orphan or duplicate collectible requests.
    const charge: any = await additionalChargeCommand(quoteId, { action: "create", key: `adj-${adj.id}`, offerRevisionId: adj.baseOfferRevisionId,
      amount: adj.amountDue, currency: adj.currency, concept: `Ajuste de precio: ${adj.changes}`.slice(0, 1900),
      paymentInstructions: b.paymentInstructions, expiresAt: b.expiresAt }, actorId, tx);
    await additionalChargeCommand(quoteId, { action: "link", key: `adj-link-${adj.id}`, chargeId: charge.id,
      authorization: "Manual external payment instructions; no provider link is bound", evidenceReference: adj.id }, actorId, tx);
    await tx.update(quotePriceAdjustments).set({ chargeId: charge.id, updatedAt: new Date() }).where(eq(quotePriceAdjustments.id, adj.id));
    await audit(tx, quoteId, "price_adjustment.charge_requested", actorId, adj.id, "manual_instructions_only");
    return (await (await import("./quoteAdditionalCharges")).additionalChargeRows(tx, quoteId)).find((c: any) => c.id === charge.id);
  });
}
// Same guarded ledger read, ignoring only the not-yet-created charge of this adjustment.
async function adjustmentLedgerForCharge(tx: any, q: any, adj: any) {
  return adjustmentLedger(tx, q, adj.revisedTotal);
}

/** Read model used by Finance, Enviada and customer-safe offer projections. */
export async function getQuoteAdjustments(quoteId: string, executor: any = db) {
  const rows = await executor.select().from(quotePriceAdjustments).where(eq(quotePriceAdjustments.quoteId, quoteId)).orderBy(desc(quotePriceAdjustments.createdAt));
  const refunds = await executor.select().from(quoteAdjustmentRefunds).where(eq(quoteAdjustmentRefunds.quoteId, quoteId)).orderBy(desc(quoteAdjustmentRefunds.createdAt));
  const charges = rows.some((r: any) => r.chargeId) ? await (await import("./quoteAdditionalCharges")).additionalChargeRows(executor, quoteId) : [];
  const reversals = rows.length ? await executor.query.quoteFinanceEvents.findFirst({ where: and(
    eq(quoteFinanceEvents.quoteId, quoteId), sql`${quoteFinanceEvents.type} in ('toku.refunded','toku.chargeback','toku.chargeback_reversed')`) }) : null;
  const originalReceipts = rows.length ? await executor.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, quoteId)) : [];
  const extraReceipts = rows.length ? await executor.select().from(quoteAdditionalChargeReceipts).where(eq(quoteAdditionalChargeReceipts.quoteId, quoteId)) : [];
  const currency = rows[0]?.currency;
  const mixed = [...originalReceipts, ...extraReceipts, ...refunds].some((r: any) => r.currency !== currency);
  const reconciliationRequired = !!reversals || mixed;
  const ledger = currency && !mixed ? { currency,
    verifiedPaid: decimalMoney(sum(originalReceipts.filter((r: any) => r.status === "verified")) + sum(extraReceipts.filter((r: any) => r.status === "verified"))),
    executedRefunds: decimalMoney(sum(refunds.filter((r: any) => r.status === "succeeded"))) } : null;
  const items = rows.map((r: any) => {
    const ownRefunds = refunds.filter((f: any) => f.adjustmentId === r.id);
    const charge = charges.find((c: any) => c.id === r.chargeId) || null;
    const remainingRefund = moneyMinor(r.amountDue)! - sum(ownRefunds.filter((f: any) => f.status === "succeeded"));
    return { ...r, refunds: ownRefunds, charge,
    remainingToCollect: r.kind === "increase" ? charge?.balance || r.amountDue : "0.00",
    remainingToReturn: r.kind === "decrease" ? decimalMoney(remainingRefund > 0n ? remainingRefund : 0n) : "0.00",
    settlementStatus: reconciliationRequired ? "reconciliation_required" : r.status === "settled" ? "settled" : r.status === "awaiting_settlement"
      ? (r.kind === "increase" ? "awaiting_additional_payment" : "awaiting_refund") : r.status };
  });
  return { items, ledger, reconciliationRequired, pending: items.find((r: any) => (OPEN_ADJUSTMENT_STATUSES as readonly string[]).includes(r.status)) || null };
}
export { signedMoney };

import { and, eq, sql } from "drizzle-orm";
import { randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import { db } from "../db";
import { quotes, quoteOfferRevisions, quoteFinalOfferStates, quoteCancellations, quoteAdditionalCharges,
  quoteAdditionalChargeReceipts, quoteBusinessActions, quoteFinanceEvents, quoteActivityLog, quotePaymentReceipts,
  users, adminPermissions, quotePriceAdjustments } from "@shared/schema";
import { canonical } from "@shared/finalOffer";
import { moneyMinor } from "@shared/quoteLifecycle";
import { decimalMoney } from "@shared/quoteFinance";
import { financeQuoteLock, requireFinanceAuthority } from "./quoteFinance";
import { QuoteLifecycleError, setAuditActor } from "./quoteLifecycle";
import { getPlatformAdminAccess } from "../authMiddleware";
import { resolvePlatformContext } from "../platformAccessPolicy";

const text = z.string().trim().min(1).max(2000);
const key = z.string().min(8).max(150);
const amount = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).refine(v => moneyMinor(v)! > 0n);
const chargeId = z.string().min(1);
export const additionalChargeInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), key, offerRevisionId: chargeId, amount,
    currency: z.string().regex(/^[A-Z]{3}$/), concept: text, paymentInstructions: text, expiresAt: z.union([z.date(), z.string().datetime({ offset: true }).transform(value => new Date(value))]) }).strict(),
  z.object({ action: z.literal("link"), key, chargeId, hostedUrl: z.string().url().max(2000).optional(),
    authorization: text, evidenceReference: text }).strict(),
  z.object({ action: z.literal("receipt"), key, chargeId, amount, currency: z.string().regex(/^[A-Z]{3}$/),
    reference: text, evidenceReference: text, effectiveAt: z.union([z.date(), z.string().datetime({ offset: true }).transform(value => new Date(value))]) }).strict(),
  z.object({ action: z.literal("verify"), chargeId, receiptId: z.string().min(1), reason: text, evidenceReference: text }).strict(),
  z.object({ action: z.literal("sent"), key, chargeId, reference: text, evidenceReference: text }).strict(),
]);
function fail(message: string, status = 409): never { throw new QuoteLifecycleError(message, status); }
export async function additionalChargeAuthority(actorId: string, tx?: any) {
  const { access } = await resolvePlatformContext(actorId, undefined, tx);
  return access.effectivePermissions.includes("*") ||
    (access.effectivePermissions.includes("module:quotes") && access.effectivePermissions.includes("action:quotes:manage"));
}
export function authorizedManualUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password ||
    /(^|\.)(stripe\.com|toku\.com|trytoku\.com|toku\.mx|trytoku\.mx)$/i.test(url.hostname) ||
    /toku|stripe/i.test(url.hostname))
    fail("Use the existing managed-provider workspace for Stripe/Toku. This path supports authorized manual payment instructions only.", 400);
  return url.href;
}
export async function additionalChargeRows(tx: any, quoteId: string) {
  const charges = await tx.select().from(quoteAdditionalCharges).where(eq(quoteAdditionalCharges.quoteId, quoteId));
  const receipts = await tx.select().from(quoteAdditionalChargeReceipts).where(eq(quoteAdditionalChargeReceipts.quoteId, quoteId));
  const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
  const cancellation = await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, quoteId) });
  const adjustments = await tx.select().from(quotePriceAdjustments).where(eq(quotePriceAdjustments.quoteId, quoteId));
  return charges.map((c: any) => {
    const rows = receipts.filter((r: any) => r.chargeId === c.id);
    const valid = rows.filter((r: any) => r.status === "verified");
    const verified = valid.reduce((n: bigint, r: any) => n + moneyMinor(r.amount)!, 0n);
    const balance = moneyMinor(c.amount)! - verified;
    const { token, ...safe } = c;
    return { ...safe, hostedUrl: c.linkCreatedAt ? c.hostedUrl || `/api/additional-payment-requests/${token}` : null,
      verified: decimalMoney(verified), balance: decimalMoney(balance), receipts: rows,
      verifiedAt: valid.reduce((latest: Date | null, r: any) => !latest || r.verifiedAt > latest ? r.verifiedAt : latest, null),
      status: balance === 0n ? "paid" : cancellation || adjustments.some((a: any) => a.chargeId === c.id && a.status !== "awaiting_settlement") || quote?.userId !== c.customerId || !["sent", "confirmed"].includes(quote?.commercialStage || "") ? "closed" : c.expiresAt <= new Date() ? "expired" :
        verified > 0n ? "partially_paid" : c.sentAt ? "sent" : c.linkCreatedAt ? "ready" : "prepared" };
  });
}
export async function additionalChargeCommand(quoteId: string, input: unknown, actorId: string, transaction?: any) {
  const b = additionalChargeInput.parse(input);
  // Router also requires active quote management. Verification has separate authority.
  if (b.action === "verify") await requireFinanceAuthority(actorId, "verify");
  if (!await additionalChargeAuthority(actorId)) fail("Active quote management authority required", 403);
  const execute = async (tx: any) => {
    const q = await financeQuoteLock(tx, quoteId);
    if (!await additionalChargeAuthority(actorId, tx)) fail("Active quote management authority required", 403);
    await (await import("./quotePaymentReadiness")).requireAdjustmentStorage(tx);
    if (b.action === "verify") await requireFinanceAuthority(actorId, "verify", tx);
    await setAuditActor(tx, actorId, "additional_charge." + b.action);
    const fingerprint = createHash("sha256").update(canonical(b)).digest("hex");
    const operationKey = "key" in b ? `additional:${b.key}` : null;
    if (operationKey) {
      const previous = await tx.query.quoteBusinessActions.findFirst({ where: and(
        eq(quoteBusinessActions.quoteId, quoteId), eq(quoteBusinessActions.key, operationKey)) });
      if (previous) {
        if (previous.fingerprint !== fingerprint) fail("Operation key reused with a different payload");
        return previous.result;
      }
    }
    let result: any;
    let eventType = "additional_charge." + b.action;
    if (b.action === "create") {
      if (q.isPartial || !["sent", "confirmed"].includes(q.commercialStage || "")) fail("A submitted, sent or confirmed opportunity is required");
      if (await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, quoteId) }))
        fail("Cancellation obligations must be resolved before requesting additional charges");
      const offer = await tx.query.quoteOfferRevisions.findFirst({ where: and(eq(quoteOfferRevisions.id, b.offerRevisionId),
        eq(quoteOfferRevisions.quoteId, quoteId), eq(quoteOfferRevisions.version, q.priceProposalVersion)) });
      const state = offer ? await tx.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, offer.id) }) : null;
      if (!offer || !state?.acceptedAt || state.supersededAt || offer.currency !== b.currency) fail("Charge must reference the sent original offer and its currency");
      if (b.expiresAt <= new Date()) fail("Charge expiry must be in the future", 400);
      [result] = await tx.insert(quoteAdditionalCharges).values({ quoteId, customerId: q.userId, offerRevisionId: offer.id,
        amount: decimalMoney(moneyMinor(b.amount)!), currency: b.currency, concept: b.concept,
        paymentInstructions: b.paymentInstructions, expiresAt: b.expiresAt, token: randomBytes(32).toString("hex"), actorId }).returning();
    } else {
      const charge = await tx.query.quoteAdditionalCharges.findFirst({ where: and(eq(quoteAdditionalCharges.id, b.chargeId), eq(quoteAdditionalCharges.quoteId, quoteId)) });
      if (!charge) fail("Additional charge not found", 404);
      if (q.userId !== charge.customerId) fail("Customer changed; reconcile the original charge before proceeding");
      const adjustment = await tx.query.quotePriceAdjustments.findFirst({ where: eq(quotePriceAdjustments.chargeId, charge.id) });
      if (b.action !== "receipt" && adjustment && adjustment.status !== "awaiting_settlement")
        fail("This amendment is no longer payable; recorded funds require finance reconciliation");
      if (b.action === "verify") {
        const receipt = await tx.query.quoteAdditionalChargeReceipts.findFirst({ where: and(
          eq(quoteAdditionalChargeReceipts.id, b.receiptId), eq(quoteAdditionalChargeReceipts.chargeId, charge.id),
          eq(quoteAdditionalChargeReceipts.quoteId, quoteId)) });
        if (!receipt) fail("Charge receipt not found", 404);
        if (receipt.status === "verified") return receipt;
        if (!charge.linkCreatedAt || receipt.effectiveAt < charge.linkCreatedAt || receipt.effectiveAt >= charge.expiresAt ||
          receipt.effectiveAt > new Date() || charge.expiresAt <= new Date()) fail("Late or invalid payment chronology requires individual finance review");
        if (!["sent", "confirmed"].includes(q.commercialStage || "") ||
          await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, quoteId) }))
          fail("Closed or cancellation-pending charge requires individual finance review");
        const all = await tx.select().from(quoteAdditionalChargeReceipts).where(eq(quoteAdditionalChargeReceipts.chargeId, charge.id));
        const paid = all.filter((r: any) => r.status === "verified").reduce((n: bigint, r: any) => n + moneyMinor(r.amount)!, 0n);
        if (paid + moneyMinor(receipt.amount)! > moneyMinor(charge.amount)!) fail("Additional payment exceeds remaining charge balance");
        [result] = await tx.update(quoteAdditionalChargeReceipts).set({ status: "verified", verifiedBy: actorId, verifiedAt: new Date() })
          .where(eq(quoteAdditionalChargeReceipts.id, receipt.id)).returning();
        eventType = "additional_charge.verified";
      } else {
        if (b.action !== "receipt" && (charge.expiresAt <= new Date() || !["sent", "confirmed"].includes(q.commercialStage || "") ||
          await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, quoteId) })))
          fail("Charge is expired, closed or pending cancellation");
        if (b.action === "link") {
          if (charge.linkCreatedAt) fail("A payment request already exists; reuse its recorded link");
          [result] = await tx.update(quoteAdditionalCharges).set({ hostedUrl: b.hostedUrl ? authorizedManualUrl(b.hostedUrl) : null, linkCreatedAt: new Date() })
            .where(eq(quoteAdditionalCharges.id, charge.id)).returning();
        }
        if (b.action === "sent") {
          if (!charge.linkCreatedAt) fail("Create the payment request before recording sending evidence");
          if (charge.sentAt) fail("Sending evidence is already recorded");
          [result] = await tx.update(quoteAdditionalCharges).set({ sentAt: new Date() }).where(eq(quoteAdditionalCharges.id, charge.id)).returning();
        }
        if (b.action === "receipt") {
          if (b.currency !== charge.currency) fail("Receipt currency must match the additional charge", 400);
          await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"payment-reference:" + b.reference}, 0))`);
          // Prevent reusing original-offer funds as additional collection.
          if (await tx.query.quotePaymentReceipts.findFirst({ where: eq(quotePaymentReceipts.reference, b.reference) }))
            fail("Reference already belongs to an original-offer receipt");
          if (await tx.query.quoteAdditionalChargeReceipts.findFirst({ where: eq(quoteAdditionalChargeReceipts.reference, b.reference) }))
            fail("Reference already recorded for an additional charge");
          [result] = await tx.insert(quoteAdditionalChargeReceipts).values({ quoteId, chargeId: charge.id,
            amount: decimalMoney(moneyMinor(b.amount)!), currency: b.currency, reference: b.reference,
            evidenceReference: b.evidenceReference, effectiveAt: b.effectiveAt, actorId }).returning();
        }
      }
    }
    const entityId = result.id;
    await tx.insert(quoteFinanceEvents).values({ quoteId, entityId, type: eventType, actorId,
      reason: "reason" in b ? b.reason : b.action, evidenceReference: "evidenceReference" in b ? b.evidenceReference : null,
      data: b.action === "link" ? { authorization: b.authorization } : b.action === "sent" ? { reference: b.reference } : {} });
    await tx.insert(quoteActivityLog).values({ quoteId, actorId, actorType: "admin", actionType: eventType,
      description: eventType, metadata: { entityId } });
    // Never disclose the bearer token outside the finance read model.
    const { token, ...safe } = result;
    if (operationKey) await tx.insert(quoteBusinessActions).values({ quoteId, key: operationKey, fingerprint, result: safe });
    return safe;
  };
  return transaction ? execute(transaction) : db.transaction(execute);
}

/** Opaque, read-only bank-transfer request. Never claims a payment or executes a debit. */
export async function manualPaymentRequest(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) fail("Payment request not found", 404);
  const c = await db.query.quoteAdditionalCharges.findFirst({ where: eq(quoteAdditionalCharges.token, token) });
  if (!c?.linkCreatedAt || c.hostedUrl) fail("Payment request not found", 404);
  const q = await db.query.quotes.findFirst({ where: eq(quotes.id, c.quoteId) });
  const cancellation = await db.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, c.quoteId) });
  const view = (await additionalChargeRows(db, c.quoteId)).find((row: any) => row.id === c.id);
  const available = q && q.userId === c.customerId && ["sent", "confirmed"].includes(q.commercialStage || "") &&
    !cancellation && c.expiresAt > new Date() && view.balance !== "0.00" && view.status !== "closed";
  return { id: c.id, amount: c.amount, currency: c.currency, concept: c.concept,
    expiresAt: c.expiresAt, available, balance: view.balance,
    paymentInstructions: available ? c.paymentInstructions : null };
}

import { moneyMinor } from "./quoteLifecycle";
import { z } from "zod";

/** Proposed service terms live on the amendment, never on the confirmed service.
 * References document manual review/recalculation; they do not allocate resources. */
export const adjustmentTermsSchema = z.object({
  scope: z.string().trim().min(1).max(4000),
  inventory: z.string().trim().min(1).max(8000),
  allocation: z.string().trim().min(1).max(2000),
  requestedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => {
    const d = new Date(s + "T12:00:00Z");
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Enter a real calendar date").nullable(),
  hours: z.string().trim().min(1).max(1000),
  storage: z.string().trim().min(1).max(2000),
  subtotal: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/),
  taxes: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/),
  fees: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/),
  calculationEvidence: z.string().trim().min(1).max(2000),
  operationsEvidence: z.string().trim().min(1).max(2000),
}).strict();
export type AdjustmentTerms = z.infer<typeof adjustmentTermsSchema>;

export const OPEN_ADJUSTMENT_STATUSES = ["draft", "proposed", "awaiting_settlement"] as const;
export const REFUND_ACTIVE_STATUSES = ["pending_approval", "approved_pending_execution", "processing", "succeeded"] as const;

/** Exact signed two-decimal formatting. Money is never a floating-point value. */
export function signedMoney(minor: bigint): string {
  const neg = minor < 0n, abs = neg ? -minor : minor;
  return `${neg ? "-" : ""}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
}
export interface AdjustmentLedgerInput {
  currency: string; originalTotal: string; settledDifferences: string[];
  revisedTotal: string; verifiedOriginal: string; verifiedAdditional: string; executedRefunds: string;
}
export interface AdjustmentPreview {
  currency: string; originalTotal: string; agreedTotal: string; revisedTotal: string;
  originalDifference: string; difference: string; verifiedPaid: string; executedRefunds: string; netPaid: string;
  kind: "increase" | "decrease" | "none"; amountToCollect: string; amountToReturn: string;
}
/** Throws on unclear provenance: the settled agreement must reconcile with funds held. */
export function adjustmentPreview(i: AdjustmentLedgerInput): AdjustmentPreview {
  const m = (v: string, label: string) => { const r = moneyMinor(v); if (r === null) throw new Error(`Invalid ${label}`); return r; };
  const original = m(i.originalTotal, "original total"), revised = m(i.revisedTotal, "revised total");
  if (revised <= 0n) throw new Error("Revised total must be positive");
  let agreed = original;
  for (const d of i.settledDifferences) {
    const neg = d.startsWith("-"); const v = m(neg ? d.slice(1) : d, "settled difference"); agreed += neg ? -v : v;
  }
  const verifiedPaid = m(i.verifiedOriginal, "verified original") + m(i.verifiedAdditional, "verified additional");
  const refunds = m(i.executedRefunds, "executed refunds");
  const net = verifiedPaid - refunds;
  if (net !== agreed) throw new Error("Ledger does not reconcile with the settled agreement; finance review required");
  const delta = revised - agreed;
  const kind = delta > 0n ? "increase" : delta < 0n ? "decrease" : "none";
  return { currency: i.currency, originalTotal: signedMoney(original), agreedTotal: signedMoney(agreed),
    revisedTotal: signedMoney(revised), originalDifference: signedMoney(revised - original), difference: signedMoney(delta),
    verifiedPaid: signedMoney(verifiedPaid), executedRefunds: signedMoney(refunds), netPaid: signedMoney(net), kind,
    amountToCollect: signedMoney(delta > 0n ? delta : 0n), amountToReturn: signedMoney(delta < 0n ? -delta : 0n) };
}

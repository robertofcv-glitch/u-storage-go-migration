import { eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { moverProfiles, sourcingCommitments, quoteBids, dispatchAssignments, operationalServices, quotes,
  quotePaymentReceipts, quoteRefunds, quoteCancellations, quoteFinanceEvents, quoteAdditionalChargeReceipts } from "@shared/schema";
import { filterMoverFinance, type MoverFinanceRow, type MoverFinanceView } from "@shared/moverFinance";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value =>
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value);
export const moverFinanceFilters = z.object({
  from: day.optional(), to: day.optional(), currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  stage: z.string().min(1).max(100).optional(), exception: z.string().min(1).max(100).optional(),
}).strict().refine(value => !value.from || !value.to || value.from <= value.to, "Invalid date interval");
export class MoverFinanceError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
const iso = (value: Date | string | null | undefined) => value ? new Date(value).toISOString() : null;
const missingBasis = {
  earned: "Unknown: no approved recorded earning-recognition basis",
  due: "Unknown: no approved recorded payable schedule or due-date basis",
  settled: "Unknown: no authoritative Mover settlement/adjustment ledger",
  commission: "Not configured: no approved recorded contractual commission basis",
  net: "Unknown: commission, deductions and settlement basis are not configured",
};
/** No writes, financial commands, sample formulas or inferred settlements. All
 * reads share one snapshot; optional historical schemas fail visibly per source. */
export async function readMoverFinance(companyId: string, input: unknown): Promise<MoverFinanceView> {
  const filters = moverFinanceFilters.parse(input);
  return db.transaction(async tx => {
    const [company] = await tx.select({ id: moverProfiles.id, companyName: moverProfiles.companyName,
      internal: moverProfiles.isInternal }).from(moverProfiles).where(eq(moverProfiles.id, companyId));
    if (!company) throw new MoverFinanceError("Mover not found", 404);
    const sources: MoverFinanceView["sources"] = [];
    // Savepoints allow a missing optional relation/column to remain unavailable,
    // not an empty successful read. Unexpected DB errors still fail explicitly.
    async function source<T>(name: string, query: (executor: any) => Promise<T[]>): Promise<T[]> {
      try {
        const result = await tx.transaction(query);
        sources.push({ source: name, state: "available", reason: "Source records read; not proof of Mover payment" });
        return result;
      } catch (error: any) {
        const code = error.cause?.code || error.code;
        if (!["42P01", "42703"].includes(code)) throw error;
        sources.push({ source: name, state: "unavailable", reason: "Required source table or columns are not installed" });
        return [];
      }
    }
    const commitments = await source<any>("sourcing_commitments", executor => executor.select({
      id: sourcingCommitments.id, quoteId: sourcingCommitments.quoteId, status: sourcingCommitments.status,
      compensation: sourcingCommitments.compensation, currency: sourcingCommitments.currency, terms: sourcingCommitments.terms,
      current: sourcingCommitments.current, createdAt: sourcingCommitments.createdAt, startsAt: sourcingCommitments.startsAt,
      endsAt: sourcingCommitments.endsAt, timezone: sourcingCommitments.timezone,
    }).from(sourcingCommitments).where(eq(sourcingCommitments.moverProfileId, companyId)));
    const bids = await source<any>("quote_bids", executor => executor.select({
      id: quoteBids.id, quoteId: quoteBids.quoteId, status: quoteBids.status, amount: quoteBids.amount,
      currency: quoteBids.currency, submittedAt: quoteBids.submittedAt, terms: quoteBids.bidTerms,
    }).from(quoteBids).where(eq(quoteBids.moverProfileId, companyId)));
    const assignments = await source<any>("dispatch_assignments", executor => executor.select({
      id: dispatchAssignments.id, quoteId: dispatchAssignments.quoteId, status: dispatchAssignments.status,
      commitmentId: dispatchAssignments.sourcingCommitmentId, createdAt: dispatchAssignments.createdAt,
    }).from(dispatchAssignments).where(eq(dispatchAssignments.moverProfileId, companyId)));
    const quoteIds = [...new Set<string>([...commitments, ...bids, ...assignments].map(row => row.quoteId))];
    const quoteRows = await source<any>("quotes", executor => executor.select({
      id: quotes.id, stage: quotes.commercialStage,
    }).from(quotes).where(inArray(quotes.id, quoteIds)));
    const services = await source<any>("operational_services", executor => executor.select({
      assignmentId: operationalServices.assignmentId, stage: operationalServices.stage,
    }).from(operationalServices).where(inArray(operationalServices.assignmentId, assignments.map(a => a.id))));
    const cancellations = await source<any>("quote_cancellations", executor => executor.select({
      quoteId: quoteCancellations.quoteId, status: quoteCancellations.status,
    }).from(quoteCancellations).where(inArray(quoteCancellations.quoteId, quoteIds)));
    const receipts = await source<any>("quote_payment_receipts", executor => executor.select({
      id: quotePaymentReceipts.id, quoteId: quotePaymentReceipts.quoteId, amount: quotePaymentReceipts.amount,
      currency: quotePaymentReceipts.currency, status: quotePaymentReceipts.status, effectiveAt: quotePaymentReceipts.effectiveAt,
    }).from(quotePaymentReceipts).where(inArray(quotePaymentReceipts.quoteId, quoteIds)));
    const additional = await source<any>("quote_additional_charge_receipts", executor => executor.select({
      id: quoteAdditionalChargeReceipts.id, quoteId: quoteAdditionalChargeReceipts.quoteId, amount: quoteAdditionalChargeReceipts.amount,
      currency: quoteAdditionalChargeReceipts.currency, status: quoteAdditionalChargeReceipts.status,
      effectiveAt: quoteAdditionalChargeReceipts.effectiveAt,
    }).from(quoteAdditionalChargeReceipts).where(inArray(quoteAdditionalChargeReceipts.quoteId, quoteIds)));
    // Refund currency is pinned by its cancellation calculation, not today's quote.
    const refunds = await source<any>("quote_refunds", executor => executor.select({
      id: quoteRefunds.id, quoteId: quoteRefunds.quoteId, amount: quoteRefunds.amount, status: quoteRefunds.status,
      createdAt: quoteRefunds.createdAt, currency: sql<string | null>`${quoteCancellations.calculation}->>'currency'`,
    }).from(quoteRefunds).leftJoin(quoteCancellations, eq(quoteCancellations.id, quoteRefunds.cancellationId))
      .where(inArray(quoteRefunds.quoteId, quoteIds)));
    const adjustments = await source<any>("quote_finance_events", executor => executor.select({
      id: quoteFinanceEvents.id, quoteId: quoteFinanceEvents.quoteId, type: quoteFinanceEvents.type, createdAt: quoteFinanceEvents.createdAt,
    }).from(quoteFinanceEvents).where(inArray(quoteFinanceEvents.quoteId, quoteIds)));
    const reversals = adjustments.filter(row => ["toku.refunded", "toku.chargeback", "toku.chargeback_reversed"].includes(row.type));
    const base = (sourceType: MoverFinanceRow["source"], record: any): MoverFinanceRow => ({
      id: `${sourceType}:${record.id}`, source: sourceType, sourceId: record.id, quoteId: record.quoteId,
      stage: record.status, recordedAt: iso(record.createdAt), periodBasis: "recorded_at", amount: null, currency: null,
      basis: "", terms: null, current: null, internal: company.internal, serviceWindow: null,
      serviceStage: null, exceptions: [], earned: null, due: null, settled: null, commission: null, net: null,
    });
    const rows: MoverFinanceRow[] = [];
    for (const c of commitments) {
      const assignment = assignments.find(a => a.commitmentId === c.id);
      rows.push({ ...base("sourcing_commitment", c), amount: c.compensation, currency: c.currency, current: c.current,
        basis: c.status === "accepted" ? "Accepted Mover compensation; not earned, due or paid" : "Proposed Mover compensation; not earned, due or paid",
        terms: c.terms, serviceWindow: { startsAt: iso(c.startsAt)!, endsAt: iso(c.endsAt)!, timezone: c.timezone },
        serviceStage: services.find(s => s.assignmentId === assignment?.id)?.stage || null,
        exceptions: ["missing_earned_basis", "missing_settlement_basis", "missing_commission_basis"] });
    }
    for (const bid of bids) rows.push({ ...base("bid", bid), amount: bid.amount, currency: bid.currency,
      recordedAt: iso(bid.submittedAt), periodBasis: "submitted_at",
      basis: "Mover bid proposal only; selection or acceptance is not payment",
      terms: typeof bid.terms?.amountBasis === "string" ? bid.terms.amountBasis : null,
      exceptions: ["proposal_only"] });
    for (const a of assignments.filter(a => !commitments.some(c => c.id === a.commitmentId))) rows.push({
      ...base("assignment", a), basis: "Operational assignment only; compensation basis missing",
      serviceStage: services.find(s => s.assignmentId === a.id)?.stage || null,
      exceptions: ["missing_compensation_basis", "missing_earned_basis", "missing_settlement_basis"],
    });
    for (const [list, sourceType] of [[receipts, "customer_receipt"], [additional, "customer_additional_receipt"]] as const)
      for (const receipt of list) rows.push({ ...base(sourceType, receipt), amount: receipt.amount, currency: receipt.currency,
        recordedAt: iso(receipt.effectiveAt), periodBasis: "effective_at",
        basis: "Customer funds context only; never Mover income or settlement",
        exceptions: receipt.status === "verified" ? ["customer_context_only"] : ["customer_context_only", "customer_payment_review"] });
    for (const refund of refunds) rows.push({ ...base("customer_refund", refund), amount: refund.amount, currency: refund.currency,
      basis: "Customer refund context only; not a Mover deduction or settlement",
      exceptions: ["customer_context_only", "customer_refund"] });
    for (const adjustment of reversals) rows.push({ ...base("customer_adjustment", adjustment), stage: adjustment.type,
      basis: "Customer reversal event; no authoritative amount in event record; not a Mover adjustment",
      exceptions: ["customer_context_only", "customer_reversal"] });
    for (const row of rows) {
      if (company.internal) row.basis = `Internal fleet accounting — ${row.basis}; no external commission inferred`;
      if (cancellations.some(c => c.quoteId === row.quoteId) || quoteRows.some(q => q.id === row.quoteId && q.stage === "cancelled"))
        row.exceptions.push("cancellation_review");
      if (reversals.some(r => r.quoteId === row.quoteId)) row.exceptions.push("customer_reversal");
      if (row.source === "sourcing_commitment" && receipts.some(r => r.quoteId === row.quoteId && r.currency !== row.currency))
        row.exceptions.push("currency_mismatch");
      if (sources.some(s => s.state === "unavailable")) row.exceptions.push("incomplete_sources");
      row.exceptions = [...new Set(row.exceptions)];
    }
    sources.push(...["mover_earned_due", "mover_settlements_adjustments", "contractual_commission"].map(name => ({
      source: name, state: "not_configured" as const, reason: "No approved authoritative recorded basis exists; never inferred from customer finance or service completion",
    })));
    return { companyId, companyName: company.companyName, internal: company.internal,
      rows: filterMoverFinance(rows, filters).sort((a, b) => (b.recordedAt || "").localeCompare(a.recordedAt || "") || a.id.localeCompare(b.id)),
      sources, period: { from: filters.from || null, to: filters.to || null,
        basis: "Inclusive UTC dates of each source's recorded_at, submitted_at or effective_at; not an earning period" },
      totals: null, missingBasis };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

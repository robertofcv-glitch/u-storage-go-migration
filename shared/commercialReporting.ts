import { administrativeWorkStage } from "./quoteAdministrativeProgression";
import { classifyHistoricalQuote, hasFullVerifiedPayment, hasReviewedFullPayment, type CommercialState } from "./quoteLifecycle";
import type { QuoteFunnelReport } from "./quoteFunnel";
import { isSalesDraft } from "./quoteSalesWorkspace";

type Row = Record<string, any>;
export const isSubmittedOpportunity = (q: Row): boolean =>
  !isSalesDraft({ ...q, id: q.id ?? q.quoteId ?? "" });

/** Commercial success is a Sales stage, not a claim of verified money or
 * physical completion. Both closed-success substates count once. */
export function commercialConversionStage(q: Row): "confirmed" | "completed" | null {
  if (!isSubmittedOpportunity(q)) return null;
  const stage = administrativeWorkStage(q.commercialState ?? q.commercialStage ?? "needs_review", q);
  return stage === "confirmed" || stage === "completed" ? stage : null;
}

/** Compatibility summaries come from the same evidence-backed report, not a
 * second operational-status query. Currency totals are never averaged together. */
export function quoteReportingSummary(report: QuoteFunnelReport) {
  const counts = new Map<string, number>();
  for (const q of new Map(report.opportunities.map(q => [q.id, q])).values())
    counts.set(q.stage, (counts.get(q.stage) || 0) + 1);
  return {
    totalQuotes: report.submitted,
    quotesByStatus: [...counts].map(([status, count]) => ({ status, count })),
    movesCompleted: report.salesResults?.completed ?? null,
    conversionRate: report.submitted
      ? (report.commercialConversions ?? ((counts.get("confirmed") || 0) +
        (counts.get("completed") || 0))) / report.submitted * 100 : 0,
    totalRevenue: report.revenue.find(r => r.currency === "MXN")?.netRetained ?? "0.00",
    averageQuoteValue: null,
  };
}

/** Presentation only. Prefer the server's evidence-backed classification; raw
 * legacy operational labels never prove a commercial outcome. */
export function reportingWorkStage(q: Row, classified?: CommercialState): CommercialState {
  if (!isSubmittedOpportunity(q)) return "draft";
  const stage = classified ?? q.commercialState ?? classifyHistoricalQuote(q, {
    currentSend: false, fullyPaid: false, successfulServiceCompletion: false,
  }).stage;
  return administrativeWorkStage(stage, q);
}

export type ReportingFinance = {
  offers: Row[]; receipts: Row[]; decisions: Row[]; events: Row[];
  services: Row[]; collections: Row[];
};

/** Historical paid conversion, not current stage placement or a command gate.
 * A retained successful booking command already checked payment/acceptance.
 * Keep that credit through revised offers, refunds and later cancellation. */
export function verifiedReportingConversion(q: Row, finance: ReportingFinance, now: Date): boolean {
  const id = q.quoteId ?? q.id;
  const observed = (value: unknown) => {
    const time = value ? new Date(value as string).getTime() : NaN;
    return Number.isFinite(time) && time <= now.getTime();
  };
  if (!observed(q.commercialConfirmedAt)) return false;
  if (finance.events.some(e => e.quoteId === id && observed(e.createdAt) &&
    e.type === "payment.confirmed" && e.reason === "full_verified_payment")) return true;
  const offer = finance.offers.find(o => o.quoteId === id && o.version === q.priceProposalVersion);
  if (!offer) return false;
  const receipts = finance.receipts.filter(r => r.quoteId === id);
  if (receipts.some(r => r.status === "verified" && !observed(r.verifiedAt))) return false;
  if (offer.reviewed || offer.snapshot) return hasReviewedFullPayment(offer as any, receipts as any,
    !!q.userId && finance.decisions.some(d => d.quoteId === id && d.offerRevisionId === offer.id &&
      d.decision === "accepted" && d.actorId === q.userId && (!d.createdAt || observed(d.createdAt))));
  return finance.services.filter(s => s.quoteId === id).some(s => finance.collections.some(c =>
    c.serviceId === s.id && c.offerRevisionId === offer.id && observed(c.verifiedAt) &&
    hasFullVerifiedPayment({ priceProposalAmount: offer.amount, priceProposalCurrency: offer.currency }, c)));
}

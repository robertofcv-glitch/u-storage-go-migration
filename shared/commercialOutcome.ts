import { moneyMinor } from "./quoteLifecycle";
import { LOST_REASONS } from "./quoteFinance";
import { reportingWorkStage } from "./commercialReporting";

// Deliberately not a settings switch: a separately approved calculation and
// reviewed activation change are required before positive cancellation credit.
export const CANCELLATION_SALES_POLICY = "pending_owner_approval" as const;
export type CommercialOutcomeReport = {
  basis: "submission_cohort_utc";
  attribution: "owner_at_original_confirmation";
  cancellationPolicy: typeof CANCELLATION_SALES_POLICY;
  bookings: number;
  completed: number;
  creditedSales: number;
  cancellationSales: number;
  cancellationPending: number;
  reviewNeeded: number;
  closedOutcomes: { confirmed: number; completed: number; lost: number; cancelled: number; total: number };
  lossReasons: Array<{ reasonCode: string; count: number }>;
  currencies: Array<{ currency: string; completedContractValue: string | null; cancellationSalesAmount: null;
    pendingCancellationCount: number; financialReviewCount: number }>;
  owners: Array<{ id: string; bookings: number; completed: number; creditedSales: number; cancellationPending: number }>;
  compatibility: Array<{ quoteId: string; serviceId: string | null; classification: string }>;
};
type Row = Record<string, any>;
const decimal = (n: bigint) => `${n / 100n}.${String(n % 100n).padStart(2, "0")}`;

/** Evidence rows supplied by server reads are cross-checked against immutable
 * physical performance. Both funnel and sales results use this same predicate.
 */
export function hasVerifiedServiceCompletion(q: Row, evidence?: Row, service?: Row | null): boolean {
  const time = (value: unknown) => value ? new Date(value as string).getTime() : NaN;
  const completedAt = time(evidence?.completedAt);
  return q.commercialStage === "completed" && !!q.commercialConfirmedAt &&
    !!evidence?.actorId && !!evidence.evidenceReference && evidence.quoteId === q.id &&
    !!service && service.quoteId === q.id && service.id === evidence.serviceId && service.stage === "service_performed" &&
    Number.isFinite(completedAt) && time(service.finishedAt) === completedAt && time(service.completedAt) === completedAt;
}

/** Read-only, unique-quote results over the already-filtered submission cohort.
 * No scheduled/finished timestamp, legacy label or current assignee earns credit.
 * Cash, refund obligations and contracted completed-service value are distinct.
 */
export function commercialOutcomeReport(input: {
  quotes: Row[]; services: Row[]; completions: Row[]; offers: Row[]; receipts: Row[];
  cancellations: Row[]; refunds: Row[]; financeEvents: Row[]; additionalReceipts?: Row[]; collections?: Row[];
  workStages?: Record<string, string>;
}): CommercialOutcomeReport {
  const result: CommercialOutcomeReport = { basis: "submission_cohort_utc", attribution: "owner_at_original_confirmation",
    cancellationPolicy: CANCELLATION_SALES_POLICY, bookings: 0, completed: 0, creditedSales: 0,
    cancellationSales: 0, cancellationPending: 0, reviewNeeded: 0, currencies: [], owners: [], compatibility: [],
    closedOutcomes: { confirmed: 0, completed: 0, lost: 0, cancelled: 0, total: 0 }, lossReasons: [] };
  const lossReasons = new Map<string, number>();
  const currencies = new Map<string, { currency: string; value: bigint; valueUnknown: boolean; pending: number; review: number }>();
  const currencyRow = (currency: string) => {
    if (!currencies.has(currency)) currencies.set(currency, { currency, value: 0n, valueUnknown: false, pending: 0, review: 0 });
    return currencies.get(currency)!;
  };
  const owners = new Map<string, CommercialOutcomeReport["owners"][number]>();
  for (const q of new Map(input.quotes.map(q => [q.id, q])).values()) {
    const services = input.services.filter(s => s.quoteId === q.id);
    const s = services.length === 1 ? services[0] : null;
    const evidence = input.completions.find(c => c.quoteId === q.id && c.serviceId === s?.id && c.actorId && c.evidenceReference && c.completedAt);
    const completed = hasVerifiedServiceCompletion(q, evidence, s);
    const stage = input.workStages?.[q.id] ?? reportingWorkStage(q, completed ? "completed" : undefined);
    // Presentation counts are current unique-quote classifications, not a new
    // recognition formula. Missing completion evidence stays a review conflict.
    if (["confirmed", "lost", "cancelled"].includes(stage) || (stage === "completed" && completed)) {
      result.closedOutcomes[stage as "confirmed" | "completed" | "lost" | "cancelled"]++;
      result.closedOutcomes.total++;
    }
    if (stage === "lost") {
      const reason = (LOST_REASONS as readonly string[]).includes(q.commercialClosedReason) ? q.commercialClosedReason : "uncategorized";
      lossReasons.set(reason, (lossReasons.get(reason) || 0) + 1);
    }
    const booked = q.commercialStage === "confirmed" && !!q.commercialConfirmedAt && !!s &&
      !["finished", "completed", "post_service", "service_performed", "closed", "cancelled"].includes(s.stage);
    const cancelled = q.commercialStage === "cancelled" && !!q.commercialConfirmedAt && s?.stage === "cancelled";
    const c = input.cancellations.find(c => c.quoteId === q.id && c.status === "cancelled" && c.approvedBy);
    const offer = input.offers.find(o => o.quoteId === q.id && o.version === q.priceProposalVersion);
    const currency = offer?.currency || c?.calculation?.currency || q.priceProposalCurrency || "unknown";
    const money = currencyRow(currency);
    const id = q.ownerAtConfirmationId || "unassigned";
    if (!owners.has(id)) owners.set(id, { id, bookings: 0, completed: 0, creditedSales: 0, cancellationPending: 0 });
    const owner = owners.get(id)!;
    if (booked) { result.bookings++; owner.bookings++; }
    if (completed) {
      result.completed++; result.creditedSales++; owner.completed++; owner.creditedSales++;
      const value = moneyMinor(offer?.amount);
      if (value !== null) money.value += value;
      else money.valueUnknown = true;
    }
    const receipts = input.receipts.filter(r => r.quoteId === q.id);
    const reversal = input.financeEvents.some(e => e.quoteId === q.id && ["toku.refunded", "toku.chargeback", "toku.chargeback_reversed"].includes(e.type));
    const reviewCurrencies = new Set<string>();
    if (reversal || c?.calculation?.eligibility === "pending_finance_review") reviewCurrencies.add(currency);
    for (const r of receipts) {
      if (!["verified", "duplicate_replay"].includes(r.status) || r.offerRevisionId !== offer?.id || r.currency !== currency)
        reviewCurrencies.add(r.currency || "unknown");
    }
    for (const r of input.additionalReceipts || []) if (r.quoteId === q.id) reviewCurrencies.add(r.currency || "unknown");
    if (offer && receipts.filter(r => r.status === "verified" && r.currency === currency)
      .reduce((n, r) => n + (moneyMinor(r.amount) || 0n), 0n) > (moneyMinor(offer.amount) || 0n)) reviewCurrencies.add(currency);
    for (const collection of input.collections || []) if (services.some(s => s.id === collection.serviceId) &&
      collection.status !== "verified" && (collection.verifiedAt || collection.refundedAt || collection.status === "refunded"))
      reviewCurrencies.add(collection.currency || currency);
    const financialReview = reviewCurrencies.size > 0;
    for (const code of reviewCurrencies) currencyRow(code).review++;
    if (cancelled && c) {
      const paid = moneyMinor(c.calculation?.paid);
      const due = moneyMinor(c.refundAmount);
      const returned = input.refunds.filter(r => r.quoteId === q.id && r.cancellationId === c.id && r.status === "succeeded")
        .reduce((n, r) => n + (moneyMinor(r.amount) || 0n), 0n);
      // Authoritative full return has no sales credit. All other cancellation
      // amounts remain unknown until the distinct sales-credit policy is approved.
      const fullyReturned = !financialReview && paid !== null && paid > 0n && due !== null && returned >= paid;
      if (!fullyReturned) { result.cancellationPending++; owner.cancellationPending++; money.pending++; }
    }
    let classification: string | null = null;
    if (completed) classification = "verified_command_completion";
    else if (services.some(s => ["finished", "completed", "post_service", "service_performed", "closed"].includes(s.stage))) classification = "historical_finished_service_requires_reconciliation";
    else if (q.commercialStage === "completed") classification = "missing_or_inconsistent_completion_evidence";
    else if (q.commercialStage === "cancelled" && (!cancelled || !c)) classification = "legacy_cancellation_requires_review";
    else if (q.commercialStage === "confirmed" && !booked) classification = "inconsistent_booking_handoff";
    if (classification) {
      result.compatibility.push({ quoteId: q.id, serviceId: s?.id || null, classification });
      if (classification !== "verified_command_completion") result.reviewNeeded++;
    }
  }
  result.currencies = [...currencies.values()].map(r => ({ currency: r.currency, completedContractValue: r.valueUnknown ? null : decimal(r.value),
    cancellationSalesAmount: null, pendingCancellationCount: r.pending, financialReviewCount: r.review }));
  result.owners = [...owners.values()].filter(o => o.bookings || o.completed || o.cancellationPending);
  result.lossReasons = [...lossReasons].map(([reasonCode, count]) => ({ reasonCode, count }));
  return result;
}

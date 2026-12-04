/** Commercial state is independent of dispatch and raw historical statuses. */
export const COMMERCIAL_STAGES = ["submitted_new", "under_review", "sent", "confirmed", "completed", "cancelled", "lost"] as const;
export type CommercialStage = typeof COMMERCIAL_STAGES[number];
// needs_review is an internal evidence-conflict sentinel, never a visible stage.
export type CommercialState = CommercialStage | "draft" | "needs_review";

/** A cancelled paid quote still retains its original payment obligations. */
export function hasCommercialConfirmation(quote?: { commercialStage?: string | null; commercialConfirmedAt?: unknown } | null): boolean {
  return !!quote && (quote.commercialStage === "confirmed" || !!quote.commercialConfirmedAt);
}
export const COMMERCIAL_LABELS: Record<CommercialState, { en: string; es: string }> = {
  // Iniciada is the visible first stage; the persisted draft state is unchanged.
  draft: { en: "Started", es: "Iniciada" },
  // Compatibility for internal evidence-conflict classifications, not a queue.
  needs_review: { en: "New", es: "Nueva" },
  submitted_new: { en: "New", es: "Nueva" },
  under_review: { en: "In review", es: "En revisión" },
  sent: { en: "Sent to customer", es: "Enviada al cliente" },
  confirmed: { en: "Closed – Booked", es: "Cerrada – Programada" },
  completed: { en: "Closed – Performed", es: "Cerrada – Realizada" },
  cancelled: { en: "Closed – Cancelled", es: "Cerrada – Cancelada" },
  lost: { en: "Closed – Lost", es: "Cerrada – Perdida" },
};

/** Presentation only: persisted/API stages and financial authority stay intact. */
export const CLOSED_COMMERCIAL_STAGES = ["confirmed", "completed", "lost", "cancelled"] as const;
export const COMMERCIAL_GROUP_LABELS = { ...COMMERCIAL_LABELS, closed: { es: "Cerrada", en: "Closed" } };
export function commercialGroup(stage: CommercialState): Exclude<CommercialState, typeof CLOSED_COMMERCIAL_STAGES[number]> | "closed" {
  return (CLOSED_COMMERCIAL_STAGES as readonly string[]).includes(stage) ? "closed" : stage as Exclude<CommercialState, typeof CLOSED_COMMERCIAL_STAGES[number]>;
}

/** Never round a payment up, accept exponent notation or compare floating money. */
export function moneyMinor(value: unknown): bigint | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  return match ? BigInt(match[1]) * 100n + BigInt((match[2] || "").padEnd(2, "0")) : null;
}

export function hasFullVerifiedPayment(
  quote: { finalPrice?: unknown; priceProposalAmount?: unknown; priceProposalCurrency?: string | null; estimatedCurrency?: string | null },
  collection?: { status?: string; amount?: unknown; currency?: string | null; verifiedAt?: unknown } | null,
): boolean {
  const total = moneyMinor(quote.priceProposalAmount ?? quote.finalPrice);
  const paid = moneyMinor(collection?.amount);
  const currency = quote.priceProposalCurrency || quote.estimatedCurrency;
  return !!collection && collection.status === "verified" && !!collection.verifiedAt &&
    total !== null && total > 0n && paid !== null && paid >= total &&
    !!currency && collection.currency === currency;
}

/** Reviewed offers deliberately hold overpayments and unresolved receipts for
 * reconciliation. This is the same gate used by commands and reporting. */
export function hasReviewedFullPayment(
  offer: { id: string; amount: unknown; currency: string } | null | undefined,
  receipts: Array<{ offerRevisionId: string; currency: string; status: string; amount: unknown; verifiedAt?: unknown; verifiedBy?: unknown }>,
  acknowledged: boolean,
): boolean {
  const total = moneyMinor(offer?.amount);
  if (!offer || total === null || total <= 0n || !acknowledged ||
    receipts.some(r => !["verified", "duplicate_replay"].includes(r.status))) return false;
  const paid = receipts.filter(r => r.offerRevisionId === offer.id && r.currency === offer.currency &&
    r.status === "verified" && r.verifiedAt && r.verifiedBy)
    .reduce((n, r) => n + (moneyMinor(r.amount) || 0n), 0n);
  return paid === total;
}

export type LifecycleEvidence = {
  currentSend: boolean;
  fullyPaid: boolean;
  hasFundsOrUncertainty: boolean;
  reason?: string;
  paidCancellationAuthorized?: boolean;
  successfulServiceCompletion?: boolean;
  cancelled?: boolean;
  previouslyConfirmed?: boolean;
};

export function transitionBlockedReason(from: CommercialState, to: CommercialStage, e: LifecycleEvidence): string | null {
  if (from === "draft") return "Submit the draft before entering the sales funnel";
  if (from === "needs_review") return "Historical evidence must be reconciled before changing commercial state";
  if (from === to) return null;
  if (to === "completed") return from === "confirmed" && e.successfulServiceCompletion
    ? null : "Successful completion of the linked confirmed service is required";
  if (to === "cancelled" && from !== "confirmed") return "Only a previously confirmed linked service can be cancelled; unpaid withdrawals use Lost";
  if (to === "submitted_new") return "Submitted New is only established by submission";
  if (to === "lost" && e.hasFundsOrUncertainty) return "Paid, partial or uncertain funds require finance review; this quote cannot be Lost";
  if (["lost", "cancelled"].includes(to) && !e.reason?.trim()) return "A structured closure reason is required";
  if (from === "confirmed" && to === "cancelled") {
    return e.paidCancellationAuthorized ? null : "Paid cancellation requires an approved policy-aware cancellation action";
  }
  if (["confirmed", "completed", "cancelled", "lost"].includes(from)) return "Use controlled reopening; generic stage edits cannot reopen a closed quote";
  if (to === "sent" && !e.currentSend) return "Current-version successful customer delivery evidence is required";
  if (to === "confirmed" && !e.fullyPaid) return "Verified payment must cover 100% of the final total in the quoted currency";
  if (to === "under_review" && from === "sent") return "Use controlled reopening to invalidate the previous offer";
  return null;
}

/** A fallback is workflow classification, never a new submission or evidence of
 * no obligations. Review entry tolerates unavailable optional evidence; later
 * commercial commands must still load their own authoritative evidence. */
export function classifyHistoricalQuote(q: {
  isPartial?: boolean | null; workflowStatus?: string | null; commercialStage?: string | null;
}, e: Pick<LifecycleEvidence, "currentSend" | "fullyPaid" | "successfulServiceCompletion" | "cancelled" | "previouslyConfirmed">): { stage: CommercialState; ambiguous: boolean; reason: string; fallback?: boolean } {
  if (q.commercialStage === "completed" && !e.successfulServiceCompletion)
    return { stage: "needs_review", ambiguous: true, reason: "missing_successful_service_completion_evidence" };
  if (q.commercialStage && [...COMMERCIAL_STAGES, "draft"].includes(q.commercialStage as any))
    return { stage: q.commercialStage as CommercialState, ambiguous: false, reason: "explicit_commercial_state" };
  if (q.isPartial) return { stage: "draft", ambiguous: false, reason: "unfinished_draft" };
  if (e.cancelled) return { stage: "cancelled", ambiguous: false, reason: "authoritative_cancellation" };
  if (e.successfulServiceCompletion) return { stage: "completed", ambiguous: false, reason: "successful_service_completion" };
  if (e.previouslyConfirmed || e.fullyPaid)
    return { stage: "confirmed", ambiguous: false, reason: "verified_confirmation_evidence" };
  if (e.currentSend) return { stage: "sent", ambiguous: false, reason: "current_send_evidence" };
  return { stage: "submitted_new", ambiguous: true, fallback: true, reason: "unresolved_workflow_classification" };
}

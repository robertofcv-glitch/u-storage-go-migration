import { COMMERCIAL_STAGES, commercialGroup, type CommercialStage, type CommercialState } from "./quoteLifecycle";
import { administrativePlacement } from "./quoteAdministrativeProgression";

export type SalesStage = CommercialStage | "draft";
export type SalesClosedGroup = "closed_success" | "closed_loss";
export const SALES_CLOSED_GROUP_LABELS: Record<SalesClosedGroup, { es: string; en: string }> = {
  closed_success: { es: "Cerradas – Programadas y realizadas", en: "Closed – Booked and performed" },
  closed_loss: { es: "Cerradas – Perdidas y canceladas", en: "Closed – Lost and cancelled" },
};
export function salesClosedGroup(stage: SalesStage): SalesClosedGroup | null {
  if (stage === "confirmed" || stage === "completed") return "closed_success";
  if (stage === "lost" || stage === "cancelled") return "closed_loss";
  return null;
}
export const SALES_STAGES: SalesStage[] = ["draft", ...COMMERCIAL_STAGES];
export const SALES_STAGE_COLORS: Record<SalesStage, string> = {
  draft: "#796089",
  submitted_new: "#603080", under_review: "#a35400", sent: "#265fa6",
  confirmed: "#157347", completed: "#12605a", cancelled: "#b42338", lost: "#63576e",
};
export type SalesQuoteLike = {
  id: string;
  isPartial?: boolean | null;
  commercialStage?: string | null;
  commercialState?: CommercialState | string | null;
  commercialEvidenceUnavailable?: boolean;
  advancedWithoutSending?: boolean;
  finalReview?: any;
};

/** The read projection (or explicit persisted commercial stage) takes precedence
 * over stale partial flags. Historical operational labels are not evidence. */
export function isSalesDraft(q: SalesQuoteLike): boolean {
  if (q.commercialState === "draft") return true;
  if (COMMERCIAL_STAGES.includes(q.commercialState as CommercialStage)) return false;
  if (q.commercialState == null && COMMERCIAL_STAGES.includes(q.commercialStage as CommercialStage)) return false;
  return q.isPartial === true || q.commercialStage === "draft";
}

export function salesStage(q: SalesQuoteLike): SalesStage {
  if (isSalesDraft(q)) return "draft";
  // Same next-step work queue as the quote page, explicitly labelled as not
  // sent. This never changes commercialState, delivery evidence or payment authority.
  const placement = administrativePlacement(q);
  if (placement) return placement;
  const state = q.commercialState ?? q.commercialStage;
  if (COMMERCIAL_STAGES.includes(state as CommercialStage)) return state as CommercialStage;
  // Includes evidence-conflicted completions and old API responses. This is
  // display placement only; never feed it back into command authorization.
  return "submitted_new";
}

/** Retired shared links and export requests select the full Nueva queue. */
export function normalizeSalesStageFilter(filter: string): string {
  return filter === "needs_review" ? "submitted_new" : filter;
}

/** An advisory placement is not proof of payment or service performance. */
export function salesAdministrativeOutcome(q: SalesQuoteLike): boolean {
  const placement = administrativePlacement(q);
  return placement === "confirmed" || placement === "lost";
}

export function partitionSalesQuotes<T extends SalesQuoteLike>(quotes: T[], assistedDrafts: T[] = []): { drafts: T[]; submitted: T[] } {
  const unique = new Map<string, T>();
  for (const q of quotes) {
    const prior = unique.get(q.id);
    if (!prior || isSalesDraft(prior) || !isSalesDraft(q)) unique.set(q.id, q);
  }
  const submitted = [...unique.values()].filter(q => !isSalesDraft(q));
  // The authorized assisted endpoint supplies unfinished records. A newer
  // submitted list record always wins over a stale assisted-draft cache.
  for (const q of assistedDrafts) if (!unique.has(q.id)) unique.set(q.id, { ...q, isPartial: true });
  const submittedIds = new Set(submitted.map(q => q.id));
  return { submitted, drafts: [...unique.values()].filter(q => !submittedIds.has(q.id)) };
}

export function salesStageCounts(quotes: SalesQuoteLike[]): Record<SalesStage, number> {
  const counts = Object.fromEntries(SALES_STAGES.map(stage => [stage, 0])) as Record<SalesStage, number>;
  for (const q of new Map(quotes.map(q => [q.id, q])).values()) counts[salesStage(q)]++;
  return counts;
}

export function salesSummary(quotes: SalesQuoteLike[]) {
  const c = salesStageCounts(quotes);
  // Started requests are visible in the team worklist, never counted as sales
  // submissions, verified personal credit, or conversion.
  return { total: Object.values(c).reduce((a, b) => a + b, 0) - c.draft,
    active: c.submitted_new + c.under_review + c.sent, booked: c.confirmed, won: c.completed,
    closed: c.confirmed + c.completed + c.cancelled + c.lost };
}

export function matchesSalesStage(q: SalesQuoteLike, filter: string): boolean {
  filter = normalizeSalesStageFilter(filter);
  const stage = salesStage(q);
  return filter === "all" || stage === filter ||
    (filter === "active" && ["submitted_new", "under_review", "sent"].includes(stage)) ||
    (filter === "booked" && stage === "confirmed") ||
    (filter === "won" && stage === "completed") ||
    (filter === "closed" && commercialGroup(stage) === "closed") ||
    (filter === "closed_won" && stage === "confirmed") ||
    (filter === "closed_lost" && stage === "lost");
}

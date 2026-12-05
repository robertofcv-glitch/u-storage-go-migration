import { COMMERCIAL_STAGES } from "./quoteLifecycle";
import { normalizeSalesStageFilter } from "./quoteSalesWorkspace";

export type ListPerson = { id?: string; fullName?: string | null; email?: string | null };
export type QuoteListRow = {
  id: string;
  utmCampaign?: string | null;
  utmContent?: string | null;
  acquisition?: {
    first?: { utmCampaign?: string | null; utmContent?: string | null } | null;
    latest?: { utmCampaign?: string | null; utmContent?: string | null } | null;
  } | null;
  quoteOrigin?: string | null;
  createdByAdminId?: string | null;
  creator?: ListPerson | null;
  followUpOwnerId?: string | null;
  followUpOwner?: ListPerson | null;
  priceProposalAmount?: string | number | null;
  priceProposalCurrency?: string | null;
  finalPrice?: string | number | null;
  suggestedPrice?: string | number | null;
  estimatedCost?: string | number | null;
  estimatedCurrency?: string | null;
  requiredVehicleVolumeM3?: string | number | null;
  createdAt?: string | null;
  moveDate?: string | null;
  acquisitionAvailable?: boolean;
};
export const LIST_SORTS = ["amount", "volume", "createdAt", "moveDate"] as const;
export type ListSort = typeof LIST_SORTS[number];
export type ListDirection = "asc" | "desc";
export const LIST_PAGE_SIZE = 25;
export const CAPTURE_ORIGINS = ["public", "assisted", "self_service", "unknown"] as const;

export function numericValue(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

/** A present but invalid higher-priority value stays unknown, not a cheaper fallback. */
export function quoteAmount(q: QuoteListRow) {
  const choices = [
    [q.priceProposalAmount, q.priceProposalCurrency || q.estimatedCurrency, "proposal"],
    [q.finalPrice, q.estimatedCurrency, "final"],
    [q.suggestedPrice, q.estimatedCurrency, "suggested"],
    [q.estimatedCost, q.estimatedCurrency, "estimate"],
  ] as const;
  const selected = choices.find(([value]) => value != null && String(value).trim() !== "");
  return {
    value: selected ? numericValue(selected[0]) : null,
    currency: selected?.[1]?.trim().toUpperCase() || null,
    source: selected?.[2] || null,
  };
}

export function captureOrigin(q: QuoteListRow): typeof CAPTURE_ORIGINS[number] {
  const origin = q.quoteOrigin?.toLowerCase();
  return CAPTURE_ORIGINS.includes(origin as any) ? origin as typeof CAPTURE_ORIGINS[number] : "unknown";
}
export type MarketingTagField = "campaign" | "content";
export function quoteMarketingTag(q: Pick<QuoteListRow, "utmCampaign" | "utmContent" | "acquisition">, field: MarketingTagField): string | null {
  const key = field === "campaign" ? "utmCampaign" : "utmContent";
  const touch = q.acquisition?.latest || q.acquisition?.first;
  if (touch) return touch[key] || null;
  const direct = q[key];
  if (typeof direct === "string" && direct !== "") return direct;
  return null;
}
export function listMarketingTags(rows: QuoteListRow[], field: MarketingTagField): string[] {
  return [...new Set(rows.map(row => quoteMarketingTag(row, field)).filter((value): value is string => value !== null))]
    .sort((a, b) => a.localeCompare(b));
}
export function matchesMarketingTag(q: Pick<QuoteListRow, "utmCampaign" | "utmContent" | "acquisition">, field: MarketingTagField, selected: string): boolean {
  return selected === "all" || quoteMarketingTag(q, field) === selected;
}
export function identityLabel(person: ListPerson | null | undefined, fallback: string): string {
  return [person?.fullName?.trim(), person?.email?.trim()].filter(Boolean).join(" · ") || fallback;
}
export function creatorId(q: QuoteListRow): string | null {
  // Never substitute the customer, current owner or submission actor.
  return q.createdByAdminId || q.creator?.id || null;
}
export function matchesCreator(q: QuoteListRow, filter: string, me?: string): boolean {
  const id = creatorId(q);
  return filter === "all" || (filter === "mine" ? !!me && id === me
    : filter === "unknown" ? !id || !identityLabel(q.creator, "") : id === filter);
}
export function listPeople(rows: QuoteListRow[], kind: "creator" | "owner"): ListPerson[] {
  const people = new Map<string, ListPerson>();
  for (const q of rows) {
    const person = kind === "creator" ? q.creator : q.followUpOwner;
    const id = kind === "creator" ? creatorId(q) : q.followUpOwnerId || person?.id;
    if (id && identityLabel(person, "")) people.set(id, { ...person, id });
  }
  return [...people.values()].sort((a, b) => identityLabel(a, "").localeCompare(identityLabel(b, "")) || a.id!.localeCompare(b.id!));
}
function timestamp(value?: string | null): number | null {
  return value && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
}
export function sortQuoteList<T extends QuoteListRow>(rows: T[], sort: ListSort, direction: ListDirection): T[] {
  const sign = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const aa = quoteAmount(a), bb = quoteAmount(b);
    const av = sort === "amount" ? aa.value : sort === "volume" ? numericValue(a.requiredVehicleVolumeM3) : timestamp(a[sort]);
    const bv = sort === "amount" ? bb.value : sort === "volume" ? numericValue(b.requiredVehicleVolumeM3) : timestamp(b[sort]);
    if (av == null || bv == null) return av == null && bv == null ? a.id.localeCompare(b.id) : av == null ? 1 : -1;
    // Fixed alphabetical currency groups in BOTH directions; no FX equivalence.
    if (sort === "amount" && aa.currency !== bb.currency) {
      if (!aa.currency || !bb.currency) return !aa.currency ? 1 : -1;
      return aa.currency.localeCompare(bb.currency);
    }
    return (av - bv) * sign || a.id.localeCompare(b.id);
  });
}
const stages = ["all", "draft", "active", "booked", "won", "closed", "needs_review", ...COMMERCIAL_STAGES];
const personFilter = (value: string | null) => value && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : "all";
export function readQuoteListState(params: URLSearchParams) {
  const page = params.get("page") || "";
  return {
    search: params.get("search") || "",
    stage: normalizeSalesStageFilter(stages.includes(params.get("stage") || "") ? params.get("stage")! : "all"),
    owner: personFilter(params.get("owner")),
    creator: personFilter(params.get("creator")),
    origin: CAPTURE_ORIGINS.includes(params.get("origin") as any) ? params.get("origin")! : "all",
    campaign: params.get("campaign") || "all",
    content: params.get("content") || "all",
    cohort: params.get("cohort") === "mine" ? "mine" : "all",
    view: params.get("view") === "list" ? "list" as const : "board" as const,
    sort: LIST_SORTS.includes(params.get("sort") as any) ? params.get("sort") as ListSort : "createdAt" as const,
    direction: params.get("direction") === "asc" ? "asc" as const : "desc" as const,
    page: /^[1-9]\d{0,7}$/.test(page) ? Number(page) : 1,
  };
}

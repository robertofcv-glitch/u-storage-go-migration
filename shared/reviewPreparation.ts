import { z } from "zod";
import { ancillaryBreakdown, type AncillaryService } from "./ancillaryServices";
import { moneyMinor } from "./quoteLifecycle";
import { calendarDate, localTimeCandidates } from "./cityTime";
import { isValidTimezone } from "./timezone";
import { COMMERCIAL_POLICY } from "./quoteFinance";

/** Historical contract metadata only; never an active quotation prerequisite. */
export function approvedReviewContract(draft?: Record<string, unknown> | null) {
  return draft?.termsConfirmed === true && typeof draft.terms === "string" && !!draft.terms.trim() &&
    typeof draft.exclusions === "string" && !!draft.exclusions.trim() &&
    draft.policyVersion === COMMERCIAL_POLICY.version;
}

/** Price/date commands never author contract or collection configuration. */
export function priceDateDraft<T extends Record<string, any>>(draft: T) {
  const { terms, exclusions, policyVersion, termsConfirmed, paymentInstructions,
    paymentAuthorization, paymentProvider, hostedUrl, linkVerification, ...price } = draft;
  return price;
}

export function archivedContractDraft(draft?: Record<string, any> | null) {
  return Object.fromEntries(["terms", "exclusions", "policyVersion", "termsConfirmed"]
    .filter(key => draft?.[key] !== undefined).map(key => [key, draft![key]]));
}

/** Reconcile an explicit all-in total against the existing catalog formula.
 * Never add catalog charges to an amount the customer already agreed to pay. */
export function reconcileInclusiveTotal(amount: string, currency: string, selected: AncillaryService[]) {
  const total = moneyMinor(amount);
  if (total === null || total <= 0n) throw new Error("Enter a positive final total");
  const decimal = (minor: bigint) => `${minor / 100n}.${String(minor % 100n).padStart(2, "0")}`;
  let low = 0n, high = total;
  while (low <= high) {
    const base = (low + high) / 2n;
    const breakdown = ancillaryBreakdown(selected, currency, decimal(base));
    const value = moneyMinor(breakdown.subtotal)!;
    if (value === total) return { serviceAmount: decimal(base), ...breakdown };
    if (value < total) low = base + 1n;
    else high = base - 1n;
  }
  throw new Error("Final total cannot reconcile with selected additions; review the amount or catalog");
}

/** Intake stores requested calendar days as midnight UTC. A timestamp alone is
 * not evidence of a requested appointment; only an exact saved clock is eligible. */
export function requestedAgreementSchedule(q: any, timezone: string) {
  const raw = q.moveDate instanceof Date ? q.moveDate.toISOString() : q.moveDate;
  const day = typeof raw === "string" && (/^\d{4}-\d{2}-\d{2}$/.test(raw) ||
    /^\d{4}-\d{2}-\d{2}T00:00:00(?:\.000)?Z$/.test(raw)) ? raw.slice(0, 10) : "";
  let requestedDate: string | null = null;
  try { requestedDate = calendarDate(day); } catch { /* unknown remains unknown */ }
  const requestedTime = typeof q.finalReview?.details?.agreedHours === "string"
    ? q.finalReview.details.agreedHours.trim() : "";
  let proposedLocal: string | null = null;
  if (requestedDate && /^\d{2}:\d{2}$/.test(requestedTime) && isValidTimezone(timezone)) {
    const local = `${requestedDate}T${requestedTime}`;
    try {
      const candidates = localTimeCandidates(local, timezone);
      if (candidates.length === 1 && candidates[0] > new Date()) proposedLocal = local;
    } catch { /* ask explicitly */ }
  }
  return { requestedDate, requestedTime: requestedTime || null,
    availabilityStart: q.moveAvailabilityStart || null, availabilityEnd: q.moveAvailabilityEnd || null,
    preferredDates: q.preferredMoveDates || [], blockedDates: q.blockedMoveDates || [],
    timezone: isValidTimezone(timezone) ? timezone : null, proposedLocal };
}

/** Server-persisted staff draft, not customer acknowledgment or pricing approval. */
export const preparationDraftSchema = z.object({
  amount: z.string().max(100), currency: z.string().max(3),
  terms: z.string().max(10000), exclusions: z.string().max(10000),
  subtotal: z.string().max(100), baseSubtotal: z.string().max(100),
  taxes: z.string().max(100), fees: z.string().max(100),
  paymentInstructions: z.string().max(10000), paymentAuthorization: z.string().max(4000),
  paymentProvider: z.enum(["existing", "toku"]),
  hostedUrl: z.string().max(2000), linkVerification: z.string().max(4000),
  deadline: z.string().max(100), deadlineOverrideReason: z.string().max(2000),
  deadlineOverrideEvidence: z.string().max(2000), agreedServiceStart: z.string().max(100),
  serviceTimezone: z.string().max(100), policyVersion: z.string().max(100),
  termsConfirmed: z.boolean(), appliedAncillaryBase: z.string().max(100).nullable(),
  baseAmount: z.string().max(100), maneuverAdjustment: z.string().max(100),
  pricingReason: z.string().max(4000),
  originCityId: z.string().max(100), destinationCityId: z.string().max(100),
  serviceDisambiguation: z.enum(["", "earlier", "later"]),
  deadlineDisambiguation: z.enum(["", "earlier", "later"]),
  scheduleDifferenceAcknowledged: z.boolean(),
  scheduleDifferenceReason: z.string().max(2000),
}).partial().strict();

export const estimateRange = (q: any) => ({
  low: q.estimatedCost ?? null, high: q.estimatedCostHigh ?? null,
  currency: q.estimatedCurrency || "MXN",
});

export function reviewEstimateHistory(q: any) {
  return {
    // Existing amounts are not proof of an original estimate's identity or time.
    original: q.finalReview?.estimateHistory?.original ?? null,
    previous: q.finalReview?.estimateHistory?.previous || null,
    current: estimateRange(q),
    staleChanges: q.finalReview?.estimateHistory?.staleChanges || [],
  };
}

/** Validate the explicitly agreed local day against the customer's saved window. */
export function serviceDayProblem(q: any, instant: Date, timezone: string): string | null {
  let day: string;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(instant);
    const values = Object.fromEntries(parts.map(p => [p.type, p.value]));
    day = `${values.year}-${values.month}-${values.day}`;
  } catch { return "A valid service instant and IANA timezone are required"; }
  if (q.blockedMoveDates?.includes(day)) return "Agreed service date is blocked";
  if ((q.moveAvailabilityStart && day < q.moveAvailabilityStart) ||
      (q.moveAvailabilityEnd && day > q.moveAvailabilityEnd))
    return "Agreed service date is outside the customer's availability";
  return null;
}

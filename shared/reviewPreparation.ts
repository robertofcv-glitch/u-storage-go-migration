import { z } from "zod";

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

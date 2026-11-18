import { savedSizeConstraint } from "@shared/truckSizeConstraint";

/** Read-only historical calculation evidence. A calculation is not a delivery receipt.
 * Never reconstruct absent customer tags from today's pricing or fleet catalog.
 */
export function customerEstimateFromCalculation(log: { createdAt: Date | string; details: unknown } | undefined): import("@shared/customerEstimate").CustomerEstimate | null {
  const d = log?.details as any;
  const result = d?.result;
  const range = result?.estimatedCost;
  const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  if (!range || number(range.low) === null || number(range.high) === null ||
    range.high < range.low || !/^[A-Z]{3}$/.test(range.currency || "")) return null;
  // result.recommendedTruck is the customer-facing localized mixed-fleet
  // string. selectedFleet contains internal (often differently named) trucks.
  const recommendedTruck = typeof result.recommendedTruck === "string" && result.recommendedTruck.trim()
    ? result.recommendedTruck : null;
  const details = d.pricingBreakdown?.baseTruckCostDetails;
  // Each saved cost row represents one truck. Missing crew evidence must not
  // turn into a seemingly complete total.
  const sizeConstraint = savedSizeConstraint(result.sizeConstraint);
  const includedMovers = Array.isArray(details) && details.length && details.every(row => number(row?.includedMovers) !== null)
    ? details.reduce((sum, row) => sum + row.includedMovers, 0) : null;
  return {
    estimatedCost: range.low, estimatedCostHigh: range.high, currency: range.currency,
    communicationVerified: false as const, recordedAt: new Date(log!.createdAt).toISOString(),
    truckRecommendation: {
      recommendedTruck,
      // Do not multiply the quantities already embedded in a mixed-fleet label.
      ...(!/^\d+\s*[x×]/i.test(recommendedTruck || "") && recommendedTruck && Number.isSafeInteger(result.truckCount) && result.truckCount > 0
        ? { truckCount: result.truckCount } : {}),
      includedMovers,
      estimatedHours: number(d.pricingBreakdown?.synchronizedHours),
      ...(sizeConstraint ? { sizeConstraint } : {}),
    },
    totalItems: number(d.input?.itemCount),
    totalWeightKg: number(d.loadRequirements?.totalWeight),
    totalVolumeM3: number(d.loadRequirements?.totalVolume),
  };
}

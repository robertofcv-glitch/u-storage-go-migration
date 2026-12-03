import { finiteQuantity } from "@shared/numberPresentation";

/** Saved, explicitly quote-linked calculation only; never recalculate during a download. */
export function reservationSummaryEstimates(details: unknown) {
  const d = details as any;
  const quantity = (value: unknown) => {
    const n = finiteQuantity(value);
    return n !== null && n >= 0 ? n : null;
  };
  return {
    distanceKm: quantity(d?.distance?.km),
    travelMinutes: quantity(d?.distance?.durationMinutes),
    moveHours: quantity(d?.pricingBreakdown?.synchronizedHours),
  };
}

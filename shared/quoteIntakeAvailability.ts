import { fromZonedTime } from "date-fns-tz";
import { isValidTimezone } from "./timezone";
import { evaluateGroupSizeFit, type ItemRequirement, type TruckDimensionRow } from "./vehicleFit";

export const INTAKE_TIMEZONE = "America/Mexico_City";
type TimeSpan = { startsAt: Date; endsAt: Date; updatedAt?: Date };
export type IntakeFleetEvidence = {
  vehicleId: string; partnerName: string; vehicleName: string;
  capacityM3: number | null; capacityKg: number | null;
  /** Inherited truck-type dimensions; null when the type is unconfirmed. */
  truck?: TruckDimensionRow | null;
  windows: Array<TimeSpan & { isAvailable: boolean }>;
  reservations: TimeSpan[]; blackouts: TimeSpan[];
};
type QuoteWindow = {
  originTimezone?: string | null;
  moveDate?: string | Date | null; moveAvailabilityStart?: string | null; moveAvailabilityEnd?: string | null;
  preferredMoveDates?: string[]; blockedMoveDates?: string[];
  requiredVehicleVolumeM3?: string | number | null; requiredVehicleWeightKg?: number | null;
  /** Oversized-item requirements from the current inventory. */
  sizeRequirements?: ItemRequirement[];
};
const day = (value: unknown) => {
  const text = value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === "string" ? value.slice(0, 10) : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !isNaN(Date.parse(text)) &&
    new Date(text).toISOString().slice(0, 10) === text ? text : null;
};
const positive = (n: unknown) => Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : null;

/** Candidate windows, not continuous range coverage. No inference from absent evidence. */
export function requestedIntakeWindows(quote: QuoteWindow) {
  const hasRange = !!(quote.moveAvailabilityStart || quote.moveAvailabilityEnd);
  const start = day(hasRange ? quote.moveAvailabilityStart : quote.moveDate);
  const end = day(hasRange ? quote.moveAvailabilityEnd : quote.moveDate);
  if (!start || !end || start > end) return { windows: [], truncated: false, reason: "missing_or_invalid_dates" };
  const timezone = quote.originTimezone;
  if (!timezone || !isValidTimezone(timezone)) return { windows: [], truncated: false, reason: "city_timezone_review" };
  const dates: string[] = [];
  let cursor = Date.parse(start);
  const last = Date.parse(end);
  // Saved preferences normally allow 14 days. Bound historical/malformed ranges.
  for (let count = 0; cursor <= last && count < 31; count++, cursor += 86400000) {
    const date = new Date(cursor).toISOString().slice(0, 10);
    if (!(quote.blockedMoveDates || []).includes(date)) dates.push(date);
  }
  return { truncated: cursor <= last, reason: dates.length ? undefined : "all_dates_blocked",
    windows: dates.flatMap(date => [[8, 13], [13, 18]].map(([startHour, endHour]) => ({
      date, preferred: (quote.preferredMoveDates || []).includes(date),
      startsAt: fromZonedTime(`${date}T${String(startHour).padStart(2, "0")}:00:00`, timezone),
      endsAt: fromZonedTime(`${date}T${endHour}:00:00`, timezone),
    }))) };
}

export function projectIntakeAvailability(quote: QuoteWindow, fleet: IntakeFleetEvidence[], checkedAt = new Date()) {
  const requested = requestedIntakeWindows(quote);
  const weight = positive(quote.requiredVehicleWeightKg);
  const volume = positive(quote.requiredVehicleVolumeM3);
  const requirements = quote.sizeRequirements || [];
  // Size is per vehicle and independent of the window.
  const sizes = new Map(fleet.map(row => [row.vehicleId, requirements.length ? evaluateGroupSizeFit(requirements, [row.truck]) : null]));
  const windows = requested.windows.map(window => ({
    ...window, startsAt: window.startsAt.toISOString(), endsAt: window.endsAt.toISOString(),
    candidates: fleet.map(row => {
      const overlaps = (span: TimeSpan) => span.startsAt < window.endsAt && span.endsAt > window.startsAt;
      const evidence = row.windows.filter(overlaps);
      const exclusions = [...row.reservations, ...row.blackouts].filter(overlaps);
      const unavailable = evidence.some(w => !w.isAvailable) || exclusions.length > 0;
      const available = evidence.some(w => w.isAvailable && w.startsAt <= window.startsAt && w.endsAt >= window.endsAt);
      const size = sizes.get(row.vehicleId) || null;
      const tooSmall = size?.state === "not_fit";
      const insufficient = tooSmall || (weight !== null && row.capacityKg !== null && row.capacityKg < weight) ||
        (volume !== null && row.capacityM3 !== null && row.capacityM3 < volume);
      // Both dimensions must be known before labeling individual-vehicle capacity suitable.
      const suitable = weight !== null && volume !== null && row.capacityKg !== null && row.capacityM3 !== null;
      const timestamps = [...evidence, ...exclusions].flatMap(w => w.updatedAt ? [w.updatedAt.getTime()] : []);
      return { partnerName: row.partnerName, vehicleName: row.vehicleName,
        capacityM3: row.capacityM3, capacityKg: row.capacityKg,
        availability: unavailable ? "unavailable" as const : available ? "available" as const : "unknown" as const,
        suitability: insufficient ? "insufficient" as const : suitable ? "suitable" as const : "unknown" as const,
        // null: no oversized items to check. "unknown": truck dimensions unconfirmed.
        sizeFit: size ? size.state : null, sizeBlockers: size?.blockers || [],
        evidenceUpdatedAt: timestamps.length ? new Date(Math.max(...timestamps)).toISOString() : null };
    }),
  }));
  return { checkedAt: checkedAt.toISOString(), timezone: quote.originTimezone || null,
    status: !windows.length ? "unknown" as const : !fleet.length ? "no_matching_results" as const : "results" as const,
    reason: requested.reason, truncated: requested.truncated, windows };
}

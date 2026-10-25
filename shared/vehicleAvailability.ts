import { z } from "zod";
import { formatDateOnly, isValidTimezone, utcToWallClockInput, wallClockToUTC } from "./timezone";
import { resolveLocalTime, type Disambiguation } from "./cityTime";

export const schedulePatternSchema = z.object({
  baseline: z.enum(["available", "unavailable"]),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).refine(x => new Set(x).size === x.length),
  blockCount: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  closingTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(validDate),
}).refine(p => p.closingTime > blockStarts(p.blockCount).at(-1)!, "Closing time must follow the last block");
export type VehiclePattern = z.infer<typeof schedulePatternSchema>;
export type Interval = { startsAt: Date; endsAt: Date };
export const blockStarts = (count: number) => count === 3 ? ["08:00", "11:30", "15:00"] : count === 2 ? ["08:00", "13:00"] : ["08:00"];
export function validDate(value: string) {
  const d = new Date(`${value}T12:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
export function nextDate(value: string, amount = 1) {
  const d = new Date(`${value}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + amount);
  return d.toISOString().slice(0, 10);
}
/** Reject nonexistent DST wall-clock boundaries rather than silently moving them. */
export function localBoundary(date: string, time: string, timezone: string, disambiguation?: Disambiguation) {
  if (!validDate(date) || !isValidTimezone(timezone)) throw new Error("Invalid date or timezone");
  const value = `${date}T${time}`;
  const instant = resolveLocalTime(value, timezone, disambiguation);
  if (utcToWallClockInput(instant, timezone) !== value) throw new Error("This local time does not exist in the company timezone");
  return instant;
}
export function dailyBlocks(date: string, pattern: VehiclePattern, timezone: string): Interval[] {
  const starts = blockStarts(pattern.blockCount);
  return starts.map((start, i) => ({
    startsAt: localBoundary(date, start, timezone),
    endsAt: localBoundary(date, starts[i + 1] || pattern.closingTime, timezone),
  }));
}
export function mergeIntervals(rows: Interval[]): Interval[] {
  const result: Interval[] = [];
  for (const row of rows.filter(x => x.startsAt < x.endsAt).sort((a, b) => +a.startsAt - +b.startsAt)) {
    const last = result.at(-1);
    if (last && row.startsAt <= last.endsAt) last.endsAt = new Date(Math.max(+last.endsAt, +row.endsAt));
    else result.push({ startsAt: new Date(row.startsAt), endsAt: new Date(row.endsAt) });
  }
  return result;
}
export function subtractIntervals(positive: Interval[], negative: Interval[]): Interval[] {
  return mergeIntervals(negative).reduce((rows, cut) => rows.flatMap(row => {
    if (cut.endsAt <= row.startsAt || cut.startsAt >= row.endsAt) return [row];
    const parts: Interval[] = [];
    if (row.startsAt < cut.startsAt) parts.push({ startsAt: row.startsAt, endsAt: cut.startsAt });
    if (row.endsAt > cut.endsAt) parts.push({ startsAt: cut.endsAt, endsAt: row.endsAt });
    return parts;
  }), mergeIntervals(positive));
}
export function coversInterval(rows: Interval[], from: Date, to: Date) {
  return from < to && mergeIntervals(rows).some(row => row.startsAt <= from && row.endsAt >= to);
}
export function boundedRange(from: Date, to: Date) {
  if (!Number.isFinite(+from) || !Number.isFinite(+to) || from >= to || +to - +from > 62 * 86400000)
    throw new Error("Choose an ordered date range of at most 62 days");
}
/**
 * Positive dated evidence and explicitly opted-in recurring openings are additive.
 * Negative evidence, company blackouts and reservations always win. Legacy company
 * recurrence/positive metadata never grants fleet availability.
 */
export function resolveVehicleIntervals(input: {
  active: boolean; pattern: VehiclePattern | null; timezone: string; from: Date; to: Date;
  windows: Array<Interval & { isAvailable: boolean }>; closures: Interval[]; reservations: Interval[];
}): Interval[] {
  boundedRange(input.from, input.to);
  if (!input.active) return [];
  const positive = input.windows.filter(w => w.isAvailable);
  const p = input.pattern;
  if (p?.baseline === "available") {
    for (let day = formatDateOnly(input.from, { timezone: input.timezone });
      day <= formatDateOnly(input.to, { timezone: input.timezone }); day = nextDate(day)) {
      if (day >= p.effectiveFrom && p.weekdays.includes(new Date(`${day}T12:00Z`).getUTCDay()))
        positive.push(...dailyBlocks(day, p, input.timezone).map(x => ({ ...x, isAvailable: true })));
    }
  }
  return subtractIntervals(positive, [
    ...input.windows.filter(w => !w.isAvailable), ...input.closures, ...input.reservations,
  ]).map(row => ({ startsAt: new Date(Math.max(+row.startsAt, +input.from)), endsAt: new Date(Math.min(+row.endsAt, +input.to)) }))
    .filter(row => row.startsAt < row.endsAt);
}

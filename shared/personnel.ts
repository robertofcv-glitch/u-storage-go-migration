import { z } from "zod";
import { formatDateOnly, wallClockToUTC } from "./timezone";
import { subtractIntervals, type Interval } from "./vehicleAvailability";

export const rosterKey = (roster: Array<{ crewId: string; vehicleId: string | null; source: string }>) =>
  JSON.stringify(roster.map(p => [p.crewId, p.vehicleId, p.source]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));

const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const weeklyHoursSchema = z.array(z.object({
  day: z.number().int().min(0).max(6), start: clock, end: clock,
}).refine(x => x.start < x.end, "Working hours must end after they start")).max(28);
export const personnelProfileSchema = z.object({
  name: z.string().trim().min(1).max(160),
  role: z.enum(["driver", "helper", "other"]),
  identityKind: z.literal("individual"),
  phone: z.string().trim().max(50).nullable().optional(),
  email: z.string().email().max(254).nullable().optional(),
  licenseClass: z.string().trim().max(80).nullable().optional(),
  licenseExpiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
  }, "Invalid license expiry date").nullable().optional(),
  operationalNotes: z.string().trim().max(1000).nullable().optional(),
  isActive: z.boolean().optional(),
  weeklyHours: weeklyHoursSchema.nullable().optional(),
}).strict();

export function personnelIntervals(input: {
  from: Date; to: Date; timezone: string; active: boolean;
  weeklyHours?: z.infer<typeof weeklyHoursSchema> | null;
  windows: Array<Interval & { isAvailable: boolean; removedAt?: unknown }>;
  closures: Interval[]; reservations: Interval[];
}) {
  if (!input.active) return [];
  const windows = input.windows.filter(w => !w.removedAt);
  const positive: Interval[] = windows.filter(w => w.isAvailable);
  for (let day = formatDateOnly(input.from, { timezone: input.timezone });
    day <= formatDateOnly(input.to, { timezone: input.timezone });) {
    for (const hours of input.weeklyHours || []) {
      if (new Date(`${day}T12:00Z`).getUTCDay() === hours.day)
        positive.push({ startsAt: wallClockToUTC(`${day}T${hours.start}`, input.timezone),
          endsAt: wallClockToUTC(`${day}T${hours.end}`, input.timezone) });
    }
    const next = new Date(`${day}T12:00Z`); next.setUTCDate(next.getUTCDate() + 1);
    day = next.toISOString().slice(0, 10);
  }
  return subtractIntervals(positive, [...windows.filter(w => !w.isAvailable), ...input.closures, ...input.reservations])
    .map(w => ({ startsAt: new Date(Math.max(+w.startsAt, +input.from)), endsAt: new Date(Math.min(+w.endsAt, +input.to)) }))
    .filter(w => w.startsAt < w.endsAt);
}

export type RosterEntry = { crewId: string; vehicleId: string | null; source: "manual" | "regular" | "temporary" };
export type Allocation = { id: string; crewId: string; vehicleId: string; kind: string; startsAt: Date; endsAt: Date | null; replacesCrewId: string | null; removedAt: Date | null };
/** Allocation changes inside the occupied window need an explicit service roster. */
export function resolveRoster(allocations: Allocation[], vehicleIds: string[], from: Date, to: Date, manual?: string[]): RosterEntry[] {
  if (manual !== undefined) {
    if (new Set(manual).size !== manual.length) throw new Error("Duplicate personnel / Personal duplicado");
    return manual.map(crewId => ({ crewId, vehicleId: null, source: "manual" }));
  }
  const rows = allocations.filter(a => !a.removedAt && a.startsAt < to && (!a.endsAt || a.endsAt > from));
  const relevantPeople = new Set(rows.filter(a => vehicleIds.includes(a.vehicleId)).map(a => a.crewId));
  for (const a of rows) if (a.kind === "temporary" && a.replacesCrewId && relevantPeople.has(a.replacesCrewId)) relevantPeople.add(a.crewId);
  const relevant = rows.filter(a => relevantPeople.has(a.crewId));
  if (relevant.some(a => a.startsAt > from || a.endsAt && a.endsAt < to))
    throw new Error("Partial-window allocation: choose an explicit complete service roster / Asignación parcial: selecciona personal para todo el servicio");
  const temporary = relevant.filter(a => a.kind === "temporary");
  const coveredPeople = new Set(temporary.map(a => a.crewId));
  const replacedPeople = new Set(temporary.map(a => a.replacesCrewId).filter(Boolean));
  const effective = [...relevant.filter(a => a.kind === "regular" && !coveredPeople.has(a.crewId) && !replacedPeople.has(a.crewId)), ...temporary]
    .filter(a => vehicleIds.includes(a.vehicleId));
  if (new Set(effective.map(a => a.crewId)).size !== effective.length)
    throw new Error("Duplicate personnel across vehicles / Personal duplicado entre unidades");
  return effective.map(a => ({ crewId: a.crewId, vehicleId: a.vehicleId, source: a.kind as "regular" | "temporary" }));
}

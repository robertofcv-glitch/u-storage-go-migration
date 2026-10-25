import { formatInTimeZone } from "date-fns-tz";
import { isValidTimezone } from "./timezone";

export type Disambiguation = "earlier" | "later";
export type CityTimeContext = { cityId: string; city: string; timezone: string };
export class AppointmentTimeError extends Error {
  constructor(public code: "city_timezone_review" | "invalid_local_time" | "nonexistent_local_time" | "ambiguous_local_time", message: string) {
    super(message);
  }
}

/** No country, device or headquarters fallback is authoritative for a city. */
export function cityTimeContext(city: { id: string; name: string; timezone?: string | null; isActive?: boolean } | null | undefined): CityTimeContext {
  if (!city || city.isActive === false || !city.timezone || !isValidTimezone(city.timezone))
    throw new AppointmentTimeError("city_timezone_review", "Select an active city with a valid configured IANA timezone in Settings → Cities before agreeing an appointment.");
  return { cityId: city.id, city: city.name, timezone: city.timezone };
}

export function calendarDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) ||
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value)
    throw new AppointmentTimeError("invalid_local_time", "A valid YYYY-MM-DD calendar date is required");
  return value;
}

export function localInput(instant: Date | string, timezone: string): string {
  requireZone(timezone);
  if (!explicitInstant(instant)) throw new Error("Appointment instant needs review; an explicit offset is required");
  return formatInTimeZone(instant, timezone, "yyyy-MM-dd'T'HH:mm");
}
export function explicitInstant(value: unknown): value is Date | string {
  return value instanceof Date ? Number.isFinite(value.getTime()) : typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
}

function requireZone(timezone: string) {
  if (!timezone || !isValidTimezone(timezone))
    throw new AppointmentTimeError("city_timezone_review", "A valid configured IANA timezone is required; review city settings.");
}

/**
 * Enumerate offsets around the local day and round-trip each candidate. Unlike
 * fromZonedTime, this never normalizes a gap or chooses one side of a repeat.
 * Offset samples cover Mexican seasonal rules and non-hour transitions too.
 */
export function localTimeCandidates(value: string, timezone: string): Date[] {
  requireZone(timezone);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))
    throw new AppointmentTimeError("invalid_local_time", "Use a local date and time (YYYY-MM-DDTHH:mm)");
  calendarDate(value.slice(0, 10));
  const hour = Number(value.slice(11, 13)), minute = Number(value.slice(14, 16));
  if (hour > 23 || minute > 59) throw new AppointmentTimeError("invalid_local_time", "Invalid local clock time");
  const wall = Date.parse(`${value}:00Z`);
  const offsets = new Set<number>();
  for (let hours = -48; hours <= 48; hours += 6) {
    const probe = wall + hours * 3600_000;
    const rendered = formatInTimeZone(new Date(probe), timezone, "yyyy-MM-dd'T'HH:mm:ss");
    offsets.add(Date.parse(`${rendered}Z`) - probe);
  }
  return [...offsets].map(offset => new Date(wall - offset))
    .filter(candidate => localInput(candidate, timezone) === value)
    .sort((a, b) => a.getTime() - b.getTime());
}

export function resolveLocalTime(value: string, timezone: string, disambiguation?: Disambiguation): Date {
  const candidates = localTimeCandidates(value, timezone);
  if (!candidates.length)
    throw new AppointmentTimeError("nonexistent_local_time", "This local time does not exist in the appointment timezone. Choose another time.");
  if (candidates.length > 1 && !disambiguation)
    throw new AppointmentTimeError("ambiguous_local_time", "This local time occurs twice. Explicitly choose the earlier or later occurrence.");
  return candidates[disambiguation === "later" ? candidates.length - 1 : 0];
}

export function formatAppointment(instant: Date | string | null | undefined, context: { city?: string; timezone?: string | null }, language: "es" | "en" = "es"): string {
  if (!instant) return "—";
  if (!context.timezone || !isValidTimezone(context.timezone))
    return language === "es" ? "Zona horaria pendiente de revisión" : "Timezone needs review";
  if (!explicitInstant(instant)) return language === "es" ? "Fecha pendiente de revisión" : "Date needs review";
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) return language === "es" ? "Fecha pendiente de revisión" : "Date needs review";
  const text = new Intl.DateTimeFormat(language === "es" ? "es-MX" : "en-US", {
    timeZone: context.timezone, year: "numeric", month: "short", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "shortOffset",
  }).format(date);
  return `${context.city ? `${context.city} · ` : ""}${text} · ${context.timezone}`;
}

/** Date-only values are lexical calendar dates, never viewer-local midnights. */
export function formatCalendarDate(value: string | null | undefined, language: "es" | "en" = "es"): string {
  if (!value) return "—";
  calendarDate(value);
  return new Intl.DateTimeFormat(language === "es" ? "es-MX" : "en-US", {
    timeZone: "UTC", year: "numeric", month: "short", day: "2-digit",
  }).format(new Date(`${value}T12:00:00Z`));
}

export function dayInZone(instant: Date | string, timezone: string): string {
  requireZone(timezone);
  if (!explicitInstant(instant)) throw new Error("An explicit instant is required for city-local day boundaries");
  return formatInTimeZone(instant, timezone, "yyyy-MM-dd");
}

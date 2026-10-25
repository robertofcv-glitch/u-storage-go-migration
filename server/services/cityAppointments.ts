import { and, eq } from "drizzle-orm";
import { cities, countries } from "@shared/schema";
import { cityTimeContext, localInput, resolveLocalTime, type Disambiguation } from "@shared/cityTime";

export async function configuredAppointmentCity(tx: any, id?: string) {
  const city = id ? await tx.query.cities.findFirst({ where: eq(cities.id, id) }) : null;
  const country = city && await tx.query.countries.findFirst({
    where: and(eq(countries.id, city.countryId), eq(countries.isActive, true)),
  });
  return cityTimeContext(country ? city : null);
}

/** Explicit instants remain supported for API compatibility, but not arbitrary zones.
 * A local input, when present, is resolved again on the server and must agree.
 * An offset-bearing ISO instant is itself explicit disambiguation for old API clients.
 */
export function resolveAppointmentInput(input: {
  local?: string; instant?: string; timezone: string; disambiguation?: Disambiguation;
}) {
  if (!input.local && !input.instant) throw new Error("An agreed local appointment is required");
  if (input.local) {
    const resolved = resolveLocalTime(input.local, input.timezone, input.disambiguation);
    if (input.instant && resolved.getTime() !== Date.parse(input.instant))
      throw new Error("Local appointment and submitted instant disagree; reload the city-local appointment");
    return resolved;
  }
  if (!/T.*(?:Z|[+-]\d\d:\d\d)$/.test(input.instant!) || !Number.isFinite(Date.parse(input.instant!)))
    throw new Error("An explicit offset-bearing appointment instant is required");
  // Validate without minute truncation: legacy APIs can carry second precision.
  const instant = new Date(input.instant!);
  localInput(instant, input.timezone);
  return instant;
}

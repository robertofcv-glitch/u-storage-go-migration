import { isValidTimezone } from "./timezone";

export interface SchedulingCity {
  id: string;
  name: string;
  nameEs?: string | null;
  state?: string | null;
  stateCode?: string | null;
  countryCode?: string | null;
  timezone: string | null;
  isActive?: boolean;
}

/** Staff review suggestion only, never address evidence or a calendar default.
 * Include malformed/inactive duplicates when checking identity ambiguity. */
export function reviewDefaultCity<T extends SchedulingCity>(cities: T[]) {
  const matches = cities.filter(city =>
    (!city.countryCode || city.countryCode.toUpperCase() === "MX") &&
    [city.name, city.nameEs].some(name => name && cityName(name) === "ciudad de mexico"));
  return matches.length === 1 && matches[0].isActive !== false &&
    isValidTimezone(matches[0].timezone || "") ? matches[0] : undefined;
}

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[.]/g, "").replace(/\s+/g, " ").trim();
const cityName = (value: string) => {
  const normalized = normalize(value);
  return ["cdmx", "ciudad de mexico", "mexico city", "distrito federal", "df"].includes(normalized)
    ? "ciudad de mexico" : normalized;
};

/** Calendar context only: exact place/address evidence, not fuzzy matching,
 * proximity, destination fallback, or authority for a final appointment. */
export function inferOriginCity(cities: SchedulingCity[], address: string, components?: Record<string, string>) {
  if (!address.trim()) return undefined;
  const country = components?.country_short?.toUpperCase();
  const state = [components?.administrative_area_level_1, components?.administrative_area_level_1_short]
    .filter((value): value is string => Boolean(value)).map(cityName);
  const eligible = cities.filter(city => (!country || !city.countryCode || city.countryCode.toUpperCase() === country) &&
    (!state.length || (!city.state && !city.stateCode) ||
      [city.state, city.stateCode].some(value => value && state.includes(cityName(value)))));
  const pick = (values: string[]) => {
    const names = new Set(values.map(cityName));
    const matches = eligible.filter(city => [city.name, city.nameEs].some(name => name && names.has(cityName(name))));
    return matches.length === 1 ? matches[0] : undefined;
  };
  // Structured city evidence outranks tokens in a street/branch name.
  for (const component of ["locality", "postal_town", "administrative_area_level_2"]) {
    if (components?.[component]) {
      const result = pick([components[component]]);
      if (result) return result;
    }
  }
  // CDMX is both a federal entity and the configured metropolitan city.
  if (components?.administrative_area_level_1 &&
      cityName(components.administrative_area_level_1) === "ciudad de mexico") {
    return pick(["ciudad de mexico"]);
  }
  // Formatted/restored addresses remain usable without storing new metadata.
  // Skip the street segment and accept only complete comma-delimited city
  // tokens (optionally prefixed by a postal code), never substring matches.
  return pick(address.split(",").slice(1).map(part => part.trim().replace(/^\d{4,6}\s+/, "")));
}

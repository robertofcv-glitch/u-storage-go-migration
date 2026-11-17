import { eq } from "drizzle-orm";
import { cities, countries } from "@shared/schema";
import { inferOriginCity, reviewDefaultCity } from "@shared/inferOriginCity";
import { cityTimeContext } from "@shared/cityTime";
import { isValidTimezone } from "@shared/timezone";
import { getStorageMoveContext } from "@shared/storageMoveContext";

/** Resolve only active, unambiguous configuration; never guess a historical mapping. */
export async function routeCityReview(tx: any, quote: any) {
  const rows = await tx.select().from(cities);
  const activeCountries = await tx.select().from(countries).where(eq(countries.isActive, true));
  const eligible = rows.filter((city: any) => city.isActive !== false && isValidTimezone(city.timezone || "") &&
    activeCountries.some((country: any) => country.id === city.countryId));
  const configured = rows.map((city: any) => ({ ...city,
    isActive: city.isActive !== false && activeCountries.some((country: any) => country.id === city.countryId),
    countryCode: activeCountries.find((country: any) => country.id === city.countryId)?.code,
  }));
  const defaultCity = reviewDefaultCity(configured);
  const storage = getStorageMoveContext(quote);
  const endpoint = (key: "originCityId" | "destinationCityId", address: string): {
    cityId?: string; city?: string; timezone?: string; source?: string; issue?: string;
  } => {
    if (!address?.trim()) return { issue: "missing" };
    const retainedId = quote.finalReview?.preparationDraft?.[key];
    const retained = eligible.find((city: any) => city.id === retainedId);
    const matches = configured.filter((city: any) => inferOriginCity([city], address || ""));
    if (matches.length > 1 || retained && matches.length === 1 && matches[0].id !== retained.id)
      return { issue: "conflicting" };
    // A retired/malformed retained identity requires explicit recovery, not inference.
    const resolved = matches.length === 1 ? eligible.find((city: any) => city.id === matches[0].id) : undefined;
    if (!retainedId && matches.length && !resolved) return { issue: "invalid" };
    const city = retained || (!retainedId ? resolved || defaultCity : undefined);
    return city ? { ...cityTimeContext(city), source: retained ? "retained" : resolved ? "address" : "default" }
      : { issue: retainedId ? "invalid" : "missing" };
  };
  const result = {
    pickup: endpoint("originCityId", storage.originBranch?.address ||
      (storage.direction === "out_of_storage" ? storage.branch?.address : "") || quote.fromAddress),
    destination: endpoint("destinationCityId", storage.destinationBranch?.address ||
      (storage.direction === "into_storage" ? storage.branch?.address : "") || quote.toAddress),
  };
  return { ...result, classification: result.pickup.source !== "default" && result.destination.source !== "default" &&
    result.pickup.cityId && result.destination.cityId
    ? result.pickup.cityId === result.destination.cityId ? "local" as const : "intercity" as const
    : "unresolved" as const };
}

/** Pure projection. Callers persist it only inside an authorized, versioned command. */
export async function localRoutePreparation(tx: any, quote: any) {
  const route = await routeCityReview(tx, quote);
  if (route.classification !== "local") return quote.finalReview?.preparationDraft;
  return { ...quote.finalReview?.preparationDraft,
    originCityId: route.pickup.cityId, destinationCityId: route.destination.cityId,
    serviceTimezone: route.pickup.timezone };
}

import { eq } from "drizzle-orm";
import { cities, countries } from "@shared/schema";
import { inferOriginCity } from "@shared/inferOriginCity";
import { cityTimeContext } from "@shared/cityTime";
import { isValidTimezone } from "@shared/timezone";
import { getStorageMoveContext } from "@shared/storageMoveContext";

/** Resolve only active, unambiguous configuration; never guess a historical mapping. */
export async function routeCityReview(tx: any, quote: any) {
  const rows = await tx.select().from(cities);
  const activeCountries = await tx.select().from(countries).where(eq(countries.isActive, true));
  const eligible = rows.filter((city: any) => city.isActive !== false && isValidTimezone(city.timezone || "") &&
    activeCountries.some((country: any) => country.id === city.countryId));
  const storage = getStorageMoveContext(quote);
  const endpoint = (key: "originCityId" | "destinationCityId", address: string) => {
    const retainedId = quote.finalReview?.preparationDraft?.[key];
    const retained = eligible.find((city: any) => city.id === retainedId);
    // A retired/malformed retained identity requires explicit recovery, not inference.
    const city = retained || (!retainedId ? inferOriginCity(eligible, address || "") : undefined);
    return city ? { ...cityTimeContext(city), source: retained ? "retained" : "address" }
      : { issue: retainedId ? "invalid" : "missing" };
  };
  return {
    pickup: endpoint("originCityId", storage.originBranch?.address ||
      (storage.direction === "out_of_storage" ? storage.branch?.address : "") || quote.fromAddress),
    destination: endpoint("destinationCityId", storage.destinationBranch?.address ||
      (storage.direction === "into_storage" ? storage.branch?.address : "") || quote.toAddress),
  };
}

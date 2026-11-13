import type { IStorage } from "../storage";
import { logEvent } from "../privateLogging";
import { loadClaraAncillary } from "./claraAncillary";
import type { AncillaryService } from "@shared/ancillaryServices";

export type ClaraStage = "clara-config" | "clara-context" | "clara-primary" | "clara-recovery";

/** Emit authored stage names and elapsed time only, never prompts or inventory. */
export async function timeClaraStage<T>(stage: ClaraStage, work: () => Promise<T>): Promise<T> {
  const start = performance.now();
  let result = "failed";
  try {
    const value = await work();
    result = "completed";
    return value;
  } finally {
    logEvent("clara.stage", { stage, result, durationMs: Math.max(0, Math.round(performance.now() - start)) });
  }
}

type ClaraReferenceStorage = Pick<IStorage, "getResolvedPricing" | "getActiveAiPricingPrompt" |
  "getInventoryCategories" | "getInventoryRooms" | "getTruckTypes" | "getCatalogItems">;

/** These reads have no dependencies on one another. No caching is used, so
 * admin pricing/catalog edits remain visible on the very next chat request. */
export async function loadClaraContext(database: ClaraReferenceStorage, city?: string, country?: string,
  readAncillary: () => Promise<{ ready: boolean; addOns: AncillaryService[] }> = async () => ({ ready: false, addOns: [] }),
  currency = "MXN", selectedIds: string[] = []) {
  return timeClaraStage("clara-context", async () => {
    const [pricing, aiPricingPrompt, categories, rooms, truckTypes, catalogItems, ancillary] = await Promise.all([
      database.getResolvedPricing(city, country),
      database.getActiveAiPricingPrompt("global"),
      database.getInventoryCategories(),
      database.getInventoryRooms(),
      database.getTruckTypes(),
      database.getCatalogItems(),
      loadClaraAncillary(readAncillary, currency, selectedIds),
    ]);
    const eligibleIds = new Set(pricing.truckPricing.map(truck => truck.truckTypeId));
    return { pricing, aiPricingPrompt, categories, rooms,
      truckTypes: truckTypes.filter(truck => eligibleIds.has(truck.id)), catalogItems, ancillary };
  });
}

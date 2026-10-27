import { inArray } from "drizzle-orm";
import { db } from "../db";
import { inventoryCategories } from "@shared/schema";
import { estimateInventoryLoad, savedInventoryLoad, type LoadInventoryItem } from "@shared/inventoryLoad";

/** No metered calls, fuzzy catalog matches, default mass/density or historical writes. */
export async function quoteInventoryLoad(
  quote: { finalReview?: Record<string, any> | null }, items: LoadInventoryItem[],
  tx: any = db, capture = false,
) {
  if (!capture) {
    const saved = savedInventoryLoad(quote.finalReview?.inventoryLoad, items);
    if (saved) return saved;
  }
  const keys = [...new Set(items.map(item => item.category).filter((key): key is string => !!key))];
  const categories = keys.length ? await tx.select({
    key: inventoryCategories.key, avgVolumeM3: inventoryCategories.avgVolumeM3,
    avgWeightKg: inventoryCategories.avgWeightKg,
  }).from(inventoryCategories).where(inArray(inventoryCategories.key, keys)) : [];
  return estimateInventoryLoad(items, categories, capture ? new Date().toISOString() : null, capture ? "saved" : "current");
}

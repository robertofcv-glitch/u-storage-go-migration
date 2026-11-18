import { eq } from "drizzle-orm";
import { inventoryCategories, inventoryItems } from "@shared/schema";
import { buildOversizedItemRequirements, type ItemRequirement } from "@shared/vehicleFit";

/** A quote's oversized-item requirements from its current inventory
 * (measured values first, then category estimates). Read-only. */
export async function quoteSizeRequirements(tx: any, quoteId: string): Promise<ItemRequirement[]> {
  const items = await tx.select({
    itemName: inventoryItems.itemName, category: inventoryItems.category, quantity: inventoryItems.quantity,
    measuredLengthM: inventoryItems.measuredLengthM, measuredWidthM: inventoryItems.measuredWidthM,
    measuredHeightM: inventoryItems.measuredHeightM,
  }).from(inventoryItems).where(eq(inventoryItems.quoteId, quoteId)).orderBy(inventoryItems.id);
  if (!items.length) return [];
  const categories = await tx.select({
    key: inventoryCategories.key, estLengthM: inventoryCategories.estLengthM, estWidthM: inventoryCategories.estWidthM,
    estHeightM: inventoryCategories.estHeightM, mustStayUpright: inventoryCategories.mustStayUpright,
  }).from(inventoryCategories);
  return buildOversizedItemRequirements(items, categories);
}

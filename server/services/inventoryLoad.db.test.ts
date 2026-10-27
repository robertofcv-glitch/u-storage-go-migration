import test from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../storage";
import { inventoryCategories, inventoryItems, quotes } from "@shared/schema";
import { quoteInventoryLoad } from "./inventoryLoad";
import { quoteIntakeAvailability } from "./quoteIntakeAvailability";

test("quote detail exposes trustworthy load, preserves capture evidence, and rejects stale inventory snapshots", async () => {
  const key = `load-${crypto.randomUUID()}`;
  const [category] = await db.insert(inventoryCategories).values({
    key, labelEn: "Synthetic seats", labelEs: "Asientos sintéticos", avgVolumeM3: ".75", avgWeightKg: "10",
  }).returning();
  const [quote] = await db.insert(quotes).values({
    fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "studio",
    serviceMode: "general_point_to_point", workflowMode: "dispatch", isPartial: false,
    commercialStage: "submitted_new", estimatedCost: "1500",
    requiredVehicleVolumeM3: "999", requiredVehicleWeightKg: 999,
  }).returning();
  try {
    const rows = await db.insert(inventoryItems).values([
      { quoteId: quote.id, itemName: "Chair", category: key, quantity: 3 },
      { quoteId: quote.id, itemName: "Unknown object", category: "not-a-catalog-key", quantity: 1 },
    ]).returning();
    const detail = await storage.getQuoteWithDetails(quote.id);
    assert.equal(detail?.inventoryLoad?.volumeM3, 2.25);
    assert.equal(detail?.inventoryLoad?.weightKg, 30);
    assert.equal(detail?.inventoryLoad?.volumeComplete, false);
    assert.equal(detail?.inventoryLoad?.basis, "current");
    assert.equal(detail?.requiredVehicleVolumeM3, "999.00", "operational requirement remains separate");
    assert.equal(detail?.commercialStage, "submitted_new");
    const captured = await quoteInventoryLoad(quote, rows, db, true);
    await db.update(quotes).set({ finalReview: { inventoryLoad: captured } }).where(eq(quotes.id, quote.id));
    await db.update(inventoryCategories).set({ avgWeightKg: "50" }).where(eq(inventoryCategories.id, category.id));
    const saved = await storage.getQuoteWithDetails(quote.id);
    assert.equal(saved?.inventoryLoad?.basis, "saved");
    assert.equal(saved?.inventoryLoad?.weightKg, 30, "later configured averages cannot rewrite capture evidence");
    await db.update(inventoryItems).set({ quantity: 4 }).where(eq(inventoryItems.id, rows[0].id));
    const edited = await storage.getQuoteWithDetails(quote.id);
    assert.equal(edited?.inventoryLoad?.basis, "current");
    assert.equal(edited?.inventoryLoad?.weightKg, 200, "changed inventory cannot retain a stale calculation");
    const persisted = await db.query.quotes.findFirst({ where: eq(quotes.id, quote.id) });
    assert.equal(persisted?.finalReview?.inventoryLoad.weightKg, 30, "read projections do not rewrite historical JSON");
    const availability = await quoteIntakeAvailability(quote.id);
    assert.equal(availability.status, "unknown", "unknown dates and load never become confirmed fit");
  } finally {
    await db.delete(inventoryItems).where(eq(inventoryItems.quoteId, quote.id));
    await db.delete(quotes).where(eq(quotes.id, quote.id));
    await db.delete(inventoryCategories).where(eq(inventoryCategories.id, category.id));
  }
});

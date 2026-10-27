import test from "node:test";
import assert from "node:assert/strict";
import { estimateInventoryLoad, positiveLoadNumber, savedInventoryLoad } from "./inventoryLoad";

const categories = [{ key: "seating", avgWeightKg: "25", avgVolumeM3: ".8" }];
const items = [{ itemName: "Sofá", category: "seating", quantity: 3, notes: "Fragile" }];
test("configured load uses quantities, exact category provenance, not item names or guessed defaults", () => {
  const load = estimateInventoryLoad(items, categories);
  assert.equal(load.weightKg, 75);
  assert.ok(Math.abs(load.volumeM3! - 2.4) < .000001);
  assert.equal(load.volumeComplete, true);
  assert.equal(load.rows[0].unitVolumeM3, .8);
  assert.equal(load.source, "configured_category_estimates");
  const noMatch = estimateInventoryLoad([{ ...items[0], category: "Seating" }], categories);
  assert.equal(noMatch.volumeM3, null);
  assert.equal(noMatch.weightKg, null);
});
test("partial coverage stays partial and identifies individual missing dimensions", () => {
  const load = estimateInventoryLoad([...items, { itemName: "Piano", category: "unmatched", quantity: 2 }], categories);
  assert.equal(load.volumeComplete, false);
  assert.equal(load.weightComplete, false);
  assert.equal(load.totalUnits, 5);
  assert.equal(load.rows[1].weightKg, null);
  const massOnly = estimateInventoryLoad(items, [{ key: "seating", avgWeightKg: 25, avgVolumeM3: null }]);
  assert.equal(massOnly.weightComplete, true);
  assert.equal(massOnly.volumeM3, null);
});
test("missing, zero, invalid measurements and quantities never become invented empty or finite totals", () => {
  for (const value of [null, undefined, "", " ", 0, -1, "NaN", Infinity, true, {}, []]) {
    assert.equal(positiveLoadNumber(value), null);
  }
  for (const quantity of [0, null, undefined, -1, 1.5, Infinity, NaN]) {
    const load = estimateInventoryLoad([{ ...items[0], quantity }], categories);
    assert.equal(load.weightKg, null);
    assert.equal(load.volumeComplete, false);
    assert.equal(load.invalidQuantityRows, 1);
  }
  assert.equal(estimateInventoryLoad([], categories).weightKg, null);
});
test("saved provenance is kept only for the same inventory; JSON totals cannot supply arbitrary numbers", () => {
  const snapshot = estimateInventoryLoad(items, categories, "2026-10-27T12:00:00Z", "saved");
  assert.equal(savedInventoryLoad(snapshot, items)?.weightKg, 75);
  assert.equal(savedInventoryLoad({ ...snapshot, weightKg: 999, volumeComplete: false }, items)?.weightKg, 75);
  assert.equal(savedInventoryLoad(snapshot, [{ ...items[0], quantity: 4 }]), null);
  assert.equal(savedInventoryLoad(snapshot, [{ ...items[0], notes: "Edited" }]), null);
  assert.equal(savedInventoryLoad({ ...snapshot, calculatedAt: "invalid" }, items), null);
  const mixedItems = [...items, { itemName: "Other", quantity: 1, category: "other-category" }];
  const mixed = estimateInventoryLoad(mixedItems, [
    ...categories, { key: "other-category", avgVolumeM3: 3, avgWeightKg: 80 },
  ], "2026-10-27T12:00:00Z", "saved");
  assert.equal(savedInventoryLoad(mixed, [...mixedItems].reverse())?.weightKg, mixed.weightKg,
    "database row order cannot discard capture-time category evidence");
  assert.equal(savedInventoryLoad({ ...mixed, rows: [mixed.rows[0], mixed.rows[0]] }, mixedItems), null,
    "duplicate row positions are not a valid capture snapshot");
});
test("real-shaped inventory counts 16 rows and 35 units without guessing measurements for unmatched rows", () => {
  const inventory = Array.from({ length: 16 }, (_, index) => ({
    itemName: `Item ${index}`, category: index < 15 ? "seating" : "unmatched", quantity: index === 0 ? 20 : 1,
  }));
  const load = estimateInventoryLoad(inventory, categories);
  assert.equal(load.totalUnits, 35);
  assert.equal(load.rows.length, 16);
  assert.equal(load.rows.filter(row => row.weightKg === null).length, 1);
  assert.equal(load.weightComplete, false);
});

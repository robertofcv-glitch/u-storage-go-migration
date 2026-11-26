import test from "node:test";
import assert from "node:assert/strict";
import { estimateInventoryLoad, positiveLoadNumber, savedInventoryLoad, completeInventoryLoad, captureInventoryItem } from "./inventoryLoad";

const categories = [{ key: "seating", avgWeightKg: "25", avgVolumeM3: ".8" }];
const items = [{ itemName: "Sofá", category: "seating", quantity: 3, notes: "Fragile" }];
test("manual, Clara, mixed quantity edits and persisted capture share category authority", () => {
  const ai = { name: "Sofá", category: "seating", room: "sala", quantity: 3,
    estimatedWeightKg: 99, estimatedVolumeM3: .001, weightKg: 1, volumeM3: .001,
    measuredLengthM: ".1" };
  const manual = captureInventoryItem(ai);
  assert.deepEqual(Object.keys(manual).sort(), ["category", "name", "quantity", "room"]);
  const expected = completeInventoryLoad([manual], categories);
  for (const row of [ai, manual, { ...manual, itemName: manual.name }]) {
    const actual = completeInventoryLoad([row], categories);
    assert.equal(actual.totalWeight, expected.totalWeight);
    assert.equal(actual.totalVolume, expected.totalVolume);
  }
  const edited = [{ ...ai, quantity: 2 }, { ...manual, quantity: 4 }];
  const reopened = edited.map(({ name, category, room, quantity }) => ({ itemName: name, category, room, quantity }));
  assert.equal(completeInventoryLoad(edited, categories).totalWeight, 150);
  assert.ok(Math.abs(completeInventoryLoad(reopened, categories).totalVolume - 4.8) < 1e-9);
  assert.throws(() => completeInventoryLoad([...edited, { ...ai, category: "missing" }], categories),
    { code: "ESTIMATE_LOAD_UNAVAILABLE" });
  assert.throws(() => completeInventoryLoad([ai], [{ key: "seating", avgWeightKg: 25 }]),
    { code: "ESTIMATE_LOAD_UNAVAILABLE" });
});

test("synthetic aggregate reproduction explains 25 to 28 units without claiming historical category values", () => {
  // Synthetic aggregate rows, NOT the actual quote's rows or a proposed catalog.
  const catalog = [{ key: "synthetic-main", avgWeightKg: 21.12, avgVolumeM3: .5218 },
    { key: "synthetic-added", avgWeightKg: 20, avgVolumeM3: .145 }];
  const earlier = { name: "Synthetic aggregate", quantity: 25, category: "synthetic-main",
    estimatedWeightKg: 22.08, estimatedVolumeM3: .3168 };
  const later = [earlier, { name: "Synthetic additions", quantity: 3, category: "synthetic-added",
    estimatedWeightKg: 20, estimatedVolumeM3: .145 }];
  const old = (rows: typeof later) => ({
    weight: rows.reduce((sum, row) => sum + row.quantity * row.estimatedWeightKg, 0),
    volume: rows.reduce((sum, row) => sum + row.quantity * row.estimatedVolumeM3, 0),
  });
  const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9);
  close(old([earlier]).weight, 552); close(old([earlier]).volume, 7.92);
  close(old(later).weight, 612); close(old(later).volume, 8.355);
  for (const rows of [later, later.map(captureInventoryItem), later.map(row => ({
    itemName: row.name, category: row.category, quantity: row.quantity,
  }))]) {
    const load = completeInventoryLoad(rows, catalog);
    close(load.totalWeight, 588); close(load.totalVolume, 13.480);
    assert.equal(load.inventoryLoad.totalUnits, 28);
  }
});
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

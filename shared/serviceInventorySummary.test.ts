import assert from "node:assert/strict";
import test from "node:test";
import { serviceInventorySummary } from "./serviceInventorySummary";

const categories = [{ key: "sofas", avgWeightKg: "30", avgVolumeM3: ".2",
  estLengthM: "2.7", estWidthM: ".8", estHeightM: ".8" }];
const trucks = [
  { id: "small", name: "Small", capacityKg: "750", capacityM3: "7.5", usableVolumeFactor: ".85",
    cargoLengthM: "2.1", cargoWidthM: "1.5", cargoHeightM: "1.5", doorWidthM: "1.5", doorHeightM: "1.5" },
  { id: "large", name: "Large", capacityKg: "3500", capacityM3: "20", usableVolumeFactor: ".85",
    cargoLengthM: "4", cargoWidthM: "2", cargoHeightM: "2.2", doorWidthM: "2", doorHeightM: "2.2" },
];
const items = [{ itemName: "Sofá largo", category: "sofas", quantity: 2 }];

test("service draft totals count quantities and identify size-driven trucks, not just volume", () => {
  const summary = serviceInventorySummary(items, categories, trucks);
  assert.equal(summary.load.totalUnits, 2);
  assert.equal(summary.load.weightKg, 60);
  assert.equal(summary.load.volumeM3, .4);
  assert.equal(summary.truckLabel, "Large");
  assert.equal(summary.truckCount, 1);
  assert.equal(summary.sizeConstraint?.changedSelection, true);
  assert.equal(summary.sizeConstraint?.drivers[0].items[0].label, "Sofá largo");
});

test("unknown category totals remain incomplete, not guessed as zero or a small truck", () => {
  const summary = serviceInventorySummary([{ itemName: "Unclassified", category: null, quantity: 29 }], categories, trucks);
  assert.equal(summary.load.totalUnits, 29);
  assert.equal(summary.load.weightComplete, false);
  assert.equal(summary.load.volumeComplete, false);
  assert.equal(summary.load.weightKg, null);
  assert.equal(summary.load.volumeM3, null);
  assert.equal(summary.truckCount, null);
});

test("staff dimensions increase draft volume, preserve quantity and cannot shrink estimates", () => {
  const measured = [{ ...items[0], measuredLengthM: 3, measuredWidthM: 1, measuredHeightM: 1 }];
  assert.equal(serviceInventorySummary(measured, categories, trucks).load.volumeM3, 6);
  const small = [{ ...items[0], measuredLengthM: .1, measuredWidthM: .1, measuredHeightM: .1 }];
  assert.equal(serviceInventorySummary(small, categories, trucks).load.volumeM3, .4);
});

test("complete real dimensions can supply missing category volume but never invent weight", () => {
  const measured = [{ itemName: "Measured item", category: "unknown", quantity: 2,
    measuredLengthM: 2, measuredWidthM: 1, measuredHeightM: 1 }];
  const summary = serviceInventorySummary(measured, [], trucks);
  assert.equal(summary.load.volumeComplete, true);
  assert.equal(summary.load.volumeM3, 4);
  assert.equal(summary.load.weightComplete, false);
  assert.equal(summary.truckLabel, null);
});

test("items that fit no truck show the existing oversized warning and largest fallback", () => {
  const summary = serviceInventorySummary([{ ...items[0], measuredLengthM: 20, measuredWidthM: 1, measuredHeightM: 1 }], categories, trucks);
  assert.equal(summary.sizeConstraint?.preliminary, true);
  assert.equal(summary.sizeConstraint?.oversized[0].label, "Sofá largo");
  assert.equal(summary.sizeConstraint?.oversized[0].fallbackTruck, "Large");
});

test("missing trucks do not hide inventory totals or mutate the draft/catalog", () => {
  const before = JSON.stringify({ items, categories, trucks });
  const summary = serviceInventorySummary(items, categories, []);
  assert.equal(summary.load.weightKg, 60);
  assert.equal(summary.load.totalUnits, 2);
  assert.equal(summary.truckLabel, null);
  assert.equal(JSON.stringify({ items, categories, trucks }), before);
});

test("invalid quantities and inactive trucks do not create fictitious complete capacity", () => {
  const invalid = serviceInventorySummary([{ ...items[0], quantity: 0 }], categories, trucks);
  assert.equal(invalid.load.weightComplete, false);
  assert.equal(invalid.load.volumeComplete, false);
  assert.equal(invalid.truckLabel, null);
  const inactive = serviceInventorySummary(items, categories, trucks.map(truck => ({ ...truck, isActive: false })));
  assert.equal(inactive.truckLabel, null);
});

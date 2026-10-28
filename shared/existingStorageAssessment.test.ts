import test from "node:test";
import assert from "node:assert/strict";
import { assessExistingStorage, normalizeReportedStorageSizes, positiveStorageMeasurement, validAssistedStorageDecision } from "./existingStorageAssessment";

test("area and height require finite strictly positive measurements", () => {
  for (const value of [undefined, null, "", " ", "abc", 0, -1, "Infinity", Infinity, NaN, {}, true]) {
    assert.equal(positiveStorageMeasurement(value), null);
  }
  assert.equal(positiveStorageMeasurement("5.940000000000001"), 5.940000000000001);
  assert.equal(positiveStorageMeasurement("5,946"), 5.946);
  for (const value of ["1,234,567", "1,234.5", "1.234,5"]) assert.equal(positiveStorageMeasurement(value), null);
});
test("capacity compares cubic volume, with unknown and nonblocking insufficient outcomes", () => {
  assert.equal(assessExistingStorage("5", "2.4", 12).status, "estimated_fit");
  assert.equal(assessExistingStorage("5", "2.4", 12).capacityM3, 12);
  assert.equal(assessExistingStorage(5.94, 2.4, 14.256).tone, "yellow", "Decimal equality is not red due to machine arithmetic noise");
  assert.equal(assessExistingStorage(5, 2.4, 13).status, "insufficient");
  for (const volume of [null, undefined, NaN, 0, -1, Infinity]) {
    assert.equal(assessExistingStorage(5, 2.4, volume).status, "unknown");
  }
  assert.equal(assessExistingStorage(1e308, 1e308, 10).status, "unknown");
});
test("display-only caution thresholds have inclusive near and exclusive low boundaries", () => {
  for (const [volume, tone, reason] of [
    [84.9999, "green", "within"], [85, "yellow", "near_capacity"],
    [100, "yellow", "near_capacity"], [100.0001, "red", "above_capacity"],
  ] as const) {
    const result = assessExistingStorage(10, 10, volume);
    assert.equal(result.tone, tone); assert.equal(result.reason, reason);
  }
  for (const [volume, tone, reason] of [
    [24.9999, "yellow", "low_inventory"], [25, "green", "within"],
    [85, "green", "within"], [100, "green", "within"], [100.0001, "red", "above_capacity"],
  ] as const) {
    const result = assessExistingStorage(10, 10, volume, "out_of_storage");
    assert.equal(result.tone, tone); assert.equal(result.reason, reason);
  }
});
test("unknown data preserves independently known numbers and identifies missing evidence", () => {
  assert.equal(assessExistingStorage(10, 2, null).capacityM3, 20);
  assert.equal(assessExistingStorage(10, 2, null).reason, "missing_inventory");
  assert.equal(assessExistingStorage(null, 2, 12).inventoryM3, 12);
  assert.equal(assessExistingStorage(null, 2, 12).reason, "missing_area");
  assert.equal(assessExistingStorage(10, null, 12).reason, "missing_height");
  assert.equal(assessExistingStorage(1e308, 1e308, 12).reason, "missing_capacity");
});
test("numeric duplicates collapse without losing height or capacity variants or imposing eight options", () => {
  const sizes = normalizeReportedStorageSizes([
    { usableSizeM2: "5.94", heightM: "2.4" },
    { usableSizeM2: 5.940000000000001, capacityM3: 14.256 },
    { usableSizeM2: 5.94, heightM: 3 },
    { usableSizeM2: 5.94, heightM: 3, capacityM3: 17 },
    { usableSizeM2: 6 },
    ...Array.from({ length: 12 }, (_, index) => ({ usableSizeM2: 10 + index })),
  ]);
  assert.equal(sizes.length, 16);
  assert.equal(sizes[0].usableSizeM2, 5.94);
  assert.equal(sizes.filter(size => size.usableSizeM2 === 5.94).length, 3);
  assert.equal(sizes.find(size => size.usableSizeM2 === 6)?.heightM, null);
});
test("only assisted existing move-ins need measurements, not move-outs or rental choices", () => {
  const quote = { storageMoveType: "into_storage", storageContractStatus: "existing" };
  assert.equal(validAssistedStorageDecision(quote), false);
  assert.equal(validAssistedStorageDecision({ ...quote, storageExistingAreaM2: 1, storageExistingHeightM: 1 }), true);
  assert.equal(validAssistedStorageDecision({ ...quote, storageContractStatus: null }), false);
  assert.equal(validAssistedStorageDecision({ ...quote, storageContractStatus: "needs_unit" }), true);
  assert.equal(validAssistedStorageDecision({ ...quote, storageMoveType: "out_of_storage" }), true);
});

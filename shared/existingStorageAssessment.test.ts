import test from "node:test";
import assert from "node:assert/strict";
import { assessExistingStorage, positiveStorageMeasurement, validAssistedStorageDecision } from "./existingStorageAssessment";

test("area and height require finite strictly positive measurements", () => {
  for (const value of [undefined, null, "", " ", "abc", 0, -1, "Infinity", Infinity, NaN, {}, true]) {
    assert.equal(positiveStorageMeasurement(value), null);
  }
  assert.equal(positiveStorageMeasurement("5.940000000000001"), 5.940000000000001);
});
test("capacity compares cubic volume, with unknown and nonblocking insufficient outcomes", () => {
  assert.deepEqual(assessExistingStorage("5", "2.4", 12), { status: "estimated_fit", capacityM3: 12, inventoryM3: 12 });
  assert.equal(assessExistingStorage(5, 2.4, 13).status, "insufficient");
  for (const volume of [null, undefined, NaN, 0, -1, Infinity]) {
    assert.equal(assessExistingStorage(5, 2.4, volume).status, "unknown");
  }
  assert.equal(assessExistingStorage(1e308, 1e308, 10).status, "unknown");
});
test("only assisted existing move-ins need measurements, not move-outs or rental choices", () => {
  const quote = { storageMoveType: "into_storage", storageContractStatus: "existing" };
  assert.equal(validAssistedStorageDecision(quote), false);
  assert.equal(validAssistedStorageDecision({ ...quote, storageExistingAreaM2: 1, storageExistingHeightM: 1 }), true);
  assert.equal(validAssistedStorageDecision({ ...quote, storageContractStatus: null }), false);
  assert.equal(validAssistedStorageDecision({ ...quote, storageContractStatus: "needs_unit" }), true);
  assert.equal(validAssistedStorageDecision({ ...quote, storageMoveType: "out_of_storage" }), true);
});

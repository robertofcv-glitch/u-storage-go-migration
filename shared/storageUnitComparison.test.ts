import test from "node:test";
import assert from "node:assert/strict";
import { compareStorageUnits } from "./storageUnitComparison";
import { restoreQuoteEndpoints } from "./quoteEndpointSelection";
import { storageTransfer } from "./storageTransfer";

test("unit comparison reports smaller, equal and larger without inventing missing evidence", () => {
  for (const [destination, relation, difference] of [[5, "smaller", 5], [10, "equal", 0], [12, "larger", 2]] as const) {
    const result = compareStorageUnits({ area: 10, height: 3 }, { area: destination, height: 2 });
    assert.equal(result.area.relation, relation);
    assert.equal(result.area.difference, difference);
    assert.equal(result.volume.difference, Math.abs(destination * 2 - 30));
  }
  assert.equal(compareStorageUnits({ area: 10 }, { area: 5, height: 3 }).volume.relation, "unknown");
  assert.equal(compareStorageUnits({}, { area: 5, height: 3 }).area.difference, null);
  assert.equal(compareStorageUnits({ area: Infinity, height: 3 }, { area: 5, height: 3 }).originVolume, null);
  assert.equal(compareStorageUnits({ area: 10 }, { area: 10.001 }).area.relation, "larger",
    "Display rounding does not make a real difference equal");
});

test("legacy one-bodega evidence never fabricates a transfer endpoint", () => {
  assert.equal(storageTransfer({ id: "legacy" }), null);
  assert.deepEqual(restoreQuoteEndpoints({
    storageBranchId: "legacy", storageMoveType: "out_of_storage", storageBranchSnapshot: { id: "legacy" },
  }).selection, { fromBranchId: "legacy", toBranchId: null });
  assert.deepEqual(restoreQuoteEndpoints({
    storageBranchId: "legacy", storageMoveType: "into_storage", storageBranchSnapshot: { id: "legacy" },
  }).selection, { fromBranchId: null, toBranchId: "legacy" });
});

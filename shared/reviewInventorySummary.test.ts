import test from "node:test";
import assert from "node:assert/strict";
import { estimateInventoryLoad } from "./inventoryLoad";
import { reviewInventorySummary, type ReviewInventorySource } from "./reviewInventorySummary";

const branch = (id: string) => ({ id, name: id, brand: "U-Storage", address: `${id} address`, googlePlaceId: `${id}-place` });
const categories = [{ key: "furniture", avgWeightKg: 20, avgVolumeM3: 1 }];
function inventory(quantity = 5): ReviewInventorySource {
  const inventoryItems = [{ itemName: "Chair", quantity, category: "furniture" }];
  return { inventoryItems, inventoryLoad: estimateInventoryLoad(inventoryItems, categories) };
}
function existing(quantity = 5): ReviewInventorySource {
  return { ...inventory(quantity), serviceMode: "branch_connected", storageMoveType: "into_storage",
    storageBranchSnapshot: branch("destination"), storageContractStatus: "existing",
    storageExistingAreaM2: 5, storageExistingHeightM: 2 };
}

test("quantities are summed; current complete and partial load evidence stay distinct", () => {
  const quote = inventory();
  quote.inventoryItems!.push({ itemName: "Unknown", quantity: 3, category: "unknown" });
  quote.inventoryLoad = estimateInventoryLoad(quote.inventoryItems!, categories);
  const result = reviewInventorySummary(quote);
  assert.equal(result.articles, 8);
  assert.deepEqual(result.weight, { value: 100, complete: false });
  assert.deepEqual(result.volume, { value: 5, complete: false });
  const full = reviewInventorySummary(inventory(6));
  assert.deepEqual(full.weight, { value: 120, complete: true });
  assert.deepEqual(full.volume, { value: 6, complete: true });
});

test("absent, empty, unmeasured, invalid and stale inventories cannot inherit estimate totals", () => {
  assert.equal(reviewInventorySummary().articles, null);
  assert.equal(reviewInventorySummary({ inventoryItems: [] }).articles, 0);
  assert.equal(reviewInventorySummary({ inventoryItems: [] }).volume.value, null);
  const quote = inventory();
  quote.inventoryItems![0].quantity = 10;
  const stale = reviewInventorySummary(quote);
  assert.equal(stale.articles, 10);
  assert.equal(stale.volume.value, null);
  assert.equal(stale.weight.value, null);
  quote.inventoryLoad = estimateInventoryLoad(quote.inventoryItems!, categories);
  assert.equal(reviewInventorySummary(quote).volume.value, 10);
  quote.inventoryItems![0].quantity = -1;
  assert.equal(reviewInventorySummary(quote).articlesPartial, true);
  assert.equal(reviewInventorySummary(quote).articles, 0);
});

test("weight and volume completeness remain independent, with no default category measurements", () => {
  const quote = inventory();
  quote.inventoryLoad = estimateInventoryLoad(quote.inventoryItems!,
    [{ key: "furniture", avgWeightKg: 20 }]);
  let result = reviewInventorySummary(quote);
  assert.deepEqual(result.weight, { value: 100, complete: true });
  assert.deepEqual(result.volume, { value: null, complete: false });
  quote.inventoryLoad = estimateInventoryLoad(quote.inventoryItems!,
    [{ key: "furniture", avgVolumeM3: 1 }]);
  result = reviewInventorySummary(quote);
  assert.deepEqual(result.weight, { value: null, complete: false });
  assert.deepEqual(result.volume, { value: 5, complete: true });
});

test("contracted destination uses the existing fit, caution, excess and unknown rules", () => {
  for (const [quantity, reason] of [[5, "within"], [9, "near_capacity"], [11, "above_capacity"]] as const) {
    const result = reviewInventorySummary(existing(quantity));
    assert.equal(result.destination?.reason, reason);
    assert.equal(result.destination?.capacityM3, 10);
  }
  const missing = existing();
  missing.storageExistingHeightM = null;
  assert.equal(reviewInventorySummary(missing).destination?.status, "unknown");
  const partial = existing();
  partial.inventoryItems!.push({ itemName: "Unmeasured", category: "unknown", quantity: 1 });
  partial.inventoryLoad = estimateInventoryLoad(partial.inventoryItems!, categories);
  assert.equal(reviewInventorySummary(partial).destination?.reason, "missing_inventory");
});

test("selected capacity is saved destination evidence, never a stale fit flag or replacement lookup", () => {
  const quote = { ...existing(), storageContractStatus: "needs_unit",
    storageSelectedUnitSnapshot: { usableSizeM2: 5, heightM: 99, capacityM3: 10,
      branchGooglePlaceId: "destination-place", code: "D1", fit: "too_small" } };
  for (const [quantity, reason] of [[5, "within"], [9, "near_capacity"], [11, "above_capacity"]] as const) {
    assert.equal(reviewInventorySummary({ ...quote, ...inventory(quantity) }).destination?.reason, reason);
  }
  assert.equal(reviewInventorySummary(quote).destination?.capacityM3, 10);
  quote.storageBranchSnapshot = branch("changed");
  assert.equal(reviewInventorySummary(quote).destination?.status, "unknown");
  quote.storageBranchSnapshot = branch("destination");
  const { capacityM3, heightM, ...withoutCapacity } = quote.storageSelectedUnitSnapshot;
  assert.equal(reviewInventorySummary({ ...quote, storageSelectedUnitSnapshot: withoutCapacity }).destination?.status, "unknown");
});

test("transfer keeps origin measurements separate; move-out-only and ordinary moves omit destination fit", () => {
  const quote = existing(9);
  quote.storageMoveType = "out_of_storage";
  assert.equal(reviewInventorySummary(quote).destination, null);
  quote.storageBranchSnapshot = { ...branch("origin"), transfer: {
    origin: branch("origin"), destination: branch("destination"), originAreaM2: 999, originHeightM: 99,
  } };
  assert.equal(reviewInventorySummary(quote).destination?.branchName, "destination");
  assert.equal(reviewInventorySummary(quote).destination?.capacityM3, 10);
  assert.equal(reviewInventorySummary(quote).destination?.reason, "near_capacity");
  assert.equal(reviewInventorySummary(inventory()).destination, null);
});

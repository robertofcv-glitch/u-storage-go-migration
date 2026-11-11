import test from "node:test";
import assert from "node:assert/strict";
import { reviewRouteEndpoints } from "./reviewRouteEndpoints";

const a = { id: "a", name: "Centro", brand: "U-Storage", address: "Calle 1", googlePlaceId: "pa" };
const b = { ...a, id: "b", name: "Norte", address: "Calle 2", googlePlaceId: "pb" };
test("each endpoint uses its saved ID, never wording or the other endpoint's branch", () => {
  for (const fromBranchId of [null, "a"]) for (const toBranchId of [null, "b"]) {
    const result = reviewRouteEndpoints({ finalReview: { endpointIdentities: { fromBranchId, toBranchId } } }, [a, b]);
    assert.equal(result.from.branch?.name || null, fromBranchId ? "Centro" : null);
    assert.equal(result.to.branch?.name || null, toBranchId ? "Norte" : null);
  }
  assert.equal(reviewRouteEndpoints({}).from.branch, null);
  const explicitClear = reviewRouteEndpoints({ serviceMode: "branch_connected", storageMoveType: "into_storage",
    storageBranchId: "a", storageBranchSnapshot: a, finalReview: { endpointIdentities: { toBranchId: null } } }, [a]);
  assert.equal(explicitClear.to.branchId, null);
});
test("legacy directions and transfers retain independent snapshots during catalog failures", () => {
  for (const direction of ["into_storage", "out_of_storage"]) {
    const result = reviewRouteEndpoints({ serviceMode: "branch_connected", storageMoveType: direction,
      storageBranchId: "a", storageBranchSnapshot: a });
    assert.equal(result[direction === "into_storage" ? "to" : "from"].branch?.name, "Centro");
    assert.equal(result[direction === "into_storage" ? "from" : "to"].branch, null);
  }
  const transfer = reviewRouteEndpoints({ storageBranchSnapshot: { transfer: { origin: a, destination: b } } });
  assert.equal(transfer.from.branch?.name, "Centro");
  assert.equal(transfer.to.branch?.name, "Norte");
  const unavailable = reviewRouteEndpoints({ fromBranchId: "missing", fromPlaceId: "retained" });
  assert.equal(unavailable.from.branchId, "missing");
  assert.equal(unavailable.from.branch, null);
  assert.equal(unavailable.from.placeId, "retained");
  const partial = reviewRouteEndpoints({ finalReview: { endpointIdentities: { fromBranchId: "a", toBranchId: null } },
    storageBranchSnapshot: { id: "a", name: "Retained Centro" } });
  assert.equal(partial.from.branch?.name, "Retained Centro");
  assert.equal(partial.to.branch, null);
  const unspecified = reviewRouteEndpoints({ storageMoveType: "into_storage" });
  assert.equal(unspecified.to.unspecified, true);
  assert.equal(unspecified.from.unspecified, false);
});

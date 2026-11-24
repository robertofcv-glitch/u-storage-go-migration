import test from "node:test";
import assert from "node:assert/strict";
import { projectRecalculation } from "./calculationLogs";

const row = {
  id: "quote:event", action: "quote.estimate_recalculated", createdAt: "2026-11-23T12:00:00.000Z",
  quoteId: "quote", quoteNumber: "RK-001", actorId: null, actorName: null, details: {},
};
test("reviewed recalc projects immutable metrics and previous range without leaking configuration", () => {
  const result = projectRecalculation({ ...row, details: {
    result: { low: 100, high: 130, currency: "MXN" },
    previous: { low: 80, high: 104, currency: "MXN" },
    metrics: { totalItemCount: 29, totalWeightKg: 421, totalVolumeM3: 3.51, recommendedTruck: "Truck A", truckCount: 1 },
    estimateInputs: { origin: { address: "Original pickup" }, destination: { address: "Original destination" } },
    pricingProvenance: { secret: "NEVER_RETURN" }, reason: "PRIVATE_FAILURE_TEXT",
  } });
  assert.deepEqual(result.estimate, { low: 100, high: 130, currency: "MXN" });
  assert.equal(result.previous?.low, 80);
  assert.equal(result.itemCount, 29);
  assert.equal(result.volumeM3, 3.51);
  assert.equal(result.origin, "Original pickup");
  assert.equal(result.actorId, null, "never substitute today's owner");
  assert.doesNotMatch(JSON.stringify(result), /NEVER_RETURN|PRIVATE_FAILURE_TEXT|pricingProvenance/);
});
test("legacy recalc preserves available values and leaves absent fields unknown", () => {
  const result = projectRecalculation({ ...row, details: {
    estimate: { low: 0, high: 0, currency: "MXN" }, totalWeightKg: 0,
    totalVolumeM3: 1.7, recommendedTruck: "Old truck", truckCount: 2,
  } });
  assert.equal(result.estimate?.low, 0);
  assert.equal(result.weightKg, 0);
  assert.equal(result.itemCount, null);
  assert.equal(result.origin, null, "never reconstruct saved input from today's quote");
  assert.equal(result.truck, "Old truck");
});
test("failed recalc never reports a successful range and malformed evidence stays unknown", () => {
  const failed = projectRecalculation({ ...row, action: "quote.estimate_recalculation_failed",
    details: { result: { low: 100, high: 130, currency: "MXN" } } });
  assert.equal(failed.failed, true);
  assert.equal(failed.estimate, null);
  for (const details of [null, [], { result: { low: "x", high: 10, currency: "MXN" }, metrics: { totalWeightKg: -1 } }]) {
    const result = projectRecalculation({ ...row, details });
    assert.equal(result.estimate, null);
    assert.equal(result.weightKg, null);
  }
});

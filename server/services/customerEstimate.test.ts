import test from "node:test";
import assert from "node:assert/strict";
import { customerEstimateFromCalculation } from "./customerEstimate";

test("saved customer calculation preserves exact range/currency and mixed fleet without fresh rates", () => {
  const estimate = customerEstimateFromCalculation({ createdAt: "2026-01-01T12:00:00Z", details: {
    result: { estimatedCost: { low: 1234, high: 2468, currency: "USD" }, recommendedTruck: "1x Grande + 2x Chico", truckCount: 3 },
    selectedFleet: ["Internal Large", "Internal Small", "Internal Small"],
    pricingBreakdown: { synchronizedHours: 4.5, baseTruckCostDetails: [{ includedMovers: 3 }, { includedMovers: 2 }, { includedMovers: 2 }] },
    input: { itemCount: 14 }, loadRequirements: { totalWeight: 234, totalVolume: 12.5 },
  } });
  assert.deepEqual(estimate, {
    estimatedCost: 1234, estimatedCostHigh: 2468, currency: "USD", communicationVerified: false,
    recordedAt: "2026-01-01T12:00:00.000Z",
    truckRecommendation: { recommendedTruck: "1x Grande + 2x Chico", includedMovers: 7, estimatedHours: 4.5 },
    totalItems: 14, totalWeightKg: 234, totalVolumeM3: 12.5,
  });
});

test("historical missing tags remain absent and partial crew totals are not represented as complete", () => {
  const estimate = customerEstimateFromCalculation({ createdAt: new Date("2026-01-01"), details: {
    result: { estimatedCost: { low: 100, high: 150, currency: "MXN" }, recommendedTruck: "2x Camión" },
    pricingBreakdown: { baseTruckCostDetails: [{ includedMovers: 2 }, {}] },
  } });
  assert.equal(estimate?.truckRecommendation.includedMovers, null);
  assert.equal(estimate?.truckRecommendation.estimatedHours, null);
  assert.equal(estimate?.totalItems, null);
  assert.equal(estimate?.totalWeightKg, null);
  assert.equal(estimate?.truckRecommendation.recommendedTruck, "2x Camión");
  assert.equal("truckCount" in estimate!.truckRecommendation, false, "do not multiply an already formatted legacy fleet string");
});

test("missing, inverted and invalid ranges never become customer evidence", () => {
  assert.equal(customerEstimateFromCalculation(undefined), null);
  for (const range of [{ low: 200, high: 100, currency: "MXN" }, { low: "100", high: 200, currency: "MXN" },
    { low: 100, high: Infinity, currency: "MXN" }, { low: 100, high: 200 }]) {
    assert.equal(customerEstimateFromCalculation({ createdAt: new Date(), details: { result: { estimatedCost: range } } }), null);
  }
});

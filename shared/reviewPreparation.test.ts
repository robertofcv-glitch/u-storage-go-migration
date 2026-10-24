import test from "node:test";
import assert from "node:assert/strict";
import { preparationDraftSchema, reviewEstimateHistory, serviceDayProblem } from "./reviewPreparation";

test("preparation drafts allow incomplete work but reject injected evidence and identities", () => {
  assert.deepEqual(preparationDraftSchema.parse({ subtotal: "", termsConfirmed: false, pricingReason: "Call pending" }),
    { subtotal: "", termsConfirmed: false, pricingReason: "Call pending" });
  for (const key of ["checks", "acceptedAt", "customerAcknowledgedAt", "quoteReviewVersion", "actorId"])
    assert.equal(preparationDraftSchema.safeParse({ [key]: "forged" }).success, false);
});
test("original, previous and current estimates remain separate while pricing is stale", () => {
  const old = { low: "100", high: "200", currency: "MXN" };
  const previous = { low: "150", high: "250", currency: "MXN" };
  assert.deepEqual(reviewEstimateHistory({ estimatedCost: null, estimatedCostHigh: null,
    finalReview: { estimateHistory: { original: old, previous, staleChanges: ["inventory"] } } }),
  { original: old, previous, current: { low: null, high: null, currency: "MXN" }, staleChanges: ["inventory"] });
});
test("agreed service day uses service timezone rather than UTC or the browser timezone", () => {
  const q = { moveAvailabilityStart: "2030-10-01", moveAvailabilityEnd: "2030-10-03", blockedMoveDates: ["2030-10-02"] };
  assert.equal(serviceDayProblem(q, new Date("2030-10-02T02:00:00Z"), "America/Mexico_City"), null);
  assert.match(serviceDayProblem(q, new Date("2030-10-02T15:00:00Z"), "America/Mexico_City")!, /blocked/);
  assert.match(serviceDayProblem(q, new Date("2030-10-04T15:00:00Z"), "America/Mexico_City")!, /outside/);
  assert.match(serviceDayProblem(q, new Date("2030-10-03T15:00:00Z"), "Invalid/Timezone")!, /timezone/);
});

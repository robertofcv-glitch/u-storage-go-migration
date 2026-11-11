import test from "node:test";
import assert from "node:assert/strict";
import { estimateInputs, estimateApplicability, estimateChanges, estimateStatusText, latestSavedEstimate } from "./estimateEvidence";

const q = { fromAddress: "Pickup", toAddress: "Destination" };
const items = [{ id: "old", itemName: "Sofa", quantity: 2, category: "furniture", room: "Living", notes: null }];
const inputs = estimateInputs(q, items)!;
const original = { low: 100, high: 200, currency: "MXN", inputs, evidenceId: "original" };
test("original reuse ignores commercial-only fields and record identity, order, whitespace and split rows", () => {
  const current = estimateInputs({ ...q, fromAddress: " Pickup ", contactName: "Corrected", moveDate: "2030-01-01",
    finalReview: { callSummary: { text: "New note" }, preparationDraft: { originCityId: "city" } } },
  [{ ...items[0], id: "new", quantity: 1 }, { ...items[0], id: "other", quantity: 1 }]);
  assert.deepEqual(current, inputs);
  assert.equal(estimateApplicability(current, original, null).state, "original_reused");
});
test("address/endpoint changes and meaningful inventory values require a deliberate recalculation", () => {
  for (const [patch, change] of [[{ fromAddress: "New pickup" }, "origin"], [{ toAddress: "New destination" }, "destination"],
    [{ fromPlaceId: "different-place" }, "origin"]] as const) {
    const result = estimateApplicability(estimateInputs({ ...q, ...patch }, items), original, null);
    assert.equal(result.state, "changed"); assert.deepEqual(result.changes, [change]);
  }
  for (const patch of [{ quantity: 3 }, { itemName: "Chair" }, { category: "other" }, { notes: "Disassemble" }, { volumeM3: 3 }]) {
    const result = estimateApplicability(estimateInputs(q, [{ ...items[0], ...patch }]), original, null);
    assert.deepEqual(result.changes, ["inventory"]);
  }
});
test("latest successful saved-input calculation wins; revert leaves its stale range visible", () => {
  const changed = estimateInputs({ ...q, toAddress: "New address" }, items)!;
  const calculation = { id: "new-calculation", outcome: "succeeded", estimateInputs: changed,
    result: { low: 300, high: 400, currency: "MXN" }, invalidatedAt: "generic-commercial-invalidation" };
  assert.equal(estimateApplicability(changed, original, calculation).state, "recalculated_current");
  assert.equal(estimateApplicability(inputs, original, calculation).state, "changed");
  assert.equal(estimateApplicability(inputs, original, calculation).range, null);
  assert.equal(latestSavedEstimate(original, calculation)?.low, 300);
  assert.deepEqual(estimateChanges(changed, inputs), ["destination"]);
});
test("unchanged refresh and absent original use independently verified latest calculation", () => {
  const calculation = { id: "fresh", outcome: "succeeded", estimateInputs: inputs, at: "2030-01-01T00:00:00Z",
    result: { low: 500, high: 700, currency: "USD" } };
  for (const baseline of [original, null]) {
    assert.equal(estimateApplicability(inputs, baseline, calculation).evidenceId, "fresh");
    assert.equal(latestSavedEstimate(baseline, calculation)?.currency, "USD");
    assert.equal(latestSavedEstimate(baseline, calculation)?.at, calculation.at);
    assert.equal(estimateApplicability(inputs, baseline, calculation, true).range, null);
    assert.equal(latestSavedEstimate(baseline, calculation)?.low, 500);
  }
  assert.equal(latestSavedEstimate(null, null), null);
  assert.equal(latestSavedEstimate(null, null, { low: 1, high: 2, currency: "MXN" })?.source, "unverified");
  assert.equal(estimateApplicability(inputs, original, { ...calculation, estimateInputs: null }).range, null);
  assert.equal(estimateApplicability(inputs, original, null, true).range, null);
});
test("missing original snapshots remain unknown, not today's mutable estimate", () => {
  const result = estimateApplicability(inputs, { low: 100, high: 200, currency: "MXN" }, null);
  assert.equal(result.state, "unverifiable");
  assert.match(estimateStatusText(result, "es"), /No están disponibles los datos originales/);
  assert.match(estimateStatusText(result, "en"), /Original address and inventory inputs are unavailable/);
  assert.equal(estimateApplicability(null, original, null).state, "unverifiable");
  assert.equal(estimateApplicability(inputs, { ...original, inputs: { ...inputs, origin: { address: "Pickup" } } }, null).state, "unverifiable");
  assert.equal(estimateApplicability(inputs, { ...original, high: Infinity }, null).state, "unverifiable");
});

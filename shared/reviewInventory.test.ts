import test from "node:test";
import assert from "node:assert/strict";
import { applyReviewInventoryReply, ambiguousReviewTargets } from "./reviewInventory";
import { reviewEstimateHistory } from "./reviewPreparation";

const items = [
  { id: "a", name: "Chair", category: "chairs", room: "living", quantity: 2, notes: "Customer wording" },
  { id: "b", name: "Chair", category: "chairs", room: "bedroom", quantity: 1 },
];
const empty = { message: "Which chair?", additions: [], updates: [], removals: [] };
test("review questions, duplicate names, corrections and deletion use exact identity atomically", () => {
  assert.deepEqual(applyReviewInventoryReply(items, empty, () => "draft-new").items, items);
  const changed = applyReviewInventoryReply(items, { ...empty,
    updates: [{ ...items[0], quantity: 3 }], removals: ["b"],
    additions: [{ name: "Box", room: "living", category: "boxes", quantity: 4 }],
  }, () => "draft-new").items;
  assert.equal(changed.length, 2);
  assert.equal(changed[0].notes, "Customer wording");
  assert.equal(changed[0].quantity, 3);
  assert.equal(changed[1].id, "draft-new");
  assert.ok(!changed.some(item => item.id === "b"));
  for (const raw of [
    { ...empty, removals: ["Chair"] }, { ...empty, removals: ["b", "b"] },
    { ...empty, removals: ["a"], updates: [items[0]] },
    { ...empty, updates: [{ ...items[0], quantity: 0 }] },
    { ...empty, additions: [{ name: "Box", quantity: 1 }] },
    { ...empty, additions: [{ name: "Box", room: "", category: "boxes", quantity: 1 }], updates: [{ ...items[0], id: "other-quote" }] },
  ]) assert.throws(() => applyReviewInventoryReply(items, raw, () => "draft-new"));
  assert.equal(items[0].quantity, 2);
});
test("historical missing original estimate evidence remains unknown", () => {
  assert.equal(reviewEstimateHistory({ estimatedCost: "100", estimatedCostHigh: "200" }).original, null);
});
test("ambiguous duplicate-name selections require explicit disambiguation", () => {
  const raw = { ...empty, removals: ["a"] };
  assert.equal(ambiguousReviewTargets(items, raw, "Remove the chair").length, 1);
  assert.equal(ambiguousReviewTargets(items, raw, "Remove the chair in living").length, 0);
  assert.equal(ambiguousReviewTargets(items, { ...empty, removals: ["a", "b"] }, "Remove all chairs").length, 0);
});

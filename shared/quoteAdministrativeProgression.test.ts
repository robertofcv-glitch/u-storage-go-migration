import test from "node:test";
import assert from "node:assert/strict";
import { administrativeProgressionInput, administrativelyAdvanced } from "./quoteAdministrativeProgression";
import { salesStage } from "./quoteSalesWorkspace";

test("administrative advancement moves the work queue without delivery or payment evidence", () => {
  const q = { id: "historical", commercialStage: "under_review", isPartial: false,
    finalReview: { administrativeProgression: { kind: "advanced_without_sending" } } };
  assert.equal(administrativelyAdvanced(q), true);
  assert.equal(salesStage(q), "sent");
  assert.equal(q.commercialStage, "under_review");
  assert.equal(administrativelyAdvanced({ ...q, commercialStage: "confirmed" }), false);
  assert.equal(administrativelyAdvanced({ ...q, isPartial: true }), false);
  assert.equal(salesStage({ ...q, finalReview: { administrativeProgression: null } }), "under_review");
});
test("progression cannot declare payment, acceptance or actual delivery", () => {
  const body = { key: "b04dc6c1-c938-486d-9a10-c17ea68dc05a", action: "advance", acknowledgeNoSend: true };
  assert.equal(administrativeProgressionInput.safeParse(body).success, true);
  assert.equal(administrativeProgressionInput.safeParse({ ...body, acknowledgeNoSend: false }).success, false);
  for (const extra of [{ paymentVerified: true }, { acceptance: true }, { emailSent: true }])
    assert.equal(administrativeProgressionInput.safeParse({ ...body, ...extra }).success, false);
});

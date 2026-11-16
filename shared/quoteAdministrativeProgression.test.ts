import test from "node:test";
import assert from "node:assert/strict";
import { administrativeProgressionInput, administrativelyAdvanced, manualSendConfirmationPending } from "./quoteAdministrativeProgression";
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

test("new email delivery waits for manual queue confirmation without falsifying delivery", () => {
  const sent = { id: "emailed", isPartial: false, commercialStage: "sent",
    finalReview: { manualSendConfirmationRequired: true } };
  assert.equal(manualSendConfirmationPending(sent), true);
  assert.equal(salesStage(sent), "under_review");
  const confirmed = { ...sent, finalReview: { ...sent.finalReview,
    administrativeProgression: { kind: "delivery_confirmed" } } };
  assert.equal(manualSendConfirmationPending(confirmed), false);
  assert.equal(salesStage(confirmed), "sent");
  assert.equal(sent.commercialStage, "sent", "actual delivery evidence remains untouched");
  assert.equal(salesStage({ ...sent, finalReview: {} }), "sent", "older sent records are not pulled back");
  assert.equal(salesStage({ ...sent, commercialStage: "confirmed" }), "confirmed", "service outcomes stay authoritative");
});

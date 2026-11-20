import test from "node:test";
import assert from "node:assert/strict";
import { administrativeProgressionInput, administrativelyAdvanced, administrativeWorkStage, manualSendConfirmationPending } from "./quoteAdministrativeProgression";
test("explicit administrative outcomes change queue placement without claiming financial stage", () => {
  const q = { commercialStage: "sent", isPartial: false, finalReview: {
    administrativeOutcome: { kind: "advanced_with_warnings", target: "confirmed", actorId: "staff", recordedAt: "2026-11-19T00:00:00Z" },
  } };
  assert.equal(administrativeWorkStage("sent", q), "confirmed");
  assert.equal(salesStage(q), "confirmed");
  assert.equal(q.commercialStage, "sent");
  assert.equal(administrativeWorkStage("sent", { ...q, finalReview: {
    administrativeOutcome: { ...q.finalReview.administrativeOutcome, target: "lost" },
  } }), "lost");
  assert.equal(administrativeWorkStage("completed", q), "completed");
  assert.equal(administrativeWorkStage("cancelled", q), "cancelled");
  assert.equal(administrativeWorkStage("sent", { ...q, isPartial: true }), "sent");
  assert.equal(administrativeWorkStage("sent", { ...q, finalReview: { administrativeOutcome: { target: "confirmed" } } }), "sent");
});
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

test("quote page placement matches Sales after advance, after reopen and for manual send confirmation", () => {
  const review = { id: "page", isPartial: false, commercialStage: "under_review", finalReview: {} };
  const advanced = { ...review, finalReview: { administrativeProgression: { kind: "advanced_without_sending" } } };
  assert.equal(administrativeWorkStage("under_review", advanced), "sent");
  assert.equal(administrativeWorkStage("under_review", advanced), salesStage(advanced));
  const reopened = { ...advanced, finalReview: { administrativeProgression: null } };
  assert.equal(administrativeWorkStage("under_review", reopened), "under_review");
  assert.equal(administrativeWorkStage("under_review", reopened), salesStage(reopened));
  // Unstaged legacy submissions classified as Nueva also move with the shared rule.
  const legacy = { id: "legacy", isPartial: false, commercialStage: null, workflowStatus: "submitted",
    finalReview: { administrativeProgression: { kind: "advanced_without_sending" } } };
  assert.equal(administrativeWorkStage("submitted_new", legacy), "sent");
  assert.equal(salesStage({ ...legacy, commercialState: "submitted_new" }), "sent");
  // Really emailed, awaiting manual confirmation: En revisión until confirmed.
  const emailed = { id: "emailed", isPartial: false, commercialStage: "sent", finalReview: { manualSendConfirmationRequired: true } };
  assert.equal(administrativeWorkStage("sent", emailed), "under_review");
  assert.equal(administrativeWorkStage("sent", emailed), salesStage(emailed));
  const confirmed = { ...emailed, finalReview: { ...emailed.finalReview, administrativeProgression: { kind: "delivery_confirmed" } } };
  assert.equal(administrativeWorkStage("sent", confirmed), "sent");
  // Booked, performed and closed outcomes are never re-placed.
  for (const outcome of ["confirmed", "completed", "cancelled", "lost"]) {
    assert.equal(administrativeWorkStage(outcome, { ...legacy, workflowStatus: null }), outcome);
    assert.equal(salesStage({ ...legacy, workflowStatus: null, commercialState: outcome }), outcome);
  }
});

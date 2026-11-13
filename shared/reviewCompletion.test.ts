import test from "node:test";
import assert from "node:assert/strict";
import { savedPriceAgreement, savedReviewCompletion, acceptedAssignmentComplete, manualAssignmentComplete, sentReviewOffer } from "./reviewCompletion";
import { COMMERCIAL_POLICY } from "./quoteFinance";

test("green sections require their own saved evidence and required contract, never optional notes", () => {
  const review = {
    checklist: { contact: true, route: true, inventory: true, scope: true, pricing: true, timing: true },
    preparationDraft: { amount: "1500.00", currency: "MXN", agreedServiceStart: "2035-07-16T09:00",
      serviceTimezone: "America/Mexico_City", terms: "Approved terms", exclusions: "No storage rental",
      termsConfirmed: true, policyVersion: COMMERCIAL_POLICY.version },
    guidedPriceEvidence: { id: "agreement", amount: "1500.00", currency: "MXN", appointmentInstant: "2035-07-16T15:00:00.000Z" },
  };
  assert.deepEqual(savedReviewCompletion(review), { contact: true, route: true, inventory: true, estimate: true, price: true });
  for (const key of ["contact", "route", "inventory", "scope", "pricing"]) {
    const result = savedReviewCompletion({ ...review, checklist: { ...review.checklist, [key]: false } });
    assert.equal(result[key === "scope" ? "inventory" : key === "pricing" ? "estimate" : key as "contact" | "route" | "inventory"], false);
    assert.equal(result.price, true, "withdrawing a sibling check is not agreement drift");
  }
  assert.equal(savedReviewCompletion({ ...review, guidedPriceEvidence: null }).price, false);
  for (const missing of [{ terms: "" }, { exclusions: "" }, { termsConfirmed: false }, { policyVersion: "retired" }]) {
    const incomplete = { ...review, preparationDraft: { ...review.preparationDraft, ...missing } };
    assert.equal(savedPriceAgreement(incomplete), true, "saved amount and appointment remain acknowledged");
    assert.equal(savedReviewCompletion(incomplete).price, false, "a required contract omission cannot be green");
    assert.equal(savedReviewCompletion(incomplete).route, true, "the contract belongs only to its owning section");
  }
  for (const draft of [
    { amount: "1600.00" }, { currency: "USD" }, { agreedServiceStart: "2035-07-16T10:00" }, { serviceTimezone: "invalid" },
  ]) assert.equal(savedReviewCompletion({ ...review, preparationDraft: { ...review.preparationDraft, ...draft } }).price, false);
  assert.deepEqual(savedReviewCompletion(), { contact: false, route: false, inventory: false, estimate: false, price: false });
});

test("only non-superseded accepted delivery evidence completes sending", () => {
  assert.equal(sentReviewOffer([{ deliveryState: "prepared" }, { deliveryState: "sending" }, { deliveryState: "review" }]), undefined);
  assert.equal(sentReviewOffer([{ deliveryState: "accepted", supersededAt: "2030-01-01" }]), undefined);
  const accepted = { deliveryState: "accepted_by_provider", acceptedAt: "2030-01-01" };
  assert.equal(sentReviewOffer([{ deliveryState: "prepared" }, accepted]), accepted);
});

test("allocation section uses its owning current authority, not another query's arrival order", () => {
  const manual = { route: "manual", ready: true, reviewConfirmation: { actorId: "reviewer" }, blocker: null };
  assert.equal(manualAssignmentComplete(manual), true);
  assert.equal(manualAssignmentComplete({ ...manual, ready: false }), false);
  assert.equal(manualAssignmentComplete({ ...manual, reviewConfirmation: null }), false);
  assert.equal(manualAssignmentComplete({ ...manual, blocker: "job_changed" }), false);
  assert.equal(manualAssignmentComplete({ ...manual, route: "direct" }), false);
  const accepted = { route: "direct", current: { status: "accepted" } };
  assert.equal(acceptedAssignmentComplete(accepted), true);
  assert.equal(acceptedAssignmentComplete({ ...accepted, route: "manual" }), false);
  assert.equal(acceptedAssignmentComplete({ ...accepted, issue: "expired" }), false);
  assert.equal(acceptedAssignmentComplete({ ...accepted, current: { status: "accepted", issue: "job_changed" } }), false);
  assert.equal(acceptedAssignmentComplete({ ...accepted, current: { status: "pending" } }), false);
});

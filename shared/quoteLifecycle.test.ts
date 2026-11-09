import assert from "node:assert/strict";
import test from "node:test";
import { COMMERCIAL_STAGES, COMMERCIAL_LABELS, commercialGroup, classifyHistoricalQuote, hasFullVerifiedPayment, moneyMinor, transitionBlockedReason } from "./quoteLifecycle";

const quote = { priceProposalAmount: "10000.00", priceProposalCurrency: "MXN" };
const paid = { status: "verified", amount: "10000.00", currency: "MXN", verifiedAt: new Date() };
test("closed presentation groups authoritative substates without changing payment or completion authority", () => {
  for (const [stage, es] of Object.entries({ confirmed: "Cerrada – Programada", completed: "Cerrada – Realizada",
    lost: "Cerrada – Perdida", cancelled: "Cerrada – Cancelada" })) {
    assert.equal(commercialGroup(stage as any), "closed");
    assert.equal(COMMERCIAL_LABELS[stage as keyof typeof COMMERCIAL_LABELS].es, es);
  }
  for (const stage of ["draft", "submitted_new", "under_review", "sent", "needs_review"] as const)
    assert.equal(commercialGroup(stage), stage);
  assert.equal(transitionBlockedReason("sent", "confirmed", { currentSend: true, fullyPaid: true, hasFundsOrUncertainty: true }), null,
    "No schedule, fleet assignment or reserved resources required by booking");
  assert.match(transitionBlockedReason("confirmed", "completed", { currentSend: true, fullyPaid: true, hasFundsOrUncertainty: true })!, /completion/);
});
test("100% verified same-currency payment is the only confirmation evidence", () => {
  assert.equal(hasFullVerifiedPayment(quote, paid), true);
  assert.equal(hasFullVerifiedPayment(quote, { ...paid, amount: "10000.01" }), true);
  for (const patch of [
    { status: "waived" }, { status: "deferred" }, { status: "awaiting_validation" }, { status: "pending" },
    { amount: "9999.99" }, { currency: "USD" }, { verifiedAt: null }, { amount: "-1" }, { amount: "1e5" },
  ]) assert.equal(hasFullVerifiedPayment(quote, { ...paid, ...patch }), false, JSON.stringify(patch));
  assert.equal(hasFullVerifiedPayment({ ...quote, priceProposalAmount: "0" }, paid), false);
  assert.equal(moneyMinor("0.009"), null);
});
test("every commercial transition checks evidence, terminal and draft boundaries", () => {
  for (const from of [...COMMERCIAL_STAGES, "draft", "needs_review"] as const)
    for (const to of COMMERCIAL_STAGES) {
      const e = { currentSend: true, fullyPaid: true, hasFundsOrUncertainty: false, reason: "customer_request" };
      const blocked = transitionBlockedReason(from, to, e);
      const allowed = from === to || (["submitted_new", "under_review", "sent"].includes(from) &&
        !["submitted_new", "completed", "cancelled"].includes(to) && !(from === "sent" && to === "under_review"));
      assert.equal(blocked === null, allowed, `${from} -> ${to}`);
    }
  assert.match(transitionBlockedReason("under_review", "sent", { currentSend: false, fullyPaid: false, hasFundsOrUncertainty: false })!, /delivery/);
  assert.match(transitionBlockedReason("sent", "confirmed", { currentSend: true, fullyPaid: false, hasFundsOrUncertainty: true })!, /100%/);
  assert.match(transitionBlockedReason("sent", "lost", { currentSend: true, fullyPaid: false, hasFundsOrUncertainty: true, reason: "no_reply" })!, /finance/);
  assert.match(transitionBlockedReason("confirmed", "cancelled", { currentSend: true, fullyPaid: true, hasFundsOrUncertainty: true, reason: "customer_request" })!, /policy-aware/);
});
test("unresolved historical workflow defaults to New without fabricating business evidence", () => {
  for (const workflowStatus of ["intake", "pending", "solicited", "bidding_open", "completed", "confirmed", "unknown_custom", "expired"])
    assert.deepEqual(classifyHistoricalQuote({ workflowStatus }, { currentSend: false, fullyPaid: false }),
      { stage: "submitted_new", ambiguous: true, fallback: true, reason: "unresolved_workflow_classification" });
  assert.equal(classifyHistoricalQuote({ isPartial: true, workflowStatus: "completed" }, { currentSend: true, fullyPaid: true }).stage, "draft");
  assert.equal(classifyHistoricalQuote({ workflowStatus: "cancelled" }, { currentSend: true, fullyPaid: true }).stage, "confirmed");
  assert.equal(classifyHistoricalQuote({ workflowStatus: "awaiting_decision" }, { currentSend: true, fullyPaid: false }).stage, "sent");
});
test("deterministic explicit, draft, outcome, payment and send precedence", () => {
  const none = { currentSend: false, fullyPaid: false };
  for (const commercialStage of [null, "", "needs_review", "invalid"]) {
    assert.equal(classifyHistoricalQuote({ commercialStage }, none).fallback, true);
    assert.equal(classifyHistoricalQuote({ commercialStage }, { ...none, currentSend: true }).stage, "sent");
    assert.equal(classifyHistoricalQuote({ commercialStage }, { ...none, fullyPaid: true }).stage, "confirmed");
    assert.equal(classifyHistoricalQuote({ commercialStage }, { ...none, previouslyConfirmed: true }).stage, "confirmed");
    assert.equal(classifyHistoricalQuote({ commercialStage }, { ...none, cancelled: true, fullyPaid: true }).stage, "cancelled");
    assert.equal(classifyHistoricalQuote({ commercialStage }, { ...none, successfulServiceCompletion: true }).stage, "completed");
  }
  for (const commercialStage of COMMERCIAL_STAGES) {
    assert.equal(classifyHistoricalQuote({ commercialStage }, { currentSend: true, fullyPaid: true, successfulServiceCompletion: true }).stage, commercialStage);
    assert.equal(classifyHistoricalQuote({ commercialStage, isPartial: true }, { ...none, successfulServiceCompletion: true }).stage, commercialStage,
      "a stale partial flag cannot erase a valid explicit submission or outcome");
  }
  assert.equal(classifyHistoricalQuote({ commercialStage: "invalid", isPartial: true }, none).stage, "draft");
  assert.equal(classifyHistoricalQuote({ commercialStage: "completed" }, none).stage, "needs_review",
    "missing required terminal evidence remains a conflict, not New");
});

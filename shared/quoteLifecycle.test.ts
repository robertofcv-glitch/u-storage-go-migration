import assert from "node:assert/strict";
import test from "node:test";
import { COMMERCIAL_STAGES, classifyHistoricalQuote, hasFullVerifiedPayment, moneyMinor, transitionBlockedReason } from "./quoteLifecycle";

const quote = { priceProposalAmount: "10000.00", priceProposalCurrency: "MXN" };
const paid = { status: "verified", amount: "10000.00", currency: "MXN", verifiedAt: new Date() };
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
test("historical labels never fabricate submission, sending or payment", () => {
  for (const workflowStatus of ["intake", "pending", "solicited", "bidding_open", "completed", "confirmed", "unknown_custom", "expired"])
    assert.equal(classifyHistoricalQuote({ workflowStatus }, { currentSend: false, fullyPaid: false }).ambiguous, true);
  assert.equal(classifyHistoricalQuote({ isPartial: true, workflowStatus: "completed" }, { currentSend: true, fullyPaid: true }).stage, "draft");
  assert.equal(classifyHistoricalQuote({ workflowStatus: "cancelled" }, { currentSend: true, fullyPaid: true }).stage, "needs_review");
  assert.equal(classifyHistoricalQuote({ workflowStatus: "awaiting_decision" }, { currentSend: true, fullyPaid: false }).stage, "sent");
});

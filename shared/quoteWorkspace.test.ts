import test from "node:test";
import assert from "node:assert/strict";
import { COMMERCIAL_STAGES, COMMERCIAL_LABELS, hasFullVerifiedPayment } from "./quoteLifecycle";
import { quoteWorkspaceStage, matchesQuoteOwner, quoteDeadlineOverdue, quotePendingAction, customerQuoteStageLabel, customerOfferItemName } from "./quoteWorkspace";

test("workspace stages never infer paid or sent evidence from operational labels", () => {
  for (const workflowStatus of ["confirmed", "completed", "bidding_open", "awaiting_decision"]) {
    assert.equal(quoteWorkspaceStage({ workflowStatus } as any), "submitted_new");
  }
  for (const commercialStage of COMMERCIAL_STAGES)
    assert.equal(quoteWorkspaceStage({ commercialStage }), commercialStage);
  assert.equal(quoteWorkspaceStage({ commercialStage: "confirmed", isPartial: true }), "confirmed");
  assert.equal(quoteWorkspaceStage({ commercialStage: "lost", isPartial: true }), "lost");
  assert.equal(quoteWorkspaceStage({ commercialState: "sent" }), "sent");
});

test("admin workspace resolves shared localized labels for all commercial and exceptional states", () => {
  for (const state of [...COMMERCIAL_STAGES, "draft"] as const) {
    // The lifecycle query's resolved state takes precedence over stale/raw quote fields.
    const resolved = quoteWorkspaceStage({ commercialState: state, commercialStage: "confirmed", isPartial: true });
    assert.equal(resolved, state);
    for (const lang of ["es", "en"] as const) {
      assert.equal(COMMERCIAL_LABELS[resolved][lang], COMMERCIAL_LABELS[state][lang]);
      assert.notEqual(COMMERCIAL_LABELS[resolved][lang], state);
    }
  }
  assert.equal(COMMERCIAL_LABELS[quoteWorkspaceStage({ isPartial: true })].es, "Iniciada");
  assert.equal(COMMERCIAL_LABELS[quoteWorkspaceStage({ commercialStage: "closed_won" })].en, "New");
  assert.equal(quoteWorkspaceStage({ commercialState: "needs_review", commercialStage: "completed", isPartial: false }), "submitted_new");
});

test("owner filters and pending actions work across all stages without assuming an identity", () => {
  for (const commercialStage of COMMERCIAL_STAGES) {
    const quote = { commercialStage, followUpOwnerId: "admin-one" };
    assert.ok(matchesQuoteOwner(quote, "all"));
    assert.ok(matchesQuoteOwner(quote, "mine", "admin-one"));
    assert.ok(matchesQuoteOwner(quote, "admin-one"));
    assert.equal(matchesQuoteOwner(quote, "mine"), false);
    assert.equal(matchesQuoteOwner(quote, "unassigned"), false);
    assert.ok(quotePendingAction(quote, "es"));
    assert.ok(quotePendingAction(quote, "en"));
    assert.equal(quotePendingAction({ commercialStage }, "en"), "Assign an owner");
  }
  assert.ok(matchesQuoteOwner({}, "unassigned"));
  assert.equal(matchesQuoteOwner({}, "mine"), false);
});

test("expiry remains a Sent alert, not a seventh stage or paid quote expiry", () => {
  const quote = { commercialStage: "sent", followUpOwnerId: "admin", paymentDeadline: "2026-01-01T00:00:00Z" };
  assert.ok(quoteDeadlineOverdue(quote, Date.parse("2026-01-02")));
  assert.equal(quoteWorkspaceStage(quote), "sent");
  assert.equal(quoteDeadlineOverdue({ ...quote, commercialStage: "confirmed" }), false);
  assert.equal(quoteDeadlineOverdue({ ...quote, paymentDeadline: "bad-date" }), false);
  assert.match(quotePendingAction({ ...quote, priceClientResponse: "change_requested" }, "en"), /customer changes/);
});

test("customer copy and catalog names do not reveal internal reconciliation or arbitrary properties", () => {
  assert.equal(customerQuoteStageLabel({}, "en"), "New");
  assert.equal(customerQuoteStageLabel({ commercialStage: "confirmed" }, "es"), COMMERCIAL_LABELS.confirmed.es);
  assert.equal(customerOfferItemName({ internalNote: "private", staffId: "private" }, "es"), "—");
  assert.equal(customerOfferItemName({ service: { nameEn: "Packing", nameEs: "Empaque", internalNote: "private" } }, "es"), "Empaque");
});

test("full payment remains amount, currency and verification evidence based", () => {
  const quote = { priceProposalAmount: "10000.00", priceProposalCurrency: "MXN" };
  const collection = { status: "verified", amount: "10000.00", currency: "MXN", verifiedAt: "2026-01-01" };
  assert.ok(hasFullVerifiedPayment(quote, collection));
  for (const override of [{ amount: "9999.99" }, { currency: "USD" }, { status: "waived" }, { status: "deferred" }, { status: "awaiting_validation" }, { verifiedAt: null }])
    assert.equal(hasFullVerifiedPayment(quote, { ...collection, ...override }), false);
});

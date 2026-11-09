import test from "node:test";
import assert from "node:assert/strict";
import { commercialOutcomeReport } from "./commercialOutcome";

function fixture(stage = "completed") {
  return { quotes: [{ id: "q", commercialStage: stage, commercialConfirmedAt: "2026-10-01", priceProposalVersion: 1,
    ownerAtConfirmationId: "original", followUpOwnerId: "replacement" }],
    services: [{ id: "s", quoteId: "q", stage: stage === "completed" ? "service_performed" : stage,
      finishedAt: "2026-10-02", completedAt: "2026-10-02" }],
    completions: [{ quoteId: "q", serviceId: "s", actorId: "operator", evidenceReference: "performance", completedAt: "2026-10-02" }],
    offers: [{ id: "o", quoteId: "q", version: 1, amount: "10000.00", currency: "MXN" }],
    receipts: [{ quoteId: "q", offerRevisionId: "o", amount: "10000.00", currency: "MXN", status: "verified" }],
    cancellations: [] as any[], refunds: [] as any[], financeEvents: [] as any[],
  };
}
test("bookings and completions are distinct; deduplicated quote credits preserve historical owner", () => {
  const input = fixture();
  input.quotes.push({ ...input.quotes[0] });
  const report = commercialOutcomeReport(input);
  assert.equal(report.creditedSales, 1);
  assert.equal(report.bookings, 0);
  assert.deepEqual(report.owners.map(o => o.id), ["original"]);
  assert.equal(report.currencies[0].completedContractValue, "10000.00");
  const booking = commercialOutcomeReport(fixture("confirmed"));
  assert.equal(booking.bookings, 1);
  assert.equal(booking.creditedSales, 0);
});
test("legacy finished labels, bare timestamps and wrong service evidence never manufacture completion", () => {
  for (const patch of ["missing", "wrong_link", "missing_actor", "wrong_stage"]) {
    const input = fixture();
    if (patch === "missing") input.completions = [];
    if (patch === "wrong_link") input.completions[0].serviceId = "other";
    if (patch === "missing_actor") input.completions[0].actorId = "";
    if (patch === "wrong_stage") input.quotes[0].commercialStage = "confirmed";
    const report = commercialOutcomeReport(input);
    assert.equal(report.creditedSales, 0, patch);
    assert.equal(report.reviewNeeded, 1, patch);
  }
});
test("pending, partial, failed and full refunds keep cancellation credit gated; obligations never become sales", () => {
  const input = fixture("cancelled");
  input.cancellations = [{ id: "c", quoteId: "q", status: "cancelled", approvedBy: "approver",
    refundAmount: "4700.00", calculation: { paid: "10000.00", currency: "MXN" } }];
  for (const refunds of [[], [{ quoteId: "q", cancellationId: "c", amount: "2000.00", status: "succeeded" }],
    [{ quoteId: "q", cancellationId: "c", amount: "4700.00", status: "failed" }],
    [{ quoteId: "q", cancellationId: "c", amount: "4700.00", status: "succeeded" }]]) {
    input.refunds = refunds;
    const result = commercialOutcomeReport(input);
    assert.equal(result.creditedSales, 0);
    assert.equal(result.cancellationPending, 1);
    assert.equal(result.currencies[0].cancellationSalesAmount, null);
  }
  input.cancellations[0].refundAmount = "10000.00";
  input.refunds = [{ quoteId: "q", cancellationId: "c", amount: "10000.00", status: "succeeded" }];
  assert.equal(commercialOutcomeReport(input).cancellationPending, 0);
  input.cancellations[0].calculation.eligibility = "pending_finance_review";
  assert.equal(commercialOutcomeReport(input).cancellationPending, 1, "unknown entitlement is pending, not invented zero");
});
test("reversals, overpayments, other currencies and unknown identity stay explicit without erasing performance", () => {
  const input = fixture();
  input.quotes[0].ownerAtConfirmationId = "";
  input.receipts[0].amount = "11000.00";
  input.financeEvents = [{ quoteId: "q", type: "toku.chargeback" }];
  const result = commercialOutcomeReport(input);
  assert.equal(result.creditedSales, 1);
  assert.equal(result.currencies[0].completedContractValue, "10000.00");
  assert.equal(result.currencies[0].financialReviewCount, 1);
  assert.equal(result.owners[0].id, "unassigned");
  input.receipts[0].currency = "USD";
  assert.equal(commercialOutcomeReport(input).currencies.find(r => r.currency === "USD")?.financialReviewCount, 1);
});
test("closed outcomes and reasons deduplicate identities and keep legacy losses uncategorized", () => {
  const input = fixture();
  input.quotes.push(
    { ...input.quotes[0], id: "booked", commercialStage: "confirmed" },
    { ...input.quotes[0], id: "lost", commercialStage: "lost", commercialClosedReason: "duplicate_invalid" } as any,
    { ...input.quotes[0], id: "legacy", commercialStage: "lost" },
    { ...input.quotes[0], id: "cancelled", commercialStage: "cancelled" });
  input.quotes.push({ ...input.quotes[2] });
  const r = commercialOutcomeReport(input);
  assert.deepEqual(r.closedOutcomes, { confirmed: 1, completed: 1, lost: 2, cancelled: 1, total: 5 });
  assert.deepEqual(r.lossReasons, [{ reasonCode: "duplicate_invalid", count: 1 }, { reasonCode: "uncategorized", count: 1 }]);
  assert.equal(r.creditedSales, 1);
  assert.equal(r.currencies[0].completedContractValue, "10000.00");
});

import test from "node:test";
import assert from "node:assert/strict";
import { commercialConversionStage, isSubmittedOpportunity, reportingWorkStage, verifiedReportingConversion, quoteReportingSummary, type ReportingFinance } from "./commercialReporting";
import type { QuoteFunnelReport } from "./quoteFunnel";

const now = new Date("2026-11-24T12:00:00Z");
const at = "2026-11-20T12:00:00Z";
const finance = (): ReportingFinance => ({ offers: [], receipts: [], decisions: [], events: [], services: [], collections: [] });
const q = { id: "q", commercialStage: "confirmed", commercialConfirmedAt: at, priceProposalVersion: 2 };

test("work placement includes administrative advances, not operational status labels, drafts or fabricated completion", () => {
  assert.equal(isSubmittedOpportunity({ isPartial: true, commercialStage: "draft" }), false);
  assert.equal(isSubmittedOpportunity({ commercialState: "draft" }), false);
  assert.equal(isSubmittedOpportunity({ isPartial: true, commercialStage: "submitted_new" }), true,
    "real persisted submission overrides stale partial flags, matching the existing Sales partition");
  assert.equal(isSubmittedOpportunity({ isPartial: true, commercialState: "sent" }), true);
  assert.equal(reportingWorkStage({ workflowStatus: "closed_won" }), "submitted_new");
  assert.equal(reportingWorkStage({ commercialStage: "completed" }), "needs_review");
  assert.equal(reportingWorkStage({ commercialStage: "completed", commercialState: "completed" }), "completed");
  assert.equal(reportingWorkStage({ commercialStage: "sent", finalReview: { manualSendConfirmationRequired: true } }), "under_review");
  const advanced = { commercialStage: "under_review", finalReview: {
    administrativeProgression: { kind: "advanced_without_sending" } } };
  assert.equal(reportingWorkStage(advanced), "sent");
  for (const target of ["confirmed", "lost"]) {
    const quote = { ...advanced, finalReview: { administrativeOutcome: {
      kind: "advanced_with_warnings", actorId: "staff", recordedAt: at, target } } };
    assert.equal(reportingWorkStage(quote), target);
    assert.equal(verifiedReportingConversion(quote, finance(), now), false);
  }
});

test("verified booking commands retain one conversion through revision, cancellation and refund, without separate acceptance", () => {
  const f = finance();
  f.events = [{ quoteId: q.id, type: "payment.confirmed", reason: "full_verified_payment", createdAt: at }];
  for (const stage of ["confirmed", "completed", "cancelled"])
    assert.equal(verifiedReportingConversion({ ...q, commercialStage: stage, priceProposalVersion: 3 }, f, now), true);
  f.events.push({ quoteId: q.id, type: "toku.refunded", createdAt: at });
  assert.equal(verifiedReportingConversion(q, f, now), true);
  assert.equal(verifiedReportingConversion({ ...q, commercialConfirmedAt: null }, f, now), false);
  assert.equal(verifiedReportingConversion({ ...q, commercialConfirmedAt: "2026-12-01" }, f, now), false);
  f.events[0].createdAt = "2026-12-01";
  assert.equal(verifiedReportingConversion(q, f, now), false);
  f.events[0] = { quoteId: q.id, type: "payment.manual_attestation", reason: "full_verified_payment", createdAt: at };
  assert.equal(verifiedReportingConversion(q, f, now), false, "an attestation alone is not verified booking");
});

test("ledger fallback keeps exact same-currency coverage, actual acceptance and verified evidence requirements", () => {
  const f = finance();
  f.offers = [{ id: "o", quoteId: "q", version: 2, reviewed: true, amount: "100", currency: "MXN" }];
  f.receipts = [{ quoteId: "q", offerRevisionId: "o", status: "verified", amount: "100", currency: "MXN", verifiedBy: "staff", verifiedAt: at }];
  const customer = { ...q, userId: "customer" };
  assert.equal(verifiedReportingConversion(customer, f, now), false);
  f.decisions = [{ quoteId: "q", offerRevisionId: "o", decision: "accepted", actorId: "customer", createdAt: at }];
  assert.equal(verifiedReportingConversion(customer, f, now), true);
  for (const patch of [{ amount: "99" }, { amount: "101" }, { currency: "USD" }, { verifiedBy: null },
    { verifiedAt: "2026-12-01" }, { status: "awaiting_validation" }]) {
    const original = f.receipts[0];
    f.receipts[0] = { ...original, ...patch };
    assert.equal(verifiedReportingConversion(customer, f, now), false);
    f.receipts[0] = original;
  }
});

test("compatibility totals reconcile current placements but never turn them into paid or performed outcomes", () => {
  const report = { submitted: 2, opportunities: [{ id: "q", stage: "confirmed" }, { id: "q2", stage: "lost" }],
    stages: [{ stage: "confirmed", conversion: 0 }], salesResults: { completed: 0 },
    revenue: [{ currency: "MXN", netRetained: "100.00" }, { currency: "USD", netRetained: "50.00" }] } as QuoteFunnelReport;
  const summary = quoteReportingSummary(report);
  assert.equal(summary.totalQuotes, 2);
  assert.equal(summary.quotesByStatus.reduce((sum, c) => sum + c.count, 0), 2);
  assert.equal(summary.movesCompleted, 0);
  assert.equal(summary.conversionRate, 50);
  assert.equal(quoteReportingSummary({ ...report, commercialConversions: 2 }).conversionRate, 100);
  assert.equal(summary.totalRevenue, "100.00");
  assert.equal(summary.averageQuoteValue, null);
  assert.equal(quoteReportingSummary({ ...report, salesResults: undefined }).movesCompleted, null);
});

test("commercial conversion follows both closed-success substates and never legacy workflow labels or payment evidence", () => {
  for (const stage of ["confirmed", "completed"]) {
    assert.equal(commercialConversionStage({ commercialStage: stage }), stage);
    assert.equal(commercialConversionStage({ commercialStage: stage, isPartial: true }), stage);
  }
  const admin = { commercialStage: "under_review", finalReview: {
    administrativeOutcome: { kind: "advanced_with_warnings", target: "confirmed", actorId: "staff", recordedAt: at },
  } };
  assert.equal(commercialConversionStage(admin), "confirmed");
  for (const stage of ["submitted_new", "under_review", "sent", "cancelled", "lost", "draft"])
    assert.equal(commercialConversionStage({ commercialStage: stage, commercialConfirmedAt: at }), null);
  assert.equal(commercialConversionStage({ workflowStatus: "completed" }), null);
  assert.equal(commercialConversionStage({ ...admin, commercialStage: "cancelled" }), null);
  assert.equal(commercialConversionStage({ ...admin, commercialStage: "lost" }), null);
  assert.equal(commercialConversionStage({ ...admin, isPartial: true, commercialStage: "draft" }), null);
  assert.equal(verifiedReportingConversion({ ...admin, id: "q" }, finance(), now), false,
    "counting commercial conversion creates no payment evidence");
});

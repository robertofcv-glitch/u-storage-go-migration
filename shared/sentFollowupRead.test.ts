import test from "node:test";
import assert from "node:assert/strict";
import { projectSentFollowup, type SentFollowupRead } from "./sentFollowupRead";

const base = (): SentFollowupRead => ({
  quoteNumber: "synthetic-quote", revisionId: "synthetic-revision", revisionVersion: 1,
  offer: { id: "synthetic-revision", amount: "100.00", currency: "MXN", version: 1 },
  historicalUnsent: false, canOperate: true, customerDashboardPath: "/synthetic", artifactPath: "/synthetic/pdf",
  sections: {},
});
test("unavailable finance never becomes an empty ledger or inherits a separate booking result", () => {
  const view = projectSentFollowup({ ...base(), sections: {
    finance: { status: "unavailable", stage: "sent-finance", errorClass: "technical", supportReference: "synthetic-reference" },
    confirmation: { status: "available", data: { confirmed: true, eligible: true } },
    contacts: { status: "available", data: [{ id: "contact" }] },
  } });
  assert.equal(view.paymentState, "unknown");
  assert.equal(view.finance.receipts, undefined);
  assert.equal(view.finance.verified, undefined);
  assert.equal(view.finance.balance, undefined);
  assert.equal(view.finance.confirmation, undefined);
  assert.equal(view.finance.followups.length, 1);
  assert.equal(view.finance.offer.id, "synthetic-revision");
  assert.equal(view.sendEvidence, undefined);
});
test("missing readiness cannot inherit eligibility from a ledger or administrative placement", () => {
  const read = base();
  read.historicalUnsent = true;
  read.sections.finance = { status: "available", data: {
    paymentState: "confirmed", guidedVerificationReady: true, historicalPaymentEligible: true,
  } };
  const unavailable = projectSentFollowup(read);
  assert.equal(unavailable.finance.guidedVerificationReady, false);
  assert.equal(unavailable.finance.historicalPaymentEligible, false);
  assert.equal(unavailable.paymentState, "unknown");
  assert.equal(unavailable.sendEvidence, undefined);
  assert.equal(unavailable.acknowledgment, undefined);
  read.sections.readiness = { status: "available", data: { guidedVerificationReady: true, historicalPaymentEligible: true } };
  const restored = projectSentFollowup(read);
  assert.equal(restored.paymentState, "confirmed", "actual separate evidence restores only its supported financial projection");
  assert.equal(restored.sendEvidence, undefined, "verified historical funds are not sending evidence");
});

import test from "node:test";
import assert from "node:assert/strict";
import { aggregateLeadGeneratorReport, verifiedLeadConversion, type CohortLead, type LeadFinancialInput } from "./leadGeneratorReport";

const now = new Date("2026-10-30T12:00:00Z");
const lead = (id: string, generator = "ana", extra: Partial<CohortLead> = {}): CohortLead => ({
  quoteId: id, submittedAt: "2026-10-01T06:00:00Z", leadGeneratorId: generator, generatorKind: "staff",
  name: generator === "ana" ? "Ana" : "Beatriz", bookingSalespersonId: "closer", commercialStage: "submitted_new",
  commercialConfirmedAt: null, priceProposalVersion: 1, userId: "customer", ...extra,
});
const financial = (ids: string[] = []): LeadFinancialInput => ({
  offers: [], receipts: [], decisions: [], services: [], collections: [],
  events: ids.flatMap(quoteId => [1, 2].map(() => ({ quoteId, type: "payment.confirmed",
    reason: "full_verified_payment", actorId: "automated-processor-not-closer", createdAt: "2026-10-02" }))),
});
const outcomes = { completions: [], physical: [] };
const confirmed = { commercialConfirmedAt: "2026-10-02", commercialStage: "confirmed" };

test("generator-only credit, shared ties, true request identities, reconciliation and cancellation conversion", () => {
  const leads = [lead("a", "ana", confirmed), lead("a", "ana", confirmed),
    lead("b", "bea", { ...confirmed, commercialStage: "cancelled" }),
    lead("second-genuine-request-same-customer"), lead("unknown", "", { generatorKind: "unattributed", leadGeneratorId: null }),
    lead("self", "", { generatorKind: "non_staff", leadGeneratorId: null }),
    lead("retained-staff", "gone", { name: null, ...confirmed })];
  const report = aggregateLeadGeneratorReport({ leads, undatedSubmitted: 3, finance: financial(["a", "b", "retained-staff"]), outcomes }, "ana", {}, now);
  assert.equal(report.personal.leads, 2);
  assert.equal(report.personal.confirmed, 1);
  assert.equal(report.personal.conversionRate, 50);
  assert.deepEqual(report.employees.map(e => [e.name, e.rank, e.confirmed]), [["Ana", 1, 1], ["Beatriz", 1, 1]]);
  assert.equal(report.employees[1].cancelledAfterConfirmation, 1);
  assert.equal(report.employees[1].currentConfirmed, 0);
  assert.equal(report.team.leads, 6);
  assert.equal(report.team.confirmed, 3);
  assert.equal(report.team.confirmed, [...report.employees, ...report.excluded].reduce((n, e) => n + e.confirmed!, 0));
  assert.equal(report.team.leads, [...report.employees, ...report.excluded].reduce((n, e) => n + e.leads, 0));
  assert.equal(report.coverage.undatedSubmitted, 3);
  assert.equal(JSON.stringify(report).includes("closer"), false);
  assert.equal(JSON.stringify(report).includes("customer"), false);
  assert.equal(JSON.stringify(report).includes("quoteId"), false);
});

test("cohort start inclusive/end exclusive, asOf shared, unknown/payment labels are not conversions", () => {
  const report = aggregateLeadGeneratorReport({ leads: [
    lead("before", "ana", { submittedAt: "2026-10-01T05:59:59Z", ...confirmed }),
    lead("start", "ana", confirmed),
    lead("end", "ana", { submittedAt: "2026-11-01T06:00:00Z" }),
    lead("future", "ana", { submittedAt: "2026-10-31T12:00:00Z" }),
    lead("label-only", "ana", confirmed),
    lead("partial-money", "ana", confirmed),
  ], undatedSubmitted: 0, finance: financial(["before", "start"]), outcomes }, "ana", {}, now);
  assert.equal(report.team.leads, 3);
  assert.equal(report.team.confirmed, 1);
  assert.equal(report.team.confirmationNeedsReview, 2);
  assert.ok(Math.abs(report.team.conversionRate! - 100 / 3) < 1e-10);
});

test("completed is not a second conversion and requires matching immutable physical evidence", () => {
  const q = lead("done", "ana", { ...confirmed, commercialStage: "completed" });
  const completion = { quoteId: "done", serviceId: "svc", actorId: "operator", evidenceReference: "proof", completedAt: "2026-10-03" };
  const finance = financial(["done"]);
  finance.services = [{ id: "svc", quoteId: "done", stage: "service_performed", completedAt: "2026-10-03", finishedAt: "2026-10-03" }];
  const run = (physical: object[]) => aggregateLeadGeneratorReport({ leads: [q], undatedSubmitted: 0, finance,
    outcomes: { completions: [completion], physical } }, "closer", {}, now);
  assert.equal(run([completion]).team.confirmed, 1);
  assert.equal(run([completion]).team.performed, 1);
  assert.equal(run([{ ...completion, actorId: "different" }]).team.performed, 0);
  assert.equal(run([completion]).personal.leads, 0, "booking salesperson never receives generator credit");
});

test("legacy reviewed and collection payments reuse shared gates, not verifier/processor identity", () => {
  const q = lead("legacy", "ana", confirmed), finance = financial();
  finance.offers = [{ id: "offer", quoteId: q.quoteId, version: 1, amount: "100", currency: "MXN", reviewed: true }];
  finance.receipts = [{ quoteId: q.quoteId, offerRevisionId: "offer", amount: "100", currency: "MXN", status: "verified",
    verifiedAt: "2026-10-02", verifiedBy: "verifier" }];
  finance.decisions = [{ quoteId: q.quoteId, offerRevisionId: "offer", decision: "accepted", actorId: "customer" }];
  assert.equal(verifiedLeadConversion(q, finance, now), true);
  finance.receipts[0].amount = "99.99";
  assert.equal(verifiedLeadConversion(q, finance, now), false);
  finance.receipts[0].amount = "101";
  assert.equal(verifiedLeadConversion(q, finance, now), false);
  finance.offers[0].reviewed = false;
  finance.services = [{ id: "service", quoteId: q.quoteId }];
  finance.collections = [{ serviceId: "service", offerRevisionId: "offer", amount: "100", currency: "MXN", status: "verified", verifiedAt: "2026-10-02" }];
  assert.equal(verifiedLeadConversion(q, finance, now), true);
  finance.collections[0].currency = "USD";
  assert.equal(verifiedLeadConversion(q, finance, now), false);
});

test("genuine zero keeps team/ranking, failed dependencies retain leads without fake ranks or zeros", () => {
  const input = { leads: [lead("peer", "bea", confirmed)], undatedSubmitted: 0, finance: financial(["peer"]), outcomes };
  const zero = aggregateLeadGeneratorReport(input, "new-person", {}, now);
  assert.equal(zero.personal.leads, 0);
  assert.equal(zero.personal.conversionRate, 0);
  assert.equal(zero.team.leads, 1);
  assert.equal(zero.employees.some(e => e.isCurrentPerson), false);
  const failed = aggregateLeadGeneratorReport({ ...input, finance: null, reason: "schema_or_access_required" }, "bea", {}, now);
  assert.equal(failed.personal.leads, 1);
  assert.equal(failed.personal.confirmed, null);
  assert.equal(failed.team.conversionRate, null);
  assert.equal(failed.employees[0].rank, null);
  assert.equal(failed.coverage.reason, "schema_or_access_required");
  const empty = aggregateLeadGeneratorReport({ ...input, leads: [] }, "new-person", {}, now);
  assert.equal(empty.team.leads, 0); assert.deepEqual(empty.employees, []);
});

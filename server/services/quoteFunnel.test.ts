import assert from "node:assert/strict";
import test from "node:test";
import { aggregateQuoteFunnel, funnelFiltersSchema, type FunnelInput } from "./quoteFunnel";
import { makeAcquisitionTouch } from "@shared/quoteAttribution";
import { verifiedLeadConversion, type CohortLead } from "./leadGeneratorReport";

test("normalized latest source filters and exports preserve cohort money and employee credit", () => {
  const input = fixture();
  const first = makeAcquisitionTouch({ capturedAt: Date.now() - 1000, landingPage: "/", utmSource: "google", utmMedium: "cpc" })!;
  const latest = makeAcquisitionTouch({ capturedAt: Date.now(), landingPage: "/QR", qrPlacement: "branch-door" })!;
  input.quotes[0].acquisition = { version: 1, first, latest };
  // Contradictory legacy fields must not win over coherent snapshots.
  const report = aggregateQuoteFunnel(input, { source: "qr" });
  assert.equal(report.opportunities.length, 1);
  assert.equal(report.opportunities[0].source, "qr");
  assert.equal(report.opportunities[0].id, "paid");
  assert.ok(!JSON.stringify(report).includes("branch-door"));
  const none = aggregateQuoteFunnel(input, { source: "google" });
  assert.equal(none.opportunities.length, 0);
  assert.deepEqual(report.owners, aggregateQuoteFunnel(fixture(), { source: "google" }).owners);
  assert.deepEqual(report.revenue, aggregateQuoteFunnel(fixture(), { source: "google" }).revenue);
});

const at = (h: number) => new Date(Date.UTC(2026, 9, 1, h));
function fixture(): FunnelInput {
  const quotes = [
    { id: "paid", quoteNumber: "Q-paid", commercialStage: "cancelled", commercialConfirmedAt: at(5), priceProposalVersion: 2,
      createdAt: at(0), createdByAdminId: "creator", followUpOwnerId: "new", ownerAtSendId: "sender", ownerAtConfirmationId: "closer",
      commercialClosedReason: "customer_cancelled", utmSource: "google", userId: "client" },
    { id: "lost", commercialStage: "lost", createdAt: at(0), priceProposalVersion: 1, commercialClosedReason: "no_response" },
    { id: "legacy", workflowStatus: "completed", createdAt: at(0), finalPrice: "99999" },
    { id: "draft", isPartial: true, commercialStage: "draft", createdAt: at(0) },
    { id: "open", commercialStage: "sent", priceProposalVersion: 1, createdAt: at(0) },
  ];
  const audits: any[] = [];
  for (const id of ["paid", "lost", "open"]) for (const [stage, h] of [["submitted_new", 0], ["under_review", 1], ["sent", 2]] as const)
    audits.push({ quoteId: id, eventType: "quotes.update", changes: { commercial_stage: { after: stage } }, createdAt: at(h) });
  for (const [stage, h] of [["under_review", 3], ["sent", 4], ["confirmed", 5], ["cancelled", 6]] as const)
    audits.push({ quoteId: "paid", eventType: "quotes.update", changes: { commercial_stage: { after: stage } }, createdAt: at(h) });
  audits.push({ quoteId: "lost", eventType: "quotes.update", changes: { commercial_stage: { after: "lost" } }, createdAt: at(4) });
  const offers = [
    { id: "v1", quoteId: "paid", version: 1, amount: "90.00", currency: "MXN", snapshot: { quote: { contactEmail: "synthetic@example.test" } } },
    { id: "v2", quoteId: "paid", version: 2, amount: "100.00", currency: "MXN", snapshot: { quote: { contactEmail: "synthetic@example.test" } } },
    { id: "open-offer", quoteId: "open", version: 1, amount: "50.00", currency: "USD" },
  ];
  return { quotes, audits, offers,
    states: offers.filter(o => o.snapshot).map(o => ({ offerRevisionId: o.id, acceptedAt: at(2), providerEvidence: { offerRevisionId: o.id, recipient: "synthetic@example.test" } })),
    decisions: [{ quoteId: "paid", offerRevisionId: "v1", decision: "offer_sent", createdAt: at(2) },
      { quoteId: "paid", offerRevisionId: "v2", decision: "offer_sent", createdAt: at(4) },
      { quoteId: "paid", offerRevisionId: "v2", decision: "offer_resent", createdAt: at(4) },
      { quoteId: "paid", offerRevisionId: "v2", decision: "accepted", actorId: "client", createdAt: at(4) },
      { quoteId: "open", offerRevisionId: "open-offer", decision: "offer_sent", createdAt: at(2) }],
    receipts: [{ quoteId: "paid", offerRevisionId: "v2", status: "verified", verifiedAt: at(5), verifiedBy: "finance", amount: "100.00", currency: "MXN" }],
    windows: [{ quoteId: "open", offerRevisionId: "open-offer", expiresAt: at(9) }],
    cancellations: [{ id: "c", quoteId: "paid", status: "cancelled", approvedBy: "finance", refundStatus: "pending_remaining_refund", refundAmount: "70.00", calculation: { currency: "MXN" } }],
    refunds: [{ quoteId: "paid", cancellationId: "c", status: "succeeded", amount: "20.00" },
      { quoteId: "paid", cancellationId: "c", status: "processing", amount: "50.00" }],
    services: [{ quoteId: "paid", id: "s" }], collections: [{ serviceId: "s", offerRevisionId: "v2", status: "verified", verifiedAt: at(5), amount: "100.00", currency: "MXN" }],
    users: [], activities: [],
  };
}
test("unique cohort retains paid cancellations, revision credit, reentry durations and separate currencies", () => {
  const r = aggregateQuoteFunnel(fixture(), {}, at(10));
  assert.equal(r.submitted, 4); assert.equal(r.historical, 1); assert.equal(r.draftsExcluded, 1);
  assert.equal(r.stages.find(s => s.stage === "confirmed")!.reached, 1);
  assert.equal(r.stages.find(s => s.stage === "confirmed")!.conversion, 25);
  assert.equal(r.stages.find(s => s.stage === "sent")!.reached, 2, "resends never inflate unique sends");
  const sent = r.stages.find(s => s.stage === "sent")!;
  assert.equal(sent.completedHours, 4); assert.equal(sent.liveHours, 8);
  assert.equal(r.stages.find(s => s.stage === "under_review")!.completedHours, 4);
  assert.deepEqual(r.revenue.find(r => r.currency === "MXN"), { currency: "MXN", offered: "100.00", collected: "100.00", refunded: "20.00", netRetained: "80.00", refundPending: "50.00" });
  assert.equal(r.revenue.find(r => r.currency === "USD")!.offered, "50.00");
  assert.equal(r.owners.find(o => o.id === "new")!.confirmed, 0);
  assert.equal(r.owners.find(o => o.id === "closer")!.confirmed, 1);
  assert.equal(r.owners.find(o => o.id === "sender")!.sent, 1);
  assert.equal(r.times.find(t => t.metric === "first_payment")!.unknown, 3);
  assert.equal(r.stages.find(s => s.stage === "confirmed")!.intervals, 0, "closed bookings do not accrue active stage duration");
  assert.equal(r.opportunities.find(o => o.id === "open")!.deadlineState, "expired");
  assert.equal(r.closures.filter(c => c.stage === "lost").reduce((n, c) => n + c.count, 0), 1);
});

test("paid commands reconcile with generator conversions without separate acceptance, including recovery and revised offers", () => {
  for (const origin of ["manual_command", "provider_evidence", "ledger_recovery"]) {
    const data = fixture();
    const q = data.quotes[0];
    q.commercialStage = "confirmed";
    q.priceProposalVersion = 3; // A later draft revision must not erase original paid conversion.
    data.decisions = [];
    data.financeEvents = [{ quoteId: q.id, type: "payment.confirmed", reason: "full_verified_payment",
      actorId: origin === "manual_command" ? "finance" : null, createdAt: at(5), data: { origin } }];
    const before = JSON.stringify(data);
    const r = aggregateQuoteFunnel(data, {}, at(10));
    const lead = { ...q, quoteId: q.id } as unknown as CohortLead;
    assert.equal(verifiedLeadConversion(lead, { ...data, events: data.financeEvents }, at(10)), true);
    assert.equal(r.stages.find(s => s.stage === "confirmed")!.reached, 1);
    assert.equal(r.unknownConfirmation, 0);
    assert.equal(r.stages.find(s => s.stage === "sent")!.reached, 0, "no delivery evidence is invented");
    assert.equal(JSON.stringify(data), before, "reporting never mutates retained records");
  }
});

test("administrative placements reconcile current and closed totals without becoming verified milestones", () => {
  const data = fixture();
  data.quotes = ["sent", "confirmed", "lost"].map(target => ({
    id: `admin-${target}`, commercialStage: "under_review", createdAt: at(0), followUpOwnerId: "owner",
    finalReview: target === "sent" ? { administrativeProgression: { kind: "advanced_without_sending" } }
      : { administrativeOutcome: { target, kind: "advanced_with_warnings", actorId: "staff", recordedAt: at(2) } },
  }));
  data.quotes.push({ id: "send-needs-confirmation", commercialStage: "sent", createdAt: at(0),
    finalReview: { manualSendConfirmationRequired: true } });
  data.quotes.push({ ...data.quotes[0] }); // duplicate joins do not inflate counts
  const r = aggregateQuoteFunnel(data, {}, at(10));
  assert.equal(r.submitted, 4);
  assert.equal(r.commercialConversions, 1, "administrative Programada counts commercially, without paid milestone evidence");
  for (const stage of ["sent", "confirmed", "lost", "under_review"]) {
    assert.equal(r.stages.find(s => s.stage === stage)!.current, 1);
    assert.equal(r.stages.find(s => s.stage === stage)!.reached, 0);
  }
  assert.equal(r.opportunities.filter(o => o.administrativePlacement).length, 4);
  assert.deepEqual(r.salesResults!.closedOutcomes, { confirmed: 1, completed: 0, lost: 1, cancelled: 0, total: 2 });
  assert.equal(r.salesResults!.bookings, 0);
  assert.equal(r.salesResults!.completed, 0);
  assert.equal(r.owners.find(o => o.id === "owner")!.followUp, 1);
});

test("explicit submitted stages override stale partial flags, while true drafts remain excluded", () => {
  const data = fixture();
  data.quotes[0].isPartial = true;
  const report = aggregateQuoteFunnel(data, {}, at(10));
  assert.equal(report.submitted, 4);
  assert.equal(report.draftsExcluded, 1);
  assert.equal(report.stages.find(s => s.stage === "confirmed")!.reached, 1);
});
test("guarded service_performed evidence reaches completed without accepting legacy labels or bare timestamps", () => {
  const data = fixture();
  data.quotes[0].commercialStage = "completed";
  data.services[0] = { id: "s", quoteId: "paid", stage: "service_performed", finishedAt: at(8), completedAt: at(8) };
  data.completions = [{ quoteId: "paid", serviceId: "s", actorId: "executing-operator",
    evidenceReference: "signed-performance", completedAt: at(8) }];
  data.cancellations = [];
  data.refunds = [];
  data.audits = data.audits.filter(a => a.changes?.commercial_stage?.after !== "cancelled");
  const report = aggregateQuoteFunnel(data, {}, at(10));
  const completed = report.stages.find(s => s.stage === "completed")!;
  assert.equal(completed.reached, 1);
  assert.equal(completed.current, 1);
  assert.equal(completed.conversion, 25);
  assert.equal(report.salesResults!.completed, completed.reached);
  for (const mutate of [
    (d: FunnelInput) => { d.services[0].stage = "finished"; },
    (d: FunnelInput) => { d.completions = []; },
    (d: FunnelInput) => { d.completions![0].actorId = null; },
    (d: FunnelInput) => { d.completions![0].evidenceReference = null; },
    (d: FunnelInput) => { d.completions![0].serviceId = "unrelated-service"; },
    (d: FunnelInput) => { d.services[0].completedAt = at(9); },
    (d: FunnelInput) => { d.quotes[0].commercialConfirmedAt = null; },
  ]) {
    const invalid = structuredClone(data);
    mutate(invalid);
    const invalidReport = aggregateQuoteFunnel(invalid, {}, at(10));
    assert.equal(invalidReport.stages.find(s => s.stage === "completed")!.reached, 0);
    assert.equal(invalidReport.salesResults!.completed, 0);
  }
});
test("filter attribution does not rewrite history; date is submission cohort, source remains independent", () => {
  const data = fixture();
  assert.equal(aggregateQuoteFunnel(data, { owner: "sender", attribution: "send", source: "google", from: "2026-10-01", to: "2026-10-01" }, at(10)).submitted, 1);
  assert.equal(aggregateQuoteFunnel(data, { owner: "sender", attribution: "current" }, at(10)).submitted, 0);
  assert.equal(aggregateQuoteFunnel(data, { from: "2026-10-02" }, at(10)).submitted, 0);
  data.quotes[0].createdAt = at(-48);
  assert.equal(aggregateQuoteFunnel(data, { from: "2026-10-01", owner: "creator", attribution: "creator" }, at(10)).submitted, 1, "draft creation does not replace submission date");
});
test("final-offer send timing uses provider acceptance, not a delayed reconciliation marker", () => {
  const data = fixture();
  data.decisions.filter(d => d.quoteId === "paid" && ["offer_sent", "offer_resent"].includes(d.decision))
    .forEach(d => { d.createdAt = at(9); });
  const report = aggregateQuoteFunnel(data, { source: "google" }, at(10));
  assert.equal(report.times.find(t => t.metric === "first_send")!.medianHours, 2);
});
test("legacy unknown timing is disclosed, not replaced with creation, update or current clock", () => {
  const data = fixture();
  data.audits = [];
  data.quotes[0].commercialConfirmedAt = null;
  const r = aggregateQuoteFunnel(data, {}, at(10));
  assert.ok(r.times.every(t => t.known === 0 && t.medianHours === null));
  assert.ok(r.stages.every(s => s.liveHours === 0 && s.completedHours === 0));
  assert.equal(r.unknownConfirmation, 0);
});
for (const change of [
  { status: "awaiting_validation" }, { amount: "99.99" }, { currency: "USD" }, { verifiedAt: null }, { verifiedBy: null },
]) test(`confirmation cannot be fabricated from ${JSON.stringify(change)}`, () => {
  const data = fixture(); Object.assign(data.receipts[0], change);
  const r = aggregateQuoteFunnel(data, {}, at(10));
  assert.equal(r.stages.find(s => s.stage === "confirmed")!.reached, 0);
  assert.equal(r.unknownConfirmation, 1);
});
test("missing acknowledgment and overpayment remain finance exceptions", () => {
  const data = fixture();
  data.decisions = data.decisions.filter(d => d.decision !== "accepted");
  assert.equal(aggregateQuoteFunnel(data, {}, at(10)).stages.find(s => s.stage === "confirmed")!.reached, 0);
  data.receipts[0].amount = "101.00";
  assert.equal(aggregateQuoteFunnel(data, {}, at(10)).stages.find(s => s.stage === "confirmed")!.reached, 0);
});
test("urgent expiry stays Sent, open followup belongs to current owner; refunds never erase collection", () => {
  const data = fixture();
  const r = aggregateQuoteFunnel(data, {}, at(8));
  assert.equal(r.opportunities.find(q => q.id === "open")!.stage, "sent");
  assert.equal(r.opportunities.find(q => q.id === "open")!.deadlineState, "expiring_24h");
  assert.equal(r.owners.find(o => o.id === "unassigned")!.followUp, 2,
    "the open sent quote and unresolved legacy Nueva both belong to the current work queue");
  data.refunds[0].status = "failed";
  assert.equal(aggregateQuoteFunnel(data, {}, at(10)).revenue.find(r => r.currency === "MXN")!.netRetained, "100.00");
});
test("filters reject invalid, repeated, unknown and reversed values", () => {
  for (const value of [{ from: "2026-02-30" }, { from: "2026-10-02", to: "2026-10-01" }, { owner: ["a", "b"] }, { attribution: "marketing" }, { arbitrary: "x" }])
    assert.equal(funnelFiltersSchema.safeParse(value).success, false);
});

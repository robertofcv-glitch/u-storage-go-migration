import test from "node:test";
import assert from "node:assert/strict";
import { partitionSalesQuotes, salesStage, salesStageCounts, salesSummary, matchesSalesStage, SALES_STAGES, salesClosedGroup, SALES_CLOSED_GROUP_LABELS, salesAdministrativeOutcome } from "./quoteSalesWorkspace";
import { classifyHistoricalQuote } from "./quoteLifecycle";
import { quoteWorkspaceStage } from "./quoteWorkspace";

test("public intake draft stays outside received quotes despite a folio and legacy Nueva label", () => {
  const draft = {
    id: "synthetic-public-intake",
    quoteNumber: "SYNTHETIC-000037",
    quoteOrigin: "public",
    isPartial: true,
    commercialStage: null,
    workflowStatus: "intake",
  };
  const original = { ...draft };
  const noSubmissionEvidence = {
    currentSend: false, fullyPaid: false, successfulServiceCompletion: false,
    cancelled: false, previouslyConfirmed: false,
  };
  const classification = classifyHistoricalQuote(draft, noSubmissionEvidence);
  assert.equal(classification.stage, "draft");
  assert.equal(classification.reason, "unfinished_draft");
  for (const commercialEvidenceUnavailable of [false, true]) {
    const projected = { ...draft, commercialState: classification.stage, commercialEvidenceUnavailable };
    const result = partitionSalesQuotes([projected, projected]);
    assert.deepEqual(result.submitted, []);
    assert.deepEqual(result.drafts, [projected]);
    assert.equal(quoteWorkspaceStage(projected), "draft", "detail and collection agree on draft classification");
    assert.equal(salesSummary([projected]).total, 0);
    assert.equal(salesStage(projected), "draft");
    assert.equal(matchesSalesStage(projected, "draft"), true);
    assert.equal(matchesSalesStage(projected, "active"), false);
    assert.equal(salesStageCounts([projected, projected]).draft, 1);
  }
  assert.deepEqual(draft, original, "read classification never submits or resets the stored quote");
});

test("submitted Nueva appears once without final-offer send evidence while public draft remains separate", () => {
  const noOfferEvidence = { currentSend: false, fullyPaid: false };
  const submitted = {
    id: "synthetic-submitted", quoteOrigin: "public",
    isPartial: false, commercialStage: null, workflowStatus: "intake",
  };
  const classification = classifyHistoricalQuote(submitted, noOfferEvidence);
  assert.equal(classification.stage, "submitted_new");
  const projected = { ...submitted, commercialState: classification.stage };
  const draft = { id: "synthetic-draft", quoteOrigin: "public", isPartial: true, commercialState: "draft" };
  const result = partitionSalesQuotes([projected, draft, projected]);
  assert.deepEqual(result.submitted, [projected]);
  assert.deepEqual(result.drafts, [draft]);
  assert.equal(quoteWorkspaceStage(projected), "submitted_new");
  assert.equal(matchesSalesStage(projected, "submitted_new"), true);
  assert.equal(matchesSalesStage(projected, "active"), true);
  assert.equal(salesStageCounts(result.submitted).submitted_new, 1);
  assert.equal(salesStageCounts(result.submitted).sent, 0);
});

test("sales collections partition all origins, deduplicate drafts and keep historical ambiguity submitted", () => {
  const records = [
    { id: "public", commercialState: "submitted_new" }, { id: "partner", commercialState: "sent" },
    { id: "assisted", commercialState: "under_review", quoteOrigin: "assisted" },
    { id: "draft", isPartial: true }, { id: "assisted-draft", commercialState: "draft", isPartial: true },
    { id: "legacy", workflowStatus: "completed" }, { id: "unavailable", commercialEvidenceUnavailable: true },
    { id: "stale-partial", isPartial: true, commercialState: "submitted_new" },
    { id: "raw-stale-partial", isPartial: true, commercialStage: "submitted_new" },
    { id: "assisted", commercialState: "draft", isPartial: true },
  ];
  const result = partitionSalesQuotes(records, [
    { id: "assisted-draft", isPartial: true }, { id: "draft-elsewhere" }, { id: "assisted", isPartial: true },
  ]);
  assert.deepEqual(result.submitted.map(q => q.id), ["public", "partner", "assisted", "legacy", "unavailable", "stale-partial", "raw-stale-partial"]);
  assert.deepEqual(result.drafts.map(q => q.id), ["draft", "assisted-draft", "draft-elsewhere"]);
  assert.equal(salesStage({ id: "x", commercialState: "future" }), "submitted_new");
  assert.equal(salesStage({ id: "x", commercialState: "confirmed", commercialEvidenceUnavailable: true }), "confirmed");
  assert.equal(salesStage({ id: "x", commercialState: "needs_review", commercialEvidenceUnavailable: true }), "submitted_new");
  assert.equal(salesStage({ id: "x", commercialStage: "completed", commercialState: "needs_review", commercialEvidenceUnavailable: true }), "needs_review");
});

test("current-state personal counts reconcile and paid cancellation is closed, not won", () => {
  const records = SALES_STAGES.filter(stage => stage !== "draft").map((stage, i) => ({ id: String(i), commercialState: stage }));
  records.push({ id: "6", commercialState: "lost" });
  const result = salesSummary([...records, { id: "draft", commercialState: "draft" }]);
  assert.deepEqual(result, { total: 8, active: 3, booked: 1, won: 1, closed: 4, review: 1 });
  assert.equal(result.total, result.active + result.closed + result.review);
  assert.equal(Object.values(salesStageCounts(records)).reduce((a, b) => a + b), 8);
  assert.equal(matchesSalesStage({ id: "paid-cancelled", commercialStage: "cancelled" }, "closed"), true);
  assert.equal(matchesSalesStage({ id: "paid-cancelled", commercialStage: "cancelled" }, "won"), false);
  for (const filter of ["all", "active", "won", "closed", ...SALES_STAGES]) {
    const list = records.filter(q => matchesSalesStage(q, filter));
    const board = SALES_STAGES.flatMap(stage => list.filter(q => salesStage(q) === stage));
    assert.deepEqual(new Set(list.map(q => q.id)), new Set(board.map(q => q.id)));
  }
  assert.deepEqual(salesSummary([]), { total: 0, active: 0, booked: 0, won: 0, closed: 0, review: 0 });
});

test("Sales closed outcome groups distinguish booked/performed from unpaid loss/cancellation without changing filters", () => {
  const expected: Array<[string, "closed_success" | "closed_loss" | null]> = [
    ["confirmed", "closed_success"], ["completed", "closed_success"],
    ["lost", "closed_loss"], ["cancelled", "closed_loss"],
    ["submitted_new", null], ["needs_review", null],
  ];
  for (const [stage, group] of expected) {
    assert.equal(salesClosedGroup(stage as any), group);
  }
  assert.equal(SALES_CLOSED_GROUP_LABELS.closed_success.es, "Cerradas – Programadas y realizadas");
  assert.equal(SALES_CLOSED_GROUP_LABELS.closed_loss.es, "Cerradas – Perdidas y canceladas");
  const records = ["confirmed", "completed", "lost", "cancelled", "sent"].map(commercialState => ({ id: commercialState, commercialState }));
  const closed = records.filter(record => matchesSalesStage(record, "closed"));
  assert.deepEqual(closed.map(record => salesClosedGroup(salesStage(record))), [
    "closed_success", "closed_success", "closed_loss", "closed_loss",
  ]);
  assert.deepEqual(records.filter(record => matchesSalesStage(record, "closed_won")).map(record => record.id), ["confirmed"]);
  assert.deepEqual(records.filter(record => matchesSalesStage(record, "closed_lost")).map(record => record.id), ["lost"]);
});

test("advisory closed placement is labelled separately without changing stored evidence", () => {
  for (const target of ["confirmed", "lost"]) {
    const quote = { id: target, commercialStage: "sent", isPartial: false,
      finalReview: { administrativeOutcome: { kind: "advanced_with_warnings",
        actorId: "synthetic-operator", recordedAt: "2026-11-20T12:00:00Z", target } } };
    const original = structuredClone(quote);
    assert.equal(salesAdministrativeOutcome(quote), true);
    assert.equal(salesStage(quote), target);
    assert.equal(salesClosedGroup(salesStage(quote)), target === "confirmed" ? "closed_success" : "closed_loss");
    assert.deepEqual(quote, original, "presentation cannot fabricate payment, service completion or reservations");
    assert.equal(salesAdministrativeOutcome({ ...quote, commercialStage: "completed" }), false,
      "authoritative performed outcomes supersede an old advisory placement");
  }
});

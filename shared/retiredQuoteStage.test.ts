import test from "node:test";
import assert from "node:assert/strict";
import { classifyHistoricalQuote, transitionBlockedReason } from "./quoteLifecycle";
import { salesStage, salesStageCounts, salesSummary, matchesSalesStage, SALES_STAGES } from "./quoteSalesWorkspace";
import { quoteWorkspaceStage, quotePendingAction } from "./quoteWorkspace";
import { readQuoteListState } from "./quoteList";

test("retired filters and conflict placements share Nueva without granting command authority", () => {
  const evidence = { currentSend: false, fullyPaid: false, hasFundsOrUncertainty: true };
  const classification = classifyHistoricalQuote({ commercialStage: "completed" }, evidence);
  assert.equal(classification.stage, "needs_review", "internal command safeguard survives");
  const quotes = [
    { id: "conflict", commercialState: classification.stage, commercialStage: "completed", isPartial: false },
    { id: "optional-unavailable", commercialState: "needs_review", commercialEvidenceUnavailable: true },
    { id: "unstaged", isPartial: false },
    { id: "verified", commercialState: "completed", commercialStage: "completed" },
    { id: "unfinished", commercialState: "draft", isPartial: true },
    { id: "placed", commercialState: "submitted_new", advancedWithoutSending: true },
  ];
  const before = JSON.stringify(quotes);
  assert.equal((SALES_STAGES as string[]).includes("needs_review"), false);
  for (const quote of quotes) assert.equal(quoteWorkspaceStage(quote as any), salesStage(quote));
  for (const filter of ["submitted_new", "needs_review"]) {
    assert.deepEqual(quotes.filter(q => matchesSalesStage(q, filter)).map(q => q.id),
      ["conflict", "optional-unavailable", "unstaged"]);
  }
  assert.equal(readQuoteListState(new URLSearchParams("stage=needs_review&owner=mine")).stage, "submitted_new");
  assert.equal(salesStageCounts(quotes).submitted_new, 3);
  assert.deepEqual(salesSummary(quotes), { total: 5, active: 4, booked: 0, won: 1, closed: 1 });
  assert.equal(quotePendingAction({ commercialState: "needs_review", followUpOwnerId: "owner" }, "en"),
    "Check intake and start review");
  for (const stage of ["under_review", "sent", "confirmed", "completed", "lost"] as const)
    assert.match(transitionBlockedReason(classification.stage, stage, evidence)!, /reconciled/);
  assert.equal(JSON.stringify(quotes), before, "placement never writes or creates evidence");
});

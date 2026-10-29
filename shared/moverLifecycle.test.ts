import test from "node:test";
import assert from "node:assert/strict";
import { evaluateMoverReadiness, moverLifecycle, nextMoverLifecycle, MOVER_ACTIONS } from "./moverLifecycle";

test("legacy lifecycle mapping preserves explicit approval and restrictions without guessing", () => {
  for (const [recorded, expected] of Object.entries({
    pending: "applied", documents_review: "under_review", approved: "under_review",
    active: "active", suspended: "deactivated", inactive: "deactivated",
  })) assert.equal(moverLifecycle(recorded), expected);
  assert.equal(moverLifecycle(null), "unknown");
  assert.equal(moverLifecycle("unrecognized"), "unknown");
  for (const action of MOVER_ACTIONS) assert.throws(() => nextMoverLifecycle(null, action));
  assert.throws(() => nextMoverLifecycle("pending", "activate"));
  assert.equal(nextMoverLifecycle("approved", "activate"), "active");
  assert.equal(nextMoverLifecycle("inactive", "reactivate"), "active");
  assert.equal(nextMoverLifecycle("documents_review", "request_changes"), "applied");
});
test("active without resources is approved, not dispatchable; unknown and unavailable stay distinct", () => {
  const base = { status: "active", companyActive: true, profileComplete: true, documentsCompliant: true,
    participation: true, technicalReady: false, jobFit: null };
  const result = evaluateMoverReadiness(base);
  assert.equal(result.lifecycle, "active");
  assert.equal(result.dimensions.companyApproval.state, "ready");
  assert.equal(result.dimensions.technicalReadiness.state, "blocked");
  assert.equal(result.dimensions.jobFit.state, "unknown");
  assert.equal(result.dispatchable, false);
  assert.equal(evaluateMoverReadiness({ ...base, technicalReady: true, jobFit: true }).dispatchable, true);
  assert.equal(evaluateMoverReadiness({ ...base, documentsCompliant: undefined }).dimensions.documentCompliance.state, "unavailable");
  assert.equal(evaluateMoverReadiness({ ...base, companyActive: false }).dimensions.companyApproval.state, "blocked");
});

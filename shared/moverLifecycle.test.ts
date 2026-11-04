import { companyOperationalAccess } from "./companyOperationalAccess";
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

test("administrative activation is explicit and generic; status never invents an exception", () => {
  for (const name of ["Fixture North", "Fixture South"]) {
    const unconfirmed = { companyName: name, partnerStatus: "active", onboardingComplete: false, operatingToolsOverride: false };
    assert.equal(companyOperationalAccess(unconfirmed).allowed, false);
    assert.equal(companyOperationalAccess(unconfirmed).code, "PROFILE_COMPLETION_REQUIRED");
    const excepted = companyOperationalAccess({ ...unconfirmed, operatingToolsOverride: true });
    assert.equal(excepted.allowed, true);
    assert.equal(excepted.profileComplete, false);
    assert.equal(excepted.exception, true);
    assert.equal(companyOperationalAccess({ ...unconfirmed, operatingToolsOverride: true }, false).allowed, false);
    assert.equal(companyOperationalAccess({ ...unconfirmed, onboardingComplete: true }).allowed, true);
    for (const status of ["pending", "approved", "inactive", "suspended", null, "unknown"]) {
      assert.equal(companyOperationalAccess({ ...unconfirmed, partnerStatus: status, operatingToolsOverride: true }).allowed, false);
      assert.equal(companyOperationalAccess({ ...unconfirmed, partnerStatus: status, operatingToolsOverride: true }).exception, false);
    }
  }
  assert.equal(companyOperationalAccess({ companyName: "", partnerStatus: "active", onboardingComplete: true }).allowed, false);
});

test("excepted company evidence retains raw state and never waives resource or job prerequisites", () => {
  const input = { status: "active", companyActive: true, profileComplete: false, documentsCompliant: undefined,
    participation: false, technicalReady: undefined, jobFit: null, administrativeException: true };
  const result = evaluateMoverReadiness(input);
  assert.deepEqual(result.dimensions.profileCompletion, { state: "excepted", evidenceState: "blocked",
    reasons: ["administrative_activation_exception", "profile_incomplete"] });
  assert.equal(result.dimensions.documentCompliance.evidenceState, "unavailable");
  assert.equal(result.dimensions.methodParticipation.state, "blocked");
  assert.equal(result.dimensions.technicalReadiness.state, "unavailable");
  assert.equal(result.dimensions.jobFit.state, "unknown");
  assert.equal(result.dispatchable, false);
  assert.equal(evaluateMoverReadiness({ ...input, companyActive: false }).dimensions.profileCompletion.state, "blocked");
});

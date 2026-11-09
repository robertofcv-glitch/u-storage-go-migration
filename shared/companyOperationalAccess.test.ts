import test from "node:test";
import assert from "node:assert/strict";
import { companyOperationalAccess } from "./companyOperationalAccess";
import { isPartnerEligible } from "./partnerParticipation";
import { partnerPermissionsForRole } from "./partnerAccess";

test("administrative activation bypasses company evidence, never relationship, lifecycle, methods or role scope", () => {
  const profile = { partnerStatus: "active", companyName: "", onboardingComplete: false, operatingToolsOverride: true };
  const settings = { enabled: true, directAllocation: true, bidding: true, version: 1 };
  assert.equal(companyOperationalAccess(profile).allowed, true);
  assert.equal(companyOperationalAccess(profile).profileComplete, false);
  for (const method of ["directAllocation", "bidding"] as const) {
    assert.equal(isPartnerEligible(profile, settings, method), true);
    assert.equal(isPartnerEligible(profile, null, method), false);
    assert.equal(isPartnerEligible(profile, { ...settings, [method]: false }, method), false);
    assert.equal(isPartnerEligible(profile, { ...settings, enabled: false }, method), false);
    assert.equal(isPartnerEligible(profile, settings, method, false), false);
    for (const partnerStatus of ["pending", "approved", "inactive", "suspended", null])
      assert.equal(isPartnerEligible({ ...profile, partnerStatus }, settings, method), false);
  }
  assert.equal(companyOperationalAccess({ ...profile, operatingToolsOverride: false }).allowed, false);
  assert.equal(companyOperationalAccess({ ...profile, companyName: "Normal partner", onboardingComplete: true,
    operatingToolsOverride: false }).allowed, true);
  assert.deepEqual(partnerPermissionsForRole("owner"), partnerPermissionsForRole("admin"));
  for (const role of ["operative", "viewer", "accountant"])
    assert.equal(partnerPermissionsForRole(role).includes("fleet:manage"), false);
});

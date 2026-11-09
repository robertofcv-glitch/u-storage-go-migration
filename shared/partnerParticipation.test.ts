import test from "node:test";
import assert from "node:assert/strict";
import { isPartnerEligible, participationView } from "./partnerParticipation";
import { canAccessAdminPage } from "./adminPageAccess";
import { capabilityForRoute } from "./adminCapabilities";
import { reconcileAdminWorkspaceLayout } from "./adminWorkspaces";
import { PLATFORM_ROLE_PERMISSIONS } from "./platformAdmin";

test("participation is independently reviewed and fails closed without changing historical status", () => {
  const profile = { partnerStatus: "active", isInternal: true, companyName: "Reviewed partner", onboardingComplete: true };
  assert.deepEqual(participationView(null), { reviewed: false, enabled: false, directAllocation: false, bidding: false, version: 0 });
  assert.equal(isPartnerEligible(profile, null, "directAllocation"), false);
  const settings = { enabled: true, directAllocation: true, bidding: false, version: 1 };
  assert.equal(isPartnerEligible(profile, settings, "directAllocation"), true);
  assert.equal(isPartnerEligible(profile, settings, "bidding"), false);
  assert.equal(isPartnerEligible(profile, { ...settings, bidding: true }, "bidding"), true);
  assert.equal(isPartnerEligible(profile, { ...settings, enabled: false }, "directAllocation"), false);
  assert.equal(isPartnerEligible(profile, settings, "directAllocation", false), false);
  for (const partnerStatus of ["pending", "approved", "documents_review", "inactive", "suspended", null])
    assert.equal(isPartnerEligible({ partnerStatus }, settings, "directAllocation"), false);
});

test("Operations navigation retains legacy layouts without granting Commercial company administration", () => {
  for (const path of ["/admin/dashboard/partners", "/admin/dashboard/partners/stable-id"]) {
    assert.equal(canAccessAdminPage(path, PLATFORM_ROLE_PERMISSIONS.operations), true);
    assert.equal(canAccessAdminPage(path, ["*"]), true);
    for (const permissions of [[], ["module:quotes"], ["module:users"], PLATFORM_ROLE_PERMISSIONS.commercial])
      assert.equal(canAccessAdminPage(path, permissions), false);
  }
  const layout = reconcileAdminWorkspaceLayout([{ href: "/admin/dashboard/movers", workspaceKey: "admin-sales", position: 0 }]);
  assert.equal(layout.find(item => item.href === "/admin/dashboard/partners")?.workspaceKey, "admin-sales");
  assert.equal(layout.filter(item => item.href === "/admin/dashboard/partners").length, 1);
  assert.equal(capabilityForRoute("/api/admin/operations/partners/id/participation")?.module, "module:companies");
  assert.equal(capabilityForRoute("/api/admin/quote-sourcing/partners")?.module, "module:quotes");
});

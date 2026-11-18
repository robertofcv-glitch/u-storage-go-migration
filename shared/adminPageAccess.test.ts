import assert from "node:assert/strict";
import test from "node:test";
import { ADMIN_PAGE_MODULES, canAccessAdminPage, canSeeAdminLink } from "./adminPageAccess";
import { hasPlatformPermission, permissionsForPlatformRoles } from "./platformAdmin";
import { adminSidebarLinks } from "../client/src/lib/adminSidebar";
import { DEFAULT_ADMIN_WORKSPACE_LAYOUT } from "./adminWorkspaces";
import { CAMPAIGN_PAGE } from "./campaignLinks";

test("Campaign links belongs to Marketing without granting access to other reports", () => {
  const link = adminSidebarLinks.find(item => item.href === CAMPAIGN_PAGE)!;
  assert.ok(link);
  for (const permissions of [[], ["module:analytics"], ["module:database"], ["action:marketing:manage"]]) {
    assert.equal(canAccessAdminPage(CAMPAIGN_PAGE, permissions), false);
    assert.equal(canSeeAdminLink(link, permissions), false);
  }
  assert.equal(canAccessAdminPage(CAMPAIGN_PAGE, ["module:marketing"]), true);
  assert.equal(canSeeAdminLink(link, ["module:marketing"]), true);
  assert.equal(canAccessAdminPage("/admin/dashboard/analytics", ["module:marketing"]), false);
});

test("separate sales pages and unchanged capture URLs require selected-role quote access", () => {
  for (const path of ["/admin/dashboard/commercial-overview", "/admin/dashboard/assisted-sales", "/admin/dashboard/quotes",
    "/admin/dashboard/quote-stages", "/admin/dashboard/quotes/assisted",
    "/admin/dashboard/quotes/assisted/saved?lang=es", "/admin/dashboard/quotes/saved"]) {
    for (const permissions of [[], ["module:settings"], ["capability:quotes:assisted"]])
      assert.equal(canAccessAdminPage(path, permissions), false, path);
    assert.equal(canAccessAdminPage(path, ["module:quotes"]), !path.startsWith("/admin/dashboard/quotes/assisted"), path);
    for (const permissions of [["module:quotes", "capability:quotes:assisted"], ["*"]])
      assert.equal(canAccessAdminPage(path, permissions), true, path);
  }
});

test("email inbox access is independent of WhatsApp and content management", () => {
  for (const permissions of [["module:communications_inbox"], ["module:communications"], ["*"]]) {
    assert.equal(canAccessAdminPage("/admin/dashboard/inbox", permissions), true);
    assert.equal(canAccessAdminPage("/admin/dashboard/whatsapp-inbox", permissions), true);
  }
  for (const permissions of [[], ["module:communications_content"], ["module:communication_settings"], ["module:whatsapp"]])
    assert.equal(canAccessAdminPage("/admin/dashboard/inbox", permissions), false);
  assert.equal(canAccessAdminPage("/admin/dashboard/whatsapp-inbox/legacy", ["module:communications_inbox"]), false);
  assert.equal(canAccessAdminPage("/admin/dashboard/whatsapp-inbox/legacy", ["module:whatsapp"]), true);
});

test("catalog page access retains the Settings boundary independent of Finance placement", () => {
  for (const location of ["/admin/dashboard/ancillary-services", "/admin/dashboard/ancillary-services/?refresh=1"]) {
    for (const [permissions, allowed] of [
      [[], false], [["module:payments"], false], [["module:quotes"], false],
      [["module:settings"], true], [["*"], true],
    ] as const) assert.equal(canAccessAdminPage(location, [...permissions]), allowed);
  }
});

test("superadmin can open every registered section and see every navigation item", () => {
  const permissions = permissionsForPlatformRoles(["super_admin"]);
  assert.deepEqual(permissions, ["*"]);
  for (const { href } of DEFAULT_ADMIN_WORKSPACE_LAYOUT) {
    assert.equal(canAccessAdminPage(href, permissions), true, href);
    assert.ok(adminSidebarLinks.some(link => link.href === href), href);
  }
  for (const link of adminSidebarLinks) assert.equal(canSeeAdminLink(link, permissions), true, link.href);
  for (const [path] of ADMIN_PAGE_MODULES) assert.equal(canAccessAdminPage(path, permissions), true, path);
});

test("superadmin wildcard covers future registered modules without adding individual grants", () => {
  const permissions = permissionsForPlatformRoles(["super_admin"]);
  const route = "/admin/dashboard/synthetic-future-section";
  const permission = "module:synthetic_future_section";
  ADMIN_PAGE_MODULES.unshift([route, [permission]]);
  try {
    assert.equal(hasPlatformPermission(permissions, permission), true);
    assert.equal(canAccessAdminPage(route, permissions), true);
    assert.equal(canSeeAdminLink({ permission }, permissions), true);
    assert.equal(canAccessAdminPage(route, ["module:payments"]), false);
    assert.equal(canSeeAdminLink({ permission }, ["module:payments"]), false);
  } finally {
    ADMIN_PAGE_MODULES.shift();
  }
  // Full access is not a bypass for misspelled/unregistered routes.
  assert.equal(canAccessAdminPage(route, permissions), false);
});

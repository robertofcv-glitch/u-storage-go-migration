import assert from "node:assert/strict";
import test from "node:test";
import { ADMIN_PAGE_MODULES, canAccessAdminPage, canSeeAdminLink } from "./adminPageAccess";
import { hasPlatformPermission, permissionsForPlatformRoles } from "./platformAdmin";
import { adminSidebarLinks } from "../client/src/lib/adminSidebar";
import { DEFAULT_ADMIN_WORKSPACE_LAYOUT } from "./adminWorkspaces";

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

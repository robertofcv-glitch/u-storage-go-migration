import test from "node:test";
import assert from "node:assert/strict";
import { allowedAdminDestination } from "./adminDestination";
import { adminSidebarLinks } from "./adminSidebar";
import { canAccessAdminPage, canSeeAdminLink } from "@shared/adminPageAccess";
import { PLATFORM_ADMIN_ALL_PERMISSIONS } from "@shared/platformAdmin";
import { currentStaffWorkspace } from "./authRedirect";

test("admin destinations are real navigation pages accepted by the same guard", () => {
  for (const permissions of [[], ["*"], ...PLATFORM_ADMIN_ALL_PERMISSIONS.map(key => [key]),
    ...["overview", "assisted", "quotes", "stages"].map(section =>
      ["module:quotes", "policy:split:quotes:v1", `section:sales:${section}`])]) {
    const destination = allowedAdminDestination(permissions);
    assert.equal(destination, allowedAdminDestination(permissions), "stable ordering");
    if (destination) {
      assert.ok(canAccessAdminPage(destination, permissions), JSON.stringify(permissions));
      assert.ok(adminSidebarLinks.some(link => link.href === destination && canSeeAdminLink(link, permissions)));
      assert.notEqual(allowedAdminDestination(permissions, destination + "/?test=1#hash"), destination);
    } else {
      assert.equal(adminSidebarLinks.some(link => canSeeAdminLink(link, permissions) &&
        canAccessAdminPage(link.href, permissions)), false);
    }
  }
});

test("granular Sales, services and protected management never fall back to rejected pages", () => {
  const prefix = "/admin/dashboard";
  assert.equal(allowedAdminDestination(["module:quotes"]), `${prefix}/quotes`);
  assert.equal(allowedAdminDestination(["module:quotes", "policy:split:quotes:v1", "section:sales:stages"]), `${prefix}/quote-stages`);
  assert.equal(allowedAdminDestination(["capability:services:cx_close"]), `${prefix}/services`);
  assert.equal(allowedAdminDestination(["module:role_management"]), null);
  assert.equal(allowedAdminDestination(["action:staff:manage"]), null);
  assert.equal(allowedAdminDestination(["capability:quotes:assisted"]), null);
  assert.equal(allowedAdminDestination(["*"], prefix), `${prefix}/quotes`);
  assert.equal(allowedAdminDestination(["module:pricing"], `${prefix}/pricing`), null);
  assert.equal(currentStaffWorkspace({ platformRoles: ["custom"], effectivePermissions: ["capability:services:cx_close"] }), `${prefix}/services`);
});

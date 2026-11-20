import test from "node:test";
import assert from "node:assert/strict";
import { canAccessAdminPage } from "./adminPageAccess";
import {
  SHARED_SERVICE_DESTINATIONS, reconcileAdminWorkspaceLayout, isServiceWorkspaceRoute, serviceWorkspaceHref,
} from "./adminWorkspaces";
import { PLATFORM_CAPABILITIES as C } from "./platformAdmin";

test("all service destinations share existing read authority, never finance or execution grants", () => {
  for (const path of [...SHARED_SERVICE_DESTINATIONS, "/admin/dashboard/services/existing-id"]) {
    assert.equal(isServiceWorkspaceRoute(path), true);
    for (const permissions of [[C.SERVICE_READ], [C.SERVICE_CX_PREPARE], [C.SERVICE_OPERATIONS_EXECUTE], ["module:quotes"], ["*"]])
      assert.equal(canAccessAdminPage(path, permissions), true, `${path}: ${permissions}`);
    for (const permissions of [[], ["module:payments"], ["module:communications_inbox"]])
      assert.equal(canAccessAdminPage(path, permissions), false, `${path}: ${permissions}`);
  }
  assert.equal(isServiceWorkspaceRoute("/admin/dashboard/service-overview-extra"), false);
});

test("legacy saved service navigation expands next to its list in both contexts", () => {
  const layout = reconcileAdminWorkspaceLayout([
    { href: "/admin/dashboard/services", workspaceKey: "admin-operations", position: 1 },
    { href: "/admin/dashboard/services", workspaceKey: "admin-customer-care", position: 4 },
    { href: "/admin/dashboard/payments", workspaceKey: "admin-growth", position: 0 },
  ]);
  for (const workspace of ["admin-operations", "admin-customer-care"]) {
    const services = layout.filter(item => item.workspaceKey === workspace && isServiceWorkspaceRoute(item.href));
    assert.deepEqual(services.map(item => item.href), SHARED_SERVICE_DESTINATIONS);
  }
  assert.deepEqual(reconcileAdminWorkspaceLayout(layout), layout);
  assert.equal(layout.filter(item => item.href.endsWith("/payments")).length, 1);
  assert.equal(layout.find(item => item.href.endsWith("/payments"))?.workspaceKey, "admin-growth");
});

test("service context URLs preserve existing filter and return parameters", () => {
  const url = new URL(serviceWorkspaceHref("/admin/dashboard/services?search=Ana&view=board&workspace=admin-sales", "admin-customer-care"), "https://example.test");
  assert.equal(url.searchParams.get("search"), "Ana");
  assert.equal(url.searchParams.get("view"), "board");
  assert.equal(url.searchParams.get("workspace"), "admin-customer-care");
  assert.equal(serviceWorkspaceHref("/admin/dashboard/services", "unrecognized"), "/admin/dashboard/services?workspace=admin-operations");
});

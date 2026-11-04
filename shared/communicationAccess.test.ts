import test from "node:test";
import assert from "node:assert/strict";
import { canReadCommunicationContent, canReadCommunicationInbox, canManageCommunicationSettings, isLegacyCommunicationSettingsLink } from "./communicationAccess";
import { canAccessAdminPage } from "./adminPageAccess";
import { reconcileAdminWorkspaceLayout } from "./adminWorkspaces";
import { validatePlatformRoleModules } from "./platformAdmin";

test("communication surfaces are independent explicit grants and wildcard remains future-safe", () => {
  for (const [permissions, content, inbox, settings] of [
    [["*"], true, true, true],
    [["module:communications"], true, true, false],
    [["module:communications_content"], true, false, false],
    [["module:communications_inbox"], false, true, false],
    [["module:communication_settings"], false, false, true],
    [["module:settings"], false, false, false],
    [[], false, false, false],
  ] as Array<[string[], boolean, boolean, boolean]>) {
    assert.equal(canReadCommunicationContent(permissions), content);
    assert.equal(canReadCommunicationInbox(permissions), inbox);
    assert.equal(canManageCommunicationSettings(permissions), settings);
    assert.equal(canAccessAdminPage("/admin/dashboard/communications", permissions), content || inbox);
    assert.equal(canAccessAdminPage("/admin/dashboard/communication-settings", permissions), settings);
    assert.equal(validatePlatformRoleModules(permissions, { superAdmin: permissions.includes("*") }).valid, true);
  }
});
test("saved layouts gain settings in Sistema without moving content or granting authority", () => {
  const saved = [{ href: "/admin/dashboard/communications", workspaceKey: "admin-growth", position: 0 }];
  const layout = reconcileAdminWorkspaceLayout(saved);
  assert.equal(layout.find(item => item.href === saved[0].href)?.workspaceKey, "admin-growth");
  assert.equal(layout.find(item => item.href === "/admin/dashboard/communication-settings")?.workspaceKey, "admin-system");
  assert.equal(layout.filter(item => item.href === "/admin/dashboard/communication-settings").length, 1);
  assert.deepEqual(reconcileAdminWorkspaceLayout(layout), layout);
});
test("old connection links are recognized without treating ordinary content links as settings", () => {
  for (const search of ["?tab=connection", "?tab=settings", "?tab=configuration"])
    assert.equal(isLegacyCommunicationSettingsLink(search), true);
  assert.equal(isLegacyCommunicationSettingsLink("", "#connection"), true);
  assert.equal(isLegacyCommunicationSettingsLink("?tab=templates"), false);
});

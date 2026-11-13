import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { SALES_SECTIONS, SECTION_SPLITS, SECTION_POLICY_KEYS, materializeSectionPermissions,
  addCommercialSalesAccess, salesSectionForApi, sectionPermissionEvidence } from "./sectionPermissions";
import { hasPlatformPermission, canCaptureAssistedQuotes, hasPlatformManagement, validatePlatformRoleModules,
  PLATFORM_ADMIN_ALL_PERMISSIONS } from "./platformAdmin";
import { canAccessAdminPage, canSeeAdminLink } from "./adminPageAccess";
import { adminSidebarLinks } from "../client/src/lib/adminSidebar";
import { getAdminPermissionWorkspaces, toggleWorkspacePermissions } from "../client/src/lib/workspaceCatalog";

const parent = "module:quotes";
const marker = SECTION_SPLITS[0].marker;
const sections = Object.values(SALES_SECTIONS);

test("legacy viewing inherits four Sales pages but never new action powers", () => {
  for (const section of sections) {
    assert.equal(hasPlatformPermission([parent], section), true);
    assert.equal(sectionPermissionEvidence([parent], section), parent);
    assert.equal(hasPlatformPermission([], section), false);
    assert.equal(hasPlatformPermission(["module:payments"], section), false);
  }
  assert.equal(canCaptureAssistedQuotes([parent]), false);
  assert.equal(hasPlatformManagement([parent], "action:quotes:manage"), false);
  assert.equal(hasPlatformPermission([parent], "section:sales:unknown"), false);
});

test("explicit child revocation survives normalization, save, reload and other section edits", () => {
  const inherited = materializeSectionPermissions([parent, "module:payments"]);
  assert.deepEqual(new Set(inherited), new Set([parent, "module:payments", marker, ...sections]));
  const restricted = inherited.filter(key => key !== SALES_SECTIONS.assisted);
  for (const permissions of [restricted, materializeSectionPermissions(restricted)]) {
    assert.equal(hasPlatformPermission(permissions, SALES_SECTIONS.assisted), false);
    assert.equal(hasPlatformPermission(permissions, SALES_SECTIONS.quotes), true);
    assert.equal(canAccessAdminPage("/admin/dashboard/assisted-sales", permissions), false);
    assert.equal(canAccessAdminPage("/admin/dashboard/quotes/assisted/draft", permissions), false);
    assert.equal(canAccessAdminPage("/admin/dashboard/quotes/saved", permissions), true);
    assert.equal(canSeeAdminLink({ href: "/admin/dashboard/assisted-sales", permission: parent }, permissions), false);
    const saved = validatePlatformRoleModules(permissions, { existingRole: { slug: "custom", modules: restricted } });
    assert.ok(saved.valid);
    assert.equal(hasPlatformPermission(saved.modules, SALES_SECTIONS.assisted), false);
  }
  const empty = inherited.filter(key => !sections.includes(key as any));
  assert.ok(sections.every(section => !hasPlatformPermission(materializeSectionPermissions(empty), section)));
  assert.equal(validatePlatformRoleModules([parent], { existingRole: { slug: "custom", modules: restricted } }).valid, false,
    "an old editor cannot remove the explicit-policy marker and resurrect revoked access");
  assert.ok(sections.every(section => hasPlatformPermission(["*"], section)));
  assert.equal(canAccessAdminPage("/admin/dashboard/unknown", ["*"]), false);
});

test("role editor exposes four separately selectable Sales sections and keeps other workspaces", () => {
  const sales = getAdminPermissionWorkspaces(adminSidebarLinks, PLATFORM_ADMIN_ALL_PERMISSIONS, "es")
    .find(group => group.key === "admin-sales")!;
  assert.equal(sales.links.length, 4);
  assert.deepEqual(sales.permissions, sections);
  const granted = materializeSectionPermissions(toggleWorkspacePermissions(["module:whatsapp"], sales.permissions));
  assert.ok(sections.every(section => hasPlatformPermission(granted, section)));
  const revoked = materializeSectionPermissions(toggleWorkspacePermissions(granted, sales.permissions));
  assert.ok(sections.every(section => !hasPlatformPermission(revoked, section)));
  assert.ok(revoked.includes("module:whatsapp"));
});

test("Commercial Sales copy preserves CX duties and excludes source Finance, Operations and staff powers", () => {
  const duties = ["module:whatsapp", "capability:services:cx_close", "module:users"];
  const source = [parent, "capability:quotes:assisted", "action:quotes:manage",
    "capability:quotes:finance", "action:payments:manage", "capability:services:operations_execute", "module:users"];
  const copied = addCommercialSalesAccess(duties, source);
  assert.ok(duties.every(key => copied.includes(key)));
  assert.ok(sections.every(section => hasPlatformPermission(copied, section)));
  assert.equal(canCaptureAssistedQuotes(copied), true);
  assert.equal(hasPlatformManagement(copied, "action:quotes:manage"), true);
  for (const key of ["capability:quotes:finance", "action:payments:manage", "capability:services:operations_execute", "*"])
    assert.equal(copied.includes(key), false, key);
  assert.equal(addCommercialSalesAccess(duties, [parent]).includes("action:quotes:manage"), false);
  assert.equal(addCommercialSalesAccess([parent, ...duties], ["action:quotes:manage"]).includes("action:quotes:manage"), false,
    "copying cannot activate a source action whose required module was not granted");
  assert.ok(addCommercialSalesAccess([...duties, "capability:quotes:finance"], source).includes("capability:quotes:finance"),
    "existing duties are not revoked by copying Sales");
});

test("page-specific API permission selection is independent and does not replace command checks", () => {
  assert.equal(salesSectionForApi("/api/admin/quotes/my-sales-results?from=today"), SALES_SECTIONS.overview);
  assert.equal(salesSectionForApi("/api/admin/assisted-quotes/drafts/x/resume"), SALES_SECTIONS.assisted);
  assert.equal(salesSectionForApi("/api/admin/quotes/assisted/drafts"), SALES_SECTIONS.assisted);
  assert.equal(salesSectionForApi("/api/admin/quotes/x"), SALES_SECTIONS.quotes);
  assert.equal(salesSectionForApi("/api/admin/quote-workflow-statuses/reorder"), SALES_SECTIONS.stages);
  assert.equal(salesSectionForApi("/api/admin/quotes/eligible-owners"), undefined);
  assert.equal(salesSectionForApi("/api/admin/services/x"), undefined);
  const viewOnly = materializeSectionPermissions([SALES_SECTIONS.quotes]);
  assert.equal(canCaptureAssistedQuotes(viewOnly), false);
  assert.equal(hasPlatformManagement(viewOnly, "action:quotes:manage"), false);
});

test("SQL permission vocabulary recognizes every new stored key without granting it to any role", async () => {
  const source = await readFile("migrations/0076_current_platform_role_authority.sql", "utf8");
  const body = source.match(/FUNCTION platform_known_permission_keys\(\)[\s\S]*?\$\$([\s\S]*?)\$\$;/)![1];
  for (const key of SECTION_POLICY_KEYS) assert.ok(body.includes(`'${key}'`), key);
});

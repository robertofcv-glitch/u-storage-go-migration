import assert from "node:assert/strict";
import test from "node:test";
import { adminSidebarLinks, getAdminSidebarLinks } from "./adminSidebar";
import { canSeeAdminLink } from "@shared/adminPageAccess";
import { SALES_SECTIONS } from "@shared/sectionPermissions";
import {
  getAdminPermissionWorkspaces,
  getSwitchableDashboardRoles,
  getWorkspaceForRoute,
  getWorkspaceSelection,
  groupLinksByWorkspace,
  isNavigationLinkActive,
  resolveWorkspaceKey,
  toggleWorkspacePermissions,
} from "./workspaceCatalog";
import {
  ADMIN_WORKSPACE_DEFINITIONS,
  reconcileAdminWorkspaceLayout,
} from "@shared/adminWorkspaces";

test("customer care replaces the old inbox placement without duplicating operational email", () => {
  const links = getAdminSidebarLinks("es");
  const inbox = links.filter(link => link.href === "/admin/dashboard/inbox");
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].label, "Bandeja unificada");
  assert.equal(links.some(link => link.href === "/admin/dashboard/whatsapp-inbox"), false);
  assert.equal(canSeeAdminLink(inbox[0], ["module:communications_inbox"]), true);
  assert.equal(canSeeAdminLink(inbox[0], ["module:communications"]), true);
  assert.equal(canSeeAdminLink(inbox[0], ["module:whatsapp"]), false);
  const layout = reconcileAdminWorkspaceLayout([
    { href: "/admin/dashboard/whatsapp-inbox", workspaceKey: "admin-customer-care", position: 0 },
  ]);
  assert.equal(layout.filter(item => item.href === "/admin/dashboard/inbox").length, 1);
  assert.equal(layout.find(item => item.href === "/admin/dashboard/inbox")?.workspaceKey, "admin-customer-care");
});

test("sales sidebar has four ordered bilingual pages and capture selects Assisted sales", () => {
  const paths = ["/admin/dashboard/commercial-overview", "/admin/dashboard/assisted-sales", "/admin/dashboard/quotes", "/admin/dashboard/quote-stages"];
  for (const [lang, labels] of [["es-MX", ["Resumen comercial", "Venta asistida", "Cotizaciones", "Etapas de cotización"]],
    ["en", ["Commercial overview", "Assisted sales", "Quotes", "Quote stages"]]] as const) {
    const links = getAdminSidebarLinks(lang).filter(link => paths.includes(link.href) && canSeeAdminLink(link, ["module:quotes"]));
    assert.deepEqual(links.map(link => link.href), paths);
    assert.deepEqual(links.map(link => link.label), labels);
    assert.deepEqual(groupLinksByWorkspace(links, "admin", lang)[0].links.map(link => link.href), paths);
    for (const path of [...paths, "/admin/dashboard/quotes/assisted", "/admin/dashboard/quotes/assisted/saved", "/admin/dashboard/quotes/saved"]) {
      const expected = path.includes("/quotes/assisted") ? paths[1] : path.includes("/quotes/saved") ? paths[2] : path;
      assert.deepEqual(links.filter(link => isNavigationLinkActive(link.href, `${path}?lang=${lang}`, links)).map(link => link.href), [expected]);
    }
  }
  assert.equal(adminSidebarLinks.filter(link => canSeeAdminLink(link, ["module:settings"])).some(link => paths.includes(link.href)), false);
  const legacy = [{ href: paths[2], workspaceKey: "admin-sales" as const, position: 0 }];
  const reconciled = reconcileAdminWorkspaceLayout(legacy);
  assert.deepEqual(reconciled.filter(row => row.workspaceKey === "admin-sales").map(row => row.href), paths);
  assert.deepEqual(reconcileAdminWorkspaceLayout(reconciled), reconciled);
  const custom = reconcileAdminWorkspaceLayout([{ href: paths[2], workspaceKey: "admin-system", position: 0 }]);
  assert.deepEqual(custom.filter(row => paths.includes(row.href)).map(row => [row.href, row.workspaceKey]),
    paths.map(href => [href, "admin-system"]));
  assert.deepEqual(reconcileAdminWorkspaceLayout(custom), custom);
});

test("groups permitted admin links and hides empty workspaces", () => {
  const links = [
    { href: "/admin/dashboard", label: "Overview" },
    { href: "/admin/dashboard/payments", label: "Payments" },
  ];
  assert.deepEqual(groupLinksByWorkspace(links, "admin", "en").map((group) => group.label), ["Overview", "Finance"]);
});

test("partner documents belongs to Operations with company authority and preserves saved layouts", () => {
  const href = "/admin/dashboard/partner-documents";
  const groups = groupLinksByWorkspace(adminSidebarLinks, "admin", "es");
  assert.equal(groups.find(group => group.links.some(link => link.href === href))?.key, "admin-operations");
  const link = adminSidebarLinks.find(link => link.href === href)!;
  assert.equal(link.permission, "module:companies");
  assert.equal(canSeeAdminLink(link, ["module:companies"]), true);
  assert.equal(canSeeAdminLink(link, ["module:quotes"]), false);
  assert.equal(canSeeAdminLink(link, ["*"]), true);
  const saved = [{ href: "/admin/dashboard/inventory", workspaceKey: "admin-operations" as const, position: 0 }];
  const reconciled = reconcileAdminWorkspaceLayout(saved);
  assert.equal(reconciled.find(row => row.href === href)?.workspaceKey, "admin-operations");
  assert.deepEqual(reconcileAdminWorkspaceLayout(reconciled), reconciled);
});

test("places the catalog alongside Payments in Finance with its own Settings permission", () => {
  const route = "/admin/dashboard/ancillary-services";
  const groups = groupLinksByWorkspace(adminSidebarLinks, "admin", "es-MX");
  assert.deepEqual(groups.find(group => group.key === "admin-finance")?.links.map(link => link.href),
    ["/admin/dashboard/payments", route]);
  assert.equal(getAdminSidebarLinks("es").find(link => link.href === route)?.label, "Servicios adicionales");
  assert.equal(getAdminSidebarLinks("en").find(link => link.href === route)?.label, "Add-on services");
  assert.equal(resolveWorkspaceKey(groups, route, "admin-system"), "admin-finance");
  assert.equal(isNavigationLinkActive(route, route, adminSidebarLinks), true);
  assert.equal(isNavigationLinkActive("/admin/dashboard/settings", route, adminSidebarLinks), false);
  const paymentsOnly = adminSidebarLinks.filter(link => canSeeAdminLink(link, ["module:payments"]));
  assert.deepEqual(groupLinksByWorkspace(paymentsOnly, "admin", "en")[0].links.map(link => link.href),
    ["/admin/dashboard/payments"]);
  const settingsOnly = adminSidebarLinks.filter(link => canSeeAdminLink(link, ["module:settings"]));
  assert.deepEqual(groupLinksByWorkspace(settingsOnly, "admin", "en").find(group => group.key === "admin-finance")?.links.map(link => link.href), [route]);
});

test("reconciles the new Finance page into old layouts without overwriting custom placement or order", () => {
  const route = "/admin/dashboard/ancillary-services";
  const saved = [
    { href: "/admin/dashboard/settings", workspaceKey: "admin-system" as const, position: 0 },
    { href: "/admin/dashboard/database", workspaceKey: "admin-system" as const, position: 1 },
    { href: "/admin/dashboard/payments", workspaceKey: "admin-operations" as const, position: 0 },
  ];
  const original = structuredClone(saved);
  const reconciled = reconcileAdminWorkspaceLayout(saved);
  assert.deepEqual(saved, original);
  assert.equal(reconciled.find(item => item.href === route)?.workspaceKey, "admin-finance");
  assert.equal(reconciled.find(item => item.href === "/admin/dashboard/payments")?.workspaceKey, "admin-operations");
  assert.deepEqual(reconciled.filter(item => item.workspaceKey === "admin-system").map(item => item.href),
    ["/admin/dashboard/settings", "/admin/dashboard/database", "/admin/dashboard/communication-settings", "/admin/dashboard/claude-connections"]);
  assert.deepEqual(reconcileAdminWorkspaceLayout(reconciled), reconciled);
  const groups = groupLinksByWorkspace(adminSidebarLinks, "admin", "en", saved);
  assert.equal(resolveWorkspaceKey(groups, route, "admin-system"), "admin-finance");
  const customized = reconciled.map(item => item.href === route ? { ...item, workspaceKey: "admin-system" as const, position: 2 } : item);
  assert.equal(resolveWorkspaceKey(groupLinksByWorkspace(adminSidebarLinks, "admin", "en", customized), route), "admin-system");
});

test("uses translated workspace labels", () => {
  const groups = groupLinksByWorkspace([{ href: "/dashboard", label: "Resumen" }], "client", "es-MX");
  assert.equal(groups[0].label, "Mi mudanza");
});

test("keeps the stable growth workspace identity while displaying Marketing", () => {
  const marketingDefinition = ADMIN_WORKSPACE_DEFINITIONS.find(
    (workspace) => workspace.key === "admin-growth",
  );
  assert.deepEqual(marketingDefinition, {
    key: "admin-growth",
    label: { en: "Marketing", es: "Marketing" },
    routes: ["/admin/dashboard/seo-marketing", "/admin/dashboard/website-analytics", "/admin/dashboard/campaign-links", "/admin/dashboard/blog"],
  });

  const links = [
    { href: "/admin/dashboard/seo-marketing", permission: "module:marketing" },
    { href: "/admin/dashboard/blog", permission: "module:marketing" },
  ];
  const availablePermissions = ["module:marketing"];
  const englishGroups = getAdminPermissionWorkspaces(links, availablePermissions, "en");
  const spanishGroups = getAdminPermissionWorkspaces(links, availablePermissions, "es-MX");

  assert.deepEqual(englishGroups.map((group) => ({
    key: group.key,
    label: group.label,
    hrefs: group.links.map((link) => link.href),
    permissions: group.permissions,
  })), [{
    key: "admin-growth",
    label: "Marketing",
    hrefs: ["/admin/dashboard/seo-marketing", "/admin/dashboard/blog"],
    permissions: ["module:marketing"],
  }]);
  assert.equal(spanishGroups[0].label, "Marketing");

  const savedLayout = [
    { href: "/admin/dashboard/blog", workspaceKey: "admin-growth" as const, position: 0 },
    { href: "/admin/dashboard/seo-marketing", workspaceKey: "admin-growth" as const, position: 1 },
  ];
  assert.deepEqual(
    groupLinksByWorkspace(links, "admin", "en", savedLayout)[0].links.map((link) => link.href),
    ["/admin/dashboard/blog", "/admin/dashboard/seo-marketing"],
  );
});

test("selects the most specific active route", () => {
  const links = [{ href: "/admin/dashboard" }, { href: "/admin/dashboard/quotes" }];
  assert.equal(isNavigationLinkActive("/admin/dashboard", "/admin/dashboard/quotes/123", links), false);
  assert.equal(isNavigationLinkActive("/admin/dashboard/quotes", "/admin/dashboard/quotes/123", links), true);
});

test("selects the workspace containing the current admin route", () => {
  const groups = groupLinksByWorkspace([
    { href: "/admin/dashboard" },
    { href: "/admin/dashboard/quotes" },
    { href: "/admin/dashboard/pricing" },
    { href: "/admin/dashboard/payments" },
  ], "admin", "en");
   assert.equal(getWorkspaceForRoute(groups, "/admin/dashboard/quotes/123")?.key, "admin-sales");
  assert.equal(getWorkspaceForRoute(groups, "/admin/dashboard/pricing")?.key, "admin-operations");
  assert.equal(resolveWorkspaceKey(groups, "/admin/dashboard/payments", "admin-overview"), "admin-finance");
});

test("keeps an available workspace selection and safely falls back when it disappears", () => {
  const groups = groupLinksByWorkspace([
    { href: "/admin/dashboard/quotes" },
    { href: "/admin/dashboard/payments" },
  ], "admin", "en");
  assert.equal(resolveWorkspaceKey(groups, "/admin/unknown", "admin-finance"), "admin-finance");
   assert.equal(resolveWorkspaceKey(groups.slice(0, 1), "/admin/unknown", "admin-finance"), "admin-sales");
  assert.equal(resolveWorkspaceKey([], "/admin/unknown", "admin-finance"), undefined);
});

test("only exposes dashboard roles in the role switcher", () => {
  assert.deepEqual(getSwitchableDashboardRoles(["client", "client", "operations", "mover"]), ["client", "mover"]);
  assert.equal(getSwitchableDashboardRoles(["client"]).length > 1, false);
});

test("maps module permissions through the shared admin workspace catalog", () => {
  const groups = getAdminPermissionWorkspaces([
    { href: "/admin/dashboard/quotes", permission: "module:quotes" },
    { href: "/admin/dashboard/inventory", permission: "module:inventory" },
    { href: "/admin/dashboard/usuarios", permission: "module:users", relatedPermissions: ["module:companies"] },
    { href: "/admin/dashboard/database", permission: "module:database" },
  ], ["module:quotes", SALES_SECTIONS.quotes, "module:inventory", "module:users", "module:companies", "module:database"], "en");
  assert.deepEqual(groups.map(({ label, permissions }) => ({ label, permissions })), [
     { label: "Sales", permissions: [SALES_SECTIONS.quotes] },
     { label: "Operations", permissions: ["module:inventory"] },
    { label: "Organization", permissions: ["module:users", "module:companies"] },
    { label: "System", permissions: ["module:database"] },
  ]);
});

test("uses a saved admin layout for grouping and section order", () => {
  const links = [
    { href: "/admin/dashboard/quotes", label: "Quotes" },
    { href: "/admin/dashboard/payments", label: "Payments" },
  ];
  const layout = [
    { href: "/admin/dashboard/payments", workspaceKey: "admin-operations" as const, position: 0 },
    { href: "/admin/dashboard/quotes", workspaceKey: "admin-operations" as const, position: 1 },
  ];
  const groups = groupLinksByWorkspace(links, "admin", "en", layout);
  assert.deepEqual(groups.map((group) => ({
    label: group.label,
    hrefs: group.links.map((link) => link.href),
  })), [{ label: "Operations", hrefs: ["/admin/dashboard/payments", "/admin/dashboard/quotes"] }]);
});

test("adds new sections to existing saved workspace layouts without discarding custom placement", () => {
  const savedLayout = [
    { href: "/admin/dashboard/payments", workspaceKey: "admin-operations" as const, position: 0 },
    { href: "/admin/dashboard/quotes", workspaceKey: "admin-operations" as const, position: 1 },
  ];

  const reconciled = reconcileAdminWorkspaceLayout(savedLayout);
  const operationsRoutes = reconciled
    .filter((item) => item.workspaceKey === "admin-operations")
    .map((item) => item.href);

  assert.equal(operationsRoutes[0], "/admin/dashboard/service-overview");
  assert.ok(operationsRoutes.includes("/admin/dashboard/payments"));
  assert.ok(operationsRoutes.includes("/admin/dashboard/quotes"));
  assert.equal(new Set(reconciled.map((item) => item.href)).size, reconciled.length - 3);
});

test("shared Servicios memberships survive old and customized layouts without duplicating other routes", () => {
  const href = "/admin/dashboard/services";
  const saved = [
    { href, workspaceKey: "admin-system", position: 0 },
    { href: "/admin/dashboard/payments", workspaceKey: "admin-growth", position: 3 },
    { href: "/admin/dashboard/payments", workspaceKey: "admin-finance", position: 4 },
  ];
  const layout = reconcileAdminWorkspaceLayout(saved);
  assert.deepEqual(layout.filter(row => row.href === href).map(row => row.workspaceKey), ["admin-operations", "admin-customer-care"]);
  assert.equal(layout.filter(row => row.href === "/admin/dashboard/payments").length, 1);
  assert.equal(layout.find(row => row.href === "/admin/dashboard/payments")?.workspaceKey, "admin-growth");
  assert.deepEqual(reconcileAdminWorkspaceLayout(layout), layout);
  const groups = groupLinksByWorkspace(adminSidebarLinks, "admin", "en", layout);
  for (const path of [href, href + "/same-service", "/admin/dashboard/service-overview", "/admin/dashboard/service-stages"]) {
    assert.equal(resolveWorkspaceKey(groups, path), "admin-operations");
    assert.equal(resolveWorkspaceKey(groups, path, "admin-customer-care"), "admin-operations", "unqualified direct links do not inherit a previous page's workspace");
    assert.equal(resolveWorkspaceKey(groups, path + "?workspace=admin-customer-care"), "admin-customer-care");
    assert.equal(resolveWorkspaceKey(groups, path + "?workspace=admin-system"), "admin-operations");
  }
});

test("reports partial workspace assignments and preserves protected modules during bulk changes", () => {
  assert.equal(getWorkspaceSelection(["module:quotes"], ["module:quotes", "module:inventory"]), "partial");
  assert.deepEqual(
    toggleWorkspacePermissions([], ["module:database", "module:settings"], ["module:database", "module:settings"]),
    [],
  );
  assert.deepEqual(
    toggleWorkspacePermissions(["module:database", "module:settings"], ["module:database", "module:settings"], ["module:database", "module:settings"]),
    ["module:database", "module:settings"],
  );
});
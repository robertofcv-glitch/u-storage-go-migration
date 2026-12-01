import test from "node:test";
import assert from "node:assert/strict";
import { connectorConfig } from "./claudeConnector/config";
import { dailyInput, pageInput, permittedCategories, TOOL_DESCRIPTIONS } from "@shared/claudeConnector";
import { SALES_SECTIONS, SECTION_SPLITS } from "@shared/sectionPermissions";
import { classifyTable } from "../scripts/fresh-launch-policy.mjs";
import { postSignInPath } from "../client/src/lib/authRedirect";
import { getAdminSidebarLinks } from "../client/src/lib/adminSidebar";
import { groupLinksByWorkspace } from "../client/src/lib/workspaceCatalog";
import { canAccessAdminPage } from "@shared/adminPageAccess";
import { allowedAdminDestination } from "../client/src/lib/adminDestination";

test("connector is opt-in, production-only and rejects untrusted origin shapes", () => {
  const saved = { NODE_ENV: process.env.NODE_ENV, APP_URL: process.env.APP_URL, CLAUDE_CONNECTOR_ENABLED: process.env.CLAUDE_CONNECTOR_ENABLED };
  try {
    process.env.NODE_ENV = "production"; process.env.CLAUDE_CONNECTOR_ENABLED = "true";
    for (const origin of ["invalid", "http://example.test", "https://example.test/path", "https://example.test?x=y",
      "https://user:password@example.test", "https://preview.replit.dev", "https://example.test#x"]) {
      process.env.APP_URL = origin; assert.equal(connectorConfig().enabled, false, origin);
    }
    process.env.APP_URL = "https://application.example.test";
    assert.equal(connectorConfig().enabled, true);
    process.env.NODE_ENV = "development";
    assert.equal(connectorConfig().enabled, false);
    process.env.NODE_ENV = "production"; delete process.env.CLAUDE_CONNECTOR_ENABLED;
    assert.equal(connectorConfig().enabled, false);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
test("consent categories honor section splits and never advertise an action", () => {
  assert.deepEqual(permittedCategories([]), []);
  assert.deepEqual(permittedCategories(["module:quotes", SECTION_SPLITS[0].marker, SALES_SECTIONS.overview]), ["services"],
    "existing shared service-read policy remains independent of the Quotes section");
  assert.deepEqual(permittedCategories(["module:quotes", SECTION_SPLITS[0].marker, SALES_SECTIONS.quotes]), ["leads","quotes","activity","services"]);
  assert.deepEqual(permittedCategories(["module:users"]), ["customers"]);
  assert.equal(permittedCategories(["*"]).length, 5);
  assert.equal(Object.keys(TOOL_DESCRIPTIONS).length, 4);
  assert.equal(pageInput.safeParse({ kind: "quote", limit: 26 }).success, false);
  assert.equal(pageInput.safeParse({ kind: "quote", sql: "select anything" }).success, false);
  assert.equal(pageInput.safeParse({ kind: "quote", search: "a".repeat(81) }).success, false);
  assert.equal(dailyInput.safeParse({ cityId: "city", date: "2026-02-31", question: "follow_up" }).success, false);
});
test("personal connections are discoverable without settings permission and preserve sign-in return", () => {
  const permissions = ["module:quotes"], page = "/admin/dashboard/claude-connections";
  const groups = groupLinksByWorkspace(getAdminSidebarLinks("es"), "admin", "es");
  assert.ok(groups.some(g => g.links.some(l => l.href === page)));
  assert.equal(canAccessAdminPage(page, permissions), true);
  assert.equal(postSignInPath({ platformRoles: ["commercial"], effectivePermissions: permissions }, `${page}?request=synthetic`),
    `${page}?request=synthetic`);
  assert.equal(allowedAdminDestination([]), null, "personal grant controls must not change normal default landing policy");
});
test("fresh-launch exports never copy grants or credentials into another environment", () => {
  for (const table of ["clients", "grants", "requests", "credentials", "access_events"])
    assert.equal(classifyTable("public", `claude_connector_${table}`), "exclude");
});

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { chromium } from "playwright";
import { eq, sql } from "drizzle-orm";
import { db } from "./db";
import { adminPermissions, platformRoles, platformRoleModules, userRoles, users } from "@shared/schema";
import { SALES_SECTIONS } from "@shared/sectionPermissions";
import { DEFAULT_ADMIN_WORKSPACE_LAYOUT } from "@shared/adminWorkspaces";
import { platformRoleManagementRouter } from "./platformRoleManagement";
import { isRetiredPlatformRole } from "./platformRoleRetirement";

test("rendered editor manages builtin/custom roles, partial grants, stale saves and confirmed retirement through real APIs", { timeout: 180_000 }, async () => {
  const registry = (await readFile("migrations/0076_current_platform_role_authority.sql", "utf8"))
    .match(/CREATE OR REPLACE FUNCTION platform_known_permission_keys\(\)[\s\S]*?\$\$[\s\S]*?\$\$;/)![0];
  await db.execute(sql.raw(registry));
  await db.insert(users).values([{ id: "role-browser-root" }, { id: "role-browser-reader" }]);
  await db.insert(userRoles).values([{ userId: "role-browser-root", role: "admin" }, { userId: "role-browser-root", role: "super_admin" }]);
  await db.insert(adminPermissions).values({ userId: "role-browser-root", isSuperAdmin: true });
  const directory = await mkdtemp(path.join(tmpdir(), "role-browser-"));
  const app = express(), server = createServer(app);
  app.use(express.json());
  app.use((req: any, _res, next) => { req.clerkLocalUserId = "role-browser-root"; req.session = { activePlatformRole: "super_admin" }; next(); });
  app.use("/api/admin/platform-roles", platformRoleManagementRouter());
  app.get("/api/admin/workspace-layout", (_req, res) => res.json({ layout: DEFAULT_ADMIN_WORKSPACE_LAYOUT }));
  app.get("/api/impersonate/current", (_req, res) => res.json({ user: { id: "role-browser-root", effectivePermissions: ["*"] } }));
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    plugins: [{ name: "role-browser-layout", enforce: "pre", load(id) {
      if (id.endsWith("/components/layout/DashboardLayout.tsx")) return "export function DashboardLayout({children}) { return children; }";
    } }],
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get(/^\/admin\/dashboard\/roles(?:\/.*)?$/, async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/platformRoleBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const roleDefinition = async (slug: string) => (await db.select().from(platformRoles).where(eq(platformRoles.slug, slug)))[0];
  const roleApi = async (id: string) => (await (await context.request.get(`${origin}/api/admin/platform-roles`)).json()).roles.find((r: any) => r.id === id);
  try {
    await page.goto(`${origin}/admin/dashboard/roles/new`);
    await page.getByLabel("Name", { exact: true }).fill("Operaciones");
    await page.getByLabel("Slug", { exact: true }).fill("browser_operations");
    const overview = page.getByRole("checkbox", { name: "Overview: No access", exact: true });
    await overview.click();
    // Open the section containing the workspace checkbox, not a different workspace.
    await page.getByRole("button", { name: "Adjust sections" }).first().click();
    await page.getByRole("checkbox", { name: "Analytics", exact: true }).click();
    assert.equal(await page.getByRole("checkbox", { name: "Overview: Partial access", exact: true }).getAttribute("data-state"), "indeterminate");
    await page.getByRole("button", { name: "Save role", exact: true }).click();
    await page.getByText("Role saved", { exact: true }).waitFor();
    const custom = await roleDefinition("browser_operations");
    assert.ok(custom);
    let stored = await roleApi(custom.id);
    assert.ok(stored.modules.includes("module:dashboard"));
    assert.equal(stored.modules.includes("module:analytics"), false);
    await page.reload();
    await page.getByRole("checkbox", { name: "Overview: Partial access", exact: true }).waitFor();
    await page.getByLabel("Active role", { exact: true }).click();
    await page.getByRole("button", { name: "Save role", exact: true }).click();
    await page.getByText("Role saved", { exact: true }).waitFor();
    assert.equal((await roleApi(custom.id)).isActive, false);
    // A second editor holds an old revision and cannot restore a later revocation.
    const stale = await context.newPage();
    await stale.goto(`${origin}/admin/dashboard/roles/${custom.id}`);
    await stale.getByLabel("Name", { exact: true }).fill("Stale edited name");
    stored = await roleApi(custom.id);
    const result = await context.request.patch(`${origin}/api/admin/platform-roles/${custom.id}`, { data: { revision: stored.revision, modules: [] } });
    assert.equal(result.status(), 200);
    await stale.getByRole("button", { name: "Save role", exact: true }).click();
    await stale.getByText("Could not save", { exact: true }).waitFor();
    assert.deepEqual((await roleApi(custom.id)).modules, []);
    stale.on("dialog", d => d.accept());
    await stale.getByRole("button", { name: "Reload role", exact: true }).click();
    await stale.waitForFunction(() => (document.querySelector("#role-name") as HTMLInputElement)?.value === "Operaciones");
    await stale.close();
    // Builtin names are editable, identities remain stable, and System isn't a delete prohibition.
    const builtin = await roleDefinition("operations");
    for (const [locale, label] of [["es", "Operaciones"], ["en", "Operations"], ["es-MX", "Operaciones"]]) {
      await page.goto(`${origin}/admin/dashboard/roles/${builtin.id}?locale=${locale}`);
      await page.getByRole("heading", { name: label, exact: true }).waitFor();
      assert.equal(await page.locator("#role-name").inputValue(), builtin.name);
      assert.ok(await page.locator("#role-name-help").isVisible());
      assert.equal(await page.getByRole("button", { name: locale.startsWith("es") ? "Guardar rol" : "Save role", exact: true }).isDisabled(), true);
      // Locale changes must never alter the stored default name.
      assert.equal((await roleApi(builtin.id)).name, builtin.name);
    }
    await page.goto(`${origin}/admin/dashboard/roles/${builtin.id}`);
    await page.getByLabel("Name", { exact: true }).fill("Regional dispatch");
    await page.getByRole("button", { name: "Save role", exact: true }).click();
    await page.getByText("Role saved", { exact: true }).waitFor();
    assert.equal((await roleApi(builtin.id)).name, "Regional dispatch");
    for (const locale of ["es", "en"]) {
      await page.goto(`${origin}/admin/dashboard/roles/${builtin.id}?locale=${locale}`);
      await page.getByRole("heading", { name: "Regional dispatch", exact: true }).waitFor();
      assert.equal(await page.locator("#role-name").inputValue(), "Regional dispatch");
    }
    await page.goto(`${origin}/admin/dashboard/roles/${builtin.id}`);
    await page.getByRole("button", { name: "Delete role", exact: true }).waitFor();
    // Duplicate preview is target-specific and never applied merely by opening.
    await page.goto(`${origin}/admin/dashboard/roles/${custom.id}`);
    await page.getByRole("button", { name: "Review Operations duplicate" }).click();
    await page.getByText("Affected policies, accounts, invitations and sessions", { exact: true }).waitFor();
    assert.equal(await isRetiredPlatformRole(db, custom.id), false);
    await db.insert(userRoles).values({ userId: "role-browser-reader", role: custom.slug });
    await page.getByRole("button", { name: "Delete role", exact: true }).click();
    await page.getByLabel("Confirm role identity", { exact: true }).fill(custom.slug);
    assert.equal(await page.getByRole("button", { name: "Retire permanently", exact: true }).isDisabled(), true);
    await page.getByRole("checkbox", { name: /Revoke assignments and open invitations/ }).click();
    await page.getByRole("button", { name: "Retire permanently", exact: true }).click();
    await page.waitForURL(`${origin}/admin/dashboard/roles`);
    assert.equal(await isRetiredPlatformRole(db, custom.id), true);
    const superRole = await roleDefinition("super_admin");
    await page.goto(`${origin}/admin/dashboard/roles/${superRole.id}`);
    await page.getByText("Protected full access", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Active role", { exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: "Delete role", exact: true }).count(), 0);
    await page.getByLabel("Name", { exact: true }).fill("Recovery access");
    assert.equal(await page.getByRole("button", { name: "Save role", exact: true }).isEnabled(), true);
    // Copy only persisted Commercial Sales grants, then independently revoke a page.
    const commercial = await roleDefinition("commercial");
    await db.insert(platformRoleModules).values(["capability:quotes:assisted", "action:quotes:manage",
      "capability:quotes:finance", "capability:services:operations_execute"].map(moduleKey => ({ roleId: commercial.id, moduleKey })))
      .onConflictDoNothing();
    const duties = ["module:whatsapp", "capability:services:cx_close"];
    const [cx] = await db.insert(platformRoles).values({ slug: "browser_customer_experience", name: "Customer Experience" }).returning();
    await db.insert(platformRoleModules).values(duties.map(moduleKey => ({ roleId: cx.id, moduleKey })));
    await page.goto(`${origin}/admin/dashboard/roles/${cx.id}`);
    await page.getByRole("button", { name: "Copy Sales access", exact: true }).click();
    assert.deepEqual((await roleApi(cx.id)).modules, [...duties].sort(), "copy changes only the draft, not stored authority");
    const sales = page.getByRole("checkbox", { name: /^Sales: (Full|Partial) access$/ })
      .locator("xpath=ancestor::div[@data-state][1]");
    await sales.getByRole("button", { name: "Adjust sections", exact: true }).click();
    await sales.getByText("Full access · 4/4 sections", { exact: true }).waitFor();
    for (const label of ["Commercial overview", "Assisted sales", "Quotes", "Quote stages"])
      assert.equal(await sales.getByRole("checkbox", { name: label, exact: true }).isChecked(), true);
    assert.equal(await page.getByRole("checkbox", { name: "Quotes · Capture own requests", exact: true }).isChecked(), true);
    assert.equal(await page.getByRole("checkbox", { name: "Quotes · Continue any lead and manage quotes", exact: true }).isChecked(), true);
    assert.equal(await page.getByRole("checkbox", { name: "Quotes · Verify payments", exact: true }).isChecked(), false);
    assert.equal(await page.getByRole("checkbox", { name: "Services · Operations execution", exact: true }).isChecked(), false);
    assert.equal(await page.getByRole("checkbox", { name: "Services · CX closure", exact: true }).isChecked(), true);
    assert.equal(await page.getByText(/^action:/).count(), 0, "action labels are human-readable");
    await sales.getByRole("checkbox", { name: "Quote stages", exact: true }).click();
    await sales.getByText("Partial access · 3/4 sections", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Save role", exact: true }).click();
    await page.getByText("Role saved", { exact: true }).waitFor();
    assert.equal((await roleApi(cx.id)).modules.includes(SALES_SECTIONS.stages), false);
    await page.reload();
    const reloadedSales = page.getByRole("checkbox", { name: "Sales: Partial access", exact: true })
      .locator("xpath=ancestor::div[@data-state][1]");
    await reloadedSales.getByRole("button", { name: "Adjust sections", exact: true }).click();
    assert.equal(await reloadedSales.getByRole("checkbox", { name: "Quote stages", exact: true }).isChecked(), false);
    await page.screenshot({ path: "/tmp/sales-role-editor.png", fullPage: true });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

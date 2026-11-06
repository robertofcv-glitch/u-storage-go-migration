import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { ADMIN_MODULE_PERMISSIONS } from "@shared/platformAdmin";
import { DEFAULT_ADMIN_WORKSPACE_LAYOUT } from "@shared/adminWorkspaces";
import { navigateSalesSection } from "./testSupport/salesNavigation";

test("real assisted guards, navigation, reload, saved draft, identity revocation and editor round trip", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "assisted-access-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.use(async (req, res, next) => {
    if (!req.path.startsWith("/admin/dashboard")) return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/assistedAccessBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({
    executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"],
  });
  const context = await browser.newContext();
  const salesPermissions = ["module:quotes", "capability:quotes:assisted"];
  let permissions = [...salesPermissions], activeRole = "ventas", resumes = 0, identityReads = 0;
  let saved: any;
  let storedRole = { id: "sales-role", slug: "ventas", name: "Ventas", description: "", isSystem: true, isActive: true, modules: [...salesPermissions], assignedUsers: 1 };
  await context.route("**/*", async route => {
    const url = new URL(route.request().url()), p = url.pathname;
    if (url.origin !== origin) return route.abort();
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic-sales" } });
    if (!p.startsWith("/api/")) return route.continue();
    let data: unknown = {};
    if (p === "/api/impersonate/current") {
      identityReads++;
      data = { user: { id: "synthetic-sales", email: "sales@example.test", fullName: "Synthetic sales",
        roles: [{ role: "admin" }], platformRoles: ["ventas", "commercial", "accounting", "super_admin"], activePlatformRole: activeRole,
        availablePlatformRoles: [{ slug: "ventas", name: "Sales fixture" }, { slug: "commercial", name: "Commercial fixture" }, { slug: "accounting", name: "Quote only fixture" }],
        effectivePermissions: permissions }, isImpersonated: false };
    } else if (p === "/api/admin/active-platform-role") {
      activeRole = route.request().postDataJSON().role;
      permissions = ["ventas", "commercial"].includes(activeRole) ? [...salesPermissions] : ["module:payments"];
      data = { effectivePermissions: permissions };
    } else if (p === "/api/admin/platform-roles") {
      data = { roles: [storedRole], availableModules: Object.values(ADMIN_MODULE_PERMISSIONS).filter(key => key !== "module:role_management") };
    } else if (p === "/api/admin/platform-roles/sales-role") {
      saved = route.request().postDataJSON();
      storedRole = { ...storedRole, ...saved };
      data = storedRole;
    } else if (p === "/api/admin/workspace-layout") data = { layout: DEFAULT_ADMIN_WORKSPACE_LAYOUT };
    else if (p === "/api/admin/assisted-quotes/drafts/saved/resume") {
      resumes++;
      data = { quote: { id: "saved", customerName: "Synthetic saved draft" } };
    } else if (p === "/api/admin/assisted-quotes/drafts") data = { drafts: [] };
    else if (p === "/api/admin/quotes") data = { quotes: [] };
    else if (p === "/api/admin/quotes/my-sales-results") return route.fulfill({ status: 503, json: { message: "Synthetic results unavailable" } });
     else if (p === "/api/admin/quotes/sales-attribution") data = { mine: [], unknown: [], scope: "all_available_history" };
    else if (p === "/api/admin/quotes/eligible-owners") data = { teamMembers: [] };
    else if (p === "/api/admin/assisted-quotes/metrics") data = {};
    else if (p === "/api/partner/companies" || p === "/api/client/companies") data = { companies: [], activeCompanyId: null };
    else if (p === "/api/features") data = { migrationBlocked: true, features: {} };
    return route.fulfill({ json: data });
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await page.goto(`${origin}/admin/dashboard/quotes`);
     await navigateSalesSection(page, "assisted-sales");
    await page.getByRole("button", { name: "New assisted sale" }).click();
    await page.getByRole("heading", { name: "Create assisted quote" }).waitFor();
    await page.reload();
    await page.getByRole("heading", { name: "Create assisted quote" }).waitFor();
    await page.goto(`${origin}/admin/dashboard/quotes/assisted`);
    await page.getByRole("heading", { name: "Create assisted quote" }).waitFor();
    await page.goto(`${origin}/admin/dashboard/quotes/assisted/saved`);
    await page.getByRole("heading", { name: "Synthetic saved draft" }).waitFor();
    await page.reload();
    await page.getByRole("heading", { name: "Synthetic saved draft" }).waitFor();
    assert.equal(resumes, 2);

    // Refreshing the authoritative identity removes the mounted assisted page.
    permissions = ["module:payments"];
    await page.evaluate(() => (window as any).refreshFixtureIdentity());
    await page.getByRole("alert").filter({ hasText: /Access (?:denied|changed)/ }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Synthetic saved draft" }).count(), 0);
    await page.reload();
    await page.getByRole("alert").filter({ hasText: /Access (?:denied|changed)/ }).waitFor();
    assert.equal(resumes, 2, "denied saved URL must not call resume");

    // Exercise the actual active-role switch UI and its identity invalidation.
    permissions = [...salesPermissions];
    await page.goto(`${origin}/admin/dashboard/quotes`);
    await page.getByRole("button", { name: "Synthetic sales" }).click();
    await page.getByRole("menuitem", { name: "Quote only fixture" }).click();
    await page.waitForFunction(() => !document.body.textContent?.includes("New assisted sale"));
    assert.equal(activeRole, "accounting");
    await page.goto(`${origin}/admin/dashboard/quotes/assisted`);
    await page.getByRole("alert").filter({ hasText: /Access (?:denied|changed)/ }).waitFor();

    activeRole = "commercial"; permissions = [...salesPermissions];
    await page.goto(`${origin}/admin/dashboard/quotes/assisted`);
    await page.getByRole("heading", { name: "Create assisted quote" }).waitFor();
    await page.reload();
    await page.getByRole("heading", { name: "Create assisted quote" }).waitFor();

    activeRole = "super_admin"; permissions = ["*"];
    await page.goto(`${origin}/admin/dashboard/roles/sales-role`);
    await page.getByLabel("Name", { exact: true }).fill("Ventas renamed");
    const readsBeforeSave = identityReads;
    await page.getByRole("button", { name: "Save role", exact: true }).click();
    await page.waitForFunction(() => !document.body.textContent?.includes("Unsaved changes"));
    assert.deepEqual(saved.modules.sort(), [...salesPermissions].sort());
    assert.ok(identityReads > readsBeforeSave, "role save refreshes current identity");
    await page.reload();
    await page.waitForFunction(() => (document.querySelector("#role-name") as HTMLInputElement)?.value === "Ventas renamed");
    assert.equal(await page.getByLabel("Name", { exact: true }).inputValue(), "Ventas renamed");
    storedRole = { ...storedRole, slug: "commercial", name: "Commercial" };
    await page.reload();
    await page.waitForFunction(() => (document.querySelector("#role-name") as HTMLInputElement)?.value === "Commercial");
    await page.getByLabel("Name", { exact: true }).fill("Commercial renamed");
    await page.getByRole("button", { name: "Save role", exact: true }).click();
    await page.waitForFunction(() => !document.body.textContent?.includes("Unsaved changes"));
    assert.deepEqual(saved.modules.sort(), [...salesPermissions].sort());
    assert.deepEqual(errors, []);
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

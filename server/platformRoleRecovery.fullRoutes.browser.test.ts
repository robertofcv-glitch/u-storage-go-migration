import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { clerkClient } from "@clerk/express";
import { and, eq } from "drizzle-orm";
import { db, pool, closeAccountDatabase, closeQuoteDatabase } from "./db";
import { adminPermissions, freshLaunchState, platformRoles, platformRoleModules, userRoles, users } from "@shared/schema";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { selectPlatformOption } from "./testSupport/platformSelect";

test("full application and real preference cookies recover after actual duplicate retirement", { timeout: 240_000 }, async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_full_route_role_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" });
  const emails: Record<string, string> = { root: INITIAL_ADMIN_EMAIL, operations: "synthetic-operations@u-storagelogistics.com" };
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, firstName: "Synthetic", lastName: "Operations", primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: emails[subject], verification: { status: "verified" } }],
  }));
  const app = express(), server = createServer(app);
  app.use(express.json());
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }),
      { [Symbol.for("@clerk/express.auth")]: true });
    next();
  });
  app.get("/__fixture/provider-session", (_req, res) => res.json({ isLoaded: true, isSignedIn: true, sessionId: "operations" }));
  app.get("/", (_req, res) => res.type("html").send("<h1>Signed-out fixture home</h1>"));
  await registerRoutes(server, app);
  const directory = await mkdtemp(path.join(tmpdir(), "operations-full-app-"));
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "cache"),
    define: { "import.meta.env.VITE_CLERK_PUBLISHABLE_KEY": JSON.stringify("pk_test_c3ludGhldGljLmNsZXJrLmFjY291bnRzLmRldiQ") },
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    plugins: [{ name: "no-external-nonaccess-widgets", enforce: "pre", load(id) {
      if (["AnalyticsScripts", "PixelScripts", "VisitTracker", "PrivacyNotice"].some(name => id.endsWith(`/components/${name}.tsx`))) {
        return `export function ${path.basename(id, ".tsx")}(){return null}`;
      }
      if (id.endsWith("/hooks/usePageTracking.ts")) return "export function usePageTracking(){}";
    } }],
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get(/^\/admin(?:\/.*)?$/, async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/operationsFullAppBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const cookies: Record<string, string> = {};
  const request = async (actor: string, endpoint: string, method = "GET", body?: unknown) => {
    const response = await fetch(origin + endpoint, { method,
      headers: { "Content-Type": "application/json", Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const preference = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (preference) cookies[actor] = preference.split(";")[0];
    return response;
  };
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext(), page = await context.newPage();
  const errors: string[] = [], failedAdminReads: string[] = [];
  page.on("pageerror", error => errors.push(error.stack || error.message));
  page.on("response", response => {
    if (response.url().includes("/api/admin/") && response.status() >= 400) failedAdminReads.push(new URL(response.url()).pathname);
  });
  try {
    const root = await request("root", "/api/impersonate/current");
    assert.equal(root.status, 200);
    const initial = await request("operations", "/api/impersonate/current");
    assert.equal(initial.status, 200);
    const id = (await initial.json()).user.id;
    await db.update(users).set({ userType: "admin" }).where(eq(users.id, id));
    await db.insert(userRoles).values([{ userId: id, role: "admin" }, { userId: id, role: "operations" }, { userId: id, role: "operaciones" }]);
    await db.insert(adminPermissions).values({ userId: id, isSuperAdmin: false, canManageUsers: false, canManageQuotes: false });
    const [operations] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "operations"));
    const modules = ["activity", "ai_agent", "analytics", "communications", "companies", "dashboard",
      "inventory", "quotes", "ratings", "users", "ustorage", "whatsapp"].map(key => `module:${key}`);
    await db.delete(platformRoleModules).where(eq(platformRoleModules.roleId, operations.id));
    await db.insert(platformRoleModules).values(modules.map(moduleKey => ({ roleId: operations.id, moduleKey })));
    const [duplicate] = await db.insert(platformRoles).values({ slug: "operaciones", name: "Operaciones" }).returning();
    await db.insert(platformRoleModules).values({ roleId: duplicate.id, moduleKey: "module:dashboard" });
    assert.equal((await request("operations", "/api/admin/active-platform-role", "POST", { role: duplicate.slug })).status, 200);
    const impactResponse = await request("root", `/api/admin/platform-roles/${duplicate.id}/impact`);
    assert.equal(impactResponse.status, 200);
    const impact = await impactResponse.json();
    assert.ok(impact.assignments.some((assignment: any) => assignment.isActive));
    assert.ok(impact.selections.length, "the real preference cookie references the deleted selection");
    const retirement = await request("root", `/api/admin/platform-roles/${duplicate.id}`, "DELETE",
      { digest: impact.digest, confirmSlug: duplicate.slug, resolveReferences: true });
    assert.equal(retirement.status, 200, await retirement.clone().text());
    const stale = (await (await request("operations", "/api/impersonate/current")).json()).user;
    assert.equal(stale.activePlatformRole, null);
    assert.deepEqual(stale.effectivePermissions, []);
    assert.deepEqual(stale.platformRoles, ["operations"]);
    assert.deepEqual(stale.availablePlatformRoles.map((role: any) => role.slug), ["operations"]);
    const cookie = cookies.operations;
    await context.addCookies([
      { name: "fixture_provider", value: "operations", url: origin },
      { name: cookie.slice(0, cookie.indexOf("=")), value: cookie.slice(cookie.indexOf("=") + 1), url: origin },
    ]);
    // The actual App includes its identity/cache boundary, persistent shell,
    // ProtectedRoute, AdminRoleRecovery and the actual Overview page.
    await page.goto(`${origin}/admin/dashboard`);
    if (errors.length) throw new Error(errors.join("\n"));
    await page.getByRole("heading", { name: "Selecciona un rol autorizado" }).waitFor();
    assert.equal(await page.locator("aside").count(), 0);
    await selectPlatformOption(page.getByRole("combobox"), "operations");
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.locator("aside").waitFor();
    await page.waitForFunction(() => !document.body.textContent?.includes("Selecciona un rol autorizado"));
    await page.getByRole("heading", { name: "Portal de Administración", exact: true }).waitFor();
    const selected = (await (await context.request.get(`${origin}/api/impersonate/current`)).json()).user;
    assert.equal(selected.activePlatformRole, "operations");
    assert.deepEqual([...selected.effectivePermissions].sort(), [...modules].sort());
    for (const endpoint of ["/api/admin/quotes", "/api/admin/activity-logs?limit=10", "/api/admin/roles/client/users", "/api/admin/roles/mover/users"]) {
      const response = await context.request.get(origin + endpoint);
      assert.equal(response.status(), 200, endpoint);
    }
    assert.deepEqual(failedAdminReads, [], "the actual dashboard dependencies must all accept the stored policy");
    await page.goto(`${origin}/admin/dashboard/quotes`);
    await page.locator("aside").waitFor();
    assert.equal(await page.getByRole("alert").filter({ hasText: "Access changed" }).count(), 0);
    await page.goto(`${origin}/admin/dashboard/payments`);
    await page.waitForURL(`${origin}/admin/dashboard`);
    await page.locator("aside").waitFor();
    assert.equal((await context.request.get(`${origin}/api/admin/platform-roles`)).status(), 403);
    assert.equal((await context.request.post(`${origin}/api/admin/active-platform-role`, { data: { role: "super_admin" } })).status(), 403);

    const setPolicy = async (permissions: string[]) => {
      await db.delete(platformRoleModules).where(eq(platformRoleModules.roleId, operations.id));
      if (permissions.length) await db.insert(platformRoleModules).values(permissions.map(moduleKey => ({ roleId: operations.id, moduleKey })));
    };
    // Actual App, persistent layout, navigation definitions and guarded pages;
    // policies remain selected-role-only even with another assigned role.
    const [otherRole] = await db.insert(platformRoles).values({ slug: "other_redirect_role", name: "Other assigned role" }).returning();
    await db.insert(platformRoleModules).values({ roleId: otherRole.id, moduleKey: "module:dashboard" });
    await db.insert(userRoles).values({ userId: id, role: otherRole.slug });
    for (const [permissions, destination] of [
      [["module:quotes"], "/admin/dashboard/quotes"],
      [["module:quotes", "policy:split:quotes:v1", "section:sales:stages"], "/admin/dashboard/quote-stages"],
      [["capability:services:operations_prepare"], "/admin/dashboard/services"],
      [["module:pricing"], "/admin/dashboard/pricing"],
    ] as [string[], string][]) {
      await setPolicy(permissions);
      for (const entry of ["/admin/dashboard", "/admin/dashboard/roles/forbidden"]) {
        await page.goto(origin + entry);
        await page.waitForURL(origin + destination);
        await page.locator("aside").waitFor();
        await page.waitForFunction(destination => Array.from(document.querySelectorAll("aside a[href]"))
          .some(link => new URL((link as HTMLAnchorElement).href).pathname === destination), destination);
        assert.equal(await page.getByRole("heading", { name: "Selecciona un rol autorizado" }).count(), 0);
        const verified = (await (await context.request.get(`${origin}/api/impersonate/current`)).json()).user;
        assert.equal(verified.activePlatformRole, "operations", "redirect does not select the other assignment");
        assert.deepEqual([...verified.effectivePermissions].sort(), [...permissions].sort());
      }
    }
    // Live identity refresh retires the current page, not just direct links.
    await setPolicy(["module:quotes"]);
    await page.goto(origin + "/admin/dashboard/quotes");
    await page.locator("aside").waitFor();
    await setPolicy(["module:pricing"]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForURL(origin + "/admin/dashboard/pricing", { timeout: 20_000 });
    await page.locator("aside").waitFor();
    assert.equal((await context.request.get(origin + "/api/admin/quotes")).status(), 403);

    // The impersonated target's wildcard cannot supply operator permissions.
    await page.route("**/api/impersonate/current", async route => {
      const response = await route.fetch();
      const identity = await response.json();
      await route.fulfill({ json: { user: { ...identity.user, id: "synthetic-target", effectivePermissions: ["*"] },
        isImpersonated: true, operatorAccess: identity.user } });
    });
    await page.goto(origin + "/admin/dashboard/roles");
    await page.waitForURL(origin + "/admin/dashboard/pricing");
    await page.locator("aside").waitFor();
    await page.unroute("**/api/impersonate/current");

    // A known selected role with no usable pages is distinct from stale role
    // recovery. Retry reads identity; it never changes assignments.
    // Keep this manual-retry assertion independent of policy-stream recovery,
    // which is covered above and by currentRoleAuthority.browser.test.ts.
    await page.route("**/api/platform-policy/stream", route => route.fulfill({
      contentType: "text/event-stream", body: ": manual retry fixture\n\n",
    }));
    await setPolicy(["module:role_management"]);
    await page.goto(origin + "/admin/dashboard");
    await page.getByRole("heading", { name: "No hay secciones disponibles." }).waitFor();
    assert.equal(await page.locator("aside").count(), 0);
    assert.equal(await page.getByRole("combobox").count(), 0);
    assert.equal(new URL(page.url()).pathname, "/admin/dashboard");
    await setPolicy(["module:quotes"]);
    // Trigger immediately: the real policy stream may independently restore
    // access while Playwright waits for the card's entrance animation.
    await page.getByRole("button", { name: "Comprobar acceso", exact: true }).click({ force: true });
    await page.waitForURL(origin + "/admin/dashboard/quotes");
    await page.locator("aside").waitFor();
    await page.unroute("**/api/platform-policy/stream");
    // The forbidden entry is replaced, not left as a Back-button trap.
    await page.goto(origin + "/admin/dashboard/quotes");
    await page.evaluate(() => { history.pushState(null, "", "/admin/dashboard/roles"); dispatchEvent(new PopStateEvent("popstate")); });
    await page.waitForURL(origin + "/admin/dashboard/quotes");
    await page.goBack();
    await page.waitForURL(origin + "/admin/dashboard/quotes");

    await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, id), eq(userRoles.role, otherRole.slug)));
    await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, id), eq(userRoles.role, "operations")));
    assert.equal((await context.request.get(`${origin}/api/admin/quotes`)).status(), 403);
    assert.equal((await context.request.post(`${origin}/api/admin/active-platform-role`, { data: { role: "operations" } })).status(), 403);
    await page.goto(`${origin}/admin/dashboard`);
    await page.getByRole("heading", { name: "No hay secciones disponibles." }).waitFor();
    assert.equal(await page.getByRole("combobox").count(), 0);
    let signOuts = 0;
    await page.route("**/__fixture/sign-out", route => { signOuts++; return route.fulfill({ json: {} }); });
    await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
    await page.waitForURL(origin + "/", { waitUntil: "commit" });
    assert.equal(signOuts, 1);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Synthetic full-route browser failure", { errors, page: (await page.locator("body").innerText()).slice(0, 2000) });
    throw error;
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
    mock.restoreAll();
    await closeQuoteDatabase();
    await closeAccountDatabase();
    await pool.end();
  }
});

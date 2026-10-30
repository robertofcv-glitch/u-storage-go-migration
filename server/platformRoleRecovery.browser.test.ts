import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { chromium } from "playwright";
import { eq, and } from "drizzle-orm";
import { db } from "./db";
import { activityLogs, platformRoles, platformRoleModules, userRoles, users } from "@shared/schema";
import { activateCallerPlatformRole, getPlatformAdminAccess, requireAdmin, requireAdminPermission, requirePlatformPermission } from "./authMiddleware";
import { platformOptions, selectPlatformOption } from "./testSupport/platformSelect";

test("observed stored Operations policy: stale selection recovers explicitly without new authority", { timeout: 180_000 }, async () => {
  const id = "synthetic-operations-reader";
  await db.insert(users).values({ id, isActive: true });
  await db.insert(userRoles).values([
    { userId: id, role: "admin" }, { userId: id, role: "client" },
    { userId: id, role: "operations" }, { userId: id, role: "operaciones", isActive: false },
  ]);
  const [operations] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "operations"));
  const [retired] = await db.insert(platformRoles).values({ slug: "operaciones", name: "Operaciones", isActive: false }).returning();
  await db.insert(activityLogs).values({ action: "platform_role.retired", entityId: retired.id });
  // Match the inspected stored policy, NOT newer service-capability defaults.
  const modules = ["activity", "ai_agent", "analytics", "communications", "companies", "dashboard",
    "inventory", "quotes", "ratings", "users", "ustorage", "whatsapp"].map(key => `module:${key}`);
  await db.delete(platformRoleModules).where(eq(platformRoleModules.roleId, operations.id));
  await db.insert(platformRoleModules).values(modules.map(moduleKey => ({ roleId: operations.id, moduleKey })));
  const directory = await mkdtemp(path.join(tmpdir(), "role-recovery-"));
  const app = express(), server = createServer(app);
  const preference = { activePlatformRole: "operaciones" };
  let identityFailure = false, impersonated = false, identityReads = 0, switches = 0, pageReads = 0;
  app.use(express.json());
  app.use((req: any, _res, next) => { req.clerkLocalUserId = id; req.session = preference; next(); });
  app.get("/api/impersonate/current", async (_req, res) => {
    identityReads++;
    if (identityFailure) return res.status(403).json({ code: "ACCOUNT_RESTRICTED" });
    const access = await getPlatformAdminAccess(id, preference.activePlatformRole);
    const user = { id, roles: [{ role: "admin", isActive: true }], ...access };
    res.json(impersonated
      ? { user: { ...user, id: "synthetic-target", effectivePermissions: ["*"] }, isImpersonated: true, operatorAccess: access }
      : { user, isImpersonated: false });
  });
  app.post("/api/admin/active-platform-role", requireAdmin, async (req, res) => {
    switches++;
    const result = await activateCallerPlatformRole(req, String(req.body.role));
    if (!result.ok) return res.status(result.status).json({ message: result.message });
    res.json(result.access);
  });
  for (const [name, permission] of [["overview", "module:dashboard"], ["quotes", "module:quotes"],
    ["payments", "module:payments"], ["prepare", "capability:services:operations_prepare"]]) {
    app.get(`/api/admin/${name}`, requireAdmin, requirePlatformPermission(permission), (_req, res) => { pageReads++; res.send("Policy verified"); });
  }
  app.post("/api/admin/quote-command", requireAdmin, requirePlatformPermission("module:quotes"),
    requireAdminPermission("canManageQuotes"), (_req, res) => res.sendStatus(204));
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "cache"),
    plugins: [{ name: "synthetic-role-provider", enforce: "pre", load(file) {
      if (file.endsWith("/contexts/PartnerCompanyContext.tsx")) return "export function usePartnerCompany() { return {loading:false,error:false}; }";
    }, resolveId(source) {
      if (source === "@clerk/react") return "\0role-provider";
    } }, { name: "role-provider-module", load(file) {
      if (file === "\0role-provider") return `export function useAuth(){return {isLoaded:true,isSignedIn:true,sessionId:"synthetic-role-session"};}
        export function useClerk(){return {signOut:async()=>{}};}`;
    } }],
    optimizeDeps: { exclude: ["@clerk/react"] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get(/^\/admin\/dashboard(?:\/.*)?$/, async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/platformRoleRecoveryBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext(), page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const assignment = (active: boolean) => db.update(userRoles).set({ isActive: active }).where(and(eq(userRoles.userId, id), eq(userRoles.role, "operations")));
  try {
    for (const [locale, label] of [["es", "Operaciones"], ["en", "Operations"]]) {
      preference.activePlatformRole = "operaciones";
      const reads = pageReads, changes = switches;
      await page.goto(`${origin}/admin/dashboard?locale=${locale}`);
      await page.getByRole("heading", { name: locale === "es" ? "Selecciona un rol autorizado" : "Select an assigned role" }).waitFor();
      assert.equal(pageReads, reads, "no administrative content/API mounts before selection");
      assert.equal(switches, changes, "no automatic activation");
      assert.equal((await context.request.get(`${origin}/api/admin/overview`)).status(), 403);
      const trigger = page.getByRole("combobox");
      const options = await platformOptions(trigger);
      assert.deepEqual(options.filter(option => option.value), [{ value: "operations", label }]);
      await selectPlatformOption(trigger, "operations");
      const before = identityReads;
      await page.getByRole("button", { name: locale === "es" ? "Continuar" : "Continue", exact: true }).click();
      await page.getByText("Policy verified", { exact: true }).waitFor();
      assert.ok(identityReads > before, "role change refreshes the authoritative identity");
      assert.equal(preference.activePlatformRole, "operations");
      for (const endpoint of ["overview", "quotes"]) assert.equal((await context.request.get(`${origin}/api/admin/${endpoint}`)).status(), 200);
      for (const endpoint of ["payments", "prepare"]) assert.equal((await context.request.get(`${origin}/api/admin/${endpoint}`)).status(), 403);
      assert.equal((await context.request.post(`${origin}/api/admin/quote-command`)).status(), 403, "module reads never supply legacy action authority");
    }
    await page.goto(`${origin}/admin/dashboard/payments`);
    await page.getByRole("alert").getByText("Access denied.", { exact: false }).waitFor();
    assert.equal(await page.getByText("Policy verified", { exact: true }).count(), 0);
    const [limited] = await db.insert(platformRoles).values({ slug: "limited_recovery", name: "Quote reader" }).returning();
    await db.insert(platformRoleModules).values({ roleId: limited.id, moduleKey: "module:quotes" });
    await db.insert(userRoles).values({ userId: id, role: limited.slug });
    assert.equal((await context.request.post(`${origin}/api/admin/active-platform-role`, { data: { role: limited.slug } })).status(), 200);
    await page.getByRole("button", { name: "Refresh identity" }).click();
    await page.goto(`${origin}/admin/dashboard`);
    await page.getByRole("alert").getByText("Access denied.", { exact: false }).waitFor();
    assert.equal((await context.request.get(`${origin}/api/admin/overview`)).status(), 403, "another assigned role's grants are not unioned");
    await page.goto(`${origin}/admin/dashboard/quotes`);
    await page.getByText("Policy verified", { exact: true }).waitFor();
    assert.equal((await context.request.post(`${origin}/api/admin/active-platform-role`, { data: { role: "operations" } })).status(), 200);
    await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, id), eq(userRoles.role, limited.slug)));
    await page.getByRole("button", { name: "Refresh identity" }).click();
    await assignment(false);
    assert.equal((await context.request.get(`${origin}/api/admin/quotes`)).status(), 403, "revocation is immediate server-side");
    await page.getByRole("button", { name: "Refresh identity" }).click();
    await page.getByRole("alert").getByText("Access denied.", { exact: false }).waitFor();
    assert.equal(await page.getByRole("combobox").count(), 0, "no role recovery without a remaining assignment");
    assert.equal((await context.request.post(`${origin}/api/admin/active-platform-role`, { data: { role: "operations" } })).status(), 403);
    await assignment(true);
    await db.update(platformRoles).set({ isActive: false }).where(eq(platformRoles.id, operations.id));
    await page.reload();
    await page.getByRole("alert").getByText("Access denied.", { exact: false }).waitFor();
    assert.equal((await context.request.post(`${origin}/api/admin/active-platform-role`, { data: { role: "operations" } })).status(), 403);
    await db.update(platformRoles).set({ isActive: true, name: "Regional dispatch" }).where(eq(platformRoles.id, operations.id));
    preference.activePlatformRole = "operaciones";
    impersonated = true;
    await page.goto(`${origin}/admin/dashboard?locale=es`);
    await page.getByRole("combobox").waitFor();
    assert.deepEqual((await platformOptions(page.getByRole("combobox"))).filter(option => option.value),
      [{ value: "operations", label: "Regional dispatch" }]);
    assert.equal(await page.getByText("Policy verified", { exact: true }).count(), 0, "impersonated wildcard never bypasses operator recovery");
    impersonated = false;
    preference.activePlatformRole = "operations";
    await db.delete(platformRoleModules).where(eq(platformRoleModules.roleId, operations.id));
    await page.goto(`${origin}/admin/dashboard`);
    await page.getByRole("alert").getByText("Access denied.", { exact: false }).waitFor();
    assert.equal(await page.getByRole("combobox").count(), 0, "a selected role without grants is not stale-selection recovery");
    assert.equal((await context.request.get(`${origin}/api/admin/overview`)).status(), 403);
    identityFailure = true;
    await page.reload();
    await page.locator(".usg-access-card").waitFor();
    assert.equal(await page.getByRole("combobox").count(), 0, "failed identity is not role recovery or cached authority");
    assert.equal(await page.getByText("Policy verified", { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

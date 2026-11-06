import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { db, pool } from "./db";
import { users, userRoles, platformRoles, platformRoleModules, adminPermissions } from "@shared/schema";
import { getPlatformAdminAccess, requireAdmin, requirePlatformPermission, activateCallerPlatformRole } from "./authMiddleware";
import { platformRoleManagementRouter } from "./platformRoleManagement";
import { platformPolicyStream } from "./platformPolicyStream";
import { quoteAuditContext } from "./quoteAuditContext";
import { DEFAULT_ADMIN_WORKSPACE_LAYOUT } from "@shared/adminWorkspaces";

test("two browser sessions receive grant/revocation and retire forms, queries and late mutation caches", { timeout: 180_000 }, async () => {
  await db.insert(users).values([{ id: "live_root" }, { id: "live_recipient" }]);
  const [role] = await db.insert(platformRoles).values({ slug: "live_custom", name: "Live custom policy" }).returning();
  await db.insert(userRoles).values([{ userId: "live_root", role: "super_admin" },
    { userId: "live_recipient", role: role.slug }]);
  await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:quotes" });
  await db.insert(adminPermissions).values([{ userId: "live_root", isSuperAdmin: false },
    { userId: "live_recipient", isSuperAdmin: true, canManageQuotes: false }]);
  const preferences: Record<string, any> = { root: { activePlatformRole: "super_admin" }, recipient: { activePlatformRole: role.slug } };
  const app = express(), server = createServer(app);
  let holdQuery = false, held: (() => void) | undefined, blocked = false;
  const streams = new Set<any>();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    const name = req.get("x-actor") === "root" ? "root" : "recipient";
    req.clerkLocalUserId = `live_${name}`; req.session = preferences[name];
    quoteAuditContext.run({ actorId: req.clerkLocalUserId, platformRole: req.session.activePlatformRole, platformRequirements: new Set() }, next);
  });
  app.get("/api/impersonate/current", async (req: any, res) => res.json({
    user: { id: req.clerkLocalUserId, roles: [], ...(await getPlatformAdminAccess(req.clerkLocalUserId, req.session.activePlatformRole)) },
    isImpersonated: false,
  }));
  app.get("/api/platform-policy/stream", (req: any, res) => {
    if (blocked && req.clerkLocalUserId === "live_recipient") return res.sendStatus(503);
    streams.add(res); res.once("close", () => streams.delete(res)); return platformPolicyStream(req, res);
  });
  app.use("/api/admin/platform-roles", platformRoleManagementRouter());
  app.get("/api/admin/workspace-layout", (_req, res) => res.json({ layout: DEFAULT_ADMIN_WORKSPACE_LAYOUT }));
  app.post("/api/admin/active-platform-role", async (req, res) => {
    const result = await activateCallerPlatformRole(req, req.body.role);
    res.status(result.ok ? 200 : result.status).json(result);
  });
  app.get("/protected", requireAdmin, requirePlatformPermission("module:quotes"), async (_req, res) => {
    if (holdQuery) { await new Promise<void>(resolve => { held = resolve; }); res.json("late query result"); }
    else res.json("current protected value");
  });
  app.post("/command", requireAdmin, requirePlatformPermission("module:quotes"), (_req, res) => res.sendStatus(204));
  const directory = await mkdtemp(path.join(tmpdir(), "current-role-live-"));
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"), optimizeDeps: { exclude: ["@clerk/react"] },
    plugins: [{ name: "synthetic-clerk-transport", enforce: "pre",
      resolveId(id) { if (id === "@clerk/react") return "\0synthetic-clerk"; },
      load(id) {
        if (id === "\0synthetic-clerk") return `export const useAuth=()=>({isLoaded:true,isSignedIn:true,sessionId:window.__authorityActor}); export const useClerk=()=>({signOut:async()=>{}});`;
        if (id.endsWith("/components/layout/DashboardLayout.tsx")) return "export function DashboardLayout({children}) { return children; }";
      } }],
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get(/^\/admin\/dashboard\/.*$/, async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/currentRoleAuthorityBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const administrator = await browser.newContext({ extraHTTPHeaders: { "x-actor": "root" } });
  const recipient = await browser.newContext({ extraHTTPHeaders: { "x-actor": "recipient" } });
  await administrator.addInitScript(() => { (window as any).__authorityActor = "root"; });
  await recipient.addInitScript(() => { (window as any).__authorityActor = "recipient"; });
  const editor = await administrator.newPage(), page = await recipient.newPage(), errors: string[] = [];
  for (const p of [editor, page]) p.on("pageerror", error => errors.push(error.message));
  const change = async (modules: string[], extra = {}) => {
    const catalog = await (await administrator.request.get(`${origin}/api/admin/platform-roles`)).json();
    const current = catalog.roles.find((item: any) => item.id === role.id);
    const started = Date.now();
    const response = await administrator.request.patch(`${origin}/api/admin/platform-roles/${role.id}`, {
      data: { revision: current.revision, modules, ...extra },
    });
    assert.equal(response.status(), 200, await response.text());
    return started;
  };
  try {
    await Promise.all([editor.goto(`${origin}/admin/dashboard/roles/${role.id}`), page.goto(`${origin}/admin/dashboard/quotes`)]);
    await editor.getByRole("button", { name: "Save role", exact: true }).waitFor();
    await page.getByRole("heading", { name: "Protected quotes" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Manage quote", exact: true }).isDisabled(), true);
    let started = await change(["module:quotes", "action:quotes:manage"]);
    await page.waitForFunction(() => !(Array.from(document.querySelectorAll("button")).find(el => el.textContent === "Manage quote") as HTMLButtonElement)?.disabled);
    assert.ok(Date.now() - started < 2000, "healthy connected browser grant must arrive within two seconds");
    console.log("Synthetic browser grant latency ms:", Date.now() - started);
    assert.equal((await recipient.request.post(`${origin}/command`)).status(), 204);
    await page.getByLabel("Unsaved quote").fill("Must not survive authorization retirement");
    await page.getByRole("button", { name: "Start late work", exact: true }).click();
    holdQuery = true;
    await page.getByRole("button", { name: "Start late query", exact: true }).click();
    while (!held) await new Promise(resolve => setTimeout(resolve, 10));
    started = await change([]);
    await page.getByRole("alert").waitFor();
    assert.ok(Date.now() - started < 2000, "healthy connected browser revocation must arrive within two seconds");
    console.log("Synthetic browser revocation latency ms:", Date.now() - started);
    assert.equal((await recipient.request.post(`${origin}/command`)).status(), 403);
    assert.equal(await page.getByLabel("Unsaved quote").count(), 0);
    held!(); holdQuery = false;
    await change(["module:quotes"]);
    await page.getByRole("heading", { name: "Protected quotes" }).waitFor();
    assert.equal(await page.getByLabel("Unsaved quote").inputValue(), "");
    await page.getByText("current protected value", { exact: true }).waitFor();
    await page.waitForTimeout(2100);
    assert.equal(await page.getByText(/late (query|mutation) result/).count(), 0);
    blocked = true; for (const stream of streams) stream.end();
    await change([]);
    assert.equal((await recipient.request.post(`${origin}/command`)).status(), 403);
    await page.getByRole("alert").waitFor({ timeout: 20_000 }); // bounded identity fallback, not a live-delivery claim
    blocked = false;
    await change(["module:quotes"]);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.getByRole("heading", { name: "Protected quotes" }).waitFor();
    await change(["module:quotes"], { isActive: false });
    await page.getByRole("alert").waitFor();
    assert.equal((await recipient.request.get(`${origin}/protected`)).status(), 403);
    assert.deepEqual(errors, []);
  } finally {
    held?.(); for (const stream of streams) stream.end();
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    await rm(directory, { recursive: true, force: true }); await pool.end();
  }
});

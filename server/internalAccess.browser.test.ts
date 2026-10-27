import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";

test("direct internal access works from person and administration entry points without changing invitations", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "direct-access-browser-"));
  const app = express(), server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [
      (await import("@vitejs/plugin-react")).default(),
      { name: "isolated-direct-access-identity", enforce: "pre" as const, load(id: string) {
        if (id.includes("/client/src/hooks/useAuth.")) return `
          import {useQuery} from "@tanstack/react-query";
          export function useCurrentIdentity() {
            const queryKey=["/api/impersonate/current","fixture-session"];
            const query=useQuery({queryKey,queryFn:async()=>{const response=await fetch("/api/test/identity-refresh");return response.json();}});
            return {...query,queryKey,sessionId:"fixture-session",isSuccess:query.isSuccess,data:query.data};
          }
        `;
      } },
    ],
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
    optimizeDeps: { entries: [path.resolve("client/src/components/admin/DirectInternalAccess.browser.fixture.tsx")] },
  });
  app.get("/", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/admin/DirectInternalAccess.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const calls: Array<{ path: string; method: string; body?: any }> = [];
  const states = new Map<string, "nonstaff" | "staff" | "legacy">();
  const failNext = new Set<string>();
  let identityRefreshes = 0;
  let forceLegacy = false;
  let identitySuperAdmin = true;
  await context.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url()), pathname = url.pathname;
    const body = request.method() === "POST" ? request.postDataJSON() : undefined;
    calls.push({ path: pathname, method: request.method(), body });
    if (pathname === "/api/test/identity-refresh") {
      identityRefreshes++;
      return route.fulfill({ json: { user: { id: "operator", activePlatformRole: identitySuperAdmin ? "super_admin" : "operations", platformRoles: identitySuperAdmin ? ["super_admin"] : ["operations"] }, isImpersonated: false } });
    }
    if (pathname === "/api/admin/internal-access/accounts") {
      if (request.method() === "GET") return route.fulfill({ json: { accounts: [{ id: "account-1", fullName: "Mara Solís", email: "mara@example.test" }] } });
    }
    if (pathname === "/api/admin/internal-access/accounts/account-1") {
      const state = states.get("account-1") || (forceLegacy ? "legacy" : "nonstaff");
      return route.fulfill({ json: {
        account: { id: "account-1", fullName: "Mara Solís", email: "mara@example.test" },
        state, eligible: state === "nonstaff", reason: state === "nonstaff" ? null : "Existing internal access",
        roles: [{ slug: "operations", name: "Operations" }], assignedRoles: state === "staff" ? ["operations"] : [],
      } });
    }
    if (pathname === "/api/admin/internal-access/grants" && request.method() === "POST") {
      const slug = String(body?.roleSlug || "");
      if (failNext.has(slug)) {
        failNext.delete(slug);
        return route.fulfill({ status: 409, json: { code: "ACCESS_CHANGED", message: "Safe fixture error" } });
      }
      states.set(String(body?.targetUserId), "staff");
      return route.fulfill({ json: { granted: true, roleSlug: slug } });
    }
    return route.fulfill({ status: 404, json: { code: "UNEXPECTED_FIXTURE_REQUEST" } });
  });
  const page = await context.newPage(), errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const base = `http://127.0.0.1:${address.port}`;
  try {
    for (const entry of ["person", "administration"]) {
      states.delete("account-1");
      failNext.add("operations");
      const url = entry === "person" ? "?entry=person" : "?entry=administration&grantSearch=mara%40example.test";
      await page.goto(base + "/" + url);
      await page.getByText("Mara Solís", { exact: true }).waitFor();
      if (entry === "administration") {
        await page.getByRole("option", { name: /Mara Solís/ }).click();
      }
      await page.getByLabel("Platform role").click();
      await page.locator('[data-platform-value="operations"]').click();
      await page.getByRole("button", { name: "Review assignment", exact: true }).click();
      await page.getByRole("button", { name: "Assign role now", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: "Access changed while you were reviewing" }).waitFor();
      assert.equal(await page.getByLabel("Platform role").innerText(), "Operations", "failed grant keeps the selected role draft");
      assert.equal(await page.getByRole("heading", { name: "Confirm immediate access" }).count(), 1, "failed grant keeps confirmation open for a safe retry");
      const refreshesBeforeGrant = identityRefreshes;
      const identityRefresh = page.waitForResponse(response => response.url().includes("/api/test/identity-refresh"));
      await page.getByRole("button", { name: "Assign role now", exact: true }).click();
      await identityRefresh;
      await page.getByTestId("established-role-editor").waitFor();
      assert.ok(identityRefreshes > refreshesBeforeGrant, "successful assignment invalidates and refreshes the current identity");
    }

    forceLegacy = true;
    await page.goto(base + "/?entry=administration&state=legacy");
    await page.getByLabel("Search existing account").fill("mara");
    await page.getByRole("option", { name: /Mara Solís/ }).click();
    await page.getByTestId("established-role-editor").waitFor();
    assert.equal(await page.getByRole("button", { name: "Review assignment", exact: true }).count(), 0, "legacy accounts route to the established role editor, never the direct grant");
    assert.equal(calls.filter(call => call.path === "/api/admin/internal-access/grants").length, 4);
    assert.equal(calls.filter(call => call.path.includes("platform-invitations")).length, 0);
    identitySuperAdmin = false;
    const lookupsBeforeDenied = calls.filter(call => call.path === "/api/admin/internal-access/accounts").length;
    await page.goto(base + "/?entry=administration&grantSearch=mara%40example.test");
    await page.getByRole("alert").filter({ hasText: "active role" }).waitFor();
    assert.equal(calls.filter(call => call.path === "/api/admin/internal-access/accounts").length, lookupsBeforeDenied, "non-superadmin sessions cannot even search grant targets");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

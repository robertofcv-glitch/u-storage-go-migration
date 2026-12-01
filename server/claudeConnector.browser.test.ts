import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { chromium } from "playwright";

test("personal Claude setup, consent, safe errors and revocation on desktop and mobile", { timeout: 120000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "claude-browser-"));
  const app = express(), server = createServer(app);
  const entry = path.resolve("server/testSupport/claudeConnectionBrowser.tsx");
  const fullEntry = path.resolve("server/testSupport/operationsFullAppBrowser.tsx");
  const vite = await (await import("vite")).createServer({
    configFile: false, cacheDir: path.join(directory, "cache"),
    plugins: [{ name: "personal-page-shell", enforce: "pre", load(id) {
      if (id.endsWith("/components/layout/DashboardLayout.tsx"))
        return "export const DashboardLayout = ({children}) => children;";
      const name = path.basename(id, ".tsx");
      if (["AnalyticsScripts", "PixelScripts", "VisitTracker", "PrivacyNotice"].includes(name))
        return `export function ${name}(){return null}`;
      if (id.endsWith("/hooks/usePageTracking.ts")) return "export function usePageTracking(){}";
    } }, (await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    define: { "import.meta.env.VITE_CLERK_PUBLISHABLE_KEY": JSON.stringify("pk_test_c3ludGhldGljLmNsZXJrLmFjY291bnRzLmRldiQ") },
    css: { postcss: { plugins: [] } }, optimizeDeps: { entries: [entry] },
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") },
      { find: "@", replacement: path.resolve("client/src") }, { find: "@shared", replacement: path.resolve("shared") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get("/admin/dashboard/claude-connections", async (req, res) => res.type("html").send(
    await vite.transformIndexHtml(req.originalUrl, `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${req.query.full ? fullEntry : entry}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  let ready = true, revoked = false, failure = false;
  const writes: any[] = [], errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", async route => {
    const url = new URL(route.request().url()), req = route.request();
    if (url.origin !== base) return route.abort();
    if (url.pathname === "/__fixture/provider-session")
      return route.fulfill({ json: { isLoaded: true, isSignedIn: false, sessionId: null } });
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname === "/api/impersonate/current")
      return route.fulfill({ json: { user: { id: "reader", email: "synthetic@example.test", platformRoles: ["sales"],
        activePlatformRole: "sales", effectivePermissions: ["module:quotes"], roles: [{ role: "client", isActive: true }] } } });
    if (url.pathname === "/api/claude-connections/consent" && req.method() === "GET")
      return route.fulfill({ json: { request: "x".repeat(43), csrf: "y".repeat(43),
        application: "<script>Unverified Client</script>", redirectUri: "https://claude.ai/api/mcp/auth_callback",
        selectedRole: "sales", categories: ["quotes", "activity"],
        roles: [{ slug: "sales", name: "Comercial", categories: ["quotes","activity"] },
          { slug: "operations", name: "Operaciones", categories: ["services"] }] } });
    if (req.method() === "POST") {
      const body = req.postDataJSON(); writes.push({ path: url.pathname, body });
      if (url.pathname.endsWith("/consent")) return route.fulfill({ status: 403, json: { message: "PRIVATE SERVER DETAILS" } });
      if (failure) return route.fulfill({ status: 503, json: { message: "PRIVATE SERVER DETAILS" } });
      revoked = true;
      return route.fulfill({ json: { success: true } });
    }
    return route.fulfill({ json: { ready, environment: ready ? "production" : "preview",
      error: ready ? undefined : "Conexión externa desactivada.",
      mcpUrl: ready ? "https://application.example.test/mcp/operations" : null,
      selectedRole: "sales", categories: ["quotes"], connections: [{ id: "grant-one", application: "Claude synthetic",
        role: "sales", categories: ["quotes"], createdAt: "2026-12-01T12:00:00Z",
        lastAccessAt: null, revokedAt: revoked ? "2026-12-01T13:00:00Z" : null }] } });
  });
  try {
    await page.goto(`${base}/admin/dashboard/claude-connections`);
    await page.getByRole("heading", { name: "Conexiones de Claude" }).waitFor();
    assert.ok(await page.getByText("https://application.example.test/mcp/operations", { exact: true }).isVisible());
    await page.getByRole("button", { name: "Revocar", exact: true }).first().click();
    await page.getByRole("alertdialog").waitFor();
    await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    assert.equal(writes.length, 0);
    await page.getByRole("button", { name: "Revocar", exact: true }).first().click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Revocar conexión", exact: true }).click();
    await page.getByText("Revocada", { exact: true }).waitFor();
    assert.equal(writes[0].body.id, "grant-one");
    failure = true;
    await page.getByRole("button", { name: "Revocar todas", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Revocar todas", exact: true }).click();
    await page.getByRole("alert").waitFor();
    assert.ok(!(await page.locator("body").innerText()).includes("PRIVATE SERVER DETAILS"));
    failure = false;
    await page.getByRole("button", { name: "Revocar todas", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Revocar todas", exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('[role="alertdialog"]'));
    assert.equal(writes.at(-1).body.id, "all");
    ready = false;
    await page.reload();
    await page.getByText("Conexión externa desactivada.").waitFor();
    assert.equal(await page.getByRole("button", { name: /Copiar/ }).isEnabled(), false);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/admin/dashboard/claude-connections?request=${"x".repeat(43)}`);
    await page.getByRole("heading", { name: "¿Autorizar esta conexión?" }).waitFor();
    assert.ok(await page.getByText("<script>Unverified Client</script>", { exact: true }).isVisible());
    await page.getByRole("combobox").click();
    await page.getByRole("option", { name: "Operaciones", exact: true }).click();
    await page.getByText("Servicios", { exact: true }).waitFor();
    assert.equal(await page.getByText("Cotizaciones y oportunidades", { exact: true }).count(), 0);
    await page.getByRole("button", { name: "Autorizar acceso", exact: true }).click();
    await page.getByRole("alert").waitFor();
    assert.deepEqual(writes.at(-1).body.categories, ["services"]);
    assert.equal(writes.at(-1).body.role, "operations");
    assert.ok(!(await page.locator("body").innerText()).includes("PRIVATE SERVER DETAILS"));
    await page.getByRole("button", { name: "No autorizar", exact: true }).click();
    await page.waitForTimeout(100);
    assert.equal(writes.at(-1).body.approve, false);
    assert.deepEqual(writes.at(-1).body.categories, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    // Mount the real application, recovery boundary, sign-in and return routing.
    // Only the external identity provider is synthetic. No auth bypass is shipped.
    await page.goto(`${base}/admin/dashboard/claude-connections?full=1&request=${"x".repeat(43)}`);
    await page.getByTestId("controlled-sign-in").waitFor();
    assert.equal(new URL(page.url()).pathname, "/sign-in");
    assert.equal(await page.evaluate(() => sessionStorage.getItem("launch_return_to")),
      `/admin/dashboard/claude-connections?full=1&request=${"x".repeat(43)}`);
    await page.evaluate(() => (window as any).fixtureSession({ isLoaded: true, isSignedIn: true, sessionId: "synthetic-new-session" }));
    await page.getByRole("heading", { name: "¿Autorizar esta conexión?" }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("request"), "x".repeat(43));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

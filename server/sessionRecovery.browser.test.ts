import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium, type BrowserContext, type Page } from "playwright";

test("isolated expiry routing, retirement, cross-tab recovery and deliberate re-entry", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "session-recovery-"));
  const app = express(), server = createServer(app);
  const mount = process.env.SESSION_RECOVERY_BASE_PATH || "";
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ base: `${mount}/`, cacheDir: path.join(directory, "cache"),
    optimizeDeps: { entries: [], include: ["react", "react-dom/client", "wouter", "@tanstack/react-query", "react-i18next", "lucide-react", "i18next", "@clerk/themes", "@radix-ui/react-slot", "class-variance-authority", "clsx", "tailwind-merge"] },
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/sessionRecoveryProvider.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom" });
  app.get(/.*/, async (req, res, next) => {
    const localPath = mount && req.path.startsWith(mount + "/") ? req.path.slice(mount.length) : req.path;
    if (localPath.startsWith("/@") || /\.\w+$/.test(localPath) || localPath.startsWith("/src/") || localPath.startsWith("/node_modules/")) return next();
    return res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/sessionRecoveryBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}${mount}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const errors: string[] = [];
  async function fixture() {
    const context = await browser.newContext();
    const state = { signedIn: true, sessionId: "old", loaded: true, identity: 200, data: 200, write: 200,
      logoutFails: false, logouts: 0, writes: 0, identityReads: 0, offline: false };
    await context.route("**/__fixture/**", async route => {
      const endpoint = new URL(route.request().url()).pathname.replace(mount ? new RegExp(`^${mount}/`) : /^$/, "/");
      if (endpoint.endsWith("/provider")) return route.fulfill({ json: { isLoaded: state.loaded, isSignedIn: state.signedIn, sessionId: state.signedIn ? state.sessionId : null } });
      if (endpoint.endsWith("/sign-out")) {
        state.logouts++;
        assert.equal(route.request().postDataJSON().sessionId, "old");
        if (state.logoutFails) return route.fulfill({ status: 503, json: {} });
        state.signedIn = false;
        return route.fulfill({ json: {} });
      }
      if (endpoint.endsWith("/login")) {
        state.signedIn = true; state.sessionId = "new"; state.identity = 200; state.data = 200; state.write = 200;
      }
      return route.fulfill({ json: {} });
    });
    await context.route("**/api/**", async route => {
      const endpoint = new URL(route.request().url()).pathname.replace(mount ? new RegExp(`^${mount}/`) : /^$/, "/");
      if (endpoint === "/api/impersonate/current") {
        state.identityReads++;
        if (state.offline) return route.abort("internetdisconnected");
        return route.fulfill({ status: state.identity, json: state.identity === 200 ? {
          user: { id: "person", email: "person@example.test", roles: [{ role: "client" }, { role: "mover" }, { role: "admin" }],
            platformRoles: ["super_admin"], effectivePermissions: ["*"] },
        } : { code: state.identity === 403 ? "EMAIL_VERIFICATION_REQUIRED" : "AUTHENTICATION_REQUIRED" } });
      }
      if (endpoint === "/api/private") return route.fulfill({ status: state.data, json: { private: true } });
      if (endpoint === "/api/write") { state.writes++; return route.fulfill({ status: state.write, json: {} }); }
      if (endpoint === "/api/partner/companies") return route.fulfill({ json: { companies: [], activeCompanyId: null } });
      return route.fulfill({ json: {} });
    });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    return { context, page, state };
  }
  const loggedOutHome = async (page: Page) => {
    await page.waitForURL(base + "/");
    await page.getByText("Logged out", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("private").count(), 0);
    assert.equal(await page.getByTestId("account-settings").count(), 0);
  };
  try {
    for (const protectedPath of ["/dashboard/quotes/secret", "/mover/dashboard/jobs", "/admin/dashboard/quotes", "/account/security"]) {
      const { context, page, state } = await fixture();
      await page.setViewportSize({ width: protectedPath.startsWith("/mover") ? 360 : 1280, height: 850 });
      await page.addInitScript(() => {
        sessionStorage.setItem("launch_return_to", "/dashboard/quotes/old");
        sessionStorage.setItem("quote_access_pending", '{"reference":"old"}');
      });
      await page.goto(base + protectedPath);
      if (protectedPath.startsWith("/account")) await page.getByTestId("account-settings").waitFor();
      else {
        await page.getByText("PRIVATE CACHE").waitFor({ timeout: 15000 }).catch(async error => {
          console.error({ protectedPath, url: page.url(), body: await page.locator("body").innerText(), errors });
          throw error;
        });
        await page.getByRole("button", { name: "Open private details" }).click();
      }
      // Authoritative provider transition (also the state Clerk broadcasts).
      state.signedIn = false;
      await page.evaluate(() => (window as any).__provider({ isLoaded: true, isSignedIn: false, sessionId: null }));
      await loggedOutHome(page);
      // The init script intentionally reapplies sentinels on navigation; use
      // another transition-free check below for storage retirement.
      assert.equal(state.logouts, 0);
      await page.goto(base + protectedPath);
      await loggedOutHome(page);
      await page.goBack();
      if (new URL(page.url()).pathname !== `${mount}/`) await loggedOutHome(page);
      await context.close();
    }
    // Current provider still signed in, but API session expired during a write.
    {
      const { context, page, state } = await fixture();
      await page.goto(base + "/admin/dashboard?lang=es");
      await page.getByText("PRIVATE CACHE").waitFor();
      await page.evaluate(() => {
        sessionStorage.setItem("launch_return_to", "/admin/dashboard/quotes/old");
        sessionStorage.setItem("quote_access_pending", '{"reference":"old"}');
      });
      state.identity = 401; state.write = 401;
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await loggedOutHome(page);
      assert.equal(state.writes, 1); assert.equal(state.logouts, 1);
      assert.equal(await page.evaluate(() => sessionStorage.getItem("launch_return_to")), null);
      assert.equal(await page.evaluate(() => sessionStorage.getItem("quote_access_pending")), null);
      await page.getByRole("link", { name: "Sign in", exact: true }).click();
      await page.getByRole("button", { name: "Deliberate login" }).click();
      await page.getByText("PRIVATE CACHE").waitFor();
      assert.equal(new URL(page.url()).pathname, `${mount}/dashboard`);
      assert.equal(state.writes, 1);
      assert.equal(await page.evaluate(() => (window as any).__writeSuccess), undefined);
      await context.close();
    }
    // Ordinary data denials/failures do not sign out or open account settings.
    for (const status of [403, 503]) {
      const { context, page, state } = await fixture();
      state.data = status;
      await page.goto(base + "/mover/dashboard");
      await page.getByTestId("private").waitFor();
      assert.equal(state.logouts, 0);
      assert.equal(new URL(page.url()).pathname, `${mount}/mover/dashboard`);
      await context.close();
    }
    // A stale endpoint 401 with a healthy current identity is not expiry,
    // and remounting must not create an unauthorized-read recovery loop.
    {
      const { context, page, state } = await fixture();
      state.data = 401;
      await page.goto(base + "/dashboard");
      await page.getByTestId("private").waitFor();
      await page.getByRole("button", { name: "Refresh private" }).click();
      assert.equal(state.logouts, 0);
      assert.ok(state.identityReads <= 3);
      await context.close();
    }
    // A response issued under the previous session cannot revoke the new one.
    {
      const { context, page, state } = await fixture();
      let release!: () => Promise<void>;
      let started!: () => void;
      const pending = new Promise<void>(resolve => { started = resolve; });
      await context.route("**/api/late", async route => {
        release = () => route.fulfill({ status: 401, json: {} });
        started();
      });
      await page.goto(base + "/dashboard");
      await page.getByText("PRIVATE CACHE").waitFor();
      await page.evaluate(() => {
        void fetch("/api/late").then(() => { (window as any).__lateResult = "accepted"; },
          error => { (window as any).__lateResult = error.name; });
      });
      await pending;
      state.sessionId = "new";
      await page.evaluate(() => (window as any).__provider({ isLoaded: true, isSignedIn: true, sessionId: "new" }));
      await page.getByText("PRIVATE CACHE").waitFor();
      await release();
      await page.waitForFunction(() => (window as any).__lateResult === "AbortError");
      assert.equal(state.logouts, 0);
      await context.close();
    }
    // Idle/focus polling and simultaneous raw failures share the recovery.
    {
      const { context, page, state } = await fixture();
      await page.goto(base + "/mover/dashboard");
      await page.getByText("PRIVATE CACHE").waitFor();
      state.identity = 401; state.data = 401;
      await page.evaluate(() => {
        window.dispatchEvent(new Event("focus"));
        void Promise.allSettled(Array.from({ length: 8 }, () => fetch("/api/private")));
      });
      await loggedOutHome(page);
      assert.equal(state.logouts, 1);
      await context.close();
    }
    // Initial provider loading must neither redirect nor reveal private UI.
    {
      const { context, page, state } = await fixture();
      state.loaded = false;
      await page.goto(base + "/account");
      await page.locator("[aria-busy=true]").waitFor();
      assert.equal(new URL(page.url()).pathname, `${mount}/account`);
      assert.equal(await page.getByTestId("account-settings").count(), 0);
      await context.close();
    }
    // Definitive 401 -> failed logout remains branded, mobile, retryable.
    for (const lang of ["en", "es"]) {
      const { context, page, state } = await fixture();
      await page.setViewportSize({ width: 360, height: 800 });
      state.identity = 401; state.logoutFails = true;
      await page.goto(base + `/account?lang=${lang}`);
      await page.getByRole("alert").waitFor();
      assert.equal(await page.getByTestId("account-settings").count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.equal(state.logouts, 1);
      state.logoutFails = false;
      await page.getByRole("button", { name: /Try again|Reintentar/ }).click();
      await loggedOutHome(page);
      await context.close();
    }
    // Revalidation offline/503 keeps private state closed without revoking.
    for (const offline of [false, true]) {
      const { context, page, state } = await fixture();
      await page.goto(base + "/dashboard");
      await page.getByText("PRIVATE CACHE").waitFor();
      state.data = 401; state.identity = 503; state.offline = offline;
      await page.getByRole("button", { name: "Refresh private" }).click();
      await page.getByRole("alert").waitFor();
      assert.equal(state.logouts, 0);
      assert.equal(await page.getByTestId("private").count(), 0);
      state.offline = false; state.identity = 200; state.data = 200;
      await page.getByRole("button", { name: /Try again|Reintentar/ }).click();
      await page.getByText("PRIVATE CACHE").waitFor();
      await context.close();
    }
    // Two mounted tabs receive a single session-scoped retirement event.
    {
      const { context, page, state } = await fixture();
      const second = await context.newPage();
      second.on("pageerror", error => errors.push(error.message));
      await Promise.all([page.goto(base + "/dashboard"), second.goto(base + "/mover/dashboard")]);
      await Promise.all([page.getByText("PRIVATE CACHE").waitFor(), second.getByText("PRIVATE CACHE").waitFor()]);
      state.identity = 401; state.data = 401;
      await page.getByRole("button", { name: "Refresh private" }).click();
      await Promise.all([loggedOutHome(page), loggedOutHome(second)]);
      assert.ok(state.logouts <= 2);
      await context.close();
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

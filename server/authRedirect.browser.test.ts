import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";

test("signed-in users never mount Clerk login/setup; actual routing reaches permitted dashboards or application status", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "auth-redirect-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: false }, appType: "custom",
    plugins: [{
      name: "isolated-auth-redirect-provider", enforce: "pre",
      resolveId(source) { if (source === "@clerk/react") return "\0test-clerk-provider"; },
      load(id) {
        if (id === "\0test-clerk-provider") return `
          import React from "react";
          export function SignIn(props) { window.__clerkMounted=true; window.__clerkProps=props; return React.createElement("div",{id:"clerk-login"},"Clerk login"); }
          export const SignUp=SignIn;
        `;
        if (id.includes("/client/src/hooks/useAuth.")) return `
          export function useAuth() {
            const state=window.__authFixture;
            const error=state.error ? Object.assign(new Error("Synthetic identity unavailable"),{status:503,code:"IDENTITY_BRIDGE_UNAVAILABLE"}) : null;
            return {user:state.user||null,isLoading:!!state.loading,clerkSignedIn:state.signedIn!==false,
              identityError:error,retryIdentity:async()=>{},logout:async()=>{}};
          }
          export function useCurrentIdentity() { return {isLoading:false}; }
          export function currentIdentityQueryKey(id) { return ["/api/impersonate/current",id]; }
        `;
      },
    }],
  });
  app.get(["/sign-in", "/sign-in/reset-password", "/sign-in/factor-one", "/sign-in/factor-two", "/sign-up", "/sign-up/verify-email-address", "/auth/continue"], async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/authRedirectBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const base = `http://127.0.0.1:${address.port}`;
  const errors: string[] = [];
  try {
    // This is the application/provider boundary, not a hosted Clerk reset test.
    // Recovery stays mounted under the same native component for every workspace.
    for (const language of ["es", "en"]) {
      for (const destination of ["/dashboard/quotes/q1", "/mover/dashboard/my-jobs", "/admin/dashboard/quotes"]) {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        await context.addInitScript(returnTo => {
          (window as any).__authFixture = { signedIn: false };
          sessionStorage.setItem("launch_return_to", returnTo);
        }, destination);
        const page = await context.newPage();
        page.on("pageerror", error => errors.push(error.message));
        for (const step of ["reset-password", "factor-one", "factor-two"]) {
          await page.goto(`${base}/sign-in/${step}?lang=${language}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
          await page.locator("#clerk-login").waitFor();
          const help = page.getByTestId("auth-recovery-help");
          await help.locator("summary").focus();
          await page.keyboard.press("Enter");
          assert.equal(await help.getAttribute("open"), "");
          assert.match(await help.innerText(), language === "es" ? /no cambia tu contraseña/ : /does not change your password/);
          assert.match(await help.innerText(), /Google/);
          assert.match(await help.innerText(), language === "es" ? /clientes, Movers y administradores/ : /customers, Movers and administrators/);
          assert.deepEqual(await page.evaluate(() => {
            const props = (window as any).__clerkProps;
            return { routing: props.routing, path: props.path, forceRedirectUrl: props.forceRedirectUrl };
          }), { routing: "path", path: "/sign-in", forceRedirectUrl: "/auth/continue" });
          assert.equal(await page.evaluate(() => sessionStorage.getItem("launch_return_to")), destination);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
          assert.equal(await page.locator("input[type=password]").count(), 0,
            "the application does not introduce a second password or reset form");
        }
        await context.close();
      }
    }
    // Native name collection precedes provider signup, but never blocks login or
    // interrupts an existing provider email-verification flow.
    for (const width of [390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      await context.addInitScript(() => { (window as any).__authFixture = { signedIn: false }; });
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(base + "/sign-up");
      await page.locator("#signup-first-name").waitFor();
      assert.equal(await page.locator("#clerk-login").count(), 0);
      assert.equal(await page.getByRole("button", { name: /^(Continue|Continuar)$/ }).isDisabled(), true);
      await page.locator("#signup-first-name").fill("Ana María");
      await page.locator("#signup-last-name").fill("De la Cruz García");
      await page.getByRole("button", { name: /^(Continue|Continuar)$/ }).click();
      await page.locator("#clerk-login").waitFor();
      assert.deepEqual(await page.evaluate(() => (window as any).__clerkProps.unsafeMetadata),
        { accountFirstName: "Ana María", accountLastName: "De la Cruz García" });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      await page.goto(base + "/sign-up/verify-email-address");
      await page.locator("#clerk-login").waitFor();
      assert.equal(await page.locator("#signup-first-name").count(), 0);
      await context.close();
    }
    for (const fixture of [
      { user: { email: "root@u-storage.com.mx", roles: [{ role: "admin" }, { role: "client" }], platformRoles: ["super_admin"], effectivePermissions: ["*"] }, destination: "/admin/dashboard" },
      { user: { email: "sales@u-storage.com.mx", roles: [{ role: "admin" }, { role: "client" }], platformRoles: ["ventas"], effectivePermissions: ["module:quotes"] }, destination: "/admin/dashboard/quotes", returnTo: "/sign-in" },
      { user: { email: "partner@example.test", roles: [{ role: "mover" }, { role: "client" }] }, destination: "/mover/dashboard" },
      { user: { email: "client@example.test", roles: [{ role: "client" }] }, destination: "/dashboard" },
      { user: { email: "applicant@u-storage.com.mx", roles: [{ role: "client" }] }, destination: "/dashboard", pending: true },
      { user: { email: "applicant@u-storage.com.mx", roles: [{ role: "client" }] }, destination: "/staff-access", pending: true, returnTo: "/staff-access" },
      { user: { email: "invitee@u-storage.com.mx", roles: [{ role: "client" }] }, destination: "/admin-invitation", pending: true, returnTo: "/admin-invitation" },
    ]) {
      const context = await browser.newContext();
      await context.addInitScript(state => {
        (window as any).__authFixture = state;
        if (state.returnTo) sessionStorage.setItem("launch_return_to", state.returnTo);
      }, fixture);
      await context.route("**/api/staff-access/status", route => route.fulfill({ json: {
        eligible: true, credentialReady: true, alreadyStaff: false,
        application: fixture.pending ? { status: "pending" } : null,
      } }));
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(base + (fixture.returnTo ? "/sign-up" : "/sign-in"));
      await page.getByTestId("destination").waitFor({ timeout: 15_000 });
      assert.equal(new URL(page.url()).pathname, fixture.destination);
      assert.equal(await page.evaluate(() => (window as any).__clerkMounted), undefined);
      assert.equal(await page.evaluate(() => sessionStorage.getItem("launch_return_to")),
        fixture.returnTo === "/admin-invitation" ? "/admin-invitation" : null);
      await context.close();
    }
    for (const state of [{ signedIn: false, loading: true }, { signedIn: true, error: true }, { signedIn: false }]) {
      const context = await browser.newContext();
      await context.addInitScript(fixture => { (window as any).__authFixture = fixture; }, state);
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(base + "/sign-in");
      if ("loading" in state) {
        await page.getByRole("status").waitFor();
        assert.equal(await page.locator("#clerk-login").count(), 0);
      } else if ("error" in state) {
        await page.getByRole("alert").waitFor();
        assert.equal(new URL(page.url()).pathname, "/sign-in");
        assert.equal(await page.locator("#clerk-login").count(), 0);
      } else {
        await page.locator("#clerk-login").waitFor();
        assert.equal(await page.evaluate(() => (window as any).__clerkProps.forceRedirectUrl), "/auth/continue");
      }
      await context.close();
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

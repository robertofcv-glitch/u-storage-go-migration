import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import { build } from "vite";

// Render the actual App and pages. Clerk/network responses are synthetic;
// persistence and provider-adapter authorization are covered independently.
test("public Socio intent, required name, retries, selection, removal and honest recovery on desktop/mobile", { timeout: 240_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "membership-onboarding-"));
  const output = path.join(directory, "dist");
  await build({
    mode: "production", cacheDir: path.join(directory, "cache"), esbuild: { jsxDev: false },
    define: { "process.env.NODE_ENV": JSON.stringify("production"),
      "import.meta.env.VITE_CLERK_PUBLISHABLE_KEY": JSON.stringify("pk_test_c3ludGhldGljLmNsZXJrLmFjY291bnRzLmRldiQ") },
    plugins: [{
      name: "membership-provider-fixture", enforce: "pre",
      resolveId(source) { if (source.startsWith("@clerk/react")) return "\0membership-clerk"; },
      transform(code, id) {
        if (id.endsWith("/lib/i18n.ts")) return code.replace('lng: "es",', 'lng: localStorage.getItem("fixture-language") || "es",');
      },
      load(id) {
        if (id === "\0membership-clerk") return `
          import React from "react";
          export function useAuth(){return {isLoaded:true,isSignedIn:sessionStorage.getItem("fixture-auth")==="yes",sessionId:"membership-fixture"}}
          export function useClerk(){return {signOut:async()=>{},openUserProfile:()=>{}}}
          export function ClerkProvider({children}){return children}
          export function SignIn(){return React.createElement("div",null,...["Google","Email"].map(method=>React.createElement("button",{key:method,onClick:()=>{sessionStorage.setItem("fixture-auth","yes");location.href="/auth/continue"}},"Synthetic "+method)))}
          export const SignUp=SignIn,UserProfile=SignIn,AuthenticateWithRedirectCallback=SignIn;
          export function useSignIn(){return {isLoaded:true}}
          export function publishableKeyFromHost(){return "pk_test_c3ludGhldGljLmNsZXJrLmFjY291bnRzLmRldiQ"}
        `;
        if (/\/(ClaraFloatingChat|AnalyticsScripts)\.tsx$/.test(id)) return `export function ${path.basename(id, ".tsx")}(){return null}`;
        if (id.endsWith("/hooks/usePageTracking.ts")) return "export function usePageTracking(){}";
      },
    }],
    build: { outDir: output, emptyOutDir: true, sourcemap: false }, logLevel: "error",
  });
  const app = express();
  app.use(express.static(output));
  app.use((_req, res) => res.sendFile(path.join(output, "index.html")));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  try {
    for (const language of ["en", "es"]) {
      const context = await browser.newContext({ viewport: { width: language === "es" ? 390 : 1280, height: 900 }, reducedMotion: "reduce" });
      await context.addInitScript(language => { localStorage.setItem("fixture-language", language); }, language);
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      let groups: any[] = [];
      let membershipFailure = false;
      let creationFailure = true;
      let suspended = false;
      let administrator = false;
      const submissions: any[] = [];
      const user = { id: "synthetic-member", fullName: "Synthetic Member", email: "member@example.test", userType: "client",
        isActive: true, createdAt: "2026-01-01" };
      const group = (id: string) => ({ company: { id, companyName: `Mover ${id}`, partnerStatus: "pending" },
        membership: { id: `membership-${id}`, role: "owner", status: "active" },
        permissions: ["company:read", "company:manage", "members:manage", "fleet:manage", "availability:manage", "dispatch:manage"] });
      await context.route("**/api/**", async route => {
        const request = route.request();
        const url = new URL(request.url());
        const p = url.pathname;
        let data: any = {};
        if (p === "/api/impersonate/current") data = { user: { ...user, partnerProfileSuspended: suspended,
          roles: [{ role: "client", isActive: true }, ...(groups.length && !suspended ? [{ role: "mover", isActive: true, source: "membership" }] : []), ...(administrator ? [{ role: "admin", isActive: true }] : [])],
          platformRoles: administrator ? ["super_admin"] : [], activePlatformRole: administrator ? "super_admin" : null,
          effectivePermissions: administrator ? ["*"] : [] }, isImpersonated: false };
        else if (p === "/api/partner/companies") {
          if (membershipFailure) return route.fulfill({ status: 503, json: { message: "Synthetic verification failure" } });
          const selected = request.headers()["x-partner-company"] || groups[0]?.company.id;
          data = { companies: suspended ? [] : groups, activeCompanyId: groups.find(item => item.company.id === selected)?.company.id || null };
        } else if (p === "/api/auth/partner-register") {
          const body = request.postDataJSON(); submissions.push(body);
          if (creationFailure) return route.fulfill({ status: 503, json: { message: "Synthetic uncertain creation. Retry." } });
          groups = [group("created"), ...groups.filter(item => item.company.id !== "created")];
          data = { success: true, companyId: "created", company: groups[0].company };
        } else if (p === "/api/partner/company") {
          const selected = request.headers()["x-partner-company"];
          const active = groups.find(item => item.company.id === selected);
          assert.ok(active, "A stale company must not fetch another company's profile");
          data = { company: active.company, membership: active.membership, permissions: active.permissions };
        } else if (p === `/api/admin/users/${user.id}`) data = { user };
        else if (p === `/api/admin/users/${user.id}/roles`) data = { roles: [{ role: "client", isActive: true }, { role: "mover", isActive: true, source: "membership" }], platformRoles: [] };
        else if (p.endsWith("/memberships")) data = { memberships: [] };
        else if (p.endsWith("/quotes")) data = { quotes: [] };
        else if (p.endsWith("/addresses")) data = { addresses: [] };
        else if (p.endsWith("/activity")) data = { logs: [] };
        else if (p.endsWith("/ratings")) data = { receivedRatings: [], givenRatings: [] };
        else if (p === "/api/admin/platform-roles") data = { roles: [] };
        else if (p === "/api/admin/workspace-layout") data = { layout: [] };
        else if (/status|categories|addons|services|fleet|crew|assignments|calendar/.test(p)) data = [];
        await route.fulfill({ json: data });
      });
      await page.goto(origin + "/mover");
      await page.getByTestId("button-become-partner").click();
      await page.getByRole("button", { name: /^(Create account|Crear cuenta)$/ }).click();
      assert.equal(await page.evaluate(() => sessionStorage.getItem("launch_return_to")), "/mover/onboarding");
      // Account names are collected by the application before the provider signup.
      await page.locator("#signup-first-name").fill("Synthetic");
      await page.locator("#signup-last-name").fill("Member");
      await page.getByRole("button", { name: /^(Continue|Continuar)$/ }).click();
      await page.getByRole("button", { name: language === "es" ? "Synthetic Email" : "Synthetic Google" }).click();
      await page.getByTestId("input-company-name").waitFor();
      assert.equal(new URL(page.url()).pathname, "/mover/onboarding");
      assert.equal(await page.getByTestId("button-next").isDisabled(), true);
      await page.getByTestId("input-company-name").fill("   ");
      assert.equal(await page.getByTestId("button-next").isDisabled(), true);
      assert.equal(submissions.length, 0);
      assert.ok(await page.getByTestId("input-company-name").getAttribute("aria-describedby"));
      await page.getByTestId("input-company-name").fill("Mover Nuevo");
      for (let step = 0; step < 4; step++) await page.getByTestId("button-next").click();
      await page.getByTestId("button-submit").click();
      await page.getByText("Synthetic uncertain creation. Retry.", { exact: true }).first().waitFor();
      assert.equal(submissions.length, 1);
      creationFailure = false;
      await page.getByTestId("button-submit").click();
      await page.waitForURL(/\/mover\/dashboard\?partnerCompany=created$/);
      assert.equal(submissions.length, 2);
      assert.equal(submissions[0].requestId, submissions[1].requestId);
      assert.equal(submissions[1].profile.companyName, "Mover Nuevo");
      assert.equal(submissions[1].ownerUserId, undefined);
      // Existing multi-company deep links must not silently select another.
      groups.push(group("other"));
      await page.goto(origin + "/mover/dashboard?partnerCompany=invalid");
      await page.getByRole("heading", { name: /Choose a company|Selecciona una empresa/ }).waitFor();
      assert.equal(await page.getByRole("button", { name: /Create Mover|Crear Mover/, exact: true }).count(), 0);
      // Partial removal retains the other company; final removal exposes recovery.
      groups = [group("other")];
      await page.reload();
      await page.getByRole("button", { name: /Mover other/ }).waitFor();
      groups = [];
      await page.reload();
      await page.getByRole("button", { name: /Create Mover|Crear Mover/, exact: true }).waitFor();
      assert.equal(submissions.length, 2, "Opening a no-company screen does not create a company");
      membershipFailure = true;
      await page.reload();
      await page.getByRole("alert").filter({ hasText: /verify Mover access|verificar/ }).waitFor();
      assert.equal(await page.getByRole("button", { name: /Create Mover|Crear Mover/, exact: true }).count(), 0);
      membershipFailure = false;
      await page.getByRole("button", { name: "Retry", exact: true }).click();
      await page.getByRole("button", { name: /Create Mover|Crear Mover/, exact: true }).click();
      await page.getByTestId("input-company-name").waitFor();
      assert.equal(await page.getByTestId("button-next").isDisabled(), true);
      await page.getByTestId("input-company-name").fill("Recovery Mover");
      for (let step = 0; step < 4; step++) await page.getByTestId("button-next").click();
      await page.getByTestId("button-submit").click();
      await page.waitForURL(/partnerCompany=created/);
      assert.notEqual(submissions[2].requestId, submissions[1].requestId);
      suspended = true;
      await page.reload();
      await page.getByRole("alert").filter({ hasText: /revoked|revocado/ }).waitFor();
      assert.equal(await page.getByRole("button", { name: /Create Mover|Crear Mover/, exact: true }).count(), 0);
      suspended = false;
      administrator = true;
      await page.goto(`${origin}/admin/dashboard/users/${user.id}`);
      await page.getByTestId("card-user-roles").getByTestId("derived-socio-profile").waitFor({ state: "attached" });
      assert.equal(await page.getByTestId("switch-role-mover").count(), 0);
      assert.equal(await page.getByRole("switch", { name: /Profile mover|Perfil mover/ }).count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true,
        JSON.stringify(await page.evaluate(() => ({ width: innerWidth, documentWidth: document.documentElement.scrollWidth,
          controls: [...document.querySelectorAll("main *")].filter(el => el.getBoundingClientRect().right > innerWidth + 1).slice(0, 15).map(el => ({ tag: el.tagName, text: el.textContent?.slice(0, 90), right: el.getBoundingClientRect().right, classes: el.className })) }))));
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

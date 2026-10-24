import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import { build } from "vite";

// Actual production-compiled App, routed pages, persistent shell and scope hooks.
// Only Clerk and network data are synthetic; DB authorization is tested separately.
test("routed Personal and company workspaces isolate data, forms, history and delayed reads in ES/EN", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "client-workspaces-"));
  const output = path.join(directory, "dist");
  await build({
    mode: "production", cacheDir: path.join(directory, "cache"),
    define: { "process.env.NODE_ENV": JSON.stringify("production"),
      "import.meta.env.VITE_CLERK_PUBLISHABLE_KEY": JSON.stringify("pk_test_c3ludGhldGljLmNsZXJrLmFjY291bnRzLmRldiQ") },
    plugins: [{
      name: "workspace-fixture-provider", enforce: "pre",
      resolveId(source) { if (source.startsWith("@clerk/react")) return "\0workspace-clerk"; },
      load(id) {
        if (id === "\0workspace-clerk") return `
          import React from "react";
          export function useAuth(){return {isLoaded:true,isSignedIn:true,sessionId:"workspace-fixture"}}
          export function useClerk(){return {signOut:async()=>{},openUserProfile:()=>{}}}
          export function ClerkProvider({children}){return children}
          export function SignIn(){return React.createElement("div",null,"Synthetic sign in")}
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
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  try {
    for (const language of ["en", "es"]) {
      const context = await browser.newContext({ viewport: { width: language === "es" ? 390 : 1280, height: 844 } });
      await context.addInitScript(lang => { localStorage.setItem("i18nextLng", lang); localStorage.setItem("language", lang); }, language);
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      let groups: any[] = [];
      let delayA = false;
      let denied = false;
      let creates = 0;
      const user = { id: "client-fixture", fullName: "Synthetic Client", email: "client@example.test", roles: [{ role: "client", isActive: true }], userType: "client", platformRoles: [], effectivePermissions: [] };
      const quote = (workspace: string) => ({ id: `quote-${workspace}`, quoteNumber: `FOLIO-${workspace}`, fromAddress: `${workspace} origin`, toAddress: `${workspace} destination`, workflowStatus: "intake", homeSize: "medium", createdAt: "2026-01-01" });
      await page.route("**/api/**", async route => {
        const request = route.request();
        const p = new URL(request.url()).pathname;
        const workspace = request.headers()["x-client-workspace"] || "personal";
        let data: any = {};
        if (p === "/api/impersonate/current") data = { user, isImpersonated: false };
        else if (p === "/api/auth/user") data = user;
        else if (p === "/api/client/companies" && request.method() === "POST") {
          creates++;
          const group = { company: { id: "a", name: request.postDataJSON().name, classification: "client", isActive: true }, membership: { id: "ma", role: "owner", status: "active" } };
          groups = [group, { company: { id: "b", name: "Empresa B", classification: "client", isActive: true }, membership: { id: "mb", role: "viewer", status: "active" } }];
          return route.fulfill({ status: 201, json: { company: group.company } });
        } else if (p === "/api/client/companies") data = { companies: groups, activeCompanyId: null };
        else if (p === "/api/client/quotes") {
          if (workspace === "a" && denied) return route.fulfill({ status: 403, headers: { "X-Client-Workspace-Denied": "true" }, json: { message: "Membership revoked" } });
          if (workspace === "a" && delayA) await new Promise(resolve => setTimeout(resolve, 800));
          data = { quotes: [quote(workspace)] };
        } else if (p === "/api/client/dashboard") data = { user, quotes: [quote(workspace)], stats: { totalQuotes: 1, activeQuotes: 0, pendingQuotes: 1, completedQuotes: 0 } };
        else if (p.startsWith("/api/client/quotes/")) {
          const id = p.split("/").pop();
          if (id !== `quote-${workspace}`) return route.fulfill({ status: 403, json: { message: "Wrong workspace" } });
          data = { quote: { ...quote(workspace), canAct: workspace !== "b", inventoryItems: [] } };
        } else if (p === "/api/client/companies/memberships") data = { memberships: [] };
        else if (p === "/api/addresses") data = { addresses: [{ id: `address-${workspace}`, label: `${workspace} address`, fullAddress: `${workspace} street` }] };
        else if (p.includes("status") || p.includes("categories") || p.includes("addons") || p.includes("services")) data = [];
        await route.fulfill({ json: data }).catch(() => {});
      });
      await page.goto(`${origin}/dashboard/company`);
      await page.locator("#client-workspace").waitFor();
      await page.getByRole("textbox", { name: /Company name|Nombre de empresa/ }).fill("Empresa A");
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: /^(Create company|Crear empresa)$/ }).click();
      await page.locator("#client-workspace option[value=a]").waitFor({ state: "attached" });
      assert.equal(creates, 1);
      assert.equal(await page.locator("#client-workspace").inputValue(), "personal");
      await page.goto(`${origin}/dashboard/quotes`);
      await page.getByText("FOLIO-personal", { exact: true }).waitFor();
      // Shell node must survive both context switches.
      await page.locator("header").first().evaluate(node => { (node as any).__workspaceMarker = true; });
      await page.locator("#client-workspace").selectOption("a");
      await page.getByText("FOLIO-a", { exact: true }).waitFor();
      assert.equal(await page.getByText("FOLIO-personal", { exact: true }).count(), 0);
      assert.equal(await page.locator("header").first().evaluate(node => !!(node as any).__workspaceMarker), true);
      await page.locator("#client-workspace").selectOption("b");
      await page.getByText("FOLIO-b", { exact: true }).waitFor();
      await page.reload();
      await page.getByText("FOLIO-b", { exact: true }).waitFor();
      assert.equal(await page.locator("#client-workspace").inputValue(), "b");
      await page.goto(`${origin}/dashboard/quotes/quote-a?workspace=b`);
      await page.getByRole("heading", { name: /couldn't find|No encontramos/ }).waitFor();
      assert.equal(await page.getByText("a origin", { exact: true }).count(), 0);
      // New context gets a fresh read; the retired request cannot refill it.
      delayA = true;
      await page.goto(`${origin}/dashboard/quotes?workspace=a`);
      await page.locator("#client-workspace").selectOption("b");
      await page.getByText("FOLIO-b", { exact: true }).waitFor();
      await page.waitForTimeout(900);
      assert.equal(await page.getByText("FOLIO-a", { exact: true }).count(), 0);
      delayA = false;
      await page.goto(`${origin}/dashboard/saved?workspace=a`);
      await page.getByTestId("button-add-address").click();
      await page.getByTestId("input-address-label").fill("Private unsaved office");
      // Close the dialog without saving, then any remaining dirty work warns.
      await page.keyboard.press("Escape");
      let warned = false;
      page.once("dialog", async dialog => { warned = true; await dialog.dismiss(); });
      await page.locator("#client-workspace").selectOption("b");
      assert.equal(warned, true);
      assert.equal(await page.locator("#client-workspace").inputValue(), "a");
      page.once("dialog", dialog => dialog.accept());
      await page.locator("#client-workspace").selectOption("b");
      assert.equal(await page.getByTestId("input-address-label").count(), 0);
      assert.equal(await page.getByTestId("button-add-address").isDisabled(), true);
      // A 403 explicitly retires stale membership context back to Personal.
      denied = true;
      await page.goto(`${origin}/dashboard/quotes?workspace=a`);
      await page.getByText("FOLIO-personal", { exact: true }).waitFor();
      assert.equal(await page.locator("#client-workspace").inputValue(), "personal");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

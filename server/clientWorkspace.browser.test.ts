import test from "node:test";
import { selectPlatformOption, capturePlatformOptions } from "./testSupport/platformSelect";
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
    esbuild: { jsxDev: false },
    define: { "process.env.NODE_ENV": JSON.stringify("production"),
      "import.meta.env.VITE_CLERK_PUBLISHABLE_KEY": JSON.stringify("pk_test_c3ludGhldGljLmNsZXJrLmFjY291bnRzLmRldiQ") },
    plugins: [{
      name: "workspace-fixture-provider", enforce: "pre",
      resolveId(source) { if (source.startsWith("@clerk/react")) return "\0workspace-clerk"; },
      transform(code, id) {
        if (id.endsWith("/lib/i18n.ts"))
          return code.replace('lng: "es",', 'lng: window.localStorage.getItem("workspace-fixture-language") || "es",');
      },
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
    for (const language of (process.env.WORKSPACE_TEST_LANGUAGE ? [process.env.WORKSPACE_TEST_LANGUAGE] : ["en", "es"])) {
      const context = await browser.newContext({ viewport: { width: language === "es" ? 390 : 1280, height: 844 } });
      await context.addInitScript(lang => { localStorage.setItem("workspace-fixture-language", lang); }, language);
      const page = await context.newPage();
      const picker = (kind = "client-workspace") => page.getByTestId(kind).filter({ visible: true });
      const drawer = page.getByRole("dialog", { name: /Dashboard navigation|Navegación del panel/ });
      const openDrawer = async () => {
        if (language === "es" && !await drawer.isVisible()) {
          await page.locator('[role="dialog"]').waitFor({ state: "detached" });
          await page.getByRole("button", { name: "Toggle navigation menu" }).click();
          await drawer.waitFor();
        }
      };
      const closeDrawer = async () => {
        if (language === "es") {
          // A closing portaled menu can still own Escape and aria-hide the
          // drawer during its exit animation. Wait for that layer to retire.
          await page.locator('[role="menu"]').waitFor({ state: "detached" });
          await page.keyboard.press("Escape");
          await page.locator('[role="dialog"]').waitFor({ state: "detached" });
          await page.getByRole("button", { name: "Toggle navigation menu" }).waitFor();
        }
      };
      const select = async (id: string, kind = "client-workspace") => {
        await openDrawer();
        const trigger = picker(kind);
        await trigger.click();
        const option = page.locator(`[role=menuitemradio][data-company-id="${id}"]`);
        await option.waitFor({ timeout: 5000 }).catch(async error => {
          console.error("Selector failed", { id, kind, groups, body: await page.locator("body").innerText(), expanded: await trigger.getAttribute("aria-expanded") });
          throw error;
        });
        await option.click();
        await page.locator('[role="menu"]').waitFor({ state: "detached" });
        await closeDrawer();
      };
      const selected = async (kind = "client-workspace") => {
        await openDrawer();
        const value = await picker(kind).getAttribute("data-selected");
        await closeDrawer();
        return value;
      };
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      let groups: any[] = [];
      let delayA = false;
      let denied = false;
      let membershipError = false;
      let creates = 0;
      let moverGroups: any[] = [];
      let selectedMover = "ma";
      let delayMover = false;
      const moverWrites: string[] = [];
      const user = { id: "client-fixture", fullName: "Synthetic Client", email: "client@example.test", roles: [{ role: "client", isActive: true }], userType: "client", platformRoles: [], effectivePermissions: [] };
      const quote = (workspace: string) => ({ id: `quote-${workspace}`, quoteNumber: `FOLIO-${workspace}`, fromAddress: `${workspace} origin`, toAddress: `${workspace} destination`, workflowStatus: "intake", homeSize: "medium", createdAt: "2026-01-01" });
      await context.route("**/api/**", async route => {
        const request = route.request();
        const p = new URL(request.url()).pathname;
        const workspace = request.headers()["x-client-workspace"] || "personal";
        let data: any = {};
        if (p === "/api/impersonate/current") data = { user: { ...user, roles: [...user.roles, ...(moverGroups.length ? [{ role: "mover", isActive: true, source: "membership" }] : [])] }, isImpersonated: false };
        else if (p === "/api/auth/user") data = user;
        else if (p === "/api/partner/companies") {
          const id = request.headers()["x-partner-company"] || selectedMover;
          data = { companies: moverGroups, activeCompanyId: moverGroups.some(x => x.company.id === id) ? id : null };
        } else if (p === "/api/partner/companies/active") {
          selectedMover = request.postDataJSON().companyId;
          data = { activeCompanyId: selectedMover };
        } else if (p === "/api/partner/company") {
          const id = request.headers()["x-partner-company"];
          assert.ok(id, "All Mover page reads and writes carry explicit company scope");
          if (request.method() === "PATCH") { moverWrites.push(id); data = {}; }
          else {
            if (id === "ma" && delayMover) await new Promise(resolve => setTimeout(resolve, 800));
            data = { ...moverGroups.find(x => x.company.id === id), company: {
              ...moverGroups.find(x => x.company.id === id)?.company, description: `Description ${id}`,
              serviceAreas: [], moveTypes: [], vehicleTypes: [],
            } };
          }
        } else if (p === "/api/client/companies" && request.method() === "POST") {
          creates++;
          const group = { company: { id: "a", name: request.postDataJSON().name, classification: "client", isActive: true }, membership: { id: "ma", role: "owner", status: "active" } };
          groups = [group];
          return route.fulfill({ status: 201, json: { company: group.company } });
        } else if (p === "/api/client/companies") {
          if (membershipError) return route.fulfill({ status: 503, json: { message: "Verification failed" } });
          data = { companies: groups, activeCompanyId: null };
        }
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
      await page.getByRole("heading", { name: language === "es" ? "Empresa y equipo" : "Company & team", exact: true }).waitFor();
      assert.equal(await page.getByTestId("client-workspace").count(), 0, "Personal alone has no selector wrapper");
      assert.equal(creates, 0, "Opening the dashboard or Company & team never creates a company");
      await page.getByRole("textbox", { name: /Company name|Nombre de empresa/ }).fill("Empresa A", { timeout: 10000 }).catch(async error => {
        console.error("Workspace page failed", await page.locator("body").innerText(), errors);
        throw error;
      });
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: /^(Create company|Crear empresa)$/ }).click();
      await openDrawer();
      await picker().waitFor();
      const sidebar = language === "es" ? page.getByRole("dialog") : page.locator("aside");
      assert.equal(await sidebar.locator("nav a").last().getAttribute("href"), "/dashboard/company", "Company & team remains the final destination");
      assert.equal(await page.locator("main").getByTestId("client-workspace").count(), 0, "No duplicate company selector above page content");
      await picker().click();
      assert.equal(await page.getByRole("menuitemradio").count(), 2, "One client company plus Personal enables switching");
      assert.equal(await page.locator('[data-company-id="personal"]').getAttribute("aria-checked"), "true");
      await page.keyboard.press("Escape");
      await closeDrawer();
      assert.equal(creates, 1);
      assert.equal(await selected(), "personal");
      groups.push({ company: { id: "b", name: "Empresa B con un nombre muy largo que debe permanecer legible en todos los tamaños de pantalla", classification: "client", isActive: true }, membership: { id: "mb", role: "viewer", status: "active" } });
      await page.waitForResponse(response => new URL(response.url()).pathname === "/api/client/companies", { timeout: 20000 });
      await openDrawer();
      await picker().click();
      assert.equal(await page.getByRole("menuitemradio").count(), 3, "Membership polling refreshes choices without a route reload");
      await page.keyboard.press("Escape");
      await closeDrawer();
      await page.goto(`${origin}/dashboard/quotes`);
      await page.getByText("FOLIO-personal", { exact: true }).waitFor();
      // Shell node must survive both context switches.
      await page.locator("header").first().evaluate(node => { (node as any).__workspaceMarker = true; });
      await select("a");
      await page.getByText("FOLIO-a", { exact: true }).waitFor();
      assert.equal(await page.getByText("FOLIO-personal", { exact: true }).count(), 0);
      assert.equal(await page.locator("header").first().evaluate(node => !!(node as any).__workspaceMarker), true);
      await page.goto(`${origin}/dashboard/company?workspace=a`);
      const companyRole = page.getByRole("combobox", { name: language === "es" ? "Rol de empresa" : "Company role", exact: true });
      await companyRole.waitFor();
      await capturePlatformOptions(companyRole, `client-company-${language}`);
      await selectPlatformOption(companyRole, "admin");
      await page.getByRole("textbox", { name: language === "es" ? "Correo del miembro" : "Member email", exact: true }).fill("unsaved@example.test");
      let roleWarned = false;
      page.once("dialog", async dialog => { roleWarned = true; await dialog.dismiss(); });
      await select("b");
      assert.equal(roleWarned, true, "Styled role changes retain workspace dirty-form protection");
      assert.equal(await selected(), "a");
      page.once("dialog", dialog => dialog.accept());
      await select("b");
      assert.equal(await companyRole.count(), 0, "Viewer workspace cannot retain the prior invitation role");
      await select("a");
      await companyRole.waitFor();
      assert.equal(await companyRole.getAttribute("data-value"), "member");
      assert.equal(await page.getByRole("textbox", { name: language === "es" ? "Correo del miembro" : "Member email", exact: true }).inputValue(), "");
      await page.goto(`${origin}/dashboard/quotes?workspace=a`);
      await page.getByText("FOLIO-a", { exact: true }).waitFor();
      await select("b");
      await page.getByText("FOLIO-b", { exact: true }).waitFor();
      await openDrawer();
      await page.screenshot({ path: `/tmp/client-workspace-sidebar-${language}.png` });
      await closeDrawer();
      await page.reload();
      await page.getByText("FOLIO-b", { exact: true }).waitFor();
      assert.equal(await selected(), "b");
      await select("personal");
      await page.getByText("FOLIO-personal", { exact: true }).waitFor();
      await page.goto(`${origin}/dashboard/quotes/quote-a?workspace=b`);
      await page.getByRole("heading", { name: /couldn't find|No encontramos/ }).waitFor();
      assert.equal(await page.getByText("a origin", { exact: true }).count(), 0);
      // New context gets a fresh read; the retired request cannot refill it.
      delayA = true;
      await page.goto(`${origin}/dashboard/quotes?workspace=a`);
      await select("b");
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
      await select("b");
      assert.equal(warned, true);
      assert.equal(await selected(), "a");
      page.once("dialog", dialog => dialog.accept());
      await select("b");
      assert.equal(await page.getByTestId("input-address-label").count(), 0);
      assert.equal(await page.getByTestId("button-add-address").isDisabled(), true);
      // A 403 retires stale context without silently opening another workspace.
      denied = true;
      await page.goto(`${origin}/dashboard/quotes?workspace=a`);
      await page.getByText(/selected workspace is unavailable|No tienes acceso al espacio/).waitFor();
      assert.equal(await page.getByText("FOLIO-personal", { exact: true }).count(), 0);
      await page.getByRole("button", { name: /Open Personal|Abrir Personal/ }).click();
      await page.getByText("FOLIO-personal", { exact: true }).waitFor();
      assert.equal(await selected(), "personal");
      membershipError = true;
      await page.reload();
      await page.getByRole("alert").filter({ hasText: /Could not verify company access|No se pudo verificar el acceso/ }).waitFor();
      assert.equal(await page.getByTestId("client-workspace").count(), 0);
      membershipError = false;
      await page.getByRole("button", { name: /Retry verification|Reintentar verificación/ }).click();
      await openDrawer();
      await picker().waitFor();
      await closeDrawer();
      denied = false;
      await select("a");
      await page.getByText("FOLIO-a", { exact: true }).waitFor();
      groups = groups.filter(x => x.company.id !== "a");
      await page.getByText(/selected workspace is unavailable|No tienes acceso al espacio/).waitFor({ timeout: 20000 });
      assert.equal(await selected(), "a", "Revocation retains unavailable selection rather than opening another company");
      await select("b");
      await page.getByText("FOLIO-b", { exact: true }).waitFor();
      // Linking makes the existing profile available; company selection is separate.
      const mover = (id: string, role: string) => ({ company: { id, companyName: `Mover ${id}`,
        partnerStatus: "active", onboardingComplete: true }, membership: { id: `member-${id}`, role, status: "active" },
        permissions: role === "operative" ? ["own:read", "assigned-jobs:read"] : ["company:read", "company:manage", "fleet:manage", "dispatch:manage", "availability:manage"] });
      moverGroups = [mover("ma", "owner"), mover("mb", "admin")];
      user.roles.push({ role: "mover", isActive: true });
      await page.goto(`${origin}/mover/dashboard/profile?partnerCompany=ma`);
      await page.getByText("Description ma", { exact: true }).waitFor();
      const moverPicker = picker("mover-company");
      await openDrawer();
      assert.equal(await moverPicker.count(), 1);
      assert.equal(await page.locator("header").first().getByTestId("mover-company").count(), 0);
      await closeDrawer();
      await page.locator("header").first().evaluate(node => { (node as any).__moverMarker = true; });
      await select("mb", "mover-company");
      await page.getByText("Description mb", { exact: true }).waitFor();
      assert.equal(await page.getByText("Description ma", { exact: true }).count(), 0);
      assert.equal(await page.locator("header").first().evaluate(node => !!(node as any).__moverMarker), true);
      if (language === "en") {
        await page.getByRole("button", { name: "Collapse sidebar" }).click();
        assert.equal(await moverPicker.isVisible(), true, "Collapsed navigation retains usable selection");
        await moverPicker.focus();
        await page.keyboard.press("Enter");
        await page.getByRole("menuitemradio").first().waitFor();
        await page.keyboard.press("Escape");
      } else {
        await page.getByRole("button", { name: "Toggle navigation menu" }).click();
        await page.getByRole("dialog").getByRole("button", { name: /SOCIO|PARTNER/ }).waitFor();
        await page.keyboard.press("Escape");
      }
      await page.reload();
      await page.getByText("Description mb", { exact: true }).waitFor();
      assert.equal(await selected("mover-company"), "mb");
      delayMover = true;
      await page.goto(`${origin}/mover/dashboard/profile?partnerCompany=ma`);
      await select("mb", "mover-company");
      await page.getByText("Description mb", { exact: true }).waitFor();
      await page.waitForTimeout(900);
      assert.equal(await page.getByText("Description ma", { exact: true }).count(), 0);
      delayMover = false;
      await page.getByRole("button", { name: /Edit|Editar/ }).first().click();
      await page.getByRole("dialog").locator("textarea").fill("Unsaved company B description");
      await page.keyboard.press("Escape");
      let moverWarned = false;
      page.once("dialog", async dialog => { moverWarned = true; await dialog.dismiss(); });
      await select("ma", "mover-company");
      assert.equal(moverWarned, true);
      assert.equal(await selected("mover-company"), "mb");
      page.once("dialog", dialog => dialog.accept());
      await select("ma", "mover-company");
      await page.getByText("Description ma", { exact: true }).waitFor();
      await select("mb", "mover-company");
      await page.getByText("Description mb", { exact: true }).waitFor();
      // Another tab has its own URL scope, regardless of session selection.
      const secondTab = await context.newPage();
      await secondTab.goto(`${origin}/mover/dashboard/profile?partnerCompany=ma`);
      await secondTab.getByText("Description ma", { exact: true }).waitFor();
      await secondTab.getByRole("button", { name: /Edit|Editar/ }).first().click();
      await secondTab.getByRole("dialog").locator("textarea").fill("Scoped write from another tab");
      await secondTab.getByRole("dialog").getByRole("button", { name: /^(Save|Guardar)$/ }).click();
      await secondTab.getByRole("dialog").waitFor({ state: "hidden" });
      assert.equal(await selected("mover-company"), "mb");
      await secondTab.close();
      // Revocation is an honest selection state, never a fallback record.
      moverGroups = [mover("ma", "owner")];
      await page.reload();
      await page.getByRole("heading", { name: /Choose a company|Selecciona una empresa/ }).waitFor();
      assert.equal(await moverPicker.count(), 0, "One eligible Mover company is not an interactive picker");
      assert.equal(await page.getByText("Description ma", { exact: true }).count(), 0);
      await page.getByRole("button", { name: /Mover ma.*Open|Mover ma.*Abrir/ }).click();
      await page.getByText("Description ma", { exact: true }).waitFor();
      assert.equal(await moverPicker.count(), 0);
      moverGroups = [];
      await page.reload();
      await page.getByText(/No companies are available|No hay empresas disponibles/).waitFor();
      assert.equal(await page.getByTestId("mover-company").count(), 0);
      assert.equal(await page.getByTestId("active-mover-company").count(), 0);
      // Client context is independent and Personal always remains reachable.
      await page.goto(`${origin}/dashboard/quotes?workspace=b`);
      await page.getByText("FOLIO-b", { exact: true }).waitFor();
      await openDrawer();
      await picker().click();
      assert.equal(await page.getByRole("menuitemradio").count(), 2);
      await page.keyboard.press("Escape");
      if (language === "en") {
        await page.getByRole("button", { name: "Collapse sidebar" }).click();
        await picker().focus();
        await page.keyboard.press("Enter");
        await page.getByRole("menuitemradio", { name: "Personal", exact: true }).waitFor();
        await page.keyboard.press("Escape");
      }
      await closeDrawer();
      assert.deepEqual(moverWrites, ["ma"], "The other tab wrote only into its own company");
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

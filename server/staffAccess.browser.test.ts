import { selectPlatformOption, platformOptions } from "./testSupport/platformSelect";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { STAFF_RESERVED_ES } from "@shared/staffAccess";

test("real staff application and reviewer components: submit, wait, assign role, deny/reapply, and restricted mobile states", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "staff-access-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "cache"),
    plugins: [{ name: "isolated-staff-test-identity", enforce: "pre", load(id) {
      // Test-only module substitution, never an application auth bypass.
      if (id.includes("/client/src/hooks/useAuth.")) return `
        export function useAuth() { return {clerkSignedIn:true,identityError:null,refetch:async()=>{},retryIdentity:async()=>{},logout:async()=>{}}; }
        export function useCurrentIdentity() { return {isLoading:false,data:{user:{fullName:"Synthetic employee"}}}; }
        export function currentIdentityQueryKey(sessionId) { return ["/api/impersonate/current",sessionId]; }
      `;
    } }],
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get("/__staff-fixture", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/staffAccessBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1120, height: 850 } });
  let eligible = true, credentialReady = true, alreadyStaff = false, canReview = true;
  let application: any = null, requests: any[] = [];
  const submissions: any[] = [], approvals: any[] = [], denials: any[] = [], errors: string[] = [];
  await context.route("**/api/**", async route => {
    const req = route.request(), pathname = new URL(req.url()).pathname;
    let json: any;
    if (pathname === "/api/staff-access/status")
      json = { eligible, credentialReady, alreadyStaff, email: eligible ? "staff@u-storage.com.mx" : "ordinary@example.test", application, reservedMessage: STAFF_RESERVED_ES };
    else if (pathname === "/api/staff-access/reviewer")
      json = { canReview, roles: canReview ? [{ slug: "staff_test_quotes", name: "Cotizaciones" }] : [] };
    else if (pathname.endsWith("/approve")) {
      approvals.push(req.postDataJSON()); requests = [];
      application = { ...application, status: "approved" }; alreadyStaff = true; json = { application };
    } else if (pathname.endsWith("/deny")) {
      denials.push(req.postDataJSON()); requests = [];
      application = { ...application, status: "denied", reviewNotes: req.postDataJSON().reason };
      json = { application };
    } else if (req.method() === "POST") {
      submissions.push(req.postDataJSON());
      application = { ...req.postDataJSON(), id: "synthetic-request", email: "staff@u-storage.com.mx",
        status: "pending", createdAt: "2026-10-16T00:00:00Z" };
      requests = [application]; json = { application };
    } else json = { requests };
    return route.fulfill({ json });
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  const url = `http://127.0.0.1:${address.port}/__staff-fixture`;
  try {
    await page.goto(url);
    await page.getByLabel("Nombre completo").waitFor({ timeout: 10_000 }).catch(async error => {
      console.error("Synthetic staff fixture", { errors, text: await page.locator("body").innerText() });
      throw error;
    });
    await page.getByLabel("Nombre completo").fill("Synthetic employee");
    await page.getByRole("button", { name: "Enviar solicitud", exact: true }).click();
    await page.getByText("Solicitud en revisión", { exact: true }).waitFor();
    assert.equal(submissions.length, 1);
    assert.equal(submissions[0].email, undefined, "email comes from server evidence, never the form");
    assert.equal(await page.getByLabel("Nombre completo").count(), 0);
    await page.goto(`${url}?review=1`);
    const approve = page.getByRole("button", { name: "Aprobar con este rol", exact: true });
    await approve.waitFor();
    assert.equal(await approve.isDisabled(), true);
    await selectPlatformOption(page.getByLabel("Rol de plataforma requerido"), "staff_test_quotes");
    await approve.click();
    await page.waitForFunction(() => !document.querySelector("select"));
    assert.deepEqual(approvals, [{ roleSlug: "staff_test_quotes" }]);
    await page.goto(url);
    await page.getByRole("link", { name: "Entrar al espacio de trabajo" }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Entrar al espacio de trabajo" }).getAttribute("href"), "/admin/dashboard");
    alreadyStaff = false; application.status = "pending"; requests = [application];
    await page.goto(`${url}?review=1`);
    const deny = page.getByRole("button", { name: "Rechazar solicitud", exact: true });
    await deny.waitFor();
    assert.equal(await deny.isDisabled(), true);
    await page.getByLabel("Motivo del rechazo").fill("Confirmar con tu gerente.");
    await deny.click();
    await page.waitForFunction(() => !document.querySelector("select"));
    assert.deepEqual(denials, [{ reason: "Confirmar con tu gerente." }]);
    await page.goto(url);
    await page.getByText("Confirmar con tu gerente.", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Enviar una nueva solicitud", exact: true }).click();
    await page.getByLabel("Nombre completo").waitFor();
    application.status = "superseded";
    await page.goto(url);
    await page.getByText("Solicitud sustituida por asignación administrativa directa", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Nombre completo").count(), 0);
    assert.equal(await page.getByRole("button", { name: "Enviar una nueva solicitud", exact: true }).count(), 0);
    eligible = false;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(url);
    await page.getByText(STAFF_RESERVED_ES, { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Nombre completo").count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.goto(`${url}?lang=en`);
    await page.getByText("This space is reserved for U-Storage and U-Storage Go staff.", { exact: true }).waitFor();
    eligible = true; credentialReady = false;
    await page.goto(url);
    await page.getByText("Verifica tu correo para continuar", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Nombre completo").count(), 0);
    canReview = false;
    await page.goto(`${url}?review=1`);
    await page.waitForLoadState("networkidle");
    assert.equal(await page.locator("[data-platform-select]").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close(); await browser.close();
    await vite.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

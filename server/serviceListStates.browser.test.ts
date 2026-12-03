import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";

test("Servicios distinguishes a failed load from zero services and retries deliberately", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-list-states-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get(["/admin/dashboard/services/:serviceId", "/admin/dashboard/services"], async (req, res) => {
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root" data-persistent-dashboard></div><script type="module" src="/@fs/${path.resolve("server/testSupport/paidHandoffBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  let mode: "fail" | "empty" | "rows" = "fail", listRequests = 0;
  const views: string[] = [];
  const row = { id: "visible-service", serviceNumber: "USG-000007", quoteId: "visible-quote", quoteNumber: "QUOTE-VISIBLE",
    stage: "confirmed", customerName: "Visible customer", snapshot: {}, unavailable: ["confirmation_evidence", "price_adjustments"] };
  await context.route("**/*", async route => {
    const url = new URL(route.request().url()), p = url.pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic-session" } });
    if (!p.startsWith("/api/")) return route.continue();
    if (p === "/api/admin/services/numbering-compatibility")
      return route.fulfill({ json: { total: 1, numbered: 1, historical_unnumbered: 0, installed: true, sequence_installed: true } });
    if (p === "/api/admin/services") {
      listRequests++; views.push(url.searchParams.get("view") || "");
      if (mode === "fail") return route.fulfill({ status: 500, json: { code: "SERVICE_OPERATION_FAILED", message: "synthetic" } });
      return route.fulfill({ json: { services: mode === "rows" ? [row] : [] } });
    }
    if (p === "/api/admin/services/visible-service") return route.fulfill({ json: {
      unavailable: row.unavailable, amendments: { items: [], unavailable: true },
      preparation: { version: 0, ready: false, nextResponsibleTeam: "operations", teams: { operations: { items: {}, blockers: [], approval: null, valid: false }, cx: { items: {}, blockers: [], approval: null, valid: false } } },
      service: { ...row, fulfillment: { originalReservation: null, originalReservationAvailable: false } },
      quote: { id: "visible-quote" }, checklist: [], timeline: [], resources: [], assignment: null } });
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "admin-fixture", fullName: "Staff fixture", email: "admin@example.test",
      roles: [{ role: "super_admin" }], platformRoles: ["super_admin"], activePlatformRole: "super_admin", effectivePermissions: ["*"] } } });
    if (p === "/api/admin/dispatch/quotes/visible-quote/detail")
      return route.fulfill({ json: { quote: { id: "visible-quote", commercialStage: "confirmed", workflowMode: "dispatch" }, assignments: [] } });
    if (p.endsWith("/commercial")) return route.fulfill({ json: { stage: "confirmed", completion: null, safeguards: { fullyPaid: true }, transitions: [], audit: [] } });
    if (p.endsWith("/finance")) return route.fulfill({ json: { offer: null, receipts: [], followups: [], exceptions: [],
      received: "0.00", verified: "0.00", balance: "0.00", canOperate: false, canVerify: false, additionalCharges: { charges: [], receipts: [], events: [] } } });
    if (p.endsWith("/review-workspace")) return route.fulfill({ json: { editable: false } });
    if (p.endsWith("/addon-catalog")) return route.fulfill({ json: { addOns: [] } });
    if (p.endsWith("/attachments")) return route.fulfill({ json: { attachments: [] } });
    if (p.endsWith("/branches")) return route.fulfill({ json: { branches: [] } });
    if (p.endsWith("/eligible-owners")) return route.fulfill({ json: { teamMembers: [] } });
    if (p.endsWith("/partner-workspace")) return route.fulfill({ status: 404, json: { message: "none" } });
    return route.fulfill({ json: [] });
  });
  const page = await context.newPage();
  const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
  try {
    await page.goto(`http://127.0.0.1:${address.port}/admin/dashboard/services?lang=es&workspace=admin-customer-care`);
    const failure = page.getByTestId("services-load-error");
    await failure.waitFor();
    await failure.getByText("No se pudieron cargar los servicios.", { exact: true }).waitFor();
    assert.equal(await page.getByText("No hay servicios para este filtro.", { exact: true }).count(), 0, "a failure is not an empty list");
    assert.equal(await page.getByTestId("tab-services").getByText("0", { exact: true }).count(), 0, "a failure shows no zero count");
    assert.equal(listRequests, 1, "no automatic retry loop");

    // Retry is deliberate; a still-failing request keeps the error visible.
    await page.getByTestId("services-retry").click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="services-retry"]')?.hasAttribute("disabled"));
    await failure.waitFor();
    assert.equal(listRequests, 2);

    mode = "empty";
    await page.getByTestId("services-retry").click();
    await page.getByText("No hay servicios para este filtro.", { exact: true }).waitFor();
    assert.equal(await failure.count(), 0);
    await page.getByTestId("tab-services").getByText("0", { exact: true }).waitFor();

    mode = "rows";
    await page.reload();
    await page.getByText("USG-000007", { exact: true }).waitFor();
    await page.getByTestId("tab-services").getByText("1", { exact: true }).waitFor();
    assert.ok(views.every(view => view === "all"));
    row.stage = "operations_preparing";
    await page.reload();
    await page.getByRole("row").filter({ hasText: "USG-000007" }).getByText("Preparación Operaciones", { exact: true }).waitFor();
    await page.getByRole("combobox", { name: "Filtrar servicios" }).click();
    await page.getByRole("option", { name: "Preparación Operaciones", exact: true }).click();
    assert.equal(new URL(page.url()).searchParams.get("stage"), "operations_preparing");
    await page.getByTestId("tab-services").getByText("1", { exact: true }).waitFor();
    await page.getByText("Visible customer", { exact: true }).click();
    await page.waitForURL(url => url.pathname === "/admin/dashboard/services/visible-service" && url.searchParams.get("workspace") === "admin-customer-care");
    await page.getByRole("heading", { name: /USG-000007/ }).waitFor();
    await page.getByRole("tab", { name: "Todos los detalles", exact: true }).click();
    await page.getByTestId("service-unavailable-facts").getByText(/evidencia de confirmación al cliente, ajustes de precio/).waitFor();
    await page.getByText("Atención al cliente · Servicios", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Page errors", errors); console.error((await page.locator("body").innerText()).slice(0, 3000)); throw error;
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true });
  }
});

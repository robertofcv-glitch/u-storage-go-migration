import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import { PLATFORM_CAPABILITIES as C } from "@shared/platformAdmin";
import { initialServiceWorkingDetails } from "@shared/serviceWorkingDetails";

test("service entry and editable preparation retain drafts, manual reviews, financial authority and mobile layout", { timeout: 240_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-working-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    optimizeDeps: { entries: [path.resolve("server/testSupport/paidHandoffBrowser.tsx")] },
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/admin/dashboard/services/prep", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/paidHandoffBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors: string[] = [], writes: any[] = [];
  page.on("pageerror", e => errors.push(e.stack || e.message));
  let permissions = [C.SERVICE_READ, C.SERVICE_CX_PREPARE] as string[];
  let service: any, working: any, preparation: any, financeReads = 0, forceConflict = false;
  const reset = () => {
    service = { id: "prep", quoteId: "source", serviceNumber: "USG-SYNTHETIC", stage: "confirmed",
      snapshot: { contact: { name: "Synthetic customer", email: "synthetic@example.test", phone: "5511112222" },
        addresses: { from: "Saved origin", to: "Saved destination" },
        serviceStart: "2026-10-01T15:00:00-06:00", timezone: "America/Mexico_City",
        commercialTerms: { amount: "1000.00", currency: "MXN" },
        inventory: [{ id: "box", itemName: "Saved box", category: "boxes", room: null, quantity: 1 }] } };
    working = initialServiceWorkingDetails(service, {});
    preparation = { workspaceAvailable: true, version: 0, workingDetails: working, ready: false,
      nextResponsibleTeam: "cx", teams: { cx: { blockers: ["preparation:customer_contact"], items: {} }, operations: { blockers: ["missing_assignment"], items: {} } } };
  };
  reset();
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic" } });
    if (!p.startsWith("/api/")) return url.origin === origin ? route.continue() : route.abort();
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "synthetic-cx", fullName: "CX fixture",
      roles: [{ role: "admin" }], activePlatformRole: "fixture-cx", effectivePermissions: permissions } } });
    if (p === "/api/admin/services/prep" && req.method() === "GET")
      return route.fulfill({ json: { service, preparation, quote: { id: "source", commercialStage: "confirmed" }, checklist: [], timeline: [] } });
    if (p.includes("/commands/")) {
      const body = req.postDataJSON(); writes.push({ path: p, ...body });
      if (forceConflict) { forceConflict = false; preparation.version++; return route.fulfill({ status: 409, json: { message: "Service preparation version changed; refresh" } }); }
      if (body.expectedVersion !== preparation.version) return route.fulfill({ status: 409, json: { message: "Service preparation version changed; refresh" } });
      if (body.command === "begin_preparation") service.stage = "preparing";
      else if (body.command === "save_details") { working[body.section] = body.details; delete working.reviews[body.section]; }
      else if (body.command === "review_section") {
        if (body.reviewed) working.reviews[body.section] = { actorId: "synthetic-cx", activeRole: "fixture-cx", at: "2026-11-22T18:00:00Z" };
        else delete working.reviews[body.section];
      }
      preparation.version++;
      return route.fulfill({ json: { serviceId: service.id, stage: service.stage, version: preparation.version, workingDetails: working } });
    }
    if (req.method() !== "GET") { writes.push({ path: p, ...req.postDataJSON() }); return route.fulfill({ json: { ok: true } }); }
    if (p === "/api/inventory-categories") return route.fulfill({ json: [{ id: "boxes", key: "boxes", labelEs: "Cajas", labelEn: "Boxes" }] });
    if (p === "/api/admin/quotes/source/finance") {
      financeReads++;
      return route.fulfill({ json: { offer: { id: "offer", amount: "1000.00", currency: "MXN",
        snapshot: { paymentPolicy: { version: "approved-commercial-v1" } } }, timezone: "America/Mexico_City", commercialStage: "confirmed",
        payable: true, received: "1000.00", verified: "1000.00", balance: "0.00", charges: [], receipts: [], exceptions: [], followups: [], refunds: [],
        canOperate: true, canCreateCharge: true, canVerify: true, canApprove: true,
        quoteReviewVersion: 0, canAmend: true, canManageAdjustments: true, adjustments: { items: [], pending: null, ledger: null } } });
    }
    if (p.endsWith("/detail")) return route.fulfill({ json: { quote: { id: "source" }, assignments: [] } });
    if (p.endsWith("/commercial")) return route.fulfill({ json: { stage: "confirmed", transitions: [], audit: [] } });
    if (p.endsWith("/paid-handoff")) return route.fulfill({ json: { service: null, confirmation: null, receipts: [] } });
    if (p.endsWith("/partner-workspace")) return route.fulfill({ status: 404, json: { message: "No assignment" } });
    if (p.endsWith("/manual-activities")) return route.fulfill({ json: { canManage: false, activities: [] } });
    if (p.endsWith("/timeline")) return route.fulfill({ json: { events: [
      { id: "activity:service:synthetic-entry", occurredAt: "2026-11-22T18:00:00Z", category: "operational",
        title: { es: "Pasó el servicio a preparación", en: "Moved the service to preparation" }, details: [],
        actor: { kind: "staff", name: "CX fixture", availability: "recorded" }, sources: ["activity:service:synthetic-entry"] },
      { id: "activity:synthetic-quote", occurredAt: "2026-11-21T18:00:00Z", category: "commercial",
        title: { es: "Cotización sintética enviada", en: "Synthetic quote sent" }, details: [],
        actor: { kind: "staff", name: "Sales fixture", availability: "recorded" }, sources: ["activity:synthetic-quote"] },
    ], sources: { activity: "ok", history: "ok", audit: "ok", platform: "ok", actors: "ok", service: "ok" } } });
    return route.fulfill({ json: [] });
  });
  const open = async (section: string) => {
    const container = page.getByTestId(`guided-step-${section}`);
    if (await container.getAttribute("aria-expanded") !== "true") await container.click();
    await page.getByTestId(`service-working-section-${section}`).waitFor();
  };
  const save = async (section: string) => {
    const next = preparation.version + 1;
    await page.getByTestId(`service-working-save-${section}`).click();
    await page.locator(`[data-testid="service-working-details-workspace"][data-revision="${next}"]`).waitFor();
  };
  try {
    await page.goto(`${origin}/admin/dashboard/services/prep?lang=es&workspace=admin-customer-care`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("service-begin-preparation").waitFor();
    assert.equal(await page.getByText("Controles operativos", { exact: true }).isVisible(), false);
    assert.equal(await page.getByTestId("later-readiness-area").isVisible(), false);
    assert.equal(await page.getByTestId("service-working-details-workspace").count(), 0);
    await page.getByTestId("service-begin-preparation").dblclick();
    await page.getByTestId("service-working-details-workspace").waitFor();
    assert.equal(writes.filter(item => item.command === "begin_preparation").length, 1);
    assert.equal(await page.locator('[data-testid^="guided-step-"]').count(), 6);
    await open("price");
    await page.locator("#working-proposed-total").fill("1500.00");
    await open("contact");
    await page.locator("#working-contact-phone").fill("5533334444");
    await save("contact");
    assert.equal(await page.getByTestId("service-working-review-contact").isChecked(), false);
    await page.getByTestId("service-working-review-contact").click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="service-working-review-contact"]') as HTMLInputElement)?.checked === true);
    await page.waitForFunction(() => document.querySelector('[data-testid="service-working-review-contact"]')?.getAttribute("disabled") === null);
    await open("price");
    assert.equal(await page.locator("#working-proposed-total").inputValue(), "1500.00", "a sibling save must retain a dirty price proposal");
    await page.locator("#working-service-start").fill("2026-09-01T12:30");
    await save("price");
    assert.match(working.price.serviceStart, /^2026-09-01T18:30/);
    assert.equal(service.snapshot.commercialTerms.amount, "1000.00", "a proposal is not a ledger amendment");
    await open("inventory");
    await page.getByTestId("button-add-inventory-item").click();
    await page.getByTestId("input-new-item-name").fill("Late added box");
    await page.getByTestId("input-new-item-quantity").fill("2");
    await page.getByTestId("button-save-new-item").click();
    await save("inventory");
    assert.equal(working.inventory.items.length, 2);
    assert.equal(service.snapshot.inventory.length, 1);
    assert.equal(writes.some(item => /\/inventory/.test(item.path)), false, "draft inventory must never mutate the accepted quote");
    await open("contact");
    await page.locator("#working-contact-phone").fill("5555556666");
    forceConflict = true;
    await page.getByTestId("service-working-save-contact").click();
    await page.getByTestId("service-working-refresh-stale").waitFor();
    assert.equal(await page.locator("#working-contact-phone").inputValue(), "5555556666", "errors preserve drafts");
    assert.equal(await page.getByTestId("service-working-save-contact").isDisabled(), true);
    await page.getByTestId("service-working-refresh-stale").click();
    await page.waitForFunction(() => (document.querySelector("#working-contact-phone") as HTMLInputElement)?.value === "5533334444");
    await open("delivery");
    assert.equal(await page.getByText("Abrir herramientas autorizadas de ajustes y pagos", { exact: true }).count(), 0, "CX preparation alone is not financial authority");
    permissions = ["*"];
    await page.reload();
    await page.getByTestId("service-working-details-workspace").waitFor();
    await open("delivery");
    await page.getByText("Abrir herramientas autorizadas de ajustes y pagos", { exact: true }).click();
    await page.getByText("Ofertas, pagos y ajustes", { exact: true }).waitFor();
    assert.ok(financeReads > 0);
    await page.getByRole("tab", { name: "Actividad e historial" }).click();
    await page.getByTestId("shared-service-activity").waitFor();
    await page.getByText("Pasó el servicio a preparación", { exact: true }).waitFor();
    await page.getByText("Cotización sintética enviada", { exact: true }).waitFor();
    assert.equal(await page.getByText("Pasó el servicio a preparación", { exact: true }).count(), 1);
    await page.getByRole("tab", { name: "Espacio de etapa" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await open("contact");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    preparation.workspaceAvailable = false;
    await page.reload();
    await page.getByTestId("service-working-details-unavailable").waitFor();
    await page.getByRole("tab", { name: "Todos los detalles" }).click();
    await page.getByText("Saved origin", { exact: true }).first().waitFor();
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Synthetic preparation browser failure", JSON.stringify({ writes, errors, body: await page.locator("body").innerText().catch(() => "") }));
    throw error;
  } finally {
    await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

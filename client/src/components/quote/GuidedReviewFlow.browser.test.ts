import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";

test("guided confirmations, recalculation, inclusive add-ons and saved preview use real actions", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "guided-review-flow-"));
  const app = express(), server = createServer(app);
  const vite = await (await import("vite")).createServer({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/FinalQuoteReview.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const details = { originAccess: "Piso 1, elevador sí, estacionamiento reservado, acceso libre",
    destinationAccess: "Piso 0, elevador no, estacionamiento de carga, acceso libre",
    agreedHours: "", specialRequirements: "Sin requisitos especiales" };
  const draft: Record<string, any> = {
    amount: "1200.00", currency: "MXN", subtotal: "1200.00", baseSubtotal: "1000.00",
    baseAmount: "1000.00", maneuverAdjustment: "0", pricingReason: "", taxes: "0", fees: "0",
    terms: "Alcance y condiciones previamente aprobados.", exclusions: "No incluye renta de bodega.",
    paymentInstructions: "Instrucciones previamente autorizadas por Finanzas.",
    paymentAuthorization: "Autorización sintética de Finanzas para las instrucciones existentes.",
    paymentProvider: "existing", hostedUrl: "", linkVerification: "", deadline: "",
    deadlineOverrideReason: "", deadlineOverrideEvidence: "", agreedServiceStart: "2030-07-16T09:00",
    serviceTimezone: "America/Mexico_City", policyVersion: "approved-commercial-v1", termsConfirmed: true,
    appliedAncillaryBase: "", originCityId: "origin", destinationCityId: "destination",
    serviceDisambiguation: "", deadlineDisambiguation: "",
  };
  const state: any = {
    quoteReviewVersion: 0, details, contactOutcome: "", calculated: false, calculationState: "unknown",
    checklist: { contact: false, route: false, inventory: false, scope: false, pricing: false, timing: false },
    checkEvidence: {}, missing: [], preparationDraft: draft, offers: [], guidedPriceEvidence: null,
    appointmentSetup: { pickup: { city: "Origen", timezone: "America/Mexico_City" },
      destination: { city: "Destino", timezone: "America/Mexico_City" }, needsReview: false },
    standardDefaults: { ...draft },
    estimateHistory: { original: { low: "800", high: "1400", currency: "MXN" },
      current: { low: "900", high: "1500", currency: "MXN" }, staleChanges: [] },
    ancillary: { selected: [{ id: "packing", identity: "packing", name: "Packing", nameEs: "Empaque",
      pricingMode: "fixed", currency: "MXN", fixedAmount: "200.00", active: true }] },
    delivery: { email: { ready: true, reason: "synthetic" }, whatsapp: { ready: false, reason: "unapproved" } },
  };
  const patches: any[] = [], preparations: any[] = [];
  let calculations = 0;
  await context.route("**/api/**", async route => {
    const request = route.request(), pathname = new URL(request.url()).pathname;
    if (pathname === "/api/scheduling/cities") return route.fulfill({ json: [
      { id: "origin", name: "Origen", timezone: "America/Mexico_City", isActive: true },
      { id: "destination", name: "Destino", timezone: "America/Mexico_City", isActive: true },
    ] });
    if (pathname.endsWith("/sourcing")) return route.fulfill({ json: { required: false, readiness: [], current: null } });
    if (pathname.endsWith("/final-review")) {
      if (request.method() === "PATCH") {
        const body = request.postDataJSON(); patches.push(body);
        state.quoteReviewVersion++;
        state.details = body.details; state.contactOutcome = body.contactOutcome;
        if (body.preparationDraft) state.preparationDraft = body.preparationDraft;
        const keys = body.guidedStep === "inventory" ? ["inventory", "scope"] :
          body.guidedStep === "price" ? ["timing"] : [body.guidedStep];
        for (const key of keys) {
          state.checklist[key] = true;
          state.checkEvidence[key] = { actorId: "synthetic-admin", at: "2030-01-01T12:00:00Z" };
        }
        if (body.guidedStep === "price") state.guidedPriceEvidence = {
          actorId: "synthetic-admin", at: "2030-01-01T12:00:00Z",
        };
        return route.fulfill({ json: { quoteReviewVersion: state.quoteReviewVersion } });
      }
      return route.fulfill({ json: state });
    }
    if (pathname.endsWith("/review-workspace/recalculate")) {
      calculations++; state.calculated = true; state.calculationState = "fresh"; state.checklist.pricing = true;
      state.lastCalculation = { at: "2030-01-01T12:00:00Z", result: { low: 900, high: 1500, currency: "MXN" },
        summary: { truckCount: 1, loaders: 2, hours: 4 } };
      return route.fulfill({ json: { quote: { quoteReviewVersion: ++state.quoteReviewVersion } } });
    }
    if (pathname.endsWith("/final-offers") && request.method() === "POST") {
      preparations.push(request.postDataJSON());
      state.offers = [{ id: "synthetic-offer", version: 1, amount: state.preparationDraft.amount,
        currency: "MXN", deadline: "2030-01-03T12:00:00Z", guidedCurrent: true,
        snapshot: { quote: { contactEmail: "frozen@example.test" }, terms: draft.terms, exclusions: draft.exclusions },
        paymentRequest: { instructions: draft.paymentInstructions }, paymentReadiness: { state: "existing", ready: true },
        deliveryState: "prepared" }];
      return route.fulfill({ json: state.offers[0] });
    }
    return route.fulfill({ json: {} });
  });
  const open = async (step: string) => {
    await page.goto(`http://127.0.0.1:${address.port}/?guidedStep=${step}&lang=en`, { waitUntil: "domcontentloaded" });
    await page.getByTestId(`guided-review-content-${step}`).waitFor();
  };
  try {
    await open("contact");
    assert.equal(patches.length, 0, "opening is not confirmation");
    await page.getByLabel("Call outcome note").fill("Customer confirmed by phone.");
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/final-review") && response.request().method() === "GET"),
      page.getByRole("checkbox", { name: "Contact confirmed", exact: true }).click(),
    ]);
    await page.waitForFunction(() => (document.querySelector('[aria-label="Contact confirmed"]') as HTMLInputElement)?.checked);
    assert.equal(patches.at(-1).guidedStep, "contact");
    await open("route");
    assert.equal(patches.length, 1);
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/final-review") && response.request().method() === "GET"),
      page.getByRole("checkbox", { name: "Route confirmed", exact: true }).click(),
    ]);
    await page.waitForFunction(() => (document.querySelector('[aria-label="Route confirmed"]') as HTMLInputElement)?.checked);
    assert.equal(patches.at(-1).guidedStep, "route");
    await open("inventory");
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/final-review") && response.request().method() === "GET"),
      page.getByRole("checkbox", { name: "Inventory confirmed", exact: true }).click(),
    ]);
    await page.waitForFunction(() => (document.querySelector('[aria-label="Inventory confirmed"]') as HTMLInputElement)?.checked);
    assert.equal(patches.at(-1).guidedStep, "inventory");
    assert.ok(state.checklist.inventory && state.checklist.scope);
    await open("estimate");
    assert.equal(calculations, 0);
    await page.getByRole("button", { name: "Recalculate range", exact: true }).click();
    await page.getByText("Calculation matches the current saved scope.").waitFor();
    assert.equal(calculations, 1);
    assert.ok(state.checklist.pricing);
    await open("price");
    await page.waitForFunction(() => (document.querySelector("#guided-service-amount") as HTMLInputElement)?.value === "1000.00");
    assert.match(await page.getByTestId("guided-tax-inclusive-total").innerText(), /1,200\.00 MXN/);
    assert.equal(await page.getByLabel("Taxes", { exact: true }).count(), 0);
    assert.equal(await page.getByLabel("Fees", { exact: true }).count(), 0);
    await page.locator("#guided-service-amount").fill("1600.00");
    await page.getByLabel("Explain the price outside the current range").waitFor();
    await page.locator("#guided-service-amount").fill("1100.00");
    await page.getByRole("button", { name: "Save price and date", exact: true }).click();
    await page.getByText("Price and date saved", { exact: false }).waitFor();
    const saved = patches.at(-1);
    assert.equal(saved.guidedStep, "price");
    assert.equal(saved.preparationDraft.baseSubtotal, "1100.00");
    assert.equal(saved.preparationDraft.amount, "1300.00", "add-on charged exactly once");
    assert.equal(saved.preparationDraft.subtotal, "1300.00");
    assert.equal(saved.preparationDraft.taxes, "0"); assert.equal(saved.preparationDraft.fees, "0");
    assert.equal(saved.preparationDraft.pricingReason, "");
    await open("delivery");
    await page.getByTestId("guided-prepare-offer").click();
    await page.getByText("frozen@example.test", { exact: false }).first().waitFor();
    assert.equal(preparations.length, 1);
    assert.equal(preparations[0].guided, true);
    assert.equal(preparations[0].amount, "1300.00");
    assert.equal(preparations[0].baseSubtotal, "1100.00");
    assert.equal(preparations[0].deadline, undefined, "validity is owned by the server at preparation");
    state.guidedPriceEvidence = null; state.offers[0].guidedCurrent = false;
    await open("delivery");
    assert.ok(await page.getByTestId("guided-prepare-offer").isDisabled(), "invalidated price must be saved again");
    assert.deepEqual(errors, []);
  } finally {
    await context.close(); await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

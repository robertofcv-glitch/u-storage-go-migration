import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { resolveLocalTime } from "@shared/cityTime";
import { selectPlatformOption } from "../../../../server/testSupport/platformSelect";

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
  // A fresh isolated Vite cache may compile Clerk and calendar dependencies
  // during the first document load. Keep action assertions tightly bounded.
  page.setDefaultNavigationTimeout(60_000);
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
    requestedSchedule: { requestedDate: "2030-07-16", requestedTime: "09:00", availabilityStart: "2030-07-15",
      availabilityEnd: "2030-07-20", preferredDates: ["2030-07-16", "2030-07-18"], blockedDates: ["2030-07-17"],
      timezone: "America/Mexico_City", proposedLocal: "2030-07-16T09:00" },
    standardDefaults: null,
    estimateHistory: { original: { low: "800", high: "1400", currency: "MXN" },
      current: { low: "900", high: "1500", currency: "MXN" }, staleChanges: [] },
    ancillary: { selected: [{ id: "packing", identity: "packing", name: "Packing", nameEs: "Empaque",
      pricingMode: "fixed", currency: "MXN", fixedAmount: "200.00", active: true }] },
    delivery: { email: { ready: true, reason: "synthetic" }, whatsapp: { ready: false, reason: "unapproved" } },
  };
  const patches: any[] = [], preparations: any[] = [];
  const calls: any[] = [], callRecords = new Map<string, any>();
  let loseCallResponse = true;
  let calculations = 0;
  const calculationRequests: any[] = [];
  let failCalculation = false;
  let releaseCalculation: (() => void) | null = null;
  let pauseCalculation = false;
  let cityTimezone = "America/Mexico_City";
  let failNextPriceSave = false, conflictNextPriceSave = false, failNextEdit = false;
  let rejectNextEdit = 0;
  let sourcingState: any = { required: false, readiness: [], current: null };
  let failNextWithdrawal = false, conflictNextWithdrawal = false;
  let pauseWithdrawal = false, releaseWithdrawal: (() => void) | undefined;
  let withdrawalReachedServer: (() => void) | undefined;
  let conflictNextEstimateConfirmation = false;
  let customerSends = 0, selfTests = 0, advanced = false, uncertainSend = false;
  const progressions: any[] = [];
  const reconciliations: any[] = [];
  await context.route("**/api/**", async route => {
    const request = route.request(), pathname = new URL(request.url()).pathname;
    if (pathname.endsWith("/administrative-progression")) {
      if (request.method() === "POST") { progressions.push(request.postDataJSON()); advanced = request.postDataJSON().action === "advance"; }
      return route.fulfill({ json: { available: true, canManage: true, advanced,
        emailRecorded: !!state.offers[0]?.acceptedAt } });
    }
    if (pathname.endsWith("/test-readiness")) return route.fulfill({ json: {
      ready: true, recipient: "reviewer@example.test", intent: "self-test", payloadHash: "frozen-hash", outcome: null,
    } });
    if (pathname.endsWith("/test-send")) { selfTests++; return route.fulfill({ json: { state: "accepted" } }); }
    if (pathname.endsWith("/email-preview")) return route.fulfill({ json: {
      html: "<p>Synthetic exact preview</p>", recipient: "frozen@example.test", recipientName: "Frozen customer",
      version: 1, language: "es", subject: "Synthetic quote", paymentLinkPending: !state.offers[0]?.paymentRequest?.hostedUrl,
    } });
    if (pathname.endsWith("/send")) {
      customerSends++;
      if (uncertainSend) { state.offers[0].deliveryState = "review"; return route.fulfill({ json: { state: "review" } }); }
      state.offers[0].acceptedAt = "2030-01-01T12:00:00Z";
      state.offers[0].deliveryState = "accepted";
      return route.fulfill({ json: { state: "accepted" } });
    }
    if (pathname.endsWith("/payment/bind")) {
      state.offers[0].paymentRequest.method = "toku_bound";
      state.offers[0].paymentReadiness = { state: "bound", ready: true, dispatchReady: true };
      return route.fulfill({ json: { state: "bound" } });
    }
    if (pathname.endsWith("/deactivate")) {
      const body = request.postDataJSON();
      assert.ok(body.evidence.trim().length >= 20);
      reconciliations.push(body);
      state.offers[0].deactivationEvidence = body.evidence;
      state.offers[0].paymentReadiness = { state: "unavailable", ready: false, dispatchReady: false };
      return route.fulfill({ json: { recorded: true, providerEnforced: false } });
    }
    if (pathname === "/api/scheduling/cities") return route.fulfill({ json: [
      { id: "origin", name: "Origen", timezone: cityTimezone, isActive: true },
      { id: "destination", name: "Destino", timezone: "America/Mexico_City", isActive: true },
    ] });
    if (pathname.endsWith("/sourcing")) return route.fulfill({ json: sourcingState });
    if (pathname.endsWith("/manual-sourcing")) return route.fulfill({ json: {
      route: sourcingState.route || null, ready: true, editable: true, blocker: null,
    } });
    if (pathname.endsWith("/final-review/call")) {
      const body = request.postDataJSON(); calls.push(body);
      if (callRecords.has(body.key)) return route.fulfill({ json: { callSummary: state.callSummary } });
      if (body.expectedReviewVersion !== state.quoteReviewVersion || body.expectedCallId !== (state.callSummary?.activityId || null))
        return route.fulfill({ status: 409, json: { message: "CALL_SUMMARY_CHANGED" } });
      state.callSummary = { activityId: crypto.randomUUID(), text: body.text, actorName: "Synthetic reviewer", recordedAt: "2030-01-01T12:00:00Z" };
      callRecords.set(body.key, state.callSummary);
      if (loseCallResponse) { loseCallResponse = false; return route.fulfill({ status: 503, json: { message: "Lost response" } }); }
      return route.fulfill({ json: { callSummary: state.callSummary } });
    }
    if (pathname.endsWith("/final-review")) {
      if (request.method() === "PATCH") {
        const body = request.postDataJSON(); patches.push(body);
        if (body.expectedReviewVersion !== state.quoteReviewVersion)
          return route.fulfill({ status: 409, json: { message: "Review version changed" } });
        if (body.withdraw) {
          if (pauseWithdrawal) await new Promise<void>(resolve => {
            releaseWithdrawal = resolve;
            withdrawalReachedServer?.();
          });
          if (failNextWithdrawal) {
            failNextWithdrawal = false;
            return route.fulfill({ status: 503, json: { message: "Withdrawal unavailable" } });
          }
          if (conflictNextWithdrawal) {
            conflictNextWithdrawal = false;
            state.quoteReviewVersion++;
            state.checklist.route = false;
            return route.fulfill({ status: 409, json: { message: "Review changed" } });
          }
          state.quoteReviewVersion++;
          for (const key of body.withdraw === "inventory" ? ["inventory", "scope"] : [body.withdraw]) {
            state.checklist[key] = false;
            delete state.checkEvidence[key];
          }
          state.offers.forEach((offer: any) => { offer.guidedCurrent = false; });
          return route.fulfill({ json: { quoteReviewVersion: state.quoteReviewVersion } });
        }
        if (body.agreementAction === "edit" && failNextEdit) {
          failNextEdit = false;
          return route.fulfill({ status: 503, json: { message: "Edit unavailable" } });
        }
        if (body.agreementAction === "edit" && rejectNextEdit) {
          const status = rejectNextEdit; rejectNextEdit = 0;
          return route.fulfill({ status, json: { message: "Edit rejected" } });
        }
        if (body.guidedStep === "price" && failNextPriceSave) {
          failNextPriceSave = false;
          return route.fulfill({ status: 503, json: { message: "Save unavailable" } });
        }
        if (body.guidedStep === "price" && conflictNextPriceSave) {
          conflictNextPriceSave = false;
          state.quoteReviewVersion++;
          return route.fulfill({ status: 409, json: { message: "Review changed" } });
        }
        if (body.agreementAction === "edit") {
          state.quoteReviewVersion++;
          state.guidedPriceEvidence = null;
          state.offers.forEach((offer: any) => { offer.guidedCurrent = false; });
          return route.fulfill({ json: { quoteReviewVersion: state.quoteReviewVersion } });
        }
        if (typeof body.estimateConfirmed === "boolean") {
          if (conflictNextEstimateConfirmation) {
            conflictNextEstimateConfirmation = false;
            state.quoteReviewVersion++;
            return route.fulfill({ status: 409, json: { message: "Review changed" } });
          }
          assert.deepEqual(body.validate, []);
          assert.equal(body.expectedReviewVersion, state.quoteReviewVersion);
          state.quoteReviewVersion++;
          state.checklist.pricing = body.estimateConfirmed;
          state.checkEvidence.pricing = body.estimateConfirmed
            ? { actorId: "synthetic-reviewer", actorName: "Synthetic reviewer", checkedAt: "2030-01-01T12:00:00Z" }
            : null;
          return route.fulfill({ json: { quoteReviewVersion: state.quoteReviewVersion } });
        }
        state.quoteReviewVersion++;
        if (body.details.originAccess !== state.details.originAccess || body.details.destinationAccess !== state.details.destinationAccess)
          state.checklist.scope = false;
        if (body.preparationDraft && ["originCityId", "destinationCityId"].some(key =>
          body.preparationDraft[key] !== state.preparationDraft[key]))
          state.checklist.route = false;
        state.details = body.details;
        if (body.preparationDraft) state.preparationDraft = body.preparationDraft;
        const keys = body.guidedStep === "inventory" ? ["inventory", "scope"] :
          body.guidedStep === "price" ? ["timing"] : body.guidedStep ? [body.guidedStep] : body.validate;
        for (const key of keys) {
          state.checklist[key] = true;
          state.checkEvidence[key] = { actorId: "synthetic-admin", at: "2030-01-01T12:00:00Z" };
        }
        if (body.guidedStep === "price") state.guidedPriceEvidence = {
          id: `agreement-${state.quoteReviewVersion}`, actorId: "synthetic-admin", at: "2030-01-01T12:00:00Z",
          reviewVersion: state.quoteReviewVersion,
          amount: body.preparationDraft.amount, currency: body.preparationDraft.currency,
          appointmentInstant: resolveLocalTime(body.preparationDraft.agreedServiceStart,
            body.preparationDraft.serviceTimezone, body.preparationDraft.serviceDisambiguation || undefined).toISOString(),
        };
        return route.fulfill({ json: { quoteReviewVersion: state.quoteReviewVersion } });
      }
      return route.fulfill({ json: state });
    }
    if (pathname.endsWith("/review-workspace/recalculate")) {
      calculationRequests.push(request.postDataJSON());
      if (pauseCalculation) await new Promise<void>(resolve => { releaseCalculation = resolve; });
      if (failCalculation) {
        state.calculated = false; state.calculationState = "stale";
        state.estimateApplicability = { state: "unverifiable", range: null, changes: [], evidenceId: null,
          reason: "requested_refresh_failed" };
        state.quoteReviewVersion++;
        return route.fulfill({ status: 503, json: { message: "Synthetic pricing unavailable" } });
      }
      calculations++; state.calculated = true; state.calculationState = "fresh"; state.checklist.pricing = false;
      state.checkEvidence.pricing = null;
      state.guidedPriceEvidence = null;
      state.lastCalculation = { at: "2030-01-01T12:00:00Z", result: { low: 900, high: 1500, currency: "MXN" },
        summary: { truckCount: 1, loaders: 2, hours: 4 } };
      state.estimateApplicability = { state: "recalculated_current", range: state.lastCalculation.result,
        changes: [], evidenceId: `calculation:${calculations}` };
      state.displayedEstimate = { ...state.lastCalculation.result, at: state.lastCalculation.at, source: "calculation",
        metrics: { recommendedTruck: "2× compact trucks", includedMovers: 2, estimatedHours: 4, totalItemCount: 12 } };
      return route.fulfill({ json: { quote: { quoteReviewVersion: ++state.quoteReviewVersion } } });
    }
    if (pathname.endsWith("/final-offers") && request.method() === "POST") {
      if (state.offers[0]?.paymentRequest?.hostedUrl && !state.offers[0].deactivationEvidence)
        return route.fulfill({ status: 409, json: { message: "Record external link deactivation or reconciliation before replacement" } });
      preparations.push(request.postDataJSON());
      state.offers = [{ id: "synthetic-offer", version: 1, amount: state.preparationDraft.amount,
        currency: state.preparationDraft.currency, deadline: "2030-01-03T12:00:00Z", guidedCurrent: true,
        snapshot: { quote: { contactName: "Frozen customer", contactEmail: "frozen@example.test" }, terms: draft.terms, exclusions: draft.exclusions },
        paymentRequest: { method: request.postDataJSON().hostedUrl ? "hosted_link" : "no_link",
          instructions: request.postDataJSON().paymentInstructions, hostedUrl: request.postDataJSON().hostedUrl },
        paymentReadiness: { state: "existing", ready: true, dispatchReady: true },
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
    // Independent actions use the saved snapshot even with every sibling
    // unchecked and unrelated full-details fields edited locally.
    const initialState = structuredClone(state);
    await open("estimate");
    await page.getByRole("button", { name: "Recalculate range", exact: true }).click();
    await page.getByText("Recalculated range matches saved addresses and inventory.").waitFor();
    assert.ok(Object.values(state.checklist).every(value => !value));
    assert.deepEqual(calculationRequests.at(-1), { expectedReviewVersion: 0 });
    await open("price");
    await page.getByRole("button", { name: "Confirm agreement", exact: true }).click();
    await page.getByTestId("guided-agreement-confirmed").waitFor();
    assert.equal(state.checklist.pricing, false, "price can be confirmed before estimate approval");
    const savedAgreement = structuredClone(state.guidedPriceEvidence);
    await open("contact");
    await page.getByRole("checkbox", { name: "Contact confirmed", exact: true }).click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Contact confirmed"]') as HTMLInputElement)?.checked);
    await open("price");
    await page.getByTestId("guided-agreement-confirmed").waitFor();
    await page.getByText("Price and date saved", { exact: false }).waitFor();
    assert.deepEqual(state.guidedPriceEvidence, savedAgreement, "sibling confirmation leaves the agreement current");
    // Full details exposes both saved-snapshot commands alongside local editors.
    await page.goto(`http://127.0.0.1:${address.port}/?lang=en`);
    await page.getByText("Final quote review", { exact: true }).waitFor();
    const localNotes = page.locator("textarea").filter({ visible: true }).first();
    const noteBefore = state.details.originAccess;
    await localNotes.fill("Unsaved unrelated access notes");
    const patchCount = patches.length;
    await page.getByRole("button", { name: "Recalculate range", exact: true }).click();
    await page.getByRole("button", { name: "Discard changes", exact: true }).waitFor();
    assert.equal(await localNotes.inputValue(), "Unsaved unrelated access notes");
    assert.equal(state.details.originAccess, noteBefore);
    assert.equal(patches.length, patchCount, "recalculation does not save any editor");
    await page.getByRole("checkbox", { name: "Estimate confirmed", exact: true }).click();
    await page.waitForFunction(() => (Array.from(document.querySelectorAll("label")).find(label =>
      label.textContent?.trim() === "Estimate confirmed")?.querySelector("input") as HTMLInputElement)?.checked);
    assert.equal(patches.at(-1).estimateConfirmed, true);
    assert.deepEqual(patches.at(-1).details, state.details, "confirmation submits saved details, not local edits");
    assert.equal(await localNotes.inputValue(), "Unsaved unrelated access notes");
    state.guidedPriceEvidence = null;
    await page.goto(`http://127.0.0.1:${address.port}/?guidedStep=estimate&multipleSections=1&lang=en`);
    await page.getByTestId("guided-review-content-estimate").waitFor();
    await page.locator("#guided-service-amount").fill("1250.00");
    await page.getByRole("button", { name: "Edit origin and destination access notes", exact: true }).click();
    await page.getByLabel("Origin access", { exact: true }).fill("Unsubmitted sibling route draft");
    const beforeGuidedCalculation = patches.length;
    await page.getByTestId("guided-review-content-estimate").getByRole("button", { name: "Recalculate range", exact: true }).click();
    await page.getByRole("button", { name: "Discard changes", exact: true }).first().waitFor();
    await page.getByRole("checkbox", { name: "Estimate confirmed", exact: true }).click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Estimate confirmed"]') as HTMLInputElement)?.checked);
    assert.equal(patches.length, beforeGuidedCalculation + 1, "only the explicit estimate confirmation was submitted");
    assert.equal(await page.getByLabel("Origin access", { exact: true }).inputValue(), "Unsubmitted sibling route draft");
    assert.equal(await page.locator("#guided-service-amount").inputValue(), "1250.00");
    assert.equal(state.details.originAccess, noteBefore);
    assert.notEqual(state.preparationDraft.amount, "1250.00");
    // Price-local recalculation uses the same saved command, even without edits
    // or sibling approvals, and never saves local commercial inputs.
    await open("price");
    const price = page.getByTestId("final-price-section");
    const recalcPrice = price.getByRole("button", { name: "Recalculate range", exact: true });
    const beforePriceDraft = structuredClone(state.preparationDraft);
    const beforePricePatches = patches.length;
    const beforePriceRequests = calculationRequests.length;
    pauseCalculation = true;
    await recalcPrice.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    await page.waitForFunction(() => document.querySelector('[data-testid="final-price-section"] [role="status"]') !== null);
    assert.equal(await recalcPrice.isDisabled(), true);
    assert.equal(calculationRequests.length, beforePriceRequests + 1);
    pauseCalculation = false; releaseCalculation!();
    await price.getByText("Recalculated range matches saved addresses and inventory.", { exact: true }).waitFor();
    assert.equal(state.checklist.pricing, false);
    assert.deepEqual(state.preparationDraft, beforePriceDraft);
    assert.equal(patches.length, beforePricePatches);
    await page.locator("#guided-service-amount").fill("1350.00");
    await page.locator("#guided-service-start").fill("2030-07-18T10:30");
    await page.getByLabel("Discounts and considerations", { exact: true }).fill("Repeat customer consideration");
    await recalcPrice.click();
    await page.getByRole("button", { name: "Discard changes", exact: true }).waitFor();
    assert.equal(await page.locator("#guided-service-amount").inputValue(), "1350.00");
    assert.equal(await page.locator("#guided-service-start").inputValue(), "2030-07-18T10:30");
    assert.equal(await page.getByLabel("Discounts and considerations", { exact: true }).inputValue(), "Repeat customer consideration");
    assert.deepEqual(state.preparationDraft, beforePriceDraft);
    await open("price"); // Explicitly discard local edits before saving a new agreement.
    await page.getByLabel("Discounts and considerations", { exact: true }).fill("Internal retention discount");
    await price.getByRole("button", { name: "Confirm agreement", exact: true }).click();
    await page.getByTestId("guided-agreement-confirmed").waitFor();
    assert.equal(state.preparationDraft.pricingReason, "Internal retention discount");
    await page.reload();
    await page.getByTestId("saved-price-considerations").getByText(/Internal retention discount/).waitFor();
    await mkdir("screenshots", { recursive: true });
    await price.screenshot({ path: "screenshots/final-price-saved.png" });
    const confirmedDraft = structuredClone(state.preparationDraft);
    await recalcPrice.click();
    await page.locator("#guided-service-amount").waitFor();
    assert.equal(state.guidedPriceEvidence, null, "new calculation requires deliberate agreement reconfirmation");
    assert.equal(state.checklist.pricing, false);
    assert.deepEqual(state.preparationDraft, confirmedDraft);
    assert.equal(await page.getByLabel("Discounts and considerations", { exact: true }).inputValue(), confirmedDraft.pricingReason);
    failCalculation = true;
    await recalcPrice.click();
    await price.getByRole("alert").filter({ hasText: "Synthetic pricing unavailable" }).waitFor();
    assert.match(await price.getByTestId("guided-range-comparison").innerText(), /900\.00 MXN.*1,500\.00 MXN/s);
    assert.match(await price.getByTestId("guided-range-comparison").innerText(), /Refresh failed/);
    assert.equal(await price.getByRole("button", { name: "Confirm agreement", exact: true }).isDisabled(), true);
    await page.reload();
    await price.getByText("Refresh failed. The last range is retained; recalculate before preparing an offer.", { exact: true }).waitFor();
    assert.equal(await page.locator("#guided-service-amount").inputValue(), confirmedDraft.amount);
    assert.equal(await page.getByLabel("Discounts and considerations", { exact: true }).inputValue(), confirmedDraft.pricingReason);
    failCalculation = false;
    state.ancillary = { selected: [] };
    await page.reload();
    await price.getByText("No additional services selected", { exact: true }).waitFor();
    await page.goto(`http://127.0.0.1:${address.port}/?guidedStep=price&lang=es`);
    await price.getByText("No hay servicios adicionales seleccionados", { exact: true }).waitFor();
    state.ancillary = { selected: [{ id: "boxes", name: "Boxes", nameEs: "Cajas", currency: "USD",
      pricingMode: "catalog", items: [{ id: "small", name: "Small", nameEs: "Chica", unitPrice: "35.25", active: true }],
      itemQuantities: { small: 3, missing: 2 } }] };
    await open("price");
    await price.getByText("Small × 3 · 35.25 USD", { exact: true }).waitFor();
    await price.getByText("missing × 2 · Catalog information unavailable", { exact: true }).waitFor();
    await price.getByRole("alert").filter({ hasText: "incompatible currency" }).waitFor();
    assert.equal(await price.getByRole("button", { name: "Confirm agreement", exact: true }).isDisabled(), true);
    state.ancillary = undefined;
    await page.reload();
    await price.getByText("Selected additional services could not be verified", { exact: true }).waitFor();
    // Start the existing regression journey with its original independent fixture.
    Object.keys(state).forEach(key => delete state[key]);
    Object.assign(state, initialState);
    patches.length = 0; calculationRequests.length = 0; calculations = 0;
    // Real accordion sections remain mounted after being visited. Start without
    // a saved preparation: inferred cities/requested appointment must not make
    // these untouched instances reject one another's newer review versions.
    const originalDraft = state.preparationDraft;
    state.preparationDraft = {};
    await page.goto(`http://127.0.0.1:${address.port}/?guidedStep=contact&multipleSections=1&lang=en`);
    const multiContact = page.getByRole("checkbox", { name: "Contact confirmed", exact: true });
    const multiRoute = page.getByRole("checkbox", { name: "Addresses confirmed", exact: true });
    const multiInventory = page.getByRole("checkbox", { name: "Inventory confirmed", exact: true });
    await multiContact.click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Contact confirmed"]') as HTMLInputElement)?.checked);
    await page.waitForFunction(() => !(document.querySelector('[aria-label="Addresses confirmed"]') as HTMLInputElement)?.disabled);
    await multiRoute.click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Addresses confirmed"]') as HTMLInputElement)?.checked);
    await page.waitForFunction(() => !(document.querySelector('[aria-label="Inventory confirmed"]') as HTMLInputElement)?.disabled);
    await multiInventory.click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Inventory confirmed"]') as HTMLInputElement)?.checked);
    assert.equal(await page.getByRole("button", { name: "Discard changes", exact: true }).count(), 0,
      "untouched mounted sections must adopt newer review versions");
    await page.reload();
    await multiContact.waitFor();
    await page.waitForFunction(() => ["Contact confirmed", "Addresses confirmed", "Inventory confirmed"]
      .every(label => (document.querySelector(`[aria-label="${label}"]`) as HTMLInputElement)?.checked));
    const savedDetails = structuredClone(state.details);
    for (const [step, control] of [["contact", multiContact], ["route", multiRoute], ["inventory", multiInventory]] as const) {
      state.missing = [step === "route" ? "route: missing saved address" : step];
      await page.reload();
      await control.waitFor();
      assert.equal(await control.isDisabled(), false, "confirmation-only prerequisites cannot block withdrawal");
      await control.click();
      await page.waitForFunction(label => !(document.querySelector(`[aria-label="${label}"]`) as HTMLInputElement)?.checked,
        await control.getAttribute("aria-label"));
      assert.deepEqual(patches.at(-1), { expectedReviewVersion: state.quoteReviewVersion - 1, withdraw: step });
      if (step === "inventory") assert.equal(state.checklist.scope, false);
      assert.deepEqual(state.details, savedDetails);
      await page.reload();
      await control.waitFor();
      assert.equal(await control.isChecked(), false, "withdrawal survives reload with sibling sections mounted");
      assert.equal(await control.isDisabled(), true, "checking still requires complete saved details");
      state.missing = [];
      await open("estimate");
      await page.goto(`http://127.0.0.1:${address.port}/?guidedStep=contact&multipleSections=1&lang=en`);
      await control.waitFor();
      assert.equal(await control.isChecked(), false, "withdrawal survives navigating away and back");
      await control.click();
      await page.waitForFunction(label => (document.querySelector(`[aria-label="${label}"]`) as HTMLInputElement)?.checked,
        await control.getAttribute("aria-label"));
    }
    failNextWithdrawal = true;
    await multiContact.click();
    await page.getByRole("alert").filter({ hasText: /service is unavailable/i }).first().waitFor();
    assert.equal(await multiContact.isChecked(), true, "failed withdrawal shows authoritative checked state");
    conflictNextWithdrawal = true;
    await multiContact.click();
    await page.waitForFunction(() => !(document.querySelector('[aria-label="Addresses confirmed"]') as HTMLInputElement)?.checked);
    await page.getByRole("alert").filter({ hasText: /version no longer permits/i }).first().waitFor();
    assert.equal(await multiContact.isChecked(), true);
    await page.waitForFunction(() => !(document.querySelector('[aria-label="Addresses confirmed"]') as HTMLInputElement)?.checked);
    await multiRoute.click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Addresses confirmed"]') as HTMLInputElement)?.checked);
    pauseWithdrawal = true;
    const heldWithdrawal = new Promise<void>(resolve => { withdrawalReachedServer = resolve; });
    const pendingWithdrawal = multiContact.click();
    await heldWithdrawal;
    await page.waitForFunction(() => (document.querySelector('[aria-label="Inventory confirmed"]') as HTMLInputElement)?.disabled);
    assert.equal(await multiContact.isChecked(), true, "pending withdrawal is not falsely successful");
    pauseWithdrawal = false;
    releaseWithdrawal!();
    await pendingWithdrawal;
    await page.waitForFunction(() => !(document.querySelector('[aria-label="Contact confirmed"]') as HTMLInputElement)?.checked);
    await multiContact.click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Contact confirmed"]') as HTMLInputElement)?.checked);
    await page.locator("#guided-service-amount").fill("1200.00");
    await page.getByRole("button", { name: "Edit origin and destination access notes", exact: true }).click();
    await page.getByLabel("Origin access", { exact: true }).fill("Floor 2, elevator yes, parking available, entry clear");
    await page.getByTestId("guided-review-content-route").getByRole("button", { name: "Save changes", exact: true }).click();
    await page.getByRole("button", { name: "Discard changes", exact: true }).waitFor();
    assert.equal(await page.locator("#guided-service-amount").inputValue(), "1200.00",
      "real local price edits remain protected when another section saves");
    state.preparationDraft = originalDraft;
    state.details = details;
    state.quoteReviewVersion = 0;
    state.checklist = { contact: false, route: false, inventory: false, scope: false, pricing: false, timing: false };
    state.checkEvidence = {};
    patches.length = 0;
    state.missing = ["inventory", "scope: special requirements or explicit none required"];
    await open("inventory");
    assert.equal(await page.getByRole("checkbox", { name: "Inventory confirmed", exact: true }).isDisabled(), true);
    await page.getByText("Save at least one named item", { exact: false }).waitFor();
    await page.getByText("Save special requirements or explicitly state none", { exact: false }).waitFor();
    state.missing = [];
    await open("contact");
    assert.equal(patches.length, 0, "opening is not confirmation");
    assert.equal(await page.getByLabel("Call outcome note").count(), 0);
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/final-review") && response.request().method() === "GET"),
      page.getByRole("checkbox", { name: "Contact confirmed", exact: true }).click(),
    ]);
    await page.waitForFunction(() => (document.querySelector('[aria-label="Contact confirmed"]') as HTMLInputElement)?.checked);
    assert.equal(patches.at(-1).guidedStep, "contact");
    assert.equal("contactOutcome" in patches.at(-1), false, "contact validates before any call is recorded");
    const summary = page.getByTestId("review-call-summary");
    const exactNote = "  Customer confirmed all reviewed information.\nAgreed follow-up: Monday.  ";
    await summary.getByLabel("General call comment").fill(exactNote);
    await summary.getByRole("button", { name: "Save comment", exact: true }).focus();
    await page.keyboard.press("Enter");
    await summary.getByRole("alert").waitFor();
    assert.equal(await summary.getByLabel("General call comment").inputValue(), exactNote);
    await summary.getByRole("button", { name: "Save comment", exact: true }).click();
    await summary.getByText("Comment saved", { exact: false }).waitFor();
    assert.deepEqual(calls[0], calls[1], "lost responses reuse the entire request identity");
    assert.equal(callRecords.size, 1);
    await page.reload({ waitUntil: "domcontentloaded" });
    await summary.getByText("Synthetic reviewer", { exact: false }).waitFor();
    assert.equal(await summary.getByLabel("General call comment").inputValue(), exactNote);
    await summary.getByLabel("General call comment").fill("Corrected follow-up: Tuesday.");
    state.quoteReviewVersion++;
    await summary.getByRole("button", { name: "Save comment", exact: true }).click();
    await summary.getByRole("button", { name: "Use current version", exact: true }).waitFor();
    assert.equal(await summary.getByLabel("General call comment").inputValue(), "Corrected follow-up: Tuesday.");
    await summary.getByRole("button", { name: "Use current version", exact: true }).click();
    await summary.getByRole("button", { name: "Save comment", exact: true }).click();
    await summary.getByText("Comment saved", { exact: false }).waitFor();
    assert.equal(callRecords.size, 2, "later notes append history rather than replacing it");
    await open("route");
     state.appointmentSetup.needsReview = true;
     await page.reload();
     await page.getByRole("checkbox", { name: "Addresses confirmed", exact: true }).waitFor();
     await page.getByRole("combobox", { name: "Origin city", exact: true }).waitFor({ state: "hidden" });
     assert.equal(await page.getByRole("combobox", { name: "Origin city", exact: true }).count(), 0,
       "transient appointment flags do not force valid saved cities to be reselected");
    assert.equal(patches.length, 1);
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/final-review") && response.request().method() === "GET"),
       page.getByRole("checkbox", { name: "Addresses confirmed", exact: true }).click(),
    ]);
     await page.waitForFunction(() => (document.querySelector('[aria-label="Addresses confirmed"]') as HTMLInputElement)?.checked);
    assert.equal(patches.at(-1).guidedStep, "route");
     await page.getByRole("button", { name: "Edit origin and destination access notes", exact: true }).click();
     await page.getByLabel("Origin access", { exact: true }).fill("Floor 1, elevator yes, parking available, entry clear");
      assert.equal(await page.getByRole("checkbox", { name: "Addresses confirmed", exact: true }).isDisabled(), false,
        "saved confirmation can be withdrawn without saving a local access-note draft");
      await page.getByRole("checkbox", { name: "Addresses confirmed", exact: true }).click();
      await page.waitForFunction(() => !(document.querySelector('[aria-label="Addresses confirmed"]') as HTMLInputElement)?.checked);
      assert.equal(await page.getByLabel("Origin access", { exact: true }).inputValue(), "Floor 1, elevator yes, parking available, entry clear");
      assert.equal(state.details.originAccess, details.originAccess, "withdrawal did not persist the local draft");
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    await page.getByRole("button", { name: "Save changes", exact: true }).waitFor({ state: "hidden" });
    assert.equal(patches.at(-1).guidedStep, undefined, "saving details is not confirmation");
      assert.equal(await page.getByRole("checkbox", { name: "Addresses confirmed", exact: true }).isChecked(), false);
      await page.getByRole("checkbox", { name: "Addresses confirmed", exact: true }).click();
     await page.waitForFunction(() => (document.querySelector('[aria-label="Addresses confirmed"]') as HTMLInputElement)?.checked);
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
    await page.getByText("Recalculated range matches saved addresses and inventory.").waitFor();
    assert.equal(calculations, 1);
    assert.match(await page.getByTestId("estimate-customer-metrics").innerText(), /2× compact trucks/,
      "a customer-provided truck label is displayed without requiring a separate count");
    assert.equal(await page.getByRole("button", { name: "Recalculate range", exact: true }).isEnabled(), true);
    assert.equal(state.checklist.pricing, false, "a successful calculation does not confirm the estimate");
    const estimateApproval = page.getByRole("checkbox", { name: "Estimate confirmed", exact: true });
    assert.ok(await page.getByRole("button", { name: "Recalculate range", exact: true }).isEnabled(),
      "recalculation does not depend on prior estimate approval");
    conflictNextEstimateConfirmation = true;
    await estimateApproval.click();
    await page.getByRole("alert").filter({ hasText: /Refreshing the current confirmation/i }).waitFor();
    assert.equal(await estimateApproval.isChecked(), false, "a conflict refreshes the server-controlled unchecked value");
    await estimateApproval.click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Estimate confirmed"]') as HTMLInputElement)?.checked);
    assert.ok(state.checklist.pricing);
    assert.equal(patches.at(-1).estimateConfirmed, true);
    await estimateApproval.click();
    await page.waitForFunction(() => !(document.querySelector('[aria-label="Estimate confirmed"]') as HTMLInputElement)?.checked);
    assert.equal(state.checklist.pricing, false);
    await page.reload({ waitUntil: "domcontentloaded" });
    await open("estimate");
    assert.equal(await estimateApproval.isChecked(), false, "withdrawal survives navigation and reload");
    await estimateApproval.click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Estimate confirmed"]') as HTMLInputElement)?.checked);
    await page.reload({ waitUntil: "domcontentloaded" });
    await open("estimate");
    assert.equal(await estimateApproval.isChecked(), true, "a new manual approval survives reload");
    await open("price");
    await page.waitForFunction(() => (document.querySelector("#guided-service-amount") as HTMLInputElement)?.value === "1200.00");
    assert.match(await page.getByTestId("guided-tax-inclusive-total").innerText(), /1,200\.00 MXN/);
    const requestContext = page.getByTestId("requested-schedule-context");
    assert.match(await requestContext.innerText(), /Jul 16, 2030/);
    assert.match(await requestContext.innerText(), /09:00.*America\/Mexico_City/s);
    const requestCalendar = requestContext.locator(".requested-schedule-calendar");
    assert.equal(await requestCalendar.locator('button[data-range-start="true"]').innerText(), "15");
    assert.equal(await requestCalendar.locator('button[data-range-end="true"]').innerText(), "20");
    assert.equal(await requestCalendar.locator('button[data-range-middle="true"]').count(), 4);
    assert.equal(await requestCalendar.locator('button[data-preferred="true"]').count(), 2);
    assert.equal(await requestCalendar.locator('button[data-blocked="true"]').count(), 1);
    assert.match(await requestContext.getByLabel("Calendar legend").innerText(), /Available range.*Preferred.*Unavailable/s);
    assert.ok(await requestCalendar.locator('button[data-preferred="true"]').first().isDisabled());
    assert.equal(await page.evaluate(() => !!(document.querySelector('[data-testid="final-appointment-box"]')!.compareDocumentPosition(
      document.querySelector('[data-testid="final-price-section"]')!) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
    assert.equal(await page.getByLabel("Taxes", { exact: true }).count(), 0);
    assert.equal(await page.getByLabel("Fees", { exact: true }).count(), 0);
    await page.locator("#guided-service-amount").fill("");
    assert.equal(await page.locator("#guided-service-amount").inputValue(), "");
    assert.equal(await page.getByTestId("guided-tax-inclusive-total").innerText(), "—");
    assert.ok(await page.getByRole("button", { name: "Confirm agreement", exact: true }).isDisabled());
    await page.locator("#guided-service-amount").fill("1800.00");
    await page.getByText("Explain the service price outside the range", { exact: true }).waitFor();
    await page.getByLabel("Discounts and considerations", { exact: true }).fill("Short");
    assert.equal(await page.getByRole("button", { name: "Confirm agreement", exact: true }).isDisabled(), true);
    await page.locator("#guided-service-amount").fill("1300.00");
    assert.equal(await page.getByRole("button", { name: "Confirm agreement", exact: true }).isEnabled(), true,
      "the ten-character requirement applies only outside the service range");
    await page.getByLabel("Discounts and considerations", { exact: true }).fill("");
    failNextPriceSave = true;
    await page.getByRole("button", { name: "Confirm agreement", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("alert").filter({ hasText: /service is unavailable/i }).first().waitFor();
    assert.equal(await page.locator("#guided-service-amount").inputValue(), "1300.00", "failed confirmation keeps the editable value");
    assert.equal(state.guidedPriceEvidence, null);
    await page.getByRole("button", { name: "Confirm agreement", exact: true }).click();
    await page.getByText("Price and date saved", { exact: false }).waitFor();
    const saved = patches.at(-1);
    assert.equal(saved.guidedStep, "price");
    assert.equal(saved.preparationDraft.baseSubtotal, "1100.00", "inclusive total is inverted to service-only base");
    assert.equal(saved.preparationDraft.baseAmount, "1100.00");
    assert.equal(saved.preparationDraft.amount, "1300.00", "entered total is not increased by add-ons again");
    assert.equal(saved.preparationDraft.subtotal, "1300.00");
    assert.equal(saved.preparationDraft.taxes, "0"); assert.equal(saved.preparationDraft.fees, "0");
    assert.equal(saved.preparationDraft.pricingReason, "");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("guided-agreement-confirmed").waitFor();
    assert.equal(await page.locator("#guided-service-amount").count(), 0, "confirmed fields remain locked until explicit edit");
    assert.match(await page.getByTestId("saved-price-considerations").innerText(), /No considerations recorded/);
    assert.match(await page.getByTestId("guided-additions-context").innerText(), /Packing.*200\.00 MXN/s);
    assert.match(await page.getByTestId("guided-range-comparison").innerText(), /900\.00 MXN.*1,500\.00 MXN/s);
    assert.match(await page.getByTestId("final-appointment-box").innerText(), /Confirmed.*2030-07-16 09:00.*America\/Mexico_City/s);
    sourcingState = { required: true, route: "manual", readiness: [], current: null };
    await page.reload();
    const appointment = page.getByTestId("final-appointment-box");
    const editDate = appointment.getByRole("button", { name: "Edit date", exact: true });
    await editDate.waitFor();
    await mkdir("generated-artifacts/agreement-review", { recursive: true });
    await appointment.screenshot({ path: "generated-artifacts/agreement-review/manual-confirmed.png" });
    for (const status of [403, 409]) {
      rejectNextEdit = status;
      const agreementBefore = structuredClone(state.guidedPriceEvidence);
      await editDate.click();
      await appointment.getByRole("alert").waitFor();
      assert.deepEqual(state.guidedPriceEvidence, agreementBefore);
      assert.equal(await page.locator("#guided-service-start").count(), 0);
    }
    failNextEdit = true;
    await editDate.click();
    await appointment.getByRole("alert").filter({ hasText: /service is unavailable/i }).waitFor();
    await page.getByTestId("guided-agreement-confirmed").waitFor();
    assert.equal(state.guidedPriceEvidence?.id, `agreement-${state.quoteReviewVersion}`, "failed edit leaves saved agreement intact");
    await editDate.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("textbox", { name: /Final customer total/ }).waitFor();
    await page.waitForFunction(() => document.activeElement?.id === "guided-service-start");
    assert.equal(await page.locator("#guided-service-start").inputValue(), "2030-07-16T09:00");
    assert.equal(await page.locator("#guided-service-amount").inputValue(), "1300.00");
    assert.match(await appointment.innerText(), /Draft · unconfirmed/);
    await appointment.screenshot({ path: "generated-artifacts/agreement-review/manual-editing.png" });
    await page.locator("#guided-service-start").fill("2030-07-18T11:30");
    failNextPriceSave = true;
    await page.getByRole("button", { name: "Confirm agreement", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: /service is unavailable/i }).first().waitFor();
    assert.equal(await page.locator("#guided-service-start").inputValue(), "2030-07-18T11:30");
    assert.equal(state.preparationDraft.agreedServiceStart, "2030-07-16T09:00");
    await page.getByRole("button", { name: "Confirm agreement", exact: true }).click();
    await page.getByTestId("guided-agreement-confirmed").waitFor();
    await page.reload();
    await editDate.waitFor();
    assert.match(await appointment.innerText(), /2030-07-18 11:30/);
    assert.equal(state.guidedPriceEvidence.appointmentInstant, "2030-07-18T17:30:00.000Z");
    await editDate.click();
    await page.getByRole("textbox", { name: /Final customer total/ }).waitFor();
    sourcingState = { required: false, readiness: [], current: null };
    assert.equal(patches.at(-1).agreementAction, "edit");
    assert.equal(patches.at(-1).guidedStep, undefined);
    assert.equal(state.guidedPriceEvidence, null, "deliberate edit invalidates evidence before editor appears");
    await page.locator("#guided-service-amount").fill("1400.00");
    conflictNextPriceSave = true;
    await page.getByRole("button", { name: "Confirm agreement", exact: true }).click();
    await page.getByRole("button", { name: "Discard changes", exact: true }).waitFor();
    assert.equal(await page.locator("#guided-service-amount").inputValue(), "1400.00", "conflict retains local edit");
    assert.equal(state.guidedPriceEvidence, null);
    await page.getByRole("button", { name: "Discard changes", exact: true }).click();
    await page.waitForFunction(() => (document.querySelector("#guided-service-amount") as HTMLInputElement)?.value === "1300.00");
    await page.getByRole("button", { name: "Confirm agreement", exact: true }).click();
    await page.getByText("Price and date saved", { exact: false }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Configure in Finance", exact: true }).count(), 0);
    for (const lang of ["en", "es"]) {
      await page.goto(`http://127.0.0.1:${address.port}/?guidedStep=price&lang=${lang}`);
      await page.getByTestId("guided-agreement-confirmed").waitFor();
      assert.equal(await page.locator("#guided-service-amount").count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
    await page.getByRole("button", { name: "Editar acuerdo", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.locator("#guided-service-amount").waitFor();
    await page.getByRole("button", { name: "Confirmar acuerdo", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.getByTestId("guided-agreement-confirmed").waitFor();
    await open("delivery");
    await page.getByTestId("guided-delivery-agreement-summary").getByText(/1,300\.00 MXN/).waitFor();
    assert.match(await page.getByTestId("guided-delivery-agreement-summary").innerText(), /2030-07-18 11:30.*America\/Mexico_City/);
    await page.getByTestId("guided-prepare-offer").click();
    await page.getByText("frozen@example.test", { exact: false }).first().waitFor();
    assert.equal(preparations.length, 1);
    assert.equal(preparations[0].guided, true);
    assert.equal(preparations[0].amount, "1300.00");
    assert.equal(preparations[0].baseSubtotal, "1100.00");
    assert.equal(preparations[0].agreedServiceStart, "2030-07-18T17:30:00.000Z");
    assert.equal(preparations[0].deadline, undefined, "validity is owned by the server at preparation");
    const priorContactCheck = state.checklist.contact;
    state.checklist.contact = false;
    state.missing.push("contact");
    await open("contact");
    const contactConfirmation = page.getByRole("checkbox", { name: "Contact confirmed", exact: true });
    await contactConfirmation.waitFor();
    assert.equal(await contactConfirmation.isDisabled(), true, "missing saved contact must not submit a doomed confirmation");
    assert.match(await page.getByTestId("guided-review-content-contact").innerText(), /choose Save changes and confirm the save/);
    assert.doesNotMatch(await page.getByTestId("guided-review-content-contact").innerText(), /Review changes|Update details/);
    await page.getByText("A saved name, valid email or phone is missing.", { exact: false }).waitFor();
    state.missing = state.missing.filter((item: string) => item !== "contact");
    await open("contact");
    await contactConfirmation.waitFor();
    assert.equal(await contactConfirmation.isDisabled(), false, "complete saved contact can be confirmed without manufactured edits");
    state.checklist.contact = priorContactCheck;
    state.guidedPriceEvidence = null; state.offers[0].guidedCurrent = false;
    await open("delivery");
    assert.ok(await page.getByTestId("guided-prepare-offer").isDisabled(), "invalidated price must be saved again");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`http://127.0.0.1:${address.port}/?guidedStep=contact&lang=es&readOnly=1`);
    await page.getByRole("textbox", { name: "Comentario general de llamada", exact: true }).waitFor();
    assert.equal(await page.getByRole("textbox", { name: "Comentario general de llamada", exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: "Guardar comentario", exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole("checkbox", { name: "Contacto confirmado", exact: true }).isDisabled(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    await page.goto(`http://127.0.0.1:${address.port}/?guidedStep=contact&lang=es`);
    await page.getByRole("textbox", { name: "Comentario general de llamada", exact: true }).fill("Se revisó toda la oportunidad; próximo contacto el miércoles.");
    await page.getByRole("button", { name: "Guardar comentario", exact: true }).click();
    await page.getByText("Comentario guardado", { exact: false }).waitFor();
     for (const lang of ["es", "en"]) {
       await page.goto(`http://127.0.0.1:${address.port}/?guidedStep=route&lang=${lang}`);
       const label = lang === "es" ? "Direcciones confirmadas" : "Addresses confirmed";
       await page.getByRole("checkbox", { name: label, exact: true }).waitFor();
       assert.ok(await page.getByRole("checkbox", { name: label, exact: true }).isChecked());
       assert.equal(await page.getByRole("textbox", { name: lang === "es" ? "Acceso en origen" : "Origin access", exact: true }).count(), 0);
       await page.getByRole("button", { name: lang === "es" ? "Editar notas de acceso de origen y destino" : "Edit origin and destination access notes", exact: true }).click();
       const note = page.getByRole("textbox", { name: lang === "es" ? "Acceso en origen" : "Origin access", exact: true });
       const saved = await note.inputValue();
       await note.fill("Temporary edit");
       await page.getByRole("button", { name: lang === "es" ? "Cancelar edición de notas de acceso" : "Cancel access notes editing", exact: true }).click();
       assert.equal(state.details.originAccess, saved);
       assert.ok(await page.getByRole("checkbox", { name: label, exact: true }).isChecked());
     }
    // The server's reused original range is the single primary range. No
    // request, metric or staff calculation evidence is manufactured by opening it.
    state.calculated = true; state.calculationState = "fresh"; state.checklist.pricing = true;
    state.estimateApplicability = { state: "original_reused", range: { low: 800, high: 1400, currency: "MXN" },
      changes: [], evidenceId: "intake:synthetic" };
    state.estimateHistory.current = { low: "800", high: "1400", currency: "MXN" };
    state.displayedEstimate = { low: 800, high: 1400, currency: "MXN", source: "original", at: "2030-01-01T12:00:00Z",
      metrics: { recommendedTruck: "Camión mediano", truckCount: 1, includedMovers: 2, estimatedHours: 4.5,
        totalItemCount: 17, totalWeightKg: 845, totalVolumeM3: 9.2 } };
    for (const lang of ["es", "en"]) {
      await page.goto(`http://127.0.0.1:${address.port}/?guidedStep=estimate&lang=${lang}`);
      await page.getByText(lang === "es" ? "Sin cambios; se conserva el rango original" : "No changes; original range retained", { exact: true }).waitFor();
      assert.match(await page.getByTestId("applicable-estimate-range").innerText(), /800\.00 MXN.*1,400\.00 MXN/);
      await page.getByTestId("estimate-customer-metrics").getByText(/estimated guidance|orientativo/i).waitFor();
      assert.match(await page.getByTestId("estimate-customer-metrics").innerText(), /Camión mediano|Medium truck/);
      assert.match(await page.getByTestId("estimate-customer-metrics").innerText(), /not a reservation|no es una reserva/);
      assert.ok(await page.getByRole("button", { name: lang === "es" ? "Recalcular rango" : "Recalculate range", exact: true }).isEnabled());
      assert.equal(calculations, 1);
      const disclosure = page.getByText(lang === "es" ? "Historial y detalles" : "History and details", { exact: true });
      await disclosure.focus(); await page.keyboard.press("Enter");
      assert.equal(await disclosure.evaluate(node => node.parentElement?.hasAttribute("open")), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
    await open("estimate");
    pauseCalculation = true;
    await page.getByRole("button", { name: "Recalculate range", exact: true }).click();
    await page.getByText("Calculation pending. Wait for the result.", { exact: true }).waitFor();
    assert.ok(await page.getByRole("button", { name: "Recalculate range", exact: true }).isDisabled());
    assert.ok(releaseCalculation);
    const resumed = page.waitForResponse(response => response.url().endsWith("/final-review") && response.request().method() === "GET");
    (releaseCalculation as () => void)();
    pauseCalculation = false;
    await resumed;
    assert.equal(calculations, 2);
    await page.waitForFunction(() => /900\.00 MXN.*1,500\.00 MXN/.test(
      document.querySelector('[data-testid="applicable-estimate-range"]')?.textContent || ""));
    await page.getByTestId("estimate-calculated-at").waitFor();
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/final-review") && response.request().method() === "GET"),
      page.getByRole("button", { name: "Recalculate range", exact: true }).click(),
    ]);
    assert.equal(calculations, 3);
    await page.reload();
    assert.match(await page.getByTestId("applicable-estimate-range").innerText(), /900\.00 MXN.*1,500\.00 MXN/);
    failCalculation = true;
    await page.getByRole("button", { name: "Recalculate range", exact: true }).click();
    await page.getByText("Refresh failed. The last range is retained; recalculate before preparing an offer.", { exact: true }).waitFor();
    assert.match(await page.getByTestId("applicable-estimate-range").innerText(), /900\.00 MXN.*1,500\.00 MXN/);
    assert.equal(calculations, 3);
    failCalculation = false;
    state.calculated = false; state.calculationState = "stale";
    state.estimateApplicability = { state: "changed", range: null, changes: ["origin"], evidenceId: null };
    await open("estimate");
    await page.getByText("Changed: origin. Recalculate the range using saved inputs.", { exact: true }).waitFor();
    assert.ok(await page.getByRole("button", { name: "Recalculate range", exact: true }).isEnabled());
    assert.match(await page.getByTestId("applicable-estimate-range").innerText(), /900\.00 MXN.*1,500\.00 MXN/);
    await open("price");
    assert.match(await page.getByTestId("guided-range-comparison").innerText(), /No verifiable current range/);
    assert.equal(await page.getByText("Explain the service price outside the range", { exact: true }).count(), 0,
      "explicit null applicable range does not fall back to historical values or emit an outside-range warning");
    state.estimateApplicability = { state: "unverifiable", range: null, changes: [], evidenceId: null,
      reason: "original_inputs_unavailable" };
    await open("estimate");
    await page.getByText("Original address and inventory inputs are unavailable; the historical range cannot be verified.", { exact: true }).waitFor();
    assert.ok(await page.getByRole("button", { name: "Recalculate range", exact: true }).isEnabled());
    state.guidedPriceEvidence = null;
    state.calculated = true;
    state.estimateApplicability = { state: "original_reused", range: { low: 800, high: 1400, currency: "MXN" },
      changes: [], evidenceId: "intake:synthetic" };
    state.checklist.pricing = false;
    state.checkEvidence.pricing = null;
    state.preparationDraft = { ...state.preparationDraft, amount: "", subtotal: "", baseAmount: "", baseSubtotal: "",
      agreedServiceStart: "" };
    state.requestedSchedule = { ...state.requestedSchedule, requestedTime: null, proposedLocal: null };
    for (const lang of ["en", "es"]) {
      await page.goto(`http://127.0.0.1:${address.port}/?guidedStep=price&lang=${lang}`);
      await page.getByTestId("requested-schedule-context").waitFor();
      assert.equal(await page.locator("#guided-service-start").inputValue(), "", "date/window alone never supplies a clock");
      assert.equal(await page.locator("#guided-service-amount").inputValue(), "", "no estimate is selected as final total");
      assert.equal(await page.locator("#guided-price-reason").count(), 1, "considerations remain available for an incomplete price");
      assert.equal(await page.locator("#guided-price-reason").getAttribute("aria-invalid"), "false", "blank amount is not outside the range");
      assert.ok(await page.getByRole("button", { name: lang === "es" ? "Confirmar acuerdo" : "Confirm agreement", exact: true }).isDisabled());
    }
    await open("estimate");
    await page.getByRole("checkbox", { name: "Estimate confirmed", exact: true }).click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Estimate confirmed"]') as HTMLInputElement)?.checked);
    assert.ok(state.checklist.pricing, "the saved approval, not calculation alone, completes estimate review");
    cityTimezone = "America/Los_Angeles";
    state.appointmentSetup.pickup.timezone = cityTimezone;
    state.preparationDraft.serviceTimezone = cityTimezone;
    state.requestedSchedule.timezone = cityTimezone;
    await open("price");
    await page.getByText("America/Los_Angeles", { exact: false }).first().waitFor();
    await page.locator("#guided-service-amount").fill("1300.00");
    await page.locator("#guided-service-start").fill("2030-11-03T01:30");
    await page.getByText("This local time occurs twice; choose one", { exact: false }).first().waitFor();
    assert.ok(await page.getByRole("button", { name: "Confirm agreement", exact: true }).isDisabled());
    await page.locator("label").filter({ hasText: "This local time occurs twice; choose one" }).getByRole("combobox").click();
    await page.getByRole("option", { name: "Earlier occurrence", exact: true }).click();
    assert.ok(await page.getByRole("button", { name: "Confirm agreement", exact: true }).isEnabled());
    await page.locator("#guided-service-start").fill("2030-03-10T02:30");
    await page.getByText("This local time does not exist due to the timezone transition. Choose another time.", { exact: true }).waitFor();
    assert.ok(await page.getByRole("button", { name: "Confirm agreement", exact: true }).isDisabled());
    state.ancillary.selected = [];
    state.estimateApplicability.range.currency = "USD";
    await open("price");
    await page.locator("#guided-service-amount").fill("1300.00");
    await page.locator("#guided-service-start").fill("2030-07-16T09:00");
    assert.ok(await page.getByRole("button", { name: "Confirm agreement", exact: true }).isDisabled(),
      "old draft currency cannot silently become a confirmed amount in a new range currency");
    assert.equal(await page.locator("#guided-price-reason").getAttribute("aria-invalid"), "false", "different currencies are not compared");
    await page.getByRole("combobox", { name: "Agreement currency", exact: true }).click();
    await page.getByRole("option", { name: "USD", exact: true }).click();
    await page.getByText("Offer validity", { exact: true }).click();
    await page.locator("#guided-validity").fill("2030-01-02T12:00");
    await page.getByRole("button", { name: "Confirm agreement", exact: true }).click();
    await page.getByTestId("guided-agreement-confirmed").waitFor();
    await open("delivery");
    await page.getByTestId("guided-prepare-offer").click();
    await page.waitForFunction(() => document.body.textContent?.includes("frozen@example.test"));
    assert.equal(preparations.at(-1).currency, "USD");
    assert.equal(preparations.at(-1).amount, "1300.00");
    assert.equal(preparations.at(-1).deadlineLocal, "2030-01-02T12:00");
    assert.equal(preparations.at(-1).deadline, "2030-01-02T20:00:00.000Z");
    // A legacy address check may already exist while its resolved cities have
    // never been persisted. Reuse the normal route save, not a city-only action
    // or forced address re-entry, before exposing recalculation.
    cityTimezone = "America/Mexico_City";
    state.appointmentSetup.pickup.timezone = cityTimezone;
    state.routeCities = { pickup: { cityId: "origin", issue: null }, destination: { cityId: "destination", issue: null } };
    state.preparationDraft = { ...state.preparationDraft, originCityId: "", destinationCityId: "" };
    state.checklist.contact = state.checklist.route = state.checklist.inventory = state.checklist.scope = true;
    state.calculated = false;
    state.estimateApplicability = { state: "changed", range: null, changes: ["origin"], evidenceId: null };
    await open("estimate");
    await page.getByText("The origin city is not yet saved.", { exact: false }).waitFor();
    assert.ok(await page.getByRole("button", { name: "Recalculate range", exact: true }).isDisabled());
    await open("route");
    assert.ok(await page.getByRole("checkbox", { name: "Addresses confirmed", exact: true }).isChecked());
    assert.equal(await page.getByRole("button", { name: "Save cities", exact: true }).count(), 0);
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    await page.getByRole("button", { name: "Save changes", exact: true }).waitFor({ state: "hidden" });
    assert.equal(state.preparationDraft.originCityId, "origin");
    assert.equal(state.preparationDraft.destinationCityId, "destination");
    assert.equal(patches.at(-1).guidedStep, undefined, "saving cities must not manufacture an address confirmation");
    const refreshedRoute = page.getByRole("checkbox", { name: "Addresses confirmed", exact: true });
    await page.waitForFunction(() => !(document.querySelector('[aria-label="Addresses confirmed"]') as HTMLInputElement)?.checked);
    assert.equal(await refreshedRoute.isChecked(), false, "changed city evidence still requires current route confirmation");
    await open("estimate");
    assert.ok(await page.getByRole("button", { name: "Recalculate range", exact: true }).isEnabled(),
      "saving a valid origin city enables calculation without approving Ruta or saving suggested form defaults");
    await context.route("**/review-workspace/recalculate", route => route.fulfill({
      status: 409, json: { message: "Applicable city pricing is unavailable. Default or country rates cannot price a reviewed quote." },
    }));
    await page.getByRole("button", { name: "Recalculate range", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Applicable city pricing is unavailable" }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Review pricing", exact: true }).getAttribute("href"),
      "/admin/dashboard/pricing", "missing pricing has a reachable configuration correction rather than sibling-check instructions");
    await mkdir("generated-artifacts/agreement-review", { recursive: true });
    // Cross-month reference calendars must paint actual saved days, not the
    // selected commercial appointment or an inferred end to a historical range.
    state.guidedPriceEvidence = null;
    state.preparationDraft = { ...state.preparationDraft, agreedServiceStart: "", amount: "" };
    state.requestedSchedule = { requestedDate: "2030-07-31", requestedTime: null,
      availabilityStart: "2030-07-30", availabilityEnd: "2030-08-02",
      preferredDates: ["2030-08-01"], blockedDates: ["2030-07-31"], timezone: cityTimezone,
      proposedLocal: "2030-07-31T09:00" };
    for (const method of ["direct", "bidding"]) {
      sourcingState = { required: true, readiness: [], issue: null, route: method,
        current: { id: "synthetic-window", method, status: "accepted",
          startsAt: "2030-08-01T15:00:00Z", endsAt: "2030-08-01T19:00:00Z", timezone: cityTimezone } };
      await page.goto(`http://127.0.0.1:${address.port}/?guidedStep=price&lang=en`);
      const calendar = page.getByTestId("requested-schedule-context").locator(".requested-schedule-calendar");
      await calendar.locator('button[data-range-start="true"]').waitFor();
      assert.equal(await calendar.locator('button[data-range-start="true"]').innerText(), "30");
      assert.equal(await calendar.locator('button[data-range-middle="true"]').count(), 1);
      assert.match(await calendar.locator('button[data-blocked="true"]').getAttribute("aria-label") || "", /unavailable/);
      await calendar.getByRole("button", { name: /next month/i }).focus();
      await page.keyboard.press("Enter");
      await calendar.locator('button[data-range-end="true"]').waitFor();
      assert.equal(await calendar.locator('button[data-range-end="true"]').innerText(), "2");
      assert.match(await calendar.locator('button[data-preferred="true"]').getAttribute("aria-label") || "", /preferred/);
      assert.equal(await page.locator("#guided-service-start").inputValue(), "", "an interval or request suggestion never automatically becomes an appointment");
      await page.getByRole("button", { name: "Use proposed start", exact: true }).click();
      assert.equal(await page.locator("#guided-service-start").inputValue(), "2030-08-01T09:00");
      assert.match(await page.getByTestId("final-appointment-box").innerText(), /Draft · unconfirmed/);
      await page.locator("#guided-service-start").fill("2030-08-01T10:00");
      assert.equal(await page.locator("#guided-service-start").inputValue(), "2030-08-01T10:00");
      await page.setViewportSize({ width: 1280, height: 900 });
      if (method === "direct") await page.screenshot({ path: "generated-artifacts/agreement-review/desktop.png", fullPage: true });
      await page.setViewportSize({ width: 375, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      if (method === "direct") await page.screenshot({ path: "generated-artifacts/agreement-review/mobile.png", fullPage: true });
    }
    sourcingState.issue = "job_changed";
    state.preparationDraft.agreedServiceStart = "2030-08-01T11:00";
    await page.reload();
    await page.getByTestId("allocation-schedule-reference").waitFor();
    assert.ok(await page.getByRole("button", { name: "Use proposed start", exact: true }).isDisabled());
    assert.equal(await page.locator("#guided-service-start").inputValue(), "2030-08-01T11:00",
      "saved commercial draft takes precedence over changed allocation and request evidence");
    state.requestedSchedule.availabilityEnd = null;
    await page.reload();
    await page.getByText("The historical record does not contain enough valid information", { exact: false }).waitFor();
    assert.equal(await page.locator('.requested-schedule-calendar button[data-range-middle="true"]').count(), 0);
    assert.match(await page.getByTestId("requested-schedule-context").innerText(), /Not specified/);
    state.requestedSchedule = { availabilityStart: "2030-08-01", availabilityEnd: "2030-08-01",
      preferredDates: ["2030-08-01"], blockedDates: [], timezone: cityTimezone };
    await page.reload();
    await page.locator('.requested-schedule-calendar button[data-range-start="true"]').waitFor();
    assert.equal(await page.locator('.requested-schedule-calendar button[data-range-end="true"]').count(), 1);
    assert.equal(await page.locator('.requested-schedule-calendar button[data-range-middle="true"]').count(), 0);
    state.ancillary.selected = [{ id: "boxes", identity: "boxes", name: "Boxes", nameEs: "Cajas",
      pricingMode: "catalog", currency: "MXN", fixedAmount: null, active: true,
      itemQuantities: { large: 3 }, items: [{ id: "large", name: "Large box", nameEs: "Caja grande",
        unitPrice: "50.00", active: true }] }];
    state.displayedEstimate = { low: 1600, high: 2400, currency: "MXN", at: null, source: "calculation",
      metrics: { recommendedTruck: "Saved truck", includedMovers: 3, estimatedHours: 4 } };
    await page.reload();
    await page.getByTestId("guided-additions-context").waitFor();
    assert.match(await page.getByTestId("guided-additions-context").innerText(), /Large box × 3 · 50\.00 MXN/);
    assert.match(await page.getByTestId("guided-range-comparison").innerText(), /1,600\.00 MXN.*2,400\.00 MXN/s);
    assert.match(await page.getByTestId("agreement-pricing-context").innerText(), /Saved truck.*3 included movers.*4 estimated hours/s);
    sourcingState.current.startsAt = "2030-08-01T15:00:30Z";
    sourcingState.issue = null;
    await page.reload();
    await page.getByText("The start includes seconds;", { exact: false }).waitFor();
    assert.ok(await page.getByRole("button", { name: "Use proposed start", exact: true }).isDisabled(),
      "carrying an interval start forward must never silently drop seconds");
    state.requestedSchedule = { availabilityStart: "invalid", availabilityEnd: "2030-02-31",
      preferredDates: [], blockedDates: [] };
    await page.reload();
    await page.getByText("No valid dates were saved to display.", { exact: true }).waitFor();
    assert.equal(await page.locator(".requested-schedule-calendar").count(), 0);
    // A checked manual subsection plus the saved agreement prepares directly;
    // archived contract inputs never block the guided journey.
    Object.assign(state, structuredClone(initialState), {
      calculated: true, calculationState: "fresh", offers: [],
      checklist: { contact: true, route: true, inventory: true, scope: true, pricing: true, timing: true },
      lastCalculation: { result: { low: 900, high: 1500, currency: "MXN" } },
      guidedPriceEvidence: null,
    });
    state.preparationDraft = { ...state.preparationDraft, terms: "", exclusions: "",
      termsConfirmed: false, policyVersion: "", paymentInstructions: "", paymentAuthorization: "" };
    state.estimateApplicability = { state: "recalculated_current", range: { low: 900, high: 1500, currency: "MXN" }, evidenceId: "manual-calculation", changes: [] };
    sourcingState = { route: "manual", required: true, issue: "manual_confirmation_required", readiness: [], current: null };
    const manualStatus: any = { route: "manual", ready: true, editable: true, blocker: null,
      version: 1, reviewVersion: state.quoteReviewVersion, commercialVersion: 1, authority: null,
      confirmation: { id: "method", reason: "Asignación coordinada fuera de la plataforma" },
      reviewConfirmation: { id: "method-check", actorId: "synthetic-admin", at: "2030-01-01T12:00:00Z" } };
    await context.route("**/manual-sourcing", route => route.fulfill({ json: manualStatus }));
    await open("delivery");
    assert.equal(await page.getByText("Save approved contractual terms.", { exact: false }).count(), 0);
    assert.equal(await page.getByTestId("guided-prepare-offer").isDisabled(), true);
    await open("price");
    assert.equal(await page.getByLabel("Approved terms", { exact: true }).count(), 0);
    assert.equal(await page.getByLabel("Exclusions or none", { exact: true }).count(), 0);
    await page.getByRole("button", { name: "Confirm agreement", exact: true }).click();
    await page.getByTestId("guided-agreement-confirmed").waitFor();
    assert.notEqual(state.preparationDraft.termsConfirmed, true, "no contract approval is manufactured");
    await open("delivery");
    await page.getByTestId("guided-prepare-offer").waitFor();
    await page.waitForFunction(() => (document.querySelector('[data-testid="guided-prepare-offer"]') as HTMLButtonElement)?.disabled === false);
    assert.equal(await page.getByTestId("guided-prepare-offer").isEnabled(), true);
    assert.equal(await page.getByRole("button", { name: "Authorize agreement", exact: true }).count(), 0);
    await page.getByText("Preparing authorizes this saved total", { exact: false }).waitFor();
    manualStatus.reviewConfirmation = null;
    await page.reload();
    await page.getByText("Save the note and check Assignment confirmed.", { exact: false }).waitFor();
    assert.equal(await page.getByTestId("guided-prepare-offer").isDisabled(), true);
    manualStatus.reviewConfirmation = { id: "method-check" };
    await page.reload();
    await page.waitForFunction(() => (document.querySelector('[data-testid="guided-prepare-offer"]') as HTMLButtonElement)?.disabled === false);
    await ordered();
    await page.getByTestId("guided-prepare-offer").focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Review email", exact: true }).waitFor();
    assert.equal(preparations.at(-1).manualAgreementId, state.guidedPriceEvidence.id);
    assert.equal(preparations.at(-1).terms, "");
    assert.equal(preparations.at(-1).exclusions, "");
    assert.equal(preparations.at(-1).paymentInstructions, "");
    async function ordered() {
      const ids = ["guided-delivery-agreement-summary", "guided-delivery-payment", "guided-delivery-email", "quote-administrative-advance"];
      for (const id of ids) await page.getByTestId(id).waitFor();
      assert.equal(await page.evaluate(ids => ids.every((id, index) => index === 0 ||
        !!(document.querySelector(`[data-testid="${ids[index - 1]}"]`)!.compareDocumentPosition(
          document.querySelector(`[data-testid="${id}"]`)!) & Node.DOCUMENT_POSITION_FOLLOWING)), ids), true);
      const boxes = await Promise.all(ids.map(id => page.getByTestId(id).boundingBox()));
      assert.ok(boxes.every((box, index) => box && (index === 0 || box.y >= boxes[index - 1]!.y + boxes[index - 1]!.height)));
      assert.equal(await page.getByTestId("commercial-forward-action-slot").getByRole("button").count(), 0,
        "guided sending stays inline, not in the workspace action portal");
    }
    await ordered();
    await page.getByRole("button", { name: "Send me test", exact: true }).click();
    assert.equal(selfTests, 1); assert.equal(customerSends, 0);
    const progression = page.getByTestId("quote-administrative-advance");
    await progression.getByRole("button", { name: "Advance without sending", exact: true }).click();
    await page.getByRole("dialog").getByRole("alert").filter({ hasText: "historical sale" }).waitFor();
    await page.getByRole("dialog").getByRole("button", { name: "Confirm progression", exact: true }).click();
    await progression.getByRole("heading", { name: "Advanced without sending", exact: true }).waitFor();
    assert.equal(customerSends, 0); assert.equal(progressions.at(-1).acknowledgeNoSend, true);
    await progression.getByRole("button", { name: "Return to review", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirm progression", exact: true }).click();
    await page.getByRole("button", { name: "Change link", exact: true }).click();
    const payment = page.getByTestId("quote-payment-preparation");
    assert.equal(await payment.locator("textarea").count(), 0);
    await selectPlatformOption(page.locator("#guided-payment-provider"), "toku");
    await payment.getByText("TOKU is not connected", { exact: false }).waitFor();
    assert.equal(await payment.locator("input").count(), 0);
    await payment.getByRole("button", { name: "Use existing link", exact: true }).click();
    await payment.getByLabel("Existing payment link", { exact: true }).fill("http://unsafe.example.com/pay");
    assert.equal(await page.getByTestId("guided-prepare-offer").isDisabled(), true);
    await payment.getByLabel("Existing payment link", { exact: true }).fill("https://pay.example.com/saved");
    assert.equal(await payment.locator("input").count(), 1);
    await page.getByTestId("guided-prepare-offer").click();
    await page.getByTestId("saved-payment-link").getByRole("link").waitFor();
    assert.equal(preparations.at(-1).hostedUrl, "https://pay.example.com/saved");
    assert.equal("linkVerification" in preparations.at(-1), false);
    assert.equal("paymentAuthorization" in preparations.at(-1), false);
    assert.equal(await page.locator("#guided-payment-url").count(), 0, "saved link is compact until explicitly changed");
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await ordered();
      await page.getByTestId("guided-review-content-delivery").screenshot({ path: `screenshots/final-review-order-${width}.png` });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.getByRole("button", { name: "Review agreement", exact: true }).focus();
      const sections: string[] = [];
      for (let tab = 0; tab < 20; tab++) {
        await page.keyboard.press("Tab");
        const id = await page.evaluate(() => document.activeElement?.closest('[data-testid="guided-delivery-payment"],[data-testid="guided-delivery-email"],[data-testid="quote-administrative-advance"]')?.getAttribute("data-testid"));
        if (id && sections.at(-1) !== id) sections.push(id);
        if (id === "quote-administrative-advance") break;
      }
      assert.deepEqual(sections, ["guided-delivery-payment", "guided-delivery-email", "quote-administrative-advance"]);
    }
    const beforeReplacement = preparations.length;
    await page.getByRole("button", { name: "Change link", exact: true }).click();
    await payment.getByLabel("Existing payment link", { exact: true }).fill("https://pay.example.com/replacement");
    await ordered();
    assert.equal(await page.getByTestId("guided-prepare-offer").isDisabled(), true,
      "a previously attached external link cannot be replaced before reconciliation");
    assert.equal(preparations.length, beforeReplacement);
    const reconciliation = page.getByTestId("external-link-reconciliation");
    await reconciliation.getByText("The platform does not deactivate it automatically.", { exact: false }).waitFor();
    await reconciliation.getByLabel("Reconciliation evidence", { exact: true }).fill("too short");
    assert.equal(await reconciliation.getByRole("button", { name: "Record reconciliation", exact: true }).isDisabled(), true);
    await reconciliation.getByLabel("Reconciliation evidence", { exact: true }).fill(
      "Provider confirmed the previous external link was deactivated; reconciliation found no funds.");
    await reconciliation.getByRole("button", { name: "Record reconciliation", exact: true }).click();
    await page.getByText("Previous reconciliation recorded.", { exact: false }).waitFor();
    await page.getByTestId("guided-prepare-offer").click();
    await page.getByTestId("saved-payment-link").getByRole("link", { name: "https://pay.example.com/replacement", exact: true }).waitFor();
    assert.equal(preparations.length, beforeReplacement + 1);
    assert.equal(reconciliations.length, 1);
    assert.equal(preparations.at(-1).hostedUrl, "https://pay.example.com/replacement");
    assert.equal(customerSends, 0); assert.equal(selfTests, 1);
    await ordered();
    state.offers[0].paymentRequest.method = "toku_pending";
    state.offers[0].paymentReadiness = { state: "ready_to_bind", ready: false, dispatchReady: true };
    await open("delivery");
    await ordered();
    assert.equal(await page.getByRole("button", { name: "Request link", exact: true }).count(), 0);
    await page.getByTestId("guided-delivery-payment").getByRole("button", { name: "Bind link", exact: true }).click();
    await page.getByTestId("payment-generation-operations").waitFor({ state: "hidden" });
    await ordered();
    uncertainSend = true;
    await page.getByRole("button", { name: "Send email", exact: true }).click();
    await page.getByTestId("confirm-offer-send").click();
    await page.getByTestId("offer-send-confirmation").getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: "Check send status", exact: true }).waitFor();
    assert.equal(await progression.getByRole("button", { name: "Advance without sending", exact: true }).count(), 1);
    uncertainSend = false; state.offers[0].deliveryState = "prepared";
    await open("delivery");
    await page.getByRole("button", { name: "Send email", exact: true }).click();
    await page.getByTestId("confirm-offer-send").click();
    await progression.getByRole("button", { name: "Advance", exact: true }).waitFor();
    await ordered();
    await progression.getByRole("button", { name: "Advance", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirm progression", exact: true }).click();
    await progression.getByRole("heading", { name: "Sent · progression confirmed", exact: true }).waitFor();
    assert.equal(customerSends, 2); assert.equal(selfTests, 1);
    state.offers[0].guidedCurrent = false;
    await open("delivery");
    await page.getByTestId("guided-stale-offer").waitFor();
    await ordered();
    assert.deepEqual(errors, []);
  } catch (error) {
    console.log("Synthetic guided review state", await page.locator("body").innerText());
    throw error;
  } finally {
    await context.close(); await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

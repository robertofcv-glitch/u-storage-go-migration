import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";
import { estimateInventoryLoad } from "../../../../shared/inventoryLoad";
import type { ReviewInventorySource } from "../../../../shared/reviewInventorySummary";
import { selectPlatformOption } from "../../../../server/testSupport/platformSelect";

test("final review saves and rehydrates the server preparation draft without local persistence", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "final-review-draft-browser-"));
  const app = express();
  const server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false,
    root: process.cwd(),
    cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } },
    appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/FinalQuoteReview.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 430, height: 900 } });
  let draft: Record<string, string | boolean> = {
    amount: "1835.00", currency: "MXN", terms: "Agreed scope and access confirmed",
    exclusions: "No storage reservation", subtotal: "1500.00", baseSubtotal: "1500.00",
    taxes: "240.00", fees: "95.00", paymentInstructions: "",
    paymentAuthorization: "", hostedUrl: "", linkVerification: "",
    deadline: "2026-10-18T18:00", deadlineOverrideReason: "", deadlineOverrideEvidence: "",
    agreedServiceStart: "2026-10-18T09:00", serviceTimezone: "America/Mexico_City",
    policyVersion: "approved-commercial-v1", termsConfirmed: true, appliedAncillaryBase: "",
    baseAmount: "1500.00", maneuverAdjustment: "0", pricingReason: "",
  };
  const patchBodies: Array<Record<string, unknown>> = [];
  const sourcingCommands: Array<{ path: string; body: Record<string, unknown> }> = [];
  let selectedRoute: "manual" | "direct" | "bidding" | null = null;
  let savedAppointmentEvidence = false, reviewReadOnly = false;
  let localCityEvidence = false;
  let commitmentStatus = "pending";
  let calculated = false;
  let internalConfirmation: { note: string; confirmedAt: string; actorId: string; companyId: string; authorityBasis: string } | null = null;
  await context.route("**/api/scheduling/cities", route => route.fulfill({ json: [
    { id: "origin", name: "Tijuana", timezone: "America/Tijuana", isActive: true },
    { id: "destination", name: "Cancún", timezone: "America/Cancun", isActive: true },
  ] }));
  await context.route("**/api/admin/quotes/review-draft-fixture/**", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname.endsWith("/sourcing/route")) {
      const body = request.postDataJSON() as Record<string, unknown>;
      sourcingCommands.push({ path: "route", body });
      selectedRoute = body.route as "direct" | "bidding";
      return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname.endsWith("/sourcing/confirm-internal")) {
      const body = request.postDataJSON() as Record<string, unknown>;
      sourcingCommands.push({ path: "confirm-internal", body });
      commitmentStatus = "accepted";
      internalConfirmation = { note: String(body.note), confirmedAt: "2030-01-01T12:00:00Z",
        actorId: "commercial-admin", companyId: "internal-fleet-company",
        authorityBasis: "platform-quote-administration:module-and-manage-or-wildcard" };
      return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname.endsWith("/sourcing/partners")) return route.fulfill({ json: { partners: [] } });
    if (url.pathname.endsWith("/sourcing")) return route.fulfill({ json: {
      route: selectedRoute, canConfirmInternal: true, required: true,
      routeChoice: { canChange: true, blocker: null, blockers: { manual: null, direct: null, bidding: null } },
      customerPrice: { amount: String(draft.amount || ""), currency: String(draft.currency || "MXN") }, readiness: ["partner_acceptance_pending"],
      enabled: true, editable: true, version: 7, reviewVersion: 4, commercialVersion: 2, holdsEnabled: false,
      activeRoundId: null, issue: null, state: selectedRoute ? "direct_pending" : "not_started",
      resourceReadiness: "not_reserved",
      current: selectedRoute === "direct" ? {
        id: "internal-pending-1", quoteId: "review-draft-fixture", moverProfileId: "internal-fleet",
        status: commitmentStatus, method: "direct", version: 1,
        packet: { partner: { companyName: "Internal fleet", isInternal: true } },
        terms: "Synthetic audited terms", compensation: "800.00", currency: "MXN", confirmation: internalConfirmation,
      } : null,
      history: [],
    } });
    if (url.pathname.endsWith("/final-review") && route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      patchBodies.push(body);
      draft = body.preparationDraft as Record<string, string | boolean>;
      return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname.endsWith("/final-review")) return route.fulfill({ json: {
      quoteReviewVersion: 4, details: { originAccess: "Ground floor, elevator, parking", destinationAccess: "Floor 2, elevator, parking" },
      contactOutcome: "", checklist: {}, missing: localCityEvidence ? [] : ["inventory", "route", "timing", "contact", "scope", "pricing"],
      ...(localCityEvidence ? { routeCities: { classification: "local",
        pickup: { cityId: "origin", city: "Ciudad de México", timezone: "America/Mexico_City" },
        destination: { cityId: "origin", city: "Ciudad de México", timezone: "America/Mexico_City" } } } : {}),
      calculated, offers: [], preparationDraft: draft, readOnly: reviewReadOnly,
      guidedPriceEvidence: savedAppointmentEvidence ? {
        id: "saved-appointment", amount: draft.amount, currency: draft.currency,
        appointmentInstant: "2030-07-16T15:00:00.000Z",
      } : null,
      ...(calculated ? { estimateApplicability: { state: "recalculated_current",
        range: { low: "1300", high: "1700", currency: "MXN" }, changes: [], evidenceId: "synthetic-current-range" } } : {}),
      estimateHistory: { original: { low: "1000", high: "1500", currency: "MXN" }, previous: null, current: { low: "1300", high: "1700", currency: "MXN" }, staleChanges: [] },
    } });
    return route.fulfill({ json: {} });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const runtimeErrors: string[] = [];
  page.on("pageerror", error => runtimeErrors.push(error.message));
  const base = `http://127.0.0.1:${address.port}/`;
  try {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2500);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (document.querySelector("#final-offer-total") as HTMLInputElement | null)?.value === "1835.00");
    await page.getByText("Latest saved range", { exact: true }).waitFor();
    await page.getByText("Saved preparation price", { exact: true }).waitFor();
    await page.getByText("6 items outstanding", { exact: true }).waitFor();
     assert.equal(await page.getByRole("button", { name: "Changes saved", exact: true }).isDisabled(), true,
       "hydrated preparation is clean regardless of object-key insertion order");
    assert.equal(await page.getByLabel("Explicitly reviewed terms").count(), 0, "per-quote contract editing is archived");
    await page.locator("#final-offer-total").fill("1836.00");
    await page.getByRole("button", { name: "Save review", exact: true }).click();
    await page.getByText("Changes saved", { exact: true }).waitFor();
    assert.equal(patchBodies.length, 1);
    assert.equal(patchBodies[0].expectedReviewVersion, 4);
    assert.equal("contactOutcome" in patchBodies[0], false, "unrelated preparation does not overwrite call evidence");
    assert.deepEqual(patchBodies[0].validate, []);
    assert.equal((patchBodies[0].preparationDraft as Record<string, unknown>).terms, "Agreed scope and access confirmed");
    assert.equal((patchBodies[0].preparationDraft as Record<string, unknown>).amount, "1836.00");

    for (const lang of ["en", "es"]) {
      selectedRoute = null;
      commitmentStatus = "pending";
      internalConfirmation = null;
      sourcingCommands.splice(0);
      await page.goto(`${base}?sourcingContract=1&lang=${lang}`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("sourcing-route-choice").waitFor();
      assert.equal(await page.getByTestId("internal-confirmation-form").count(), 0, "there is no internal confirmation before a direct pending selection");
      assert.equal(await page.getByTestId("commercial-bidding").count(), 0, "unselected bidding is not shown as a second route editor");
      await selectPlatformOption(page.locator("#sourcing-route-review-draft-fixture"), "direct");
      await page.getByRole("button", { name: lang === "es" ? "Guardar método" : "Save method", exact: true }).click();
      await page.getByTestId("internal-confirmation-form").waitFor();
      assert.equal(sourcingCommands[0].path, "route");
      assert.equal(sourcingCommands[0].body.route, "direct");
      assert.equal(sourcingCommands[0].body.expectedVersion, 7);
      if (lang === "en") {
        await page.locator("#final-offer-total").fill("1935.00");
        await page.getByRole("button", { name: "Save review", exact: true }).click();
        await page.getByText("Changes saved", { exact: true }).waitFor();
        assert.equal(String(draft.paymentInstructions), "", "saving customer preparation does not require payment instructions");
        assert.equal(String(draft.paymentAuthorization), "", "saving customer preparation does not require payment authorization");
        assert.equal(commitmentStatus, "pending", "a price-only save does not invent a partner acceptance response");
        await page.getByTestId("commercial-readiness-summary").getByText("1,935.00 MXN", { exact: true }).waitFor();
      }
      const noteLabel = lang === "es" ? "Nota de confirmación interna" : "Internal confirmation note";
      const acknowledgement = lang === "es"
        ? "Revisé y acepto explícitamente los términos y la compensación mostrados arriba."
        : "I explicitly reviewed and acknowledge the terms and compensation shown above.";
      const confirmButton = lang === "es" ? "Confirmar términos internos" : "Confirm internal terms";
      await page.getByLabel(noteLabel).fill("123456789");
      await page.getByLabel(acknowledgement).check();
      assert.equal(await page.getByRole("button", { name: confirmButton, exact: true }).isDisabled(), true, "audit note must be at least ten characters");
      await page.getByLabel(noteLabel).fill("Reviewed the internal terms with dispatch");
      await page.getByRole("button", { name: confirmButton, exact: true }).click();
      await page.getByTestId("internal-confirmation-audit").waitFor();
      assert.match(await page.getByTestId("internal-confirmation-audit").innerText(), /commercial-admin/);
      assert.match(await page.getByTestId("internal-confirmation-audit").innerText(), /internal-fleet-company/);
      assert.doesNotMatch(await page.getByTestId("internal-confirmation-audit").innerText(), /undefined/);
      assert.equal(sourcingCommands[1].path, "confirm-internal");
      assert.equal(sourcingCommands[1].body.commitmentId, "internal-pending-1");
      assert.equal(sourcingCommands[1].body.note, "Reviewed the internal terms with dispatch");
    }

    await page.reload({ waitUntil: "domcontentloaded" });
    assert.equal(await page.locator("#final-offer-terms").count(), 0);
    draft = { ...draft, originCityId: "origin", destinationCityId: "destination",
      serviceTimezone: "America/Tijuana", agreedServiceStart: "2030-07-16T09:00" };
    // Agreement confirmation requires an applicable saved calculation, not just
    // a historical range displayed by the full-details fixture.
    calculated = true;
    await page.goto(`${base}?guidedContract=1&lang=en`, { waitUntil: "domcontentloaded" });
    assert.equal(await page.getByTestId("guided-defaults-missing").count(), 0,
      "payment/contract setup warnings belong to preview and send, not price/date");
    await page.waitForFunction(() => (document.querySelector("#guided-service-amount") as HTMLInputElement | null)?.value === "1935.00");
    assert.equal(await page.getByLabel("Taxes", { exact: true }).count(), 0, "guided price has no separate tax input");
    assert.equal(await page.getByLabel("Fees", { exact: true }).count(), 0, "guided price has no separate fee input");
    assert.match(await page.getByTestId("guided-tax-inclusive-total").innerText(), /1,935\.00 MXN/,
      "the single guided amount is the tax-inclusive customer total");
    await page.locator("#guided-service-amount").fill("1900.00");
    await page.getByText("Explain the service price outside the range", { exact: true }).waitFor();
    assert.match(await page.getByTestId("guided-tax-inclusive-total").innerText(), /1,900\.00 MXN/);
    await page.locator("#guided-service-amount").fill("1600.00");
    await page.waitForFunction(() => [...document.querySelectorAll("button")]
      .some(button => button.textContent?.trim() === "Confirm agreement" && !button.disabled));
    assert.ok(await page.getByRole("button", { name: "Confirm agreement", exact: true }).isEnabled(),
      "a valid price agreement can be confirmed even when approved Finance defaults are absent");
    assert.deepEqual(runtimeErrors, []);
    // Saved quote props refresh independently of historical estimates and of the
    // confirmation endpoint. Exercise both destination types in the rendered UI.
    const branch = (id: string) => ({ id, brand: "U-Storage", name: id,
      address: `${id} address`, googlePlaceId: `${id}-place` });
    const inventory = (quantity = 5): ReviewInventorySource => {
      const inventoryItems = [{ itemName: "Chair", quantity, category: "chairs" }];
      return { inventoryItems, inventoryLoad: estimateInventoryLoad(inventoryItems,
        [{ key: "chairs", avgWeightKg: 20, avgVolumeM3: 1 }]) };
    };
    let savedQuote: ReviewInventorySource = {};
    await context.route("**/api/admin/quotes/review-draft-fixture", route => route.fulfill({ json: savedQuote }));
    const refreshQuote = async (quote: ReviewInventorySource) => {
      savedQuote = quote;
      await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname === "/api/admin/quotes/review-draft-fixture"),
        page.getByRole("button", { name: "Refresh saved quote", exact: true }).click(),
      ]);
    };
    for (const lang of ["es", "en"]) {
      const pending = lang === "es" ? "Pendiente" : "Pending";
      const partial = lang === "es" ? /parcial/i : /partial/i;
      savedQuote = inventory();
      await page.goto(`${base}?inventorySummary=1&guidedStep=inventory&lang=${lang}`);
      const metric = (name: string) => page.getByTestId(`review-inventory-${name}`);
      await page.waitForFunction(() => document.querySelector('[data-testid="review-inventory-articles"] dd')?.textContent === "5");
      assert.equal(await metric("weight").locator("dd").innerText(), "100");
      assert.equal(await metric("volume").locator("dd").innerText(), "5");
      assert.equal(await metric("fit").count(), 0, "ordinary moves have no storage fit claim");
      for (const selected of [false, true]) {
        for (const [quantity, reason] of [[5, "within"], [9, "near_capacity"], [11, "above_capacity"]] as const) {
          await refreshQuote({ ...inventory(quantity), serviceMode: "branch_connected", storageMoveType: "into_storage",
            storageBranchSnapshot: branch("destination"), storageContractStatus: selected ? "needs_unit" : "existing",
            storageExistingAreaM2: 5, storageExistingHeightM: 2,
            storageSelectedUnitSnapshot: selected ? { usableSizeM2: 5, capacityM3: 10, branchGooglePlaceId: "destination-place", code: "D1", fit: "recommended" } : null });
          await page.waitForFunction(expected => document.querySelector('[data-testid="review-inventory-fit"]')?.getAttribute("data-reason") === expected, reason);
          assert.match(await metric("fit").innerText(), /10 m³/);
          assert.match(await metric("fit").innerText(), lang === "es" ? /no una garantía/ : /not a fit guarantee/);
        }
      }
      await refreshQuote({ ...savedQuote, storageBranchSnapshot: branch("changed") });
      await page.waitForFunction(() => document.querySelector('[data-testid="review-inventory-fit"]')?.getAttribute("data-reason") === "missing_area");
      const partialInventory = inventory();
      partialInventory.inventoryItems!.push({ itemName: "Unmeasured", quantity: 3, category: "unknown" });
      partialInventory.inventoryLoad = estimateInventoryLoad(partialInventory.inventoryItems!,
        [{ key: "chairs", avgWeightKg: 20, avgVolumeM3: 1 }]);
      await refreshQuote({ ...partialInventory, serviceMode: "branch_connected", storageMoveType: "out_of_storage",
        storageContractStatus: "existing", storageExistingAreaM2: 5, storageExistingHeightM: 2,
        storageBranchSnapshot: { ...branch("origin"), transfer: {
          origin: branch("origin"), destination: branch("destination"), originAreaM2: 999, originHeightM: 99,
        } } });
      await page.waitForFunction(() => document.querySelector('[data-testid="review-inventory-articles"] dd')?.textContent === "8");
      assert.match(await metric("volume").innerText(), partial);
      assert.match(await metric("weight").innerText(), partial);
      assert.equal(await metric("fit").getAttribute("data-reason"), "missing_inventory");
      assert.match(await metric("fit").innerText(), /destination/);
      assert.doesNotMatch(await metric("fit").innerText(), /999|origin/);
      await refreshQuote({ ...savedQuote, storageBranchSnapshot: branch("origin") });
      await metric("fit").waitFor({ state: "hidden" });
      await refreshQuote({ inventoryItems: [] });
      await page.waitForFunction(() => document.querySelector('[data-testid="review-inventory-articles"] dd')?.textContent === "0");
      assert.equal(await metric("volume").locator("dd").innerText(), pending);
      await refreshQuote({});
      await page.waitForFunction(expected => document.querySelector('[data-testid="review-inventory-articles"] dd')?.textContent === expected, pending);
      await refreshQuote({ ...inventory(1200), inventoryLoad: inventory(5).inventoryLoad });
      await page.waitForFunction(() => document.querySelector('[data-testid="review-inventory-articles"] dd')?.textContent === "1,200");
      assert.equal(await metric("weight").locator("dd").innerText(), pending, "stale load is not current evidence");
      await page.setViewportSize({ width: 320, height: 800 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      for (const name of ["articles", "weight", "volume"]) {
        assert.ok(await metric(name).evaluate(el => {
          const rect = el.getBoundingClientRect();
          return rect.x >= 0 && rect.right <= innerWidth && el.scrollWidth <= el.clientWidth;
        }), `${name} remains readable at 320px`);
      }
    }
    await page.setViewportSize({ width: 430, height: 900 });
    let estimateEligible = false;
    await page.route("**/api/admin/quotes/review-draft-fixture/final-review", route => route.fulfill({ json: {
      quoteReviewVersion: 4, details: {}, contactOutcome: "", checklist: { pricing: true },
      missing: [], calculated: true, offers: [], calculationState: "fresh",
      estimateInventoryEligible: estimateEligible,
      estimateApplicability: { state: "recalculated_current", range: { low: 1000, high: 1500, currency: "MXN" }, changes: [], evidenceId: "synthetic" },
      displayedEstimate: { low: 1000, high: 1500, currency: "MXN", source: "calculation", at: null,
        metrics: { recommendedTruck: "Synthetic truck", truckCount: 1, includedMovers: 2, estimatedHours: 3 } },
    } }));
    for (const lang of ["es", "en"]) {
      estimateEligible = false;
      await page.goto(`${base}?guidedStep=estimate&lang=${lang}`);
      await page.getByText(lang === "es" ? "Rango histórico · no aplicable al inventario actual" : "Historical range · not applicable to current inventory", { exact: true }).waitFor();
      assert.match(await page.getByTestId("applicable-estimate-range").innerText(), /1,000/);
      assert.equal(await page.getByTestId("estimate-customer-metrics").count(), 0);
      const confirmation = page.getByRole("checkbox", { name: lang === "es" ? "Estimación confirmada" : "Estimate confirmed", exact: true });
      assert.equal(await confirmation.isChecked(), false, "An old approval is not shown as current without inventory");
      assert.equal(await confirmation.isDisabled(), true);
      estimateEligible = true;
      await page.reload();
      await page.getByTestId("estimate-customer-metrics").waitFor();
      assert.equal(await confirmation.isChecked(), true);
    }
    await page.unroute("**/api/admin/quotes/review-draft-fixture/final-review");
    for (const timezoneId of ["UTC", "Asia/Tokyo", "America/Los_Angeles"]) {
      for (const lang of ["es", "en"]) {
        const viewer = await browser.newContext({ timezoneId });
        try {
          await viewer.route("**/api/**", route => {
            const url = route.request().url();
            if (url.endsWith("/cities") || url.endsWith("/scheduling/cities")) return route.fulfill({ json: [
              { id: "origin", name: "Tijuana", timezone: "America/Tijuana", isActive: true },
              { id: "destination", name: "Cancún", timezone: "America/Cancun", isActive: true },
            ] });
            return route.fulfill({ json: { quoteReviewVersion: 4, details: {}, checklist: {}, offers: [], calculated: false, preparationDraft: draft } });
          });
          await viewer.route("**/api/places/details/calendar-origin", route => route.fulfill({ json: {
            addressComponents: { locality: "Tijuana", country_short: "MX" },
          } }));
          const screen = await viewer.newPage();
          await screen.clock.install({ time: new Date("2030-07-16T06:30:00Z") });
          await screen.goto(`${base}?timezoneContract=1&lang=${lang}`);
          for (const role of ["customer", "admin"]) {
            const text = await screen.getByTestId(`${role}-appointment`).innerText();
            assert.match(text, /Tijuana.*15.*23:30.*America\/Tijuana/);
            assert.match(text, /Cancún.*America\/Cancun/);
          }
          assert.match(await screen.getByTestId("partner-interval").innerText(), /15.*23:30.*17.*05:30/);
          assert.equal(await screen.getByLabel("Contractual pickup edit").inputValue(), "2030-07-15T23:30");
          await screen.getByLabel("Contractual pickup edit").fill("2030-07-15T23:45");
          await screen.getByRole("button", { name: "Serialize appointment", exact: true }).click();
          assert.deepEqual(JSON.parse(await screen.getByTestId("serialized-appointment").innerText()), { instant: "2030-07-16T06:45:00.000Z", day: "2030-07-15" });
          // Tokyo is already on the 16th. Tijuana is still on the 15th.
          assert.equal(await screen.getByRole("combobox", { name: lang === "es" ? "Ciudad de origen para el calendario" : "Origin city for this calendar" }).count(), 0);
          await screen.getByTestId("date-selection-provisional").waitFor({ state: "hidden" });
          await screen.getByTestId("button-move-availability-calendar").click();
          await screen.locator(".move-booking-calendar").waitFor();
          assert.equal(await screen.getByLabel("Requested calendar day").inputValue(), "2030-07-15");
          assert.equal(await screen.locator('.move-booking-calendar [data-today="true"]').getAttribute("data-day"), "2030-07-15");
          await screen.keyboard.press("Escape");
          await screen.getByLabel("Calendar pickup address").fill("Calle Primera 100, Cancún, Quintana Roo, México");
          await screen.getByTestId("date-selection-provisional").waitFor({ state: "hidden" });
          await screen.getByTestId("button-move-availability-calendar").click();
          assert.equal(await screen.locator('.move-booking-calendar [data-today="true"]').getAttribute("data-day"), "2030-07-16");
          await screen.keyboard.press("Escape");
          await screen.getByLabel("Calendar pickup address").fill("Calle sin ciudad");
          assert.equal(await screen.getByTestId("button-move-availability-calendar").isDisabled(), false);
          assert.equal(await screen.getByLabel("Requested calendar day").inputValue(), "2030-07-15", "address inference never rewrites saved calendar days");
          await screen.getByLabel("Calendar pickup address").fill("Sucursal Centro");
          await screen.getByLabel("Calendar pickup place ID").fill("calendar-origin");
          await screen.clock.runFor(500);
          await screen.getByTestId("date-selection-provisional").waitFor({ state: "hidden" });
          await screen.getByTestId("button-move-availability-calendar").click();
          assert.equal(await screen.locator('.move-booking-calendar [data-today="true"]').getAttribute("data-day"), "2030-07-15", "selected branch/place details determine the origin even without a city in its label");
          await screen.getByLabel("Calendar pickup address").fill("");
          await screen.locator(".move-booking-calendar").waitFor({ state: "hidden" });
          assert.equal(await screen.getByTestId("button-move-availability-calendar").isDisabled(), false, "date-only selection does not require an origin");
          await screen.getByTestId("date-selection-provisional").waitFor();
          await screen.getByTestId("button-move-availability-calendar").click();
          const provisionalDay = screen.locator('.move-booking-calendar [data-day="2030-07-18"] button');
          await provisionalDay.click();
          await provisionalDay.click();
          assert.equal(await screen.locator('.move-booking-calendar [data-selected="true"]').count(), 1, "provisional single day is visibly selected");
          await screen.getByTestId("button-move-date-confirm").click();
          assert.equal(await screen.getByLabel("Requested calendar day").inputValue(), "2030-07-18");
          await screen.getByLabel("Calendar pickup address").fill("Calle Primera 100, Tijuana, México");
          await screen.getByTestId("date-selection-provisional").waitFor({ state: "hidden" });
          assert.equal(await screen.getByLabel("Requested calendar day").inputValue(), "2030-07-18", "resolving the origin preserves previously chosen calendar days");
        } finally { await viewer.close(); }
      }
    }
    localCityEvidence = true;
    draft = { ...draft, originCityId: "", destinationCityId: "" };
    const savedPatches = patchBodies.length;
    await page.goto(base);
    await page.getByRole("button", { name: "Recalculate range", exact: true }).waitFor();
    assert.equal(await page.getByRole("combobox", { name: "Pickup city", exact: true }).count(), 0);
    assert.equal(await page.getByRole("combobox", { name: "Delivery city", exact: true }).count(), 0);
    assert.ok(await page.getByRole("button", { name: "Recalculate range", exact: true }).isEnabled());
    await page.goto(`${base}?guidedStep=route`);
    await page.getByLabel("Addresses confirmed", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Save cities", exact: true }).count(), 0);
    assert.equal(await page.getByRole("combobox", { name: "Origin city", exact: true }).count(), 0);
    assert.equal(await page.getByRole("combobox", { name: "Destination city", exact: true }).count(), 0);
    assert.equal(patchBodies.length, savedPatches, "local-route projection never autosaves a form");
    // Only Manual exposes local appointment editing on a saved agreement.
    // Direct and bidding retain their upstream scheduling path.
    savedAppointmentEvidence = true;
    for (const route of ["direct", "bidding", "manual"] as const) {
      selectedRoute = route;
      await page.goto(`${base}?guidedStep=price&lang=es`);
      const box = page.getByTestId("final-appointment-box");
      await page.getByTestId("guided-agreement-confirmed").waitFor();
      assert.equal(await box.getByRole("button", { name: "Editar fecha", exact: true }).count(),
        route === "manual" ? 1 : 0);
      assert.equal(await box.locator('input[type="datetime-local"]').count(), 0);
    }
    for (const permissionReadOnly of [true, false]) {
      reviewReadOnly = !permissionReadOnly;
      await page.goto(`${base}?guidedStep=price&lang=es${permissionReadOnly ? "&readOnly=1" : ""}`);
      const editDate = page.getByTestId("final-appointment-box").getByRole("button", { name: "Editar fecha", exact: true });
      await editDate.waitFor();
      assert.equal(await editDate.isDisabled(), true, "both permission and environment read-only states block edits");
    }
    assert.equal(patchBodies.length, savedPatches, "rendering scheduling actions never writes an agreement");
    // Configuration may arrive after the review. A deliberate override must
    // remain editable and survive subsequent review/configuration refreshes.
    let releaseCities!: () => void;
    const heldCities = new Promise<void>(resolve => { releaseCities = resolve; });
    let holdCities = true;
    const choices = [
      { id: "mx", name: "Ciudad de México", timezone: "America/Mexico_City", isActive: true },
      { id: "tj", name: "Tijuana", timezone: "America/Tijuana", isActive: true },
      { id: "cn", name: "Cancún", timezone: "America/Cancun", isActive: true },
    ];
    let routeDraft: any = {}, routeVersion = 0;
    const routePatches: any[] = [];
    await page.route("**/api/scheduling/cities", async route => {
      if (holdCities) await heldCities;
      return route.fulfill({ json: choices });
    });
    await page.route("**/api/admin/quotes/review-draft-fixture/final-review", route => {
      if (route.request().method() === "PATCH") {
        const body = route.request().postDataJSON(); routePatches.push(body);
        routeDraft = body.preparationDraft; routeVersion++;
        return route.fulfill({ json: { quoteReviewVersion: routeVersion } });
      }
      return route.fulfill({ json: { quoteReviewVersion: routeVersion, details: {
        originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "",
      }, checklist: { route: routeVersion > 0 }, missing: [], offers: [], preparationDraft: routeDraft,
      routeCities: { classification: "unresolved",
        pickup: { cityId: "mx", city: "Ciudad de México", timezone: "America/Mexico_City", source: "default" },
        destination: { cityId: "mx", city: "Ciudad de México", timezone: "America/Mexico_City", source: "default" } } } });
    });
    await page.goto(`${base}?guidedStep=route&refreshReview=1&lang=en`);
    const origin = page.getByRole("combobox", { name: "Origin city", exact: true });
    const destination = page.getByRole("combobox", { name: "Destination city", exact: true });
    await origin.waitFor();
    holdCities = false; releaseCities();
    await origin.filter({ hasText: "Ciudad de México" }).waitFor();
    assert.equal(routePatches.length, 0, "late defaults never auto-save");
    await selectPlatformOption(origin, "tj");
    await selectPlatformOption(destination, "cn");
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith("/scheduling/cities")),
      page.waitForResponse(response => response.url().endsWith("/final-review")),
      page.getByRole("button", { name: "Refresh review settings", exact: true }).click(),
    ]);
    await origin.filter({ hasText: "Tijuana" }).waitFor();
    await destination.filter({ hasText: "Cancún" }).waitFor();
    await page.getByLabel("Addresses confirmed", { exact: true }).click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="Addresses confirmed"]') as HTMLInputElement)?.checked);
    assert.equal(routePatches.length, 1, "one normal confirmation persists manual overrides");
    assert.equal(routePatches[0].guidedStep, "route");
    assert.equal(routePatches[0].preparationDraft.originCityId, "tj");
    assert.equal(routePatches[0].preparationDraft.destinationCityId, "cn");
    assert.equal(routePatches[0].preparationDraft.serviceTimezone, "America/Tijuana");
    await page.reload();
    await page.getByLabel("Addresses confirmed", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Addresses confirmed", { exact: true }).isChecked(), true);
    assert.deepEqual(runtimeErrors, []);
  } finally {
    await context.close();
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { fallbackAncillaryServices } from "@shared/ancillaryServices";

test("routed assisted storage: bilingual ownership, scraped sizes, override, fit, resume and public/move-out regressions", { timeout: 240_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "assisted-storage-browser-"));
  const app = express();
  const server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get("/__assisted-storage", async (req, res) => {
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/assistedStorageBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const branch = { id: "fixture-branch", name: "Fixture branch", address: "Fixture storage address", lat: 19, lng: -99 };
  const options = [
    { code: "fixture-unit", usableSizeM2: 5.946, heightM: 2.4, capacityM3: 14.2704, recommended: true, fit: "recommended" },
    { code: "fixture-large", usableSizeM2: 10, heightM: null, capacityM3: 30, fit: "larger" },
  ];
  const reportedOptions = [
    ...options,
    { usableSizeM2: 11, heightM: null, capacityM3: null },
    { usableSizeM2: 12, heightM: 2.4 }, { usableSizeM2: 12, heightM: 3 },
    ...Array.from({ length: 10 }, (_, index) => ({ usableSizeM2: 20 + index, heightM: 2.4, available: false })),
  ];
  try {
    for (const language of ["es", "en"]) {
      const page = await browser.newPage({ viewport: language === "es" ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
      page.setDefaultTimeout(20000);
      let assisted = true;
      let moveType = "into_storage";
      let volume: number | null = 12;
      let available = true;
      let measurementsReady = true;
       let disableMeasurementsOnRecommendation = false;
      let recommendationState = "success";
      let coverageMode = "disabled";
      const recommendations: any[] = [];
      let calculationRequests = 0;
      let draft: Record<string, any> = {
        fromAddress: "Fixture origin address", toAddress: branch.address,
        moveAvailabilityStart: "2035-11-20", moveAvailabilityEnd: "2035-11-20",
        preferredMoveDates: ["2035-11-20"], blockedMoveDates: [], homeSize: "medium",
        contactName: "Fixture customer", contactPhone: "5550000000",
        storageBranchId: branch.id, storageMoveType: moveType, storageBranchSnapshot: branch,
        inventoryItems: [{ id: "fixture-chair", itemName: "Chair", room: "living", category: "chairs", quantity: 2 }],
      };
      const writes: any[] = [];
      let submitted: any = null;
      const errors: string[] = [];
      const unexpected: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", async route => {
        const request = route.request();
        const pathname = new URL(request.url()).pathname;
        if (pathname === "/__fixture/storage") return route.fulfill({ json: { language, assisted, draft } });
        if (pathname === "/__fixture/submitted") {
          submitted = request.postDataJSON();
          return route.fulfill({ json: {} });
        }
        if (!pathname.startsWith("/api/")) return route.continue();
        if (pathname === "/api/coverage/check") {
          if(coverageMode==="outside") return route.fulfill({status:422,json:{ok:false,enabled:true,revision:15,code:"COVERAGE_OUTSIDE"}});
          if(coverageMode==="unavailable") return route.fulfill({status:503,json:{code:"COVERAGE_PROVIDER_UNAVAILABLE"}});
          return route.fulfill({json:{ok:true,enabled:coverageMode==="active",revision:coverageMode==="active"?16:0}});
        }
        if (pathname === "/api/addons") return route.fulfill({ json: { addOns: fallbackAncillaryServices(), ready: false } });
        if (pathname === "/api/ustorage/service-policy") return route.fulfill({ json: { branchMovesEnabled: true, generalMovesEnabled: false, intoStorageEnabled: true, outOfStorageEnabled: true } });
        if (pathname === "/api/quotes/storage-recommendation") {
           if (disableMeasurementsOnRecommendation) measurementsReady = false;
          recommendations.push(request.postDataJSON());
          if (recommendationState === "http") return route.fulfill({ status: 503,
            json: { code: "ELIGIBILITY_UNAVAILABLE", message: "Failed query SELECT private@example.test" } });
          if (recommendationState === "null") return route.fulfill({ json: { recommendation: null } });
          return route.fulfill({ json: {
          existingMeasurementsAvailable: measurementsReady,
          existingUnitSizes: moveType === "out_of_storage" && request.postDataJSON().includeExistingUnitSizes
            ? { status: available ? "available" : "unavailable", options: available ? options : [] } : null,
          recommendation: {
          moveType, branch: recommendationState === "wrong" ? { ...branch, id: "another-nearby-branch" } : branch,
          distanceKm: 5, suggestedTier: { m2: 10, labelEn: "Suggested", labelEs: "Sugerida" },
          availability: { status: available ? "available" : "unavailable", options: available ? options : [] },
        } } }); }
        if (pathname === "/api/ustorage/reported-sizes") return route.fulfill({ json: {
          branchId: branch.id, coverage: "partial", status: available ? "reported" : "unavailable",
          options: available ? reportedOptions : [],
        } });
        if (pathname === "/api/quotes/calculate-estimate") { calculationRequests++; return route.fulfill({ json: {
          distanceSource: "google_maps", distanceKm: 5, durationMinutes: 15,
          trafficDepartureTime: "2035-11-20T08:00:00-06:00", trafficTimeZone: "America/Mexico_City",
          estimatedCost: { low: 1000, high: 1500, currency: "MXN" },
          truckRecommendation: { totalVolumeM3: volume, totalWeightKg: 20, recommendedTruck: "Fixture", truckCount: 1, includedMovers: 2, estimatedHours: 1 },
        } }); }
        if (pathname.startsWith("/api/admin/assisted-quotes/drafts/") || pathname === "/api/quotes/partial") {
          const body = request.postDataJSON();
          writes.push(body);
          if (!measurementsReady && (body.storageExistingAreaM2 != null || body.storageExistingHeightM != null))
            return route.fulfill({ status: 503, json: { code: "STORAGE_MEASUREMENTS_UNAVAILABLE", message: "Measurements not saved" } });
           return route.fulfill({ json: { quote: { id: "fixture-draft", storageExistingMeasurementsAvailable: measurementsReady } } });
        }
        if (request.method() === "GET") return route.fulfill({ json: [] });
        unexpected.push(`${request.method()} ${pathname}`);
        return route.abort();
      });
      const next = page.getByTestId("button-next");
      const back = page.getByTestId("button-back");
      const services = async () => {
        await page.goto(`http://127.0.0.1:${address.port}/__assisted-storage`);
        await next.click();
        await next.click();
        await page.locator("#storage-contract-existing").waitFor({ state: "attached" });
      };
      // Route-only estimates must not let an empty assisted inventory reach
      // finalization and masquerade as an uncertain submission.
      const originalInventory = draft.inventoryItems;
      draft = { ...draft, inventoryItems: [] };
      await page.goto(`http://127.0.0.1:${address.port}/__assisted-storage`);
      await next.click();
      await next.click();
      await page.getByText(language === "es"
        ? "Agrega al menos un artículo al inventario para continuar con la precotización. Cada cantidad debe ser un número entero mayor que cero."
        : "Add at least one item to the inventory to continue with the preliminary quote. Each quantity must be a positive whole number.", { exact: true }).waitFor();
      assert.equal(await page.locator("#storage-contract-existing").count(), 0, "empty inventory stays on its step");
      assert.equal(submitted, null, "an empty draft cannot submit");
      for (const assistedSurface of [true, false]) {
        assisted = assistedSurface;
        for (const inventoryItems of [[], ...[0, -1, 0.5, null].map(quantity => [{ ...originalInventory[0], quantity }])]) {
          draft = { ...draft, inventoryItems, estimatedCost: 98765, estimatedCostHigh: 99999 };
          const before = calculationRequests;
          await page.goto(`http://127.0.0.1:${address.port}/__assisted-storage`);
          await next.click();
          await page.getByTestId("inventory-estimate-required").waitFor();
          assert.equal(await page.getByTestId("text-estimated-cost").count(), 0, "Restored bad inventory never restores a price");
          await next.click();
          assert.equal(calculationRequests, before, "Invalid inventory never calls the calculator");
          assert.equal(submitted, null);
        }
      }
      assisted = true;
      draft = { ...draft, inventoryItems: originalInventory };
      coverageMode="outside";
      await page.goto(`http://127.0.0.1:${address.port}/__assisted-storage`);
      await next.click(); await next.click();
      await page.getByText(language==="es"?/Una dirección está fuera del área de servicio/:/An address is outside the service area/).waitFor();
      assert.equal(await page.locator("#storage-contract-existing").count(),0,"known outside coverage blocks step progression");
      assert.equal(await page.getByTestId("button-submit-quote").count(),0);
      await page.locator('a[href="tel:8009660000"]').first().waitFor();
      assert.equal(await page.locator('input[value="Fixture origin address"]').count(),1,"denial retains the entered origin");
      assert.equal(submitted,null,"geographic denial cannot submit");
      // Retry the retained draft with unavailable lookup: capture remains allowed.
      coverageMode="unavailable";
      await next.click(); await next.click();
      await page.locator("#storage-contract-existing").waitFor({state:"attached"});
      assert.doesNotMatch(await page.locator("body").innerText(),/An address is outside the service area|Una dirección está fuera del área de servicio/);
      coverageMode="active";
      await services();
      coverageMode="disabled";
      for (const failure of ["null", "wrong", "http"]) {
        recommendationState = failure;
        await page.goto(`http://127.0.0.1:${address.port}/__assisted-storage`);
        await next.click(); await next.click();
        const alert = page.getByRole("alert").filter({ hasText: failure === "http"
          ? (language === "es" ? "No pudimos verificar la cobertura" : "We couldn't verify coverage")
          : (language === "es" ? "No pudimos verificar la sucursal" : "We couldn't verify the branch") });
        await alert.waitFor();
        assert.equal(await page.locator("#storage-contract-existing").count(), 0);
        assert.doesNotMatch(await page.locator("body").innerText(), /SELECT|private@example|Verificando la sucursal para|Checking the branch for/);
        await next.click();
        assert.equal(await page.getByTestId("button-submit-quote").count(), 0, "Unverified selection cannot advance to review");
        assert.equal(recommendations.at(-1).toBranchId, branch.id);
        assert.equal(recommendations.at(-1).fromBranchId, null);
        const requestCount = recommendations.length;
        recommendationState = "success";
        await alert.getByRole("button", { name: language === "es" ? "Reintentar" : "Retry", exact: true }).click();
        await page.locator("#storage-contract-existing").waitFor({ state: "attached" });
        assert.ok(recommendations.length > requestCount, "Retry issues a fresh check instead of reusing failed cache");
        assert.equal(await alert.count(), 0);
      }
      await services();
      await page.getByText(language === "es" ? "¿El cliente ya cuenta con una bodega?" : "Does the customer already have a storage unit?", { exact: true }).waitFor();
      assert.equal(await page.locator('[role="radio"][aria-checked="true"]').count(), 0);
      await next.click();
      assert.equal(await page.getByTestId("existing-storage-assessment").count(), 0);
      await page.locator('label[for="storage-contract-existing"]').click();
      const area = page.locator("#existing-storage-area");
      const height = page.locator("#existing-storage-height");
      for (const invalid of ["", "0", "-1", "Infinity", "NaN", "bad"]) {
        await area.fill(invalid);
        await height.fill("2.4");
        await next.click();
        assert.equal(await area.count(), 1);
      }
      await area.fill("5");
      for (const invalid of ["0", "-1", "Infinity", "bad"]) {
        await height.fill(invalid);
        await next.click();
        assert.equal(await height.count(), 1);
      }
      await page.getByTestId("existing-storage-size-1").click();
      assert.equal(await area.inputValue(), "10");
      assert.equal(await height.inputValue(), "3", "height can be derived from scraped capacity divided by area");
      assert.equal(await page.locator('[data-testid^="existing-storage-size-"]').count(), 15, "No eight-option rental cap");
      await page.getByTestId("existing-storage-size-2").focus();
      await page.keyboard.press("Enter");
      assert.equal(await area.inputValue(), "11");
      assert.equal(await height.inputValue(), "", "A size without height never inherits the previous unit height");
      await page.getByTestId("existing-storage-size-3").click();
      assert.equal(await height.inputValue(), "2.4");
      await page.getByTestId("existing-storage-size-4").click();
      assert.equal(await height.inputValue(), "3", "Same-area height variants remain distinct");
      await page.getByTestId("existing-storage-size-0").focus();
      await page.getByTestId("existing-storage-size-0").click();
      assert.equal(await area.inputValue(), "5.946");
      assert.equal(await height.inputValue(), "2.4");
      const resultPanel = page.getByTestId("existing-storage-result");
      const recommendationPanel = page.getByTestId("existing-storage-recommendation");
      await resultPanel.getByRole("heading").waitFor();
      assert.equal(await resultPanel.getAttribute("aria-live"), "polite");
      assert.equal(await resultPanel.getAttribute("data-tone"), "green");
      assert.match(await resultPanel.innerText(), /12 m³/);
      assert.match(await resultPanel.innerText(), /14\.27 m³/);
      assert.match(await recommendationPanel.innerText(), language === "es" ? /no garantiza/ : /does not guarantee/);
      await area.fill("1");
      await page.getByTestId("existing-storage-fit").getByText(language === "es" ? /supera/ : /exceeds/).waitFor();
      assert.equal(await resultPanel.getAttribute("data-tone"), "red");
      assert.match(await resultPanel.innerText(), language === "es" ? /continuar/ : /continue/);
      assert.match(await recommendationPanel.innerText(), language === "es" ? /no se reserva otra bodega/ : /no other unit is reserved/);
      const resultBox = await resultPanel.boundingBox(), recommendationBox = await recommendationPanel.boundingBox();
      assert.ok(resultBox && recommendationBox);
      assert.ok(recommendationBox.y >= resultBox.y, "Next action remains within the accessible result");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
      await resultPanel.locator("..").screenshot({ path: `/tmp/existing-storage-panels-${language}.png` });
      await area.fill("7,123");
      await height.fill("3,1");
      await page.waitForFunction(() => document.querySelector("#existing-storage-area")?.getAttribute("aria-invalid") === "false");
      await new Promise(resolve => setTimeout(resolve, 750));
      assert.equal(writes.at(-1).storageExistingAreaM2, 7.123);
      await next.click();
      assert.match(await page.getByTestId("storage-review-snapshot").innerText(), /7\.12 m²/);
      await back.click();
      assert.equal(await area.inputValue(), "7,123");
      // Re-enter via inventory: the provider recommendation must not replace the answer.
      await back.click();
      volume = 100;
      await next.click();
      await area.waitFor();
      assert.equal(await area.inputValue(), "7,123");
      await page.getByTestId("existing-storage-fit").getByText(language === "es" ? /supera/ : /exceeds/).waitFor();
      await next.click();
      await page.getByTestId("button-submit-quote").click();
      await page.waitForFunction(() => !document.querySelector('[data-testid="button-submit-quote"][disabled]'));
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(submitted.storageExistingAreaM2, 7.123);
      assert.equal(submitted.storageExistingHeightM, 3.1);
      assert.equal(submitted.storageRentalIntent, "no_reservation");
      assert.equal(submitted.storageSelectedUnitSnapshot, null);
      draft = { ...draft, ...writes.at(-1), storageMoveType: moveType, storageBranchSnapshot: branch };
       disableMeasurementsOnRecommendation = true;
      await services();
      await area.waitFor();
       disableMeasurementsOnRecommendation = false;
      assert.equal(await area.inputValue(), "7.123");
       const disabledRecording = page.getByText(language === "es"
         ? "El guardado de medidas de bodega aún no está habilitado. Las medidas ingresadas no se guardarán; el sistema rechazará el intento de guardarlas."
         : "Saving existing-bodega measurements is not enabled yet. Entered measurements will not be saved; the system will reject attempts to save them.");
       await disabledRecording.waitFor();
       // A failed autosave retains both values; retry really writes and does
       // not dismiss the error while storage is still unavailable.
       await area.fill("8,125");
       await height.fill("2,75");
       const saveError = page.getByTestId("alert-quote-save-error");
       await saveError.waitFor();
       const retrySave = saveError.getByRole("button", { name: language === "es" ? "Reintentar" : "Try again", exact: true });
       const failedWrites = writes.length;
       await retrySave.click();
       await page.waitForFunction(() => !document.querySelector('[data-testid="alert-quote-save-error"] button[disabled]'));
       assert.ok(writes.length > failedWrites, "Retry sends the rejected measurements again");
       assert.equal(await saveError.count(), 1, "A second rejection stays visible");
       assert.equal(await area.inputValue(), "8,125");
       assert.equal(await height.inputValue(), "2,75");
       measurementsReady = true;
       const recoveredWrite = page.waitForResponse(response =>
         response.url().includes("/api/admin/assisted-quotes/drafts/") && response.status() === 200);
       await retrySave.click();
       await recoveredWrite;
       await saveError.waitFor({ state: "detached" });
       await disabledRecording.waitFor({ state: "detached" });
       assert.equal(writes.at(-1).storageExistingAreaM2, 8.125);
       assert.equal(writes.at(-1).storageExistingHeightM, 2.75);
       assert.equal(writes.at(-1).storageContractStatus, "existing");
       await next.click();
       assert.match(await page.getByTestId("storage-review-snapshot").innerText(), /8\.13 m²/);
       await back.click();
       assert.equal(await area.inputValue(), "8,125");
      // No-unit branch clears existing measurements and retains optional rental selection.
      await page.locator('label[for="storage-contract-needs-unit"]').click();
      await page.getByTestId("storage-option-fixture-unit").click();
      await next.click();
      assert.equal(writes.at(-1).storageExistingAreaM2, null);
      assert.equal(writes.at(-1).storageRentalIntent, "reserve");
      await back.click();
      await page.locator('label[for="storage-contract-existing"]').click();
      assert.equal(await area.inputValue(), "");
      await area.fill("10");
      await height.fill("3");
      await next.click();
      assert.equal(writes.at(-1).storageSelectedUnitSnapshot, null);
      assert.equal(writes.at(-1).storageRentalIntent, "no_reservation");
      // Missing inventory volume must not reuse the last successful estimate.
      await back.click();
      await back.click();
      volume = null;
      await next.click();
      await page.getByTestId("existing-storage-fit").getByText(language === "es" ? /Falta el volumen/ : /unavailable/).waitFor().catch(async error => {
        console.error("Missing-volume destination", { language, writes: writes.slice(-3), body: await page.locator("body").innerText(), errors });
        throw error;
      });
      assert.match(await resultPanel.innerText(), language === "es" ? /No disponible/ : /Unavailable/);
      assert.match(await recommendationPanel.innerText(), language === "es" ? /inventario/ : /inventory/);
      available = false;
      await page.getByTestId("existing-storage-assessment").getByRole("button", { name: language === "es" ? "Reintentar consulta" : "Retry size check" }).click();
      await page.getByText(language === "es" ? /No se pudieron consultar tamaños/ : /Reported sizes could not be retrieved/).waitFor();
      assert.equal(await area.inputValue(), "10");
      await page.locator('label[for="storage-contract-needs-unit"]').click();
      await page.getByTestId("storage-availability-options").waitFor();
      await next.click();
      assert.equal(writes.at(-1).storageRentalIntent, "no_reservation");
      // Customers explicitly choose ownership; raw reference precision is unchanged.
      assisted = false; available = true; draft = { ...draft, storageContractStatus: null };
      await services();
      await page.locator('label[for="storage-contract-needs-unit"]').click();
      await page.getByTestId("storage-option-fixture-unit").click();
      await next.click();
      assert.equal(writes.at(-1).storageSelectedUnitSnapshot.usableSizeM2, 5.946);
      assert.equal(writes.at(-1).storageExistingAreaM2, null);
      // Public existing destination now uses the same assessment and persistence.
      await back.click();
      await page.locator('label[for="storage-contract-existing"]').click();
      await page.getByText(language === "es" ? "Tu bodega actual" : "Your current unit", { exact: true }).waitFor();
      await next.click();
      assert.equal(await area.count(), 1, "Old unmeasured drafts request evidence");
      await page.getByTestId("existing-storage-size-0").click();
      assert.equal(await area.inputValue(), "5.946");
      await area.fill("1"); await height.fill("1");
      await next.click();
      assert.equal(writes.at(-1).storageExistingAreaM2, 1);
      assert.equal(writes.at(-1).storageExistingHeightM, 1);
      await page.getByTestId("existing-storage-assessment").waitFor();
      submitted = null;
      await page.getByTestId("button-submit-quote").click();
      await page.waitForFunction(() => !document.querySelector('[data-testid="button-submit-quote"][disabled]'));
      assert.equal(submitted.storageExistingAreaM2, 1, "Unfavorable fit does not block moving submission");
      assert.equal(submitted.storageRentalIntent, "no_reservation");
      assert.equal(await page.getByTestId("button-storage-reserve").count(), 0);
      // Move-out requires no destination assessment or new rental.
      assisted = true; moveType = "out_of_storage";
      draft = { ...draft, fromAddress: branch.address, toAddress: "Fixture destination address", storageMoveType: moveType,
        storageContractStatus: "existing", storageExistingAreaM2: null, storageExistingHeightM: null };
      await page.goto(`http://127.0.0.1:${address.port}/__assisted-storage`);
      await next.click(); await next.click();
      await page.getByTestId("storage-move-out").waitFor();
      assert.equal(await page.getByTestId("existing-storage-assessment").count(), 0);
      assert.equal(await page.getByTestId("storage-availability-options").count(), 0);
      await next.click();
      assert.equal(writes.at(-1).storageExistingAreaM2, null);
      // Public move-out: optional by default, scraped suggestions only on opt-in,
      // manual overrides and area-only saves, readonly review and explicit skip.
      assisted = false; volume = 12;
      await page.goto(`http://127.0.0.1:${address.port}/__assisted-storage`);
      await next.click(); await next.click();
      await page.getByTestId("optional-moveout-size").waitFor();
      assert.equal(await page.getByTestId("moveout-size-area").count(), 0);
      await page.getByTestId("moveout-size-opt-in").click();
      await page.getByTestId("moveout-size-option-1").click();
      assert.equal(recommendations.at(-1).includeExistingUnitSizes, undefined, "Reported sizes use the independent branch path");
      const optionalArea = page.getByTestId("moveout-size-area");
      const optionalHeight = page.getByTestId("moveout-size-height");
      assert.equal(await optionalArea.inputValue(), "10");
      assert.equal(await optionalHeight.inputValue(), "3");
      assert.match(await page.getByTestId("moveout-size-comparison").innerText(), /12/);
      if (process.env.MOVEOUT_SCREENSHOT_PREFIX) {
        await page.getByTestId("storage-move-out").screenshot({
          path: `${process.env.MOVEOUT_SCREENSHOT_PREFIX}-${language}.png`,
        });
      }
      await optionalArea.fill("0");
      await next.click();
      await optionalArea.waitFor();
      await optionalArea.fill("7.123");
      await optionalHeight.fill("");
      available = false;
      await page.getByRole("button", { name: language === "es" ? "Reintentar consulta" : "Retry size check" }).click();
      await page.getByRole("alert").filter({ hasText: language === "es" ? /tamaños/ : /sizes/ }).waitFor();
      assert.equal(await optionalArea.inputValue(), "7.123");
      await next.click();
      assert.equal(writes.at(-1).storageExistingAreaM2, 7.123);
      assert.equal(writes.at(-1).storageExistingHeightM, null);
      await page.getByTestId("moveout-size-comparison").waitFor();
      submitted = null;
      await page.getByTestId("button-submit-quote").click();
      await page.waitForFunction(() => !document.querySelector('[data-testid="button-submit-quote"][disabled]'));
      await page.waitForTimeout(100);
      assert.equal(submitted.storageExistingAreaM2, 7.123, "Public move-out submits area without requiring height");
      assert.equal(submitted.storageExistingHeightM, null);
      assert.equal(submitted.storageRentalIntent, "no_reservation");
      await back.click();
      await page.getByTestId("optional-moveout-size").getByRole("button", {
        name: language === "es" ? /Omitir este dato/ : /Skip this information/i,
      }).click();
      await next.click();
      assert.equal(writes.at(-1).storageExistingAreaM2, null);
      assert.equal(writes.at(-1).storageExistingHeightM, null);
      // Recording unavailable: an existing move-in cannot report a false saved
      // success. Entered values remain available for correction/retry.
      assisted = true; moveType = "into_storage"; measurementsReady = false; submitted = null;
      draft = { ...draft, fromAddress: "Fixture origin address", toAddress: branch.address,
        storageMoveType: moveType, storageContractStatus: null, storageExistingAreaM2: null, storageExistingHeightM: null };
      await services();
      await page.locator('label[for="storage-contract-existing"]').click();
      await area.fill("10"); await height.fill("3");
      await next.click();
      await page.getByTestId("alert-quote-save-error").waitFor();
      assert.equal(await area.inputValue(), "10");
      assert.equal(await page.getByTestId("button-submit-quote").count(), 0);
      assert.equal(submitted, null);
      // A resumed optional move-out must offer an explicit skip even if the
      // first autosave occurs before Services. Never silently drop its values.
      assisted = false; moveType = "out_of_storage";
      draft = { ...draft, fromAddress: branch.address, toAddress: "Fixture destination address", storageMoveType: moveType,
        storageContractStatus: "existing", storageExistingAreaM2: 7.123, storageExistingHeightM: 3.1 };
      await page.goto(`http://127.0.0.1:${address.port}/__assisted-storage`);
      await next.click();
      await page.getByRole("button", { name: language === "es" ? "Continuar sin medidas de origen" : "Continue without origin measurements" }).click();
      await next.click(); await next.click();
      await page.getByTestId("storage-move-out").waitFor();
      assert.equal(await page.getByTestId("moveout-size-area").count(), 0);
      await next.click();
      await page.getByTestId("button-submit-quote").click();
      await page.waitForFunction(() => !document.querySelector('[data-testid="button-submit-quote"][disabled]'));
      await page.waitForTimeout(100);
      assert.equal(submitted.storageExistingAreaM2, null);
      assert.equal(submitted.storageExistingHeightM, null);
      assert.equal(submitted.storageRentalIntent, "no_reservation");
      assert.deepEqual(errors, []);
      assert.deepEqual(unexpected, []);
      await page.close();
    }
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

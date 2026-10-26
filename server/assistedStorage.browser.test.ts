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
  try {
    for (const language of ["es", "en"]) {
      const page = await browser.newPage({ viewport: language === "es" ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
      page.setDefaultTimeout(20000);
      let assisted = true;
      let moveType = "into_storage";
      let volume: number | null = 12;
      let available = true;
      let recommendationState = "success";
      let coverageMode = "disabled";
      const recommendations: any[] = [];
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
          recommendations.push(request.postDataJSON());
          if (recommendationState === "http") return route.fulfill({ status: 503,
            json: { code: "ELIGIBILITY_UNAVAILABLE", message: "Failed query SELECT private@example.test" } });
          if (recommendationState === "null") return route.fulfill({ json: { recommendation: null } });
          return route.fulfill({ json: {
          existingMeasurementsAvailable: true,
          existingUnitSizes: moveType === "out_of_storage" && request.postDataJSON().includeExistingUnitSizes
            ? { status: available ? "available" : "unavailable", options: available ? options : [] } : null,
          recommendation: {
          moveType, branch: recommendationState === "wrong" ? { ...branch, id: "another-nearby-branch" } : branch,
          distanceKm: 5, suggestedTier: { m2: 10, labelEn: "Suggested", labelEs: "Sugerida" },
          availability: { status: available ? "available" : "unavailable", options: available ? options : [] },
        } } }); }
        if (pathname === "/api/quotes/calculate-estimate") return route.fulfill({ json: {
          distanceSource: "google_maps", distanceKm: 5, durationMinutes: 15,
          trafficDepartureTime: "2035-11-20T08:00:00-06:00", trafficTimeZone: "America/Mexico_City",
          estimatedCost: { low: 1000, high: 1500, currency: "MXN" },
          truckRecommendation: { totalVolumeM3: volume, totalWeightKg: 20, recommendedTruck: "Fixture", truckCount: 1, includedMovers: 2, estimatedHours: 1 },
        } });
        if (pathname.startsWith("/api/admin/assisted-quotes/drafts/") || pathname === "/api/quotes/partial") {
          writes.push(request.postDataJSON());
          return route.fulfill({ json: { id: "fixture-draft" } });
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
      await page.getByTestId("existing-storage-size-0").click();
      assert.equal(await area.inputValue(), "5.946");
      assert.equal(await height.inputValue(), "2.4");
      const resultPanel = page.getByTestId("existing-storage-result");
      const recommendationPanel = page.getByTestId("existing-storage-recommendation");
      await resultPanel.getByRole("heading", { name: language === "es" ? "Resultado" : "Result", exact: true }).waitFor();
      await recommendationPanel.getByRole("heading", { name: language === "es" ? "Recomendación para la conversación" : "Conversation guidance", exact: true }).waitFor();
      assert.match(await resultPanel.innerText(), /12 m³/);
      assert.match(await resultPanel.innerText(), /14\.27 m³/);
      assert.match(await recommendationPanel.innerText(), language === "es" ? /no garantiza/ : /does not guarantee/);
      await area.fill("1");
      await page.getByTestId("existing-storage-fit").getByText(language === "es" ? /posiblemente insuficiente/ : /may be insufficient/).waitFor();
      assert.match(await recommendationPanel.innerText(), language === "es" ? /Puedes continuar con la cotización/ : /You can continue with the moving quote/);
      assert.match(await recommendationPanel.innerText(), language === "es" ? /sin reservar otra bodega por defecto/ : /without defaulting to a new unit reservation/);
      const resultBox = await resultPanel.boundingBox(), recommendationBox = await recommendationPanel.boundingBox();
      assert.ok(resultBox && recommendationBox);
      if (language === "es") assert.ok(recommendationBox.y > resultBox.y, "Result and guidance stack on mobile");
      else assert.ok(recommendationBox.x > resultBox.x, "Result and guidance sit side by side on desktop");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
      await resultPanel.locator("..").screenshot({ path: `/tmp/existing-storage-panels-${language}.png` });
      await area.fill("7.123");
      await height.fill("3.1");
      await page.waitForFunction(() => document.querySelector("#existing-storage-area")?.getAttribute("aria-invalid") === "false");
      await new Promise(resolve => setTimeout(resolve, 750));
      assert.equal(writes.at(-1).storageExistingAreaM2, 7.123);
      await next.click();
      assert.match(await page.getByTestId("storage-review-snapshot").innerText(), /7.12 m²/);
      await back.click();
      assert.equal(await area.inputValue(), "7.123");
      // Re-enter via inventory: the provider recommendation must not replace the answer.
      await back.click();
      volume = 100;
      await next.click();
      await area.waitFor();
      assert.equal(await area.inputValue(), "7.123");
      await page.getByTestId("existing-storage-fit").getByText(language === "es" ? /posiblemente insuficiente/ : /may be insufficient/).waitFor();
      await next.click();
      await page.getByTestId("button-submit-quote").click();
      await page.waitForFunction(() => !document.querySelector('[data-testid="button-submit-quote"][disabled]'));
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(submitted.storageExistingAreaM2, 7.123);
      assert.equal(submitted.storageExistingHeightM, 3.1);
      assert.equal(submitted.storageRentalIntent, "no_reservation");
      assert.equal(submitted.storageSelectedUnitSnapshot, null);
      draft = { ...draft, ...writes.at(-1), storageMoveType: moveType, storageBranchSnapshot: branch };
      await services();
      await area.waitFor();
      assert.equal(await area.inputValue(), "7.123");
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
      await page.getByTestId("existing-storage-fit").getByText(language === "es" ? /no disponible/ : /unavailable/).waitFor();
      assert.match(await resultPanel.innerText(), language === "es" ? /No disponible/ : /Unavailable/);
      assert.match(await recommendationPanel.innerText(), language === "es" ? /medidas faltantes/ : /missing area or height measurements/);
      available = false;
      await page.getByRole("button", { name: language === "es" ? "Actualizar tamaños de la sucursal" : "Refresh branch sizes" }).click();
      await page.getByText(language === "es" ? /No hay tamaños verificables/ : /No verifiable sizes/).waitFor();
      assert.equal(await area.inputValue(), "10");
      await page.locator('label[for="storage-contract-needs-unit"]').click();
      await page.getByTestId("storage-availability-options").waitFor();
      await next.click();
      assert.equal(writes.at(-1).storageRentalIntent, "no_reservation");
      // Public default and precision are unchanged.
      assisted = false; available = true; draft = { ...draft, storageContractStatus: null };
      await services();
      await page.getByTestId("storage-option-fixture-unit").click();
      await next.click();
      assert.equal(writes.at(-1).storageSelectedUnitSnapshot.usableSizeM2, 5.946);
      assert.equal("storageExistingAreaM2" in writes.at(-1), false);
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
      assert.equal(recommendations.at(-1).includeExistingUnitSizes, true);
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
      await back.click();
      await page.getByTestId("optional-moveout-size").getByRole("button", {
        name: language === "es" ? /sin este dato/ : /without/i,
      }).click();
      await next.click();
      assert.equal(writes.at(-1).storageExistingAreaM2, null);
      assert.equal(writes.at(-1).storageExistingHeightM, null);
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

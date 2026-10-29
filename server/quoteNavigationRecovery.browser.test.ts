import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { fallbackAncillaryServices } from "@shared/ancillaryServices";

test("quote navigation: audience orders, rejected measurements, network recovery, single activation and obsolete responses", { timeout: 360_000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), "quote-navigation-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get("/", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/assistedStorageBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({
    executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"],
  });
  const branch = { id: "fixture-branch", name: "Synthetic branch", address: "Synthetic storage", lat: 19, lng: -99 };
  try {
    for (const language of ["es", "en"]) for (const audience of ["guest", "customer", "assisted", "legacy"]) {
      await t.test(`${audience} ${language}`, async () => {
      console.log(`Navigation fixture: ${audience} ${language}`);
      const assisted = audience === "assisted", contact = audience === "guest" || audience === "legacy";
      const storageJourney = audience !== "legacy";
      const page = await browser.newPage({ viewport: language === "es" ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
      page.setDefaultTimeout(15_000);
      const writes: any[] = [], estimates: any[] = [], unexpected: string[] = [], errors: string[] = [];
      let saveMode = "ok", estimateMode = "ok", holdCoverage = false;
      let release: (() => void) | undefined, releaseCoverage: (() => void) | undefined;
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url()), p = url.pathname;
        if (url.origin !== origin) { unexpected.push(url.origin); return route.abort(); }
        if (p === "/__fixture/storage") return route.fulfill({ json: {
          language, assisted, skipAccountStep: !contact, submitBeforeAccess: audience === "guest",
          draft: {
            fromAddress: "Synthetic origin", toAddress: storageJourney ? branch.address : "Synthetic destination",
            moveAvailabilityStart: "2035-11-20", moveAvailabilityEnd: "2035-11-21",
            preferredMoveDates: ["2035-11-20"], blockedMoveDates: [], homeSize: "medium",
            contactName: contact ? "" : "Synthetic customer", contactEmail: contact ? "" : "synthetic@example.test",
            contactPhone: "5550000011",
            ...(storageJourney ? { storageBranchId: branch.id, storageBranchSnapshot: branch, storageMoveType: "into_storage",
              storageContractStatus: "existing", storageExistingAreaM2: 10, storageExistingHeightM: 3 } : {}),
            inventoryItems: [{ id: "fixture-chair", itemName: "Chair", room: "living", category: "chairs", quantity: 2 }],
          },
        } });
        if (!p.startsWith("/api/") && !p.startsWith("/__fixture/")) return route.continue();
        if (p === "/api/ustorage/service-policy") return route.fulfill({ json: {
          generalMovesEnabled: true, branchMovesEnabled: true, intoStorageEnabled: true, outOfStorageEnabled: true,
        } });
        if (p === "/api/coverage/check") {
          if (holdCoverage) await new Promise<void>(resolve => { releaseCoverage = resolve; });
          return route.fulfill({ json: { ok: true, enabled: false, revision: 0 } });
        }
        if (p === "/api/addons") return route.fulfill({ json: { addOns: fallbackAncillaryServices(), ready: false } });
        if (p === "/api/quotes/storage-recommendation") return route.fulfill({ json: {
          recommendation: storageJourney ? { moveType: "into_storage", branch, distanceKm: 5,
            availability: { status: "available", options: [] } } : null,
        } });
        if (p === "/api/ustorage/reported-sizes") return route.fulfill({ json: {
          branchId: branch.id, status: "empty", coverage: "partial", options: [],
        } });
        if (p === "/api/quotes/calculate-estimate") {
          estimates.push(request.postDataJSON());
          const mode = estimateMode;
          if (mode === "network") return route.abort();
          if (mode === "http") return route.fulfill({ status: 503, json: {} });
          if (mode === "hold") await new Promise<void>(resolve => { release = resolve; });
          return route.fulfill({ json: {
            distanceSource: "google_maps", distanceKm: 5, durationMinutes: 15,
            trafficDepartureTime: "2035-11-20T08:00:00-06:00", trafficTimeZone: "America/Mexico_City",
            estimatedCost: { low: 1000, high: 1500, currency: "MXN" },
            truckRecommendation: { totalVolumeM3: 12, totalWeightKg: 20, recommendedTruck: "Synthetic", truckCount: 1, includedMovers: 2, estimatedHours: 1 },
          } }).catch(() => {});
        }
        if (p === "/api/quotes/partial" || p.startsWith("/api/admin/assisted-quotes/drafts")) {
          writes.push(request.postDataJSON());
          const mode = saveMode;
          if (mode === "network") return route.abort();
          if (mode === "hold") await new Promise<void>(resolve => { release = resolve; });
          if (mode === "malformed") return route.fulfill({ json: {} });
          return route.fulfill(mode === "measurements" || mode === "unavailable"
            ? { status: 503, json: { code: mode === "measurements" ? "STORAGE_MEASUREMENTS_UNAVAILABLE" : "QUOTE_SAVING_UNAVAILABLE" } }
            : { json: { quote: { id: "fixture-draft", storageExistingMeasurementsAvailable: true } } }).catch(() => {});
        }
        if (p === "/api/clara/config") return route.fulfill({ json: { enabled: false } });
        if (p === "/api/inventory-categories") return route.fulfill({ json: [
          { key: "chairs", labelEs: "Sillas", labelEn: "Chairs", roomKeys: ["living"], sortOrder: 1, isActive: true },
        ] });
        if (p === "/api/inventory-rooms") return route.fulfill({ json: [
          { key: "living", labelEs: "Sala", labelEn: "Living room", icon: "sofa", sortOrder: 1, isActive: true },
        ] });
        if (request.method() === "GET" && ["/api/scheduling/cities", "/api/inventory-categories", "/api/inventory-rooms",
          "/api/inventory-catalog", "/api/preset-inventories"].includes(p)) return route.fulfill({ json: [] });
        unexpected.push(`${request.method()} ${p}`);
        return route.abort();
      });
      const next = page.getByTestId("button-next"), back = page.getByTestId("button-back");
      const inventory = page.getByTestId("inventory-item-fixture-chair");
      const saveError = page.getByTestId("alert-quote-save-error");
      const settled = (timeout = 15_000) => page.waitForFunction(
        () => !document.querySelector('[data-testid="button-next"][disabled]'), undefined, { timeout });
      await page.goto(origin);
      await page.getByTestId("input-quote-from-address").waitFor();
      if (audience === "guest") {
        holdCoverage = true;
        await next.click();
        await page.waitForTimeout(100);
        assert.equal(await page.getByTestId("input-quote-from-address").isDisabled(), true, "Coverage intentionally locks address editing");
        assert.equal(await next.isDisabled(), true);
        assert.equal(await page.getByTestId("step-indicator-details").getAttribute("aria-disabled"), "true");
        releaseCoverage!(); await settled();
        await page.getByTestId("input-contact-name").waitFor();
        assert.equal(writes.length, 0, "Guest coverage alone does not create a draft");
        holdCoverage = false;
      }
      if (contact) {
        if (audience !== "guest") await next.click();
        const name = page.getByTestId("input-contact-name"), email = page.getByTestId("input-contact-email");
        await name.waitFor();
        await next.click(); // Required input blocks with rendered form errors.
        await settled();
        assert.equal(writes.length, 0);
        assert.equal(await name.count(), 1);
        await name.fill("Synthetic customer"); await email.fill("synthetic@example.test");
        saveMode = "unavailable";
        await next.click(); await saveError.waitFor(); await settled();
        assert.equal(writes.length, 1);
        assert.equal(await name.inputValue(), "Synthetic customer");
        await back.click();
        assert.equal(await page.getByTestId("input-quote-from-address").inputValue(), "Synthetic origin");
        await next.click(); await name.waitFor();
        assert.equal(await email.inputValue(), "synthetic@example.test");
        saveMode = "hold";
        await next.click();
        await page.waitForFunction(() => !!document.querySelector('[data-testid="button-back"][disabled]'));
        await page.waitForTimeout(100);
        assert.equal(writes.length, 2);
        // Keyboard activation and repeated programmatic clicks cannot queue Next.
        await next.evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
        await name.fill("Newer customer");
        release!(); await settled();
        assert.equal(await name.inputValue(), "Newer customer", "Late acknowledgement cannot advance edited contact");
        assert.equal(writes.length, 2);
        saveMode = "ok";
        await next.focus(); await page.keyboard.press("Enter");
        await inventory.waitFor();
        assert.equal(writes.length, 3);
        assert.equal(writes[2].id, "fixture-draft", "Late success still retains draft identity");
        assert.equal(writes[2].quoteSessionId, writes[0].quoteSessionId);
        assert.equal(writes[2].contactName, "Newer customer");
      } else {
        await next.dblclick(); await inventory.waitFor(); await settled();
        assert.equal(estimates.length, 0, "A fast double click cannot skip the rendered inventory step");
        assert.equal(writes.length, 1);
      }
      // Reproduce the screenshot at inventory with retained required measurements.
      if (storageJourney) {
        saveMode = "measurements";
        await next.click(); await saveError.waitFor(); await settled();
        assert.match(await saveError.innerText(), language === "es" ? /no se guardaron/ : /were not saved/);
        assert.equal(await inventory.count(), 1);
        assert.equal(writes.at(-1).storageExistingAreaM2, 10);
        assert.equal(writes.at(-1).storageExistingHeightM, 3);
        assert.equal(await page.getByRole("button", { name: /Continue without origin|Continuar sin medidas/ }).count(), 0);
        await back.click();
        if (contact) await back.click();
        assert.equal(await page.getByTestId("input-quote-to-address").inputValue(), branch.address);
        saveMode = "ok";
        await next.click();
        if (contact) await next.click();
        await inventory.waitFor();
      }
      // Both HTTP failure and offline estimation retain inventory and unlock Back.
      for (const mode of ["http", "network"]) {
        estimateMode = mode;
        await next.click(); await page.getByTestId("driving-route-error").waitFor(); await settled();
        assert.equal(await inventory.count(), 1);
        assert.equal(await back.isEnabled(), true);
      }
      // Change inventory while its estimate is pending; obsolete evidence is rejected.
      estimateMode = "hold";
      await next.click(); await page.waitForTimeout(100);
      assert.equal(await back.isDisabled(), true);
      const beforeEstimate = estimates.length;
      await next.evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
      await page.getByTestId("btn-increase-fixture-chair").click();
      release!(); await settled();
      assert.equal(await inventory.count(), 1);
      assert.equal(estimates.length, beforeEstimate);
      // Deadline must recover even if no response headers ever arrive.
      if (audience === "customer") {
        await next.click(); await page.waitForTimeout(100);
        await settled(25_000); await page.getByTestId("driving-route-error").waitFor();
        release!();
        await page.waitForTimeout(100);
        assert.equal(await inventory.count(), 1, "A response after timeout cannot advance");
      }
      estimateMode = "ok";
      await next.click();
      await page.getByTestId("textarea-client-notes").waitFor().catch(async error => {
        console.error("Services destination failure", { language, audience, body: await page.locator("body").innerText(), estimates, writes: writes.slice(-3), errors, unexpected });
        throw error;
      });
      if (storageJourney) {
        const area = page.locator("#existing-storage-area");
        await area.waitFor();
        assert.equal(await area.inputValue(), "10");
        assert.equal(await page.locator("#existing-storage-height").inputValue(), "3");
        // Rejected autosave + Retry overlap cannot acknowledge an older edit.
        saveMode = "measurements";
        await area.fill("11");
        await saveError.waitFor();
        saveMode = "hold";
        const retry = saveError.getByRole("button", { name: language === "es" ? "Reintentar" : "Try again", exact: true });
        await retry.click(); await page.waitForTimeout(100);
        assert.equal(await back.isDisabled(), true);
        await area.fill("12");
        await page.waitForTimeout(600);
        saveMode = "ok"; release!();
        await settled(); await saveError.waitFor({ state: "detached" });
        await page.waitForTimeout(100);
        assert.equal(writes.at(-1).storageExistingAreaM2, 12);
        assert.equal(await area.inputValue(), "12");
      }
      await page.getByTestId("textarea-client-notes").fill("Retained notes");
      // Exercise the other layout in each language, without remounting inputs.
      await page.setViewportSize(language === "es" ? { width: 1280, height: 900 } : { width: 390, height: 844 });
      assert.equal(await page.getByTestId("textarea-client-notes").inputValue(), "Retained notes");
      if (audience === "customer") {
        saveMode = "hold";
        await next.click(); await page.waitForTimeout(100);
        await settled(25_000); await saveError.waitFor();
        assert.match(await saveError.innerText(), language === "es" ? /No pudimos confirmar el guardado/ : /couldn't confirm the save/);
        assert.equal(await back.isEnabled(), true);
        release!();
        saveMode = "malformed";
        await next.click(); await settled();
        assert.equal(await page.getByTestId("textarea-client-notes").inputValue(), "Retained notes");
        assert.equal(await saveError.count(), 1, "A 200 without a saved identity is not success");
      }
      saveMode = "network";
      await next.click(); await saveError.waitFor(); await settled();
      assert.equal(await page.getByTestId("textarea-client-notes").inputValue(), "Retained notes");
      saveMode = "ok";
      await next.click();
      await page.getByTestId("driving-route-summary").waitFor();
      assert.match(await page.locator("body").innerText(), /Retained notes/);
      assert.equal(await page.getByTestId("button-submit-quote").count(), audience === "legacy" ? 0 : 1);
      if (audience === "legacy") {
        await next.click();
        await page.getByRole("heading", { name: language === "es" ? "Continúa al registro seguro" : "Continue to secure sign-up", exact: true }).waitFor();
        assert.match(await page.locator("body").innerText(), /synthetic@example\.test/);
        assert.equal(await page.getByTestId("button-submit-quote").count(), 1);
        await back.click(); await page.getByTestId("driving-route-summary").waitFor();
      }
      await back.click(); await page.getByTestId("textarea-client-notes").waitFor();
      assert.equal(await page.getByTestId("textarea-client-notes").inputValue(), "Retained notes");
      await back.click(); await inventory.waitFor();
      assert.equal(estimates.at(-1).items[0].quantity, 3);
      await page.getByTestId("step-indicator-details").click();
      assert.equal(await page.getByTestId("input-quote-from-address").inputValue(), "Synthetic origin");
      assert.equal(writes.every(write => write.quoteSessionId === writes[0].quoteSessionId), true);
      assert.deepEqual(unexpected, []);
      assert.deepEqual(errors, []);
      await page.close();
      });
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

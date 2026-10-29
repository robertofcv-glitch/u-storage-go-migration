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

test("actual public/embedded and assisted wizard selections survive save and restored drafts in both modes and languages", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "ancillary-capture-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "cache"),
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__ancillary-capture", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/assistedStorageBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const language of ["en", "es"]) for (const assisted of [false, true]) for (const ready of [false, true]) {
      const page = await browser.newPage({ viewport: language === "es" ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
      const errors: string[] = [], unexpected: string[] = [], writes: any[] = [];
      page.on("pageerror", error => errors.push(error.message));
      const branch = { id: "fixture-branch", name: "Fixture branch", address: "Fixture storage address", lat: 19, lng: -99 };
      let draft: any = { fromAddress: branch.address, toAddress: "Fixture destination address", fromBranchId: branch.id,
        moveAvailabilityStart: "2035-11-20", moveAvailabilityEnd: "2035-11-20",
        preferredMoveDates: ["2035-11-20"], blockedMoveDates: [], homeSize: "medium",
        contactName: "Fixture customer", contactPhone: "5550000000", needsInsurance: true,
        storageBranchId: branch.id, storageMoveType: "out_of_storage", storageBranchSnapshot: branch,
        inventoryItems: [{ id: "chair", itemName: "Chair", room: "living", category: "chairs", quantity: 2 }],
        finalReview: { ancillarySelections: [fallbackAncillaryServices()[0]] } };
      await page.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url()), p = url.pathname;
        if (url.hostname !== "127.0.0.1") { unexpected.push("external request"); return route.abort(); }
        if (p === "/__fixture/storage") return route.fulfill({ json: { language, assisted, draft } });
        if (!p.startsWith("/api/")) return route.continue();
        if (p === "/api/coverage/check") return route.fulfill({json:{ok:true,enabled:false,revision:0}});
         if (p === "/api/addons") {
            const base = fallbackAncillaryServices().map(item => ({ ...item, pricingMode: "fixed" as const, fixedAmount: "100.00" }));
           const catalogService = { ...base[0], id: "catalog-service", identity: "catalog-service", legacyFlag: null, legacyAliases: undefined,
             name: "Packing materials", nameEs: "Materiales de empaque", pricingMode: "catalog" as const, fixedAmount: null,
             items: [
               { id: "soft-wrap", name: "Soft wrap", nameEs: "Envoltura suave", unitPrice: "15.25", active: true },
               { id: "large-carton", name: "Large carton", nameEs: "Caja grande", unitPrice: "20.50", active: true },
             ] };
           return route.fulfill({ json: { addOns: [...base, catalogService], ready } });
         }
        if (p === "/api/ustorage/service-policy") return route.fulfill({ json: { branchMovesEnabled: true, generalMovesEnabled: false, intoStorageEnabled: true, outOfStorageEnabled: true } });
        if (p === "/api/ustorage/branches") return route.fulfill({ json: { branches: [branch] } });
        if (p === "/api/quotes/storage-recommendation") return route.fulfill({ json: {
          recommendation: { moveType: "out_of_storage", branch, distanceKm: 5, availability: null },
        } });
        if (p === "/api/quotes/calculate-estimate") return route.fulfill({ json: {
          distanceSource: "google_maps", distanceKm: 5, durationMinutes: 15,
          trafficDepartureTime: "2035-11-20T08:00:00-06:00", trafficTimeZone: "America/Mexico_City",
          estimatedCost: { low: 1000, high: 1500, currency: "MXN" },
          truckRecommendation: { totalVolumeM3: 12, totalWeightKg: 20, recommendedTruck: "Fixture", truckCount: 1, includedMovers: 2, estimatedHours: 1 },
        } });
        if (p.startsWith("/api/admin/assisted-quotes/drafts/") || p === "/api/quotes/partial") {
          const body = request.postDataJSON(); writes.push(body); draft = { ...draft, ...body };
          return route.fulfill({ json: { id: "fixture-draft" } });
        }
        if (request.method() === "GET") return route.fulfill({ json: [] });
        unexpected.push(`${request.method()} ${p}`); return route.abort();
      });
      const services = async () => {
        await page.goto(`http://127.0.0.1:${address.port}/__ancillary-capture`);
        await page.getByTestId("button-next").click();
        await page.getByTestId("input-chat-message").waitFor();
        await page.getByTestId("button-next").click();
      };
      await services();
       if (!ready) {
         await page.getByTestId("ancillary-services-empty").waitFor();
         assert.equal(await page.getByRole("checkbox").count(), 0);
         await page.getByRole("button", { name: /Remove service and quantities|Quitar servicio y cantidades/ }).click();
         await page.getByTestId("button-next").click();
         await page.getByTestId("button-submit-quote").waitFor();
         assert.deepEqual(writes.at(-1).addOnIds, []);
         await page.close();
         continue;
       }
       const insurance = page.getByRole("checkbox", { name: new RegExp(language === "es" ? "Seguro adicional" : "Additional insurance") });
      const boxes = page.getByRole("checkbox", { name: new RegExp(language === "es" ? "Cajas" : "Boxes") });
       const catalogSelection = page.getByRole("checkbox", { name: new RegExp(language === "es" ? "Materiales de empaque" : "Packing materials") });
      await insurance.waitFor();
      assert.equal(await insurance.count(), 1);
      assert.equal(await insurance.isChecked(), true);
       await insurance.uncheck(); await boxes.check(); await catalogSelection.check();
       const softWrapQuantity = page.getByRole("spinbutton", { name: /Soft wrap/ });
       const largeCartonQuantity = page.getByRole("spinbutton", { name: /Large carton/ });
       await softWrapQuantity.fill("2");
       await largeCartonQuantity.fill("3");
      await page.getByTestId("button-next").click();
      await page.getByTestId("button-submit-quote").waitFor();
       assert.deepEqual(writes.at(-1).addOnIds, ["ancillary-boxes", "catalog-service"]);
       assert.deepEqual(writes.at(-1).addOnQuantities, { "catalog-service": { "soft-wrap": 2, "large-carton": 3 } });
      assert.equal(writes.at(-1).needsInsurance, false);
      assert.equal(writes.at(-1).needsBox, true);
      // The initial snapshot deliberately remains stale. Explicit saved IDs win.
      await services();
      await insurance.waitFor();
      assert.equal(await insurance.isChecked(), false);
      assert.equal(await boxes.isChecked(), true);
       assert.equal(await catalogSelection.isChecked(), true);
       assert.equal(await softWrapQuantity.inputValue(), "2");
       assert.equal(await largeCartonQuantity.inputValue(), "3");
       await catalogSelection.uncheck();
      await boxes.uncheck();
      await page.getByTestId("button-next").click();
      await page.getByTestId("button-submit-quote").waitFor();
      assert.deepEqual(writes.at(-1).addOnIds, []);
       assert.deepEqual(writes.at(-1).addOnQuantities, {});
      await services();
      assert.equal(await boxes.isChecked(), false);
      assert.equal(await insurance.isChecked(), false);
       assert.equal(await catalogSelection.isChecked(), false);
       await catalogSelection.check();
       assert.equal(await softWrapQuantity.inputValue(), "0", "deselected catalog quantities do not reappear when reselected");
       await catalogSelection.uncheck();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.deepEqual(unexpected, []);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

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

test("Clara to Services: public/assisted bilingual acceptance, declines, removals, unavailable catalog and restoration", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "clara-ancillary-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__clara-ancillary", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/assistedStorageBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const service = { ...fallbackAncillaryServices()[1], name: "Materials", nameEs: "Materiales", pricingMode: "catalog",
    items: [{ id: "small", name: "Small", nameEs: "Chica", unitPrice: "10.00", active: true }] };
  try {
    for (const language of ["es", "en"]) for (const assisted of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
      const errors: string[] = [], unexpected: string[] = [], requests: any[] = [], writes: any[] = [];
      page.on("pageerror", e => errors.push(e.message));
      const branch = { id: "fixture-branch", name: "Fixture branch", address: "Fixture storage address", lat: 19, lng: -99 };
      let available = true, offline = false;
      let draft: any = { fromAddress: branch.address, toAddress: "Fixture destination address", fromBranchId: branch.id,
        moveAvailabilityStart: "2035-11-20", moveAvailabilityEnd: "2035-11-20", preferredMoveDates: ["2035-11-20"],
        blockedMoveDates: [], homeSize: "medium", contactName: "Fixture customer", contactPhone: "5550000000",
        storageBranchId: branch.id, storageMoveType: "out_of_storage", storageBranchSnapshot: branch,
        inventoryItems: [{ id: "chair", itemName: "Chair", room: "living", category: "chairs", quantity: 2 }], addOnIds: [], addOnQuantities: {} };
      await page.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url()), p = url.pathname;
        if (url.hostname !== "127.0.0.1") { unexpected.push("external"); return route.abort(); }
        if (p === "/__fixture/storage") return route.fulfill({ json: { language, assisted, draft } });
        if (p === "/__fixture/submitted") { writes.push(request.postDataJSON()); return route.fulfill({ json: { ok: true } }); }
        if (!p.startsWith("/api/")) return route.continue();
        if (p === "/api/clara/config") return route.fulfill({ json: { availability: "ready", greeting: "Hello", greetingEs: "Hola" } });
        if (p === "/api/clara/chat") {
          const body = request.postDataJSON(); requests.push(body);
          const remove = /Remove|Quita/.test(body.message);
          const accepted = /add|agrega/.test(body.message);
          const ancillaryChanges = remove ? [{ serviceId: service.id, action: "remove", consent: body.message }]
            : accepted && available && !offline ? [{ serviceId: service.id, action: "select", consent: body.message,
              ...(body.message.includes("2") ? { itemQuantities: { small: 2 } } : {}) }] : [];
          return route.fulfill({ json: { response: `Reply ${requests.length}`, newItems: [], ancillaryChanges,
            ancillaryCatalog: { status: offline ? "unavailable" : "ready", services: available && !offline ? [service] : [] } } });
        }
        if (p === "/api/addons") return route.fulfill(offline ? { status: 503, json: { message: "offline" } }
          : { json: { ready: true, addOns: available ? [service] : [] } });
        if (p === "/api/coverage/check") return route.fulfill({ json: { ok: true, enabled: false, revision: 0 } });
        if (p === "/api/ustorage/service-policy") return route.fulfill({ json: { branchMovesEnabled: true, generalMovesEnabled: false, intoStorageEnabled: true, outOfStorageEnabled: true } });
        if (p === "/api/ustorage/branches") return route.fulfill({ json: { branches: [branch] } });
        if (p === "/api/quotes/storage-recommendation") return route.fulfill({ json: { recommendation: { moveType: "out_of_storage", branch, distanceKm: 5, availability: null } } });
        if (p === "/api/quotes/calculate-estimate") return route.fulfill({ json: {
          distanceSource: "google_maps", distanceKm: 5, durationMinutes: 15, trafficDepartureTime: "2035-11-20T08:00:00-06:00",
          trafficTimeZone: "America/Mexico_City", estimatedCost: { low: 1000, high: 1500, currency: "MXN" },
          truckRecommendation: { totalVolumeM3: 12, totalWeightKg: 20, recommendedTruck: "Fixture", truckCount: 1, includedMovers: 2, estimatedHours: 1 },
        } });
        if (p.startsWith("/api/admin/assisted-quotes/drafts/") || p === "/api/quotes/partial") {
          const body = request.postDataJSON(); writes.push(body); draft = { ...draft, ...body };
          return route.fulfill({ json: { id: "fixture-draft" } });
        }
        if (request.method() === "GET") return route.fulfill({ json: [] });
        unexpected.push(p); return route.abort();
      });
      const input = page.getByTestId("input-chat-message");
      const send = async (message: string) => {
        const replyNumber = requests.length + 1;
        await input.fill(message); await input.press("Enter");
        await page.getByText(`Reply ${replyNumber}`, { exact: true }).waitFor();
      };
      const checkbox = page.getByRole("checkbox", { name: language === "es" ? "Materiales" : "Materials", exact: true });
      const inventory = async () => {
        await page.goto(`http://127.0.0.1:${address.port}/__clara-ancillary`);
        await page.getByTestId("button-next").click(); await input.waitFor();
      };
      await inventory();
      await send(language === "es" ? "No quiero materiales" : "I do not want materials");
      await send(language === "es" ? "¿Cuánto cuestan los materiales?" : "How much are materials?");
      assert.deepEqual(requests.at(-1).ancillarySelection.ids, []);
      await send(language === "es" ? "Sí agrega materiales" : "Yes add materials");
      await page.getByTestId("button-next").click(); await checkbox.waitFor();
      assert.equal(await checkbox.isChecked(), true);
      await page.getByText(language === "es" ? "Falta elegir artículos y cantidades para completar este servicio."
        : "Choose items and quantities to complete this service.", { exact: true }).waitFor();
      await page.getByTestId("button-back").click();
      await send(language === "es" ? "Sí agrega 2 chicas" : "Yes add 2 small");
      assert.deepEqual(requests.at(-1).ancillarySelection.ids, [service.id]);
      await page.getByTestId("button-next").click(); await checkbox.waitFor();
      assert.equal(await page.getByRole("spinbutton", { name: /Small/ }).inputValue(), "2");
      await page.getByTestId("button-next").click(); await page.getByTestId("button-submit-quote").waitFor();
      assert.deepEqual(writes.at(-1).addOnQuantities, { [service.id]: { small: 2 } });
      await inventory();
      await send(language === "es" ? "Sin cambios" : "No changes");
      assert.deepEqual(requests.at(-1).ancillarySelection.quantities, { [service.id]: { small: 2 } });
      available = false;
      await send(language === "es" ? "¿Siguen disponibles?" : "Still available?");
      await page.getByTestId("button-next").click();
      await page.getByTestId("ancillary-services-empty").waitFor();
      await page.getByRole("button", { name: /Remove service and quantities|Quitar servicio y cantidades/ }).waitFor();
      await page.getByTestId("button-back").click();
      await send(language === "es" ? "Quita los materiales" : "Remove materials");
      available = true;
      await send(language === "es" ? "No quiero extras" : "I do not want extras");
      assert.deepEqual(requests.at(-1).ancillarySelection.ids, []);
      assert.deepEqual(requests.at(-1).ancillarySelection.quantities, {});
      await page.getByTestId("button-next").click(); await checkbox.waitFor();
      assert.equal(await checkbox.isChecked(), false);
      await checkbox.check(); await page.getByRole("spinbutton", { name: /Small/ }).fill("4");
      await checkbox.uncheck();
      await page.getByTestId("button-back").click();
      offline = true;
      await send(language === "es" ? "Tengo una silla" : "I have a chair");
      assert.deepEqual(requests.at(-1).ancillarySelection.ids, []);
      assert.deepEqual(requests.at(-1).ancillarySelection.quantities, {});
      offline = false;
      await page.getByTestId("button-next").click(); await checkbox.waitFor();
      assert.equal(await checkbox.isChecked(), false);
      await page.getByTestId("button-next").click(); await page.getByTestId("button-submit-quote").waitFor();
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/__fixture/submitted")),
        page.getByTestId("button-submit-quote").click(),
      ]);
      assert.deepEqual(writes.at(-1).addOnIds, []);
      assert.deepEqual(writes.at(-1).addOnQuantities, {});
      assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

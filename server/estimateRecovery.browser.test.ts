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

test("inventory estimate rejection keeps bilingual drafts and recovers on retry without accepting stale routes", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "estimate-recovery-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "cache"),
    plugins: [{ name: "estimate-recovery-identity", enforce: "pre", load(id) {
      if (id.endsWith("/hooks/useAuth.tsx")) return "export const useAuth=()=>({user:null,isAuthenticated:false,isLoading:false}); export const useCurrentIdentity=()=>({data:{user:null},isLoading:false});";
      if (id.endsWith("/layout/Navbar.tsx")) return "export const Navbar=()=>null;";
    } }],
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__estimate", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
     `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve(req.query.surface === "assisted" ? "server/testSupport/estimateSelectionBrowser.tsx" : "server/testSupport/repeatQuoteBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const reference = "11111111-2222-4333-8444-555555555555";
  try {
    for (const { language, surface } of [{ language: "en", surface: "public" }, { language: "es", surface: "public" }, { language: "es", surface: "assisted" }]) {
      const page = await browser.newPage({ viewport: language === "es" ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
      page.setDefaultTimeout(12_000);
      const errors: string[] = [], writes: any[] = [], requests: any[] = [];
      page.on("pageerror", error => errors.push(error.message));
      let reply: any = { status: 503, json: { code: "QUOTE_BUDGET_UNAVAILABLE" } };
      let branchChoices: any[] = [];
      const healthy = { distanceSource: "google_maps", distanceKm: 5, durationMinutes: 15,
        trafficDepartureTime: "2035-11-20T08:00:00-06:00", trafficTimeZone: "America/Mexico_City",
        estimatedCost: { low: 1000, high: 1500, currency: "MXN" },
        truckRecommendation: { totalVolumeM3: 1, totalWeightKg: 20, recommendedTruck: "Synthetic truck", truckCount: 1, includedMovers: 2, estimatedHours: 1 } };
      await page.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url()), p = url.pathname;
        if (url.origin !== origin) return route.abort();
        if (!p.startsWith("/api/")) return route.continue();
        if (p === "/api/places/autocomplete") {
          const isFrom = url.searchParams.get("input")?.includes("origin");
          const placeId = isFrom ? "selected-origin" : "selected-destination";
          return route.fulfill({ json: { suggestions: [{ placeId,
            description: isFrom ? "Synthetic origin" : "Synthetic destination",
            mainText: isFrom ? "Synthetic origin" : "Synthetic destination", secondaryText: "Synthetic city" }] } });
        }
        if (p.startsWith("/api/places/details/")) return route.fulfill({ json: { lat: 19.4, lng: -99.1 } });
        if (p === "/api/ustorage/branches") return route.fulfill({ json: { branches: branchChoices } });
        if (p === "/api/ustorage/service-policy") return route.fulfill({ json: {
          generalMovesEnabled: true, branchMovesEnabled: true, intoStorageEnabled: true, outOfStorageEnabled: true,
        } });
        if (p === "/api/coverage/check") return route.fulfill({ json: { ok: true, enabled: false, revision: 0 } });
        if (p === "/api/addons") return route.fulfill({ json: { addOns: fallbackAncillaryServices().map(service => ({
          ...service, pricingMode: "fixed", fixedAmount: "10.00",
        })), ready: true } });
        if (p === "/api/clara/config") return route.fulfill({ json: { active: false } });
        if (p === "/api/inventory-categories") return route.fulfill({ json: [
          { id: "chairs", key: "chairs", labelEn: "Chairs", labelEs: "Sillas", icon: "Armchair", isActive: true, sortOrder: 1 },
        ] });
        if (p === "/api/inventory-rooms") return route.fulfill({ json: [
          { id: "living", key: "living", labelEn: "Living room", labelEs: "Sala", icon: "Sofa", isActive: true, sortOrder: 1 },
        ] });
        if (p === "/api/inventory-catalog") return route.fulfill({ json: [
          { key: "chair", nameEn: "Chair", nameEs: "Silla", categoryKey: "chairs", roomKey: "living" },
        ] });
        if (p === "/api/quotes/storage-recommendation") return route.fulfill({ json: { recommendation: null } });
        if (p === "/api/quotes/calculate-estimate") {
          requests.push(request.postDataJSON());
          if (reply.network) return route.abort("failed");
          const { gate, ...result } = reply;
          if (gate) await gate;
          return route.fulfill({ ...result, headers: { "X-Request-ID": reference, ...result.headers } });
        }
        if (p === "/api/quotes/partial" || p === "/api/admin/assisted-quotes/drafts/synthetic-estimate-draft") {
          writes.push(request.postDataJSON());
          return route.fulfill({ json: { quote: { id: "synthetic-estimate-draft" } } });
        }
        return route.fulfill({ json: [] });
      });
      await page.addInitScript(() => {
        sessionStorage.setItem("ruku_quote_session_id", "qs_synthetic_estimate_browser");
        sessionStorage.setItem("ruku_partial_quote_qs_synthetic_estimate_browser", "synthetic-estimate-draft");
        if (!sessionStorage.getItem("ruku_quote_draft_qs_synthetic_estimate_browser"))
          sessionStorage.setItem("ruku_quote_draft_qs_synthetic_estimate_browser", JSON.stringify({
          fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "medium",
          contactName: "Synthetic guest", contactEmail: "synthetic@example.test", contactPhone: "5550000011",
          moveAvailabilityStart: "2035-11-20", moveAvailabilityEnd: "2035-11-20", preferredMoveDates: ["2035-11-20"], blockedMoveDates: [],
          inventoryItems: [{ id: "chair", name: "Synthetic chair", itemName: "Synthetic chair", room: "living", category: "chairs", quantity: 2 }],
        }));
      });
      await page.goto(`${origin}/__estimate?surface=${surface}&lang=${language}`);
      const next = page.getByTestId("button-next"), alert = page.getByTestId("driving-route-error");
      const fromField = page.getByTestId("input-quote-from-address"), toField = page.getByTestId("input-quote-to-address");
      // Reproduce typed-only legacy drafts: text and inventory survive, but no
      // estimate can start until both locations are selected.
      await next.click();
      await page.getByText(language === "es" ? "Selecciona una dirección de Google o una sucursal oficial." : "Select a Google address or an official branch.", { exact: true }).first().waitFor();
      assert.equal(requests.length, 0);
      assert.equal(await fromField.inputValue(), "Synthetic origin");
      const choose = async (field: typeof fromField, text: string, placeId: string, keyboard = false) => {
        await field.fill(text + " search");
        const suggestion = page.getByTestId(`suggestion-${placeId}`);
        await suggestion.waitFor();
        if (keyboard) { await field.press("ArrowDown"); await field.press("Enter"); }
        else await suggestion.click();
      };
      await choose(fromField, "Synthetic origin", "selected-origin", true);
      await choose(toField, "Synthetic destination", "selected-destination");
      await fromField.fill("Synthetic origin edited");
      await next.click();
      assert.match(await page.getByTestId("from-address-selection").innerText(), language === "es" ? /Selecciona/ : /Select/);
      assert.equal(await toField.inputValue(), "Synthetic destination");
      assert.equal(requests.length, 0);
      await choose(fromField, "Synthetic origin", "selected-origin");
      // A selected official catalog branch also satisfies the details gate.
      branchChoices = [{ id: "selected-branch", brand: "U-Storage", name: "Synthetic branch",
        address: "Synthetic branch address", googlePlaceId: "selected-branch-place", lat: 19.4, lng: -99.1 }];
      await toField.fill("Synthetic branch");
      await page.getByTestId("branch-suggestion-selected-branch").click();
      await next.click();
      await page.getByTestId("input-contact-name").waitFor();
      await page.getByTestId("button-back").click();
      await page.getByRole("button", { name: language === "es" ? "Quitar sucursal seleccionada" : "Clear selected branch" }).click();
      branchChoices = [];
      await choose(toField, "Synthetic destination", "selected-destination");
      if (surface === "public") {
        await next.click();
        await page.getByTestId("input-contact-name").waitFor();
        // Public drafts are persisted after Contact, not merely by visiting it.
        // Preserve that boundary instead of creating an uncontactable lead.
        await next.click();
        await page.getByTestId("tab-room-all").waitFor();
        assert.equal(writes.at(-1).fromPlaceId, "selected-origin");
        await page.reload();
        await next.click();
        await page.getByTestId("input-contact-name").waitFor().catch(async error => {
          console.error("Synthetic selection restoration failed", { surface, language,
            body: await page.locator("body").innerText(),
            draft: await page.evaluate(() => sessionStorage.getItem("ruku_quote_draft_qs_synthetic_estimate_browser")),
            writes: writes.slice(-2), errors });
          throw error;
        });
        await page.getByTestId("button-back").click();
      }
      await next.click(); await next.click();
      const cases = [
        { status: 503, json: { code: "QUOTE_BUDGET_UNAVAILABLE" }, text: language === "es" ? "procesamiento automático" : "automatic processing" },
        { status: 429, json: { code: "QUOTE_BUDGET_LIMIT" }, headers: { "Retry-After": "1" },
          text: surface === "assisted" ? "capacidad de procesamiento" : language === "es" ? "límite de estimaciones" : "limit for automatic" },
        { status: 403, json: { code: "QUOTE_ACCESS_REQUIRED" }, text: language === "es" ? "acceso" : "access" },
        { status: 422, json: { code: "NO_ROUTE" }, text: language === "es" ? "manejo" : "driving" },
        ...["REQUEST_DENIED", "INVALID_RESPONSE", "PROVIDER_UNAVAILABLE"].map(code => ({
          status: 502, json: { code }, text: language === "es" ? "servicio de rutas" : "Driving routes",
        })),
        { status: 500, json: { message: "private server text" }, text: language === "es" ? "completar" : "completed" },
        { status: 200, json: { ...healthy, distanceSource: "default" }, text: language === "es" ? "completar" : "completed" },
        { status: 200, body: "{bad-json", text: language === "es" ? "completar" : "completed" },
        { network: true, text: language === "es" ? "completar" : "completed" },
      ];
      for (const item of cases) {
        const { text, ...response } = item;
        reply = response;
        const started = Date.now();
        await next.click();
        await alert.waitFor();
        assert.match(await alert.innerText(), new RegExp(text));
        assert.doesNotMatch(await alert.innerText(), /private server text|Invalid Date/);
        assert.equal(await alert.locator('a[href="tel:8009660000"]').count(), surface === "assisted" ? 0 : 1);
        if (!("network" in item)) assert.match(await alert.innerText(), new RegExp(reference));
        if (item.status === 429) {
          const retry = Date.parse((await alert.locator("time").getAttribute("datetime"))!);
          assert.ok(retry >= started + 1_000 && retry <= Date.now() + 1_000);
          assert.equal(await next.isDisabled(), true, "active allowance must not offer an immediate retry");
          await page.waitForFunction(() => !(document.querySelector('[data-testid="button-next"]') as HTMLButtonElement)?.disabled);
        } else assert.equal(await alert.locator("time").count(), 0);
        assert.ok(requests.at(-1).items.some((entry: any) => entry.name === "Synthetic chair" && entry.quantity === 2));
        assert.equal(requests.at(-1).fromAddress, "Synthetic origin");
        assert.equal(requests.at(-1).toAddress, "Synthetic destination");
        assert.equal(requests.at(-1).fromPlaceId, "selected-origin");
        assert.equal(requests.at(-1).toPlaceId, "selected-destination");
        assert.equal(await page.getByRole("heading", { name: language === "es" ? "Podemos ayudarte a continuar" : "We can help you continue" }).count(), 0,
          "Generic AI/manual-inventory recovery must not obscure estimate-specific guidance");
        const local = await page.evaluate(() => JSON.parse(sessionStorage.getItem("ruku_quote_draft_qs_synthetic_estimate_browser")!));
        assert.equal(local.inventoryItems[0].quantity, 2);
        // Every failure can recover using the same mounted draft and inventory.
        reply = { status: 200, json: healthy };
        await next.click();
        await page.getByRole("checkbox").first().waitFor().catch(async error => {
          console.error("Estimate correction failed", { body: await page.locator("body").innerText(), errors, requests: requests.slice(-2), writes: writes.slice(-2) });
          throw error;
        });
        assert.equal(await alert.count(), 0);
        await page.getByTestId("button-back").click();
      }
      let release!: () => void;
      await page.getByTestId("tab-room-all").click();
      reply = { status: 200, json: healthy, gate: new Promise<void>(resolve => { release = resolve; }) };
      const pending = page.waitForRequest("**/api/quotes/calculate-estimate");
      await next.click(); await pending;
      await page.getByTestId("btn-increase-chair").click();
      release();
      await alert.waitFor();
      assert.match(await alert.innerText(), language === "es" ? /completar/ : /completed/);
      reply = { status: 200, json: healthy };
      await next.click();
      await page.getByRole("checkbox").first().waitFor();
      assert.equal(requests.at(-1).items[0].quantity, 3, "Retry recalculates current inventory, not the in-flight snapshot");
      await next.click();
      await page.getByTestId("text-estimated-cost").waitFor();
      await page.getByTestId("button-back").click();
      await page.getByTestId("button-back").click();
      await page.getByTestId("tab-room-all").click();
      await page.getByTestId("btn-remove-chair").click();
      await page.getByTestId("inventory-estimate-required").waitFor();
      assert.equal(await page.getByTestId("text-estimated-cost").count(), 0);
      const beforeEmpty = requests.length;
      await next.click();
      assert.equal(requests.length, beforeEmpty, "Removing the last item prevents calculation");
      // Contact-step saving still retains this incomplete draft under its existing ID.
      await page.getByTestId("button-back").click();
      await next.click();
      if (surface === "public") await page.waitForFunction(() => {
        const draft = JSON.parse(sessionStorage.getItem("ruku_quote_draft_qs_synthetic_estimate_browser") || "{}");
        return draft.inventoryItems?.length === 0;
      });
      await page.getByTestId("tab-room-living").click();
      await page.getByTestId("btn-plus-chairs").click();
      await next.click();
      await page.getByRole("checkbox").first().waitFor();
      await page.getByTestId("button-back").click();
      await page.getByTestId("tab-room-all").click();
      // A response for the removed final item must not restore price or resources.
      reply = { status: 200, json: healthy, gate: new Promise<void>(resolve => { release = resolve; }) };
      const pendingRemoval = page.waitForRequest("**/api/quotes/calculate-estimate");
      await next.click(); await pendingRemoval;
      await page.locator('[data-testid^="btn-remove-"]').click();
      release();
      await alert.waitFor();
      await page.getByTestId("inventory-estimate-required").waitFor();
      assert.equal(await page.getByTestId("text-estimated-cost").count(), 0);
      assert.equal(await page.getByTestId("button-submit-quote").count(), 0);
      reply = { status: 200, json: healthy };
      await page.getByTestId("tab-room-living").click();
      await page.getByTestId("btn-plus-chairs").click();
      await next.click();
      await page.getByRole("checkbox").first().waitFor();
      await next.click();
      await page.getByTestId("text-estimated-cost").waitFor();
      assert.equal(requests.at(-1).items[0].quantity, 1);
      assert.equal(requests.at(-1).fromAddress, "Synthetic origin");
      assert.ok(writes.every(write => write.quoteSessionId === "qs_synthetic_estimate_browser"));
      assert.ok(requests.every(request => request.quoteId === "synthetic-estimate-draft"));
      assert.deepEqual(errors, []);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

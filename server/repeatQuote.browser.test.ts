import { selectPlatformOption, capturePlatformOptions } from "./testSupport/platformSelect";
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

test("real public, partner, embed and reservation pages restart on mobile/desktop in both languages, keeping verified references", { timeout: 240_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "repeat-quotes-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "cache"),
    plugins: [{ name: "repeat-guest-identity", enforce: "pre", load(id) {
      if (id.endsWith("/hooks/useAuth.tsx")) return "export const useAuth=()=>({user:null,isAuthenticated:false,isLoading:false}); export const useCurrentIdentity=()=>({data:{user:null},isLoading:false});";
      if (id.endsWith("/layout/Navbar.tsx")) return "export const Navbar=()=>null;";
    } }],
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get(["/__repeat", "/mudanza/reserva"], async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/repeatQuoteBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const surface of ["public", "partner", "embed", "reservation"]) for (const language of ["en", "es"]) {
      const page = await browser.newPage({ viewport: language === "es" ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
      page.setDefaultTimeout(12_000);
      const errors: string[] = [], writes: any[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => {
        if (message.type() === "error" && !message.text().includes("status of 429")) errors.push(message.text());
      });
      let blocked = false;
      let existingDestination = false;
      const branch = { id: "parity-branch", name: "Synthetic branch", address: "Synthetic storage address", lat: 19, lng: -99 };
      const drafts = new Map<string, string>();
      await page.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url()), p = url.pathname;
        if (url.origin !== origin) return route.abort();
        if (!p.startsWith("/api/")) return route.continue();
        if (p === "/api/ustorage/reservation-handoff") return route.fulfill({ json: {
          eligible: true, branchName: "Original selected branch", code: "original-unit", unit: { usableSizeM2: 5 },
        } });
        if (p === "/api/scheduling/cities") return route.fulfill({ json: [
          { id: "synthetic-city", name: "Synthetic City", timezone: "America/Mexico_City" },
        ] });
        if (p === "/api/ustorage/service-policy") return route.fulfill({ json: {
          generalMovesEnabled: true, branchMovesEnabled: true, intoStorageEnabled: true, outOfStorageEnabled: true,
        } });
        if (p === "/api/coverage/check") return route.fulfill({ json: { ok: true, enabled: false, revision: 0 } });
        if (p === "/api/addons") return route.fulfill({ json: { addOns: fallbackAncillaryServices(), ready: true } });
        if (p === "/api/clara/config") return route.fulfill({ json: { active: false } });
        if (p === "/api/quotes/storage-recommendation") return route.fulfill({ json: { recommendation: existingDestination
          ? { moveType: "into_storage", branch, distanceKm: 5 } : null } });
        if (p === "/api/ustorage/reported-sizes") return route.fulfill({ json: {
          branchId: branch.id, coverage: "partial", status: "reported",
          options: [{ usableSizeM2: 5.946, heightM: 2.4, capacityM3: 14.2704 }],
        } });
        if (p === "/api/quotes/calculate-estimate") return route.fulfill({ json: {
          distanceSource: "google_maps", distanceKm: 5, durationMinutes: 15,
          trafficDepartureTime: "2035-11-20T08:00:00-06:00", trafficTimeZone: "America/Mexico_City",
          estimatedCost: { low: 1000, high: 1500, currency: "MXN" },
          truckRecommendation: { totalVolumeM3: 1, totalWeightKg: 20, recommendedTruck: "Synthetic truck", truckCount: 1, includedMovers: 2, estimatedHours: 1 },
        } });
        if (p === "/api/quotes/partial") {
          const body = request.postDataJSON(); writes.push(body);
          if (!drafts.has(body.quoteSessionId)) drafts.set(body.quoteSessionId, `draft-${drafts.size + 1}`);
          return route.fulfill({ json: { quote: { id: drafts.get(body.quoteSessionId) } } });
        }
        if (/\/api\/quotes\/[^/]+\/submit/.test(p)) {
          if (blocked) return route.fulfill({ status: 429, json: { code: "QUOTE_BUDGET_LIMIT", retryAt: "2035-11-21T10:00:00Z", message: "Temporary limit" } });
          return route.fulfill({ json: { reference: "RK-SECOND" } });
        }
        return route.fulfill({ json: [] });
      });
      await page.addInitScript(({ surface }) => {
        if (sessionStorage.getItem("seeded")) return;
        sessionStorage.setItem("seeded", "true");
        const name = surface === "partner" ? "public" : surface;
        const key = surface === "reservation" ? "ruku_reservation_quote_session_id" : "ruku_quote_session_id";
        sessionStorage.setItem(key, "qs_original_synthetic_identity");
        sessionStorage.setItem("ruku_partial_quote_qs_original_synthetic_identity", "original-draft");
        sessionStorage.setItem("ruku_quote_draft_qs_original_synthetic_identity", JSON.stringify({ inventoryItems: [{ name: "Original sofa" }] }));
        sessionStorage.setItem("quote_reference_history", JSON.stringify(["RK-ORIGINAL"]));
        sessionStorage.setItem("quote_storage_receipt_RK-ORIGINAL", "synthetic-submitted-receipt");
        history.replaceState({ ...history.state, quoteReceipt: { surface: name, reference: "RK-ORIGINAL" } }, "");
      }, { surface });
      const url = `${origin}/__repeat?surface=${surface}&lang=${language}${surface === "partner" ? "&partner=u-storage" : ""}`;
      await page.goto(url);
      await page.waitForFunction(() => document.getElementById("root")?.textContent).catch(error => {
        throw new Error(`${surface}/${language}: ${errors.join("; ")}; ${error.message}`);
      });
      assert.deepEqual(errors, []);
      const restart = page.getByTestId("button-another-quote");
      await restart.waitFor();
      await page.getByTestId("button-storage-reserve").waitFor();
      assert.equal(await restart.innerText(), language === "es" ? "Solicitar otra cotización" : "Create another quote");
      const box = await restart.boundingBox(); assert.ok(box && box.height >= 44 && box.width <= (language === "es" ? 390 : 1280));
      if (language === "es") assert.ok(box.y + box.height <= 844 - 128,
        "Mobile restart remains above the fold with room for the application header and bottom navigation");
      assert.equal(await page.locator('a[href="/quote-access?reference=RK-ORIGINAL"]').count(), 1);
      await restart.dblclick();
      assert.equal(await page.evaluate(() => sessionStorage.getItem("quote_storage_receipt_RK-ORIGINAL")), null);
      await page.getByTestId("button-next").waitFor();
      if (surface === "reservation") {
        const city = page.getByRole("combobox", { name: "Ciudad de la sucursal (calendario de renta)", exact: true });
        await capturePlatformOptions(city, `public-reservation-${language}`);
        await selectPlatformOption(city, "synthetic-city");
        assert.equal(await city.getAttribute("data-value"), "synthetic-city");
        await selectPlatformOption(city, "");
      }
      const sessionKey = surface === "reservation" ? "ruku_reservation_quote_session_id" : "ruku_quote_session_id";
      const nextId = await page.evaluate(key => sessionStorage.getItem(key), sessionKey);
      assert.ok(nextId && nextId !== "qs_original_synthetic_identity");
      assert.equal(await page.evaluate(() => sessionStorage.getItem("ruku_partial_quote_qs_original_synthetic_identity")), null);
      assert.equal(await page.getByText("Original sofa", { exact: true }).count(), 0);
      assert.equal(await page.locator('a[href="/quote-access?reference=RK-ORIGINAL"]').count(), 1);
      // Resume browser-entered synthetic input on the new session, not the old
      // record. The actual wizard, autosaves and page submit handler run below.
       existingDestination = surface !== "reservation";
       await page.evaluate(({ id, branch, existingDestination }) => {
        sessionStorage.setItem(`ruku_quote_draft_${id}`, JSON.stringify({
          fromAddress: "Synthetic origin", toAddress: "Synthetic destination", homeSize: "medium",
          finalReview: { endpointIdentities: { fromAddress: "Synthetic origin",
            toAddress: existingDestination ? branch.address : "Synthetic destination",
            fromPlaceId: "fixture-selected-origin", toPlaceId: "fixture-selected-destination" } },
          contactName: "Synthetic guest", contactEmail: "repeat@example.test", contactPhone: "5550000011",
          moveAvailabilityStart: "2035-11-20", moveAvailabilityEnd: "2035-11-20",
          preferredMoveDates: ["2035-11-20"], blockedMoveDates: [],
          inventoryItems: [{ id: "chair", name: "Synthetic chair", itemName: "Synthetic chair", room: "living", category: "chairs", quantity: 2 }],
           ...(existingDestination ? { toAddress: branch.address, storageBranchId: branch.id,
             storageBranchSnapshot: branch, storageMoveType: "into_storage", storageContractStatus: "existing" } : {}),
        }));
       }, { id: nextId!, branch, existingDestination });
      // Embedded hero starts collapsed after reload; reservation removes unsafe
      // URL parameters, so restore the fixture's selector before this reload.
      await page.goto(`${url}&resumed=1`);
      if (surface === "embed") await page.getByTestId("button-hero-quote").click();
      for (let step = 0; step < 3; step++) await page.getByTestId("button-next").click();
      await page.getByRole("checkbox").first().waitFor();
       if (existingDestination) {
         await page.getByTestId("existing-storage-assessment").waitFor();
         await page.getByTestId("button-next").click();
         assert.equal(await page.getByTestId("button-submit-quote").count(), 0, "Old public drafts require missing evidence");
         await page.getByTestId("existing-storage-size-0").click();
         assert.equal(await page.locator("#existing-storage-area").inputValue(), "5.946");
         await page.locator("#existing-storage-height").fill("2.75");
       }
      await page.getByTestId("button-next").click();
      const submit = page.getByTestId("button-submit-quote");
      await submit.waitFor().catch(async error => {
        throw new Error(`${surface}/${language}: ${errors.join("; ")}; writes=${writes.length}; ${await page.locator("body").innerText()}; ${error.message}`);
      });
      blocked = true;
      await submit.click();
      const alert = page.getByRole("alert").filter({ hasText: language === "es" ? "Podemos ayudarte" : "We can help" });
      await alert.waitFor();
      assert.equal(await alert.locator('a[href="tel:8009660000"]').count(), 1);
      assert.equal(await alert.locator('a[href="/quote-access"]').count(), 1);
      assert.equal(await alert.locator("time").getAttribute("datetime"), "2035-11-21T10:00:00Z");
      await alert.getByRole("button").click();
      blocked = false;
      await submit.click();
      await page.getByText("RK-SECOND", { exact: true }).waitFor();
       if (existingDestination) {
         assert.equal(writes.at(-1).storageExistingAreaM2, 5.946);
         assert.equal(writes.at(-1).storageExistingHeightM, 2.75);
         assert.equal(writes.at(-1).toBranchId, branch.id);
         assert.equal(writes.at(-1).storageRentalIntent, "no_reservation");
         assert.equal(writes.at(-1).quoteOrigin, undefined, "Public pages never copy assisted creator authority");
       }
      assert.ok(writes.length > 0 && writes.every(body => body.quoteSessionId === nextId));
      if (surface === "partner" || surface === "embed") assert.ok(writes.some(body => body.partner === "u-storage"));
      await page.reload();
      await page.getByTestId("button-another-quote").waitFor();
      assert.equal(await page.getByText("RK-SECOND", { exact: true }).count(), 1);
      assert.equal(await page.locator('a[href="/quote-access?reference=RK-ORIGINAL"]').count(), 1);
      if (surface === "public" && language === "en") {
        const nextTab = page.context().waitForEvent("page");
        await page.evaluate(url => { window.open(url, "_blank"); }, url);
        const child = await nextTab;
        await child.getByTestId("button-another-quote").waitFor();
        await child.getByTestId("button-another-quote").click();
        await child.getByTestId("button-next").waitFor();
        const childIdentity = await child.evaluate(() => sessionStorage.getItem("ruku_quote_session_id"));
        assert.ok(childIdentity && childIdentity !== nextId);
        assert.equal(await page.getByText("RK-SECOND", { exact: true }).count(), 1,
          "Restarting a cloned tab never changes the original confirmation");
        await child.close();
        await page.goBack();
        await page.getByTestId("button-another-quote").waitFor().catch(async error => {
          throw new Error(`Back navigation restored ${page.url()}: ${await page.locator("body").innerText()}; ${error.message}`);
        });
        assert.equal(await page.getByText("RK-SECOND", { exact: true }).count(), 1);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.deepEqual(errors, []);
      await page.close();
    }
    // Fresh reservation entry has no draft: its date-initialization effect runs
    // while the initial official-branch lookup is pending.
    for (const language of ["es", "en"]) {
      const page = await browser.newPage({ viewport: language === "es" ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
      const branch = { id: "reserved-branch", name: "Reserved synthetic branch", address: "Reserved synthetic storage address", lat: 19, lng: -99 };
      const writes: any[] = [], errors: string[] = [], submissions: any[] = [];
      let releaseBranch!: () => void;
      const branchResponseReady = new Promise<void>(resolve => { releaseBranch = resolve; });
      page.on("pageerror", e => errors.push(e.message));
      await page.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url()), p = url.pathname;
        if (url.origin !== origin) return route.abort();
        if (!p.startsWith("/api/")) return route.continue();
        if (p === "/api/ustorage/reservations/redeem") return route.fulfill({ json: {
          status: "confirmed", destinationBranchId: branch.id, destinationBranchName: branch.name,
          destinationBranchAddress: branch.address, rentalStart: "2035-11-20",
          customerName: "Reservation fixture", customerEmail: "reservation-fixture@example.test",
          customerPhone: "5550000011", locale: language,
        } });
        if (p === "/api/ustorage/branches") {
          await branchResponseReady;
          return route.fulfill({ json: { branches: [branch] } });
        }
        if (p === "/api/ustorage/service-policy") return route.fulfill({ json: {
          generalMovesEnabled: false, branchMovesEnabled: true, intoStorageEnabled: true, outOfStorageEnabled: true,
        } });
        if (p === "/api/coverage/check") return route.fulfill({ json: { ok: true, enabled: false, revision: 0 } });
        if (p === "/api/places/autocomplete") return route.fulfill({ json: { suggestions: [{
          placeId: "fixture-reservation-pickup", description: "Synthetic reservation pickup",
          mainText: "Synthetic reservation pickup", secondaryText: "Synthetic city",
        }] } });
        if (p.startsWith("/api/places/details/")) return route.fulfill({ json: { lat: 19.4, lng: -99.1 } });
        if (p === "/api/addons") return route.fulfill({ json: { addOns: fallbackAncillaryServices(), ready: true } });
        if (p === "/api/clara/config") return route.fulfill({ json: { active: false } });
        if (p === "/api/inventory-categories") return route.fulfill({ json: [
          { id: "chairs", key: "chairs", labelEs: "Sillas", labelEn: "Chairs", roomKeys: ["living"], isActive: true, sortOrder: 1 },
        ] });
        if (p === "/api/inventory-rooms") return route.fulfill({ json: [
          { id: "living", key: "living", labelEs: "Sala", labelEn: "Living room", isActive: true, sortOrder: 1 },
        ] });
        if (p === "/api/inventory-catalog") return route.fulfill({ json: [
          { key: "chair", nameEn: "Synthetic chair", nameEs: "Silla sintética", categoryKey: "chairs", roomKey: "living" },
        ] });
        if (p === "/api/quotes/calculate-estimate") return route.fulfill({ json: {
          distanceSource: "google_maps", distanceKm: 5, durationMinutes: 15,
          trafficDepartureTime: "2035-11-20T08:00:00-06:00", trafficTimeZone: "America/Mexico_City",
          estimatedCost: { low: 1000, high: 1500, currency: "MXN" },
          truckRecommendation: { totalVolumeM3: 1, totalWeightKg: 20, recommendedTruck: "Synthetic truck", truckCount: 1, includedMovers: 2, estimatedHours: 1 },
        } });
        if (p === "/api/quotes/storage-recommendation") return route.fulfill({ json: {
          recommendation: { moveType: "into_storage", branch, distanceKm: 5 },
        } });
        if (p === "/api/ustorage/reported-sizes") return route.fulfill({ json: {
          branchId: branch.id, status: "empty", options: [],
        } });
        if (p === "/api/quotes/partial") { writes.push(request.postDataJSON()); return route.fulfill({ json: { quote: { id: "reserved-draft" } } }); }
        if (p === "/api/quotes/reserved-draft/submit") { submissions.push(request.postDataJSON()); return route.fulfill({ json: { reference: "RK-RESERVED" } }); }
        return route.fulfill({ json: [] });
      });
      const pendingBranch = page.waitForRequest(r => new URL(r.url()).pathname === "/api/ustorage/branches");
      await page.goto(`${origin}/mudanza/reserva?t=synthetic&lang=${language}`);
      await pendingBranch;
      await page.getByTestId("input-quote-from-address").fill("Synthetic reservation pickup");
      releaseBranch();
       await page.getByTestId("suggestion-fixture-reservation-pickup").click();
      const destination = page.getByTestId("input-quote-to-address");
      await page.waitForFunction(() => (document.querySelector('[data-testid="input-quote-to-address"]') as HTMLInputElement)?.disabled);
      assert.equal(await destination.inputValue(), branch.address, "Date defaults and pickup edits do not discard destination hydration");
      const next = page.getByTestId("button-next");
      await next.click(); await page.getByTestId("input-contact-name").waitFor();
      await next.click(); await page.getByTestId("tab-room-living").click();
      await page.getByTestId("btn-plus-chairs").click();
      await next.click(); await page.locator('label[for="storage-contract-existing"]').click();
      await page.locator("#existing-storage-area").fill("5.946");
      await page.locator("#existing-storage-height").fill("2.75");
      await next.click(); await page.getByTestId("button-submit-quote").click();
      await page.getByText("RK-RESERVED", { exact: true }).waitFor();
      assert.equal(writes.at(-1).toBranchId, branch.id);
      assert.equal(writes.at(-1).toAddress, branch.address);
      assert.equal(writes.at(-1).fromAddress, "Synthetic reservation pickup");
      assert.deepEqual(writes.at(-1).preferredMoveDates, ["2035-11-20"]);
      assert.equal(writes.at(-1).storageExistingAreaM2, 5.946);
      assert.equal(submissions.length, 1);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

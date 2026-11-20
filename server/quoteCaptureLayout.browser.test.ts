import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { DEFAULT_ADMIN_WORKSPACE_LAYOUT } from "@shared/adminWorkspaces";
import { fallbackAncillaryServices } from "@shared/ancillaryServices";

const baseline = process.env.CAPTURE_LAYOUT_BASELINE === "1";
const evidence = "generated-artifacts/quote-capture";
test("full assisted shell and public quote: responsive Clara and catalog states", { timeout: 240_000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), "capture-layout-"));
  await mkdir(evidence, { recursive: true });
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "cache"),
    plugins: baseline ? [{ name: "original-capture-baseline", enforce: "pre", load(id) {
      const relative = path.relative(process.cwd(), id.split("?")[0]);
      if (["client/src/pages/admin/AdminAssistedQuote.tsx", "client/src/components/quote/QuoteWizard.tsx",
        "client/src/components/quote/InventoryChat.tsx", "client/src/components/quote/VisualInventoryPicker.tsx",
        "client/src/index.css", "client/src/pages/Quote.tsx"].includes(relative)) return execFileSync("git",
          ["show", `${process.env.CAPTURE_LAYOUT_BASELINE_REVISION || "HEAD"}:${relative}`], { encoding: "utf8" });
    } }] : [],
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.use(async (req, res, next) => {
    if (!["/admin/", "/quote"].some(prefix => req.path.startsWith(prefix))) return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/quoteLayoutBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const measurements: unknown[] = [];
  try {
    for (const assisted of [true, false]) for (const language of ["en", "es"]) {
      if (process.env.CAPTURE_LAYOUT_SINGLE === "1" && (!assisted || language !== "en")) continue;
      await t.test(`${assisted ? "assisted" : "public"} ${language}`, async () => {
        const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, permissions: ["microphone"] });
        const page = await context.newPage(); page.setDefaultTimeout(12_000);
        await context.addInitScript("window.__name = (fn) => fn;");
        const errors: string[] = [], external: string[] = [], writes: any[] = [];
        page.on("pageerror", error => errors.push(error.message));
        let catalogMode = "loaded", chatMode = "ok";
        let submitted = false;
        const branch = { id: "fixture-branch", name: "Synthetic storage", address: "Synthetic storage address", lat: 19, lng: -99 };
        const draft = { id: "layout-draft", quoteNumber: "RK-LAYOUT", quoteOrigin: "assisted", isPartial: true,
          contactName: "Synthetic customer", contactEmail: "layout@example.test", contactPhone: "5550000011",
          fromAddress: "Synthetic origin", toAddress: branch.address, homeSize: "medium",
          finalReview: { endpointIdentities: { fromAddress: "Synthetic origin", toAddress: branch.address,
            fromPlaceId: "fixture-selected-origin", toPlaceId: "fixture-selected-destination" } },
          moveAvailabilityStart: "2035-11-20", moveAvailabilityEnd: "2035-11-21",
          preferredMoveDates: ["2035-11-20"], blockedMoveDates: [],
          storageBranchId: branch.id, storageBranchSnapshot: branch, storageMoveType: "into_storage",
          storageContractStatus: "existing", storageExistingAreaM2: 10, storageExistingHeightM: 3, inventoryItems: [] };
        await context.addInitScript(({ assisted, draft }) => {
          if (!assisted && location.protocol.startsWith("http")) {
            sessionStorage.setItem("ruku_quote_session_id", "layout-public");
            sessionStorage.setItem("ruku_quote_draft_layout-public", JSON.stringify(draft));
          }
        }, { assisted, draft });
        await context.route("**/*", async route => {
          const request = route.request(), url = new URL(request.url()), p = url.pathname;
          if (url.origin !== origin) { external.push(url.origin); return route.abort(); }
          if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: assisted, sessionId: assisted ? "synthetic-sales" : null } });
          if (!p.startsWith("/api/")) return route.continue();
          let data: unknown = {};
          if (p === "/api/impersonate/current") data = { user: assisted ? {
            id: "synthetic-sales", fullName: "Synthetic sales", email: "sales@example.test", roles: [{ role: "admin" }],
            platformRoles: ["ventas_us"], activePlatformRole: "ventas_us",
            effectivePermissions: ["module:quotes", "capability:quotes:assisted"],
          } : null, isImpersonated: false };
          else if (p === "/api/admin/workspace-layout") data = { layout: DEFAULT_ADMIN_WORKSPACE_LAYOUT };
          else if (p === "/api/partner/companies" || p === "/api/client/companies") data = { companies: [], activeCompanyId: null };
          else if (p === "/api/features") data = { features: {}, outboundPaused: true };
          else if (p.endsWith("/completion")) data = { submitted, id: draft.id, reference: draft.quoteNumber };
          else if (p.endsWith("/resume")) data = { quote: draft };
          else if (p.endsWith("/finalize")) { submitted = true; data = { quote: draft }; }
          else if (p === "/api/ustorage/service-policy") data = { generalMovesEnabled: true, branchMovesEnabled: true, intoStorageEnabled: true, outOfStorageEnabled: true };
          else if (p === "/api/coverage/check") data = { ok: true, enabled: false, revision: 0 };
          else if (p === "/api/addons") data = { addOns: fallbackAncillaryServices(), ready: false };
          else if (p === "/api/ustorage/branches") data = { branches: [branch] };
          else if (p === "/api/ustorage/reported-sizes") data = { branchId: branch.id, status: "empty", options: [] };
          else if (p.endsWith("/storage-handoff")) data = { eligible: true, branchName: branch.name, code: "SYNTHETIC-10", unit: { usableSizeM2: 10 } };
          else if (p === "/api/quotes/storage-recommendation") data = { recommendation: { moveType: "into_storage", branch, distanceKm: 5, availability: { status: "available", options: [] } } };
          else if (p === "/api/quotes/calculate-estimate") data = {
            distanceSource: "google_maps", distanceKm: 5, durationMinutes: 15, trafficDepartureTime: "2035-11-20T08:00:00-06:00", trafficTimeZone: "America/Mexico_City",
            estimatedCost: { low: 1000, high: 1500, currency: "MXN" },
            truckRecommendation: { totalVolumeM3: 12, totalWeightKg: 20, recommendedTruck: "Synthetic", truckCount: 1, includedMovers: 2, estimatedHours: 1 },
          };
          else if (p === "/api/quotes/partial" || p === "/api/admin/assisted-quotes/drafts/layout-draft") {
            writes.push(request.postDataJSON()); data = { quote: { id: draft.id, storageExistingMeasurementsAvailable: true } };
          } else if (p === "/api/clara/config") data = { availability: "ready", audioAvailable: true, name: "Clara", greeting: "Describe your inventory or choose a suggested inventory.", greetingEs: "Describe tu inventario o elige un inventario sugerido." };
          else if (p === "/api/preset-inventories") data = Array.from({ length: 5 }, (_, i) => ({ key: `bed-${i}`, titleEn: i ? `${i} Bedrooms` : "Studio", titleEs: i ? `${i} Recámaras` : "Estudio" }));
          else if (p.startsWith("/api/preset-inventories/")) data = { set: { titleEn: "Studio", titleEs: "Estudio" }, items: [{ itemName: "Chair", roomKey: "living", categoryKey: "chairs", defaultQuantity: 2 }] };
          else if (p.startsWith("/api/inventory-")) {
            if (catalogMode === "loading") await new Promise(resolve => setTimeout(resolve, 800));
            if (catalogMode === "failed") return route.fulfill({ status: 503, json: {} });
            data = catalogMode === "empty" ? [] : p.endsWith("categories")
              ? [{ key: "chairs", labelEs: "Sillas", labelEn: "Chairs", icon: "sofa", sortOrder: 1, isActive: true }]
              : p.endsWith("rooms") ? [{ key: "living", labelEs: "Sala", labelEn: "Living room", sortOrder: 1, isActive: true }]
                : [{ key: "chair", nameEn: "Chair", nameEs: "Silla", roomKey: "living", categoryKey: "chairs" }];
          } else if (p === "/api/clara/chat") {
            await new Promise(resolve => setTimeout(resolve, 250));
            if (chatMode === "error") return route.fulfill({ status: 503, json: {} });
            data = { response: `${language === "es" ? "Inventario revisado." : "Inventory reviewed."}\n${"LongUnbrokenFurnitureDescription".repeat(25)}\n${"Readable conversation. ".repeat(50)}`, items: [] };
          } else if (p === "/api/clara/inventory-upload") { await new Promise(resolve => setTimeout(resolve, 250)); data = { items: [] }; }
          else if (p === "/api/scheduling/cities") data = [];
          return route.fulfill({ json: data });
        });
        const url = `${origin}${assisted ? "/admin/dashboard/quotes/assisted/layout-draft" : "/quote"}?lang=${language}`;
        if (assisted) {
          const draftPattern = "**/api/admin/assisted-quotes/drafts/layout-draft/resume";
          await context.route(draftPattern, route =>
            route.fulfill({ json: { quote: { ...draft, fromAddress: "", toAddress: "",
              storageBranchId: null, storageBranchSnapshot: null, storageMoveType: null,
              storageContractStatus: null, moveAvailabilityStart: "", moveAvailabilityEnd: "",
              preferredMoveDates: [], blockedMoveDates: [] } } }));
          await page.goto(url);
          const calendar = page.getByTestId("button-move-availability-calendar");
          try { await calendar.waitFor(); }
          catch (error) { console.error("Date-first capture screen", await page.locator("body").innerText()); throw error; }
          assert.equal(await calendar.isEnabled(), true, "sales staff can choose dates before either address");
          await page.getByTestId("button-next").click();
          const summary = page.getByTestId("quote-validation-summary");
          await summary.waitFor();
          assert.match(await summary.innerText(), language === "es" ? /Origen:.*Destino:.*Fecha inicial:.*Fecha final:/s : /Pickup:.*Destination:.*Start date:.*End date:/s);
          await calendar.click();
          const day = page.locator('.move-booking-calendar button[data-day]').last();
          await day.click();
          await page.getByTestId("button-move-date-single").click();
          const chosenDates = await calendar.innerText();
          await page.getByTestId("button-next").click();
          assert.match(await summary.innerText(), language === "es" ? /Origen:.*Destino:/s : /Pickup:.*Destination:/s);
          assert.doesNotMatch(await summary.innerText(), language === "es" ? /Fecha inicial:|Fecha final:/ : /Start date:|End date:/);
          assert.equal(await calendar.innerText(), chosenDates, "failed continuation preserves dates selected before addresses");
          await context.unroute(draftPattern);
        }
        await page.goto(url);
        const next = page.getByTestId("button-next");
        await page.getByTestId("input-quote-from-address").waitFor();
        assert.equal(await page.getByTestId("input-quote-from-address").inputValue(), draft.fromAddress);
        assert.equal(await page.getByTestId("input-quote-to-address").inputValue(), branch.address);
        if (!baseline) await page.screenshot({ path: `${evidence}/details-${assisted ? "assisted" : "public"}-${language}.png`, fullPage: true });
        await next.click();
        if (!assisted) await next.click();
        await page.getByTestId("input-chat-message").waitFor();
        if (baseline) await page.getByTestId("btn-preset-bed-4").waitFor();
        else await page.locator(".clara-presets summary").waitFor();
        await page.waitForTimeout(350);
        await page.evaluate(() => window.scrollTo(0, 0));
        const measure = async (label: string) => {
          const value = await page.evaluate(() => {
            const input = document.querySelector('[data-testid="input-chat-message"]')!;
            const transcript = document.querySelector('[data-testid="clara-transcript"]') || input.closest(".overflow-hidden")?.children[1];
            const box = (element: Element | null | undefined) => element ? { x: element.getBoundingClientRect().x, y: element.getBoundingClientRect().y, width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height } : null;
            return { input: box(input), transcript: box(transcript), viewport: { width: innerWidth, height: innerHeight }, overflow: document.documentElement.scrollWidth > innerWidth,
              overflowing: Array.from(document.querySelectorAll("body *")).filter(el => el.getBoundingClientRect().right > innerWidth + 1)
                .slice(0, 15).map(el => ({ tag: el.tagName, class: el.className, width: el.getBoundingClientRect().width, right: el.getBoundingClientRect().right })) };
          });
          measurements.push({ assisted, language, label, ...value });
          return value;
        };
        await measure("1366x768");
        await page.screenshot({ path: `${evidence}/${baseline ? "before" : "after"}-${assisted ? "assisted" : "public"}-${language}.png`, fullPage: true });
        if (baseline) {
          for (const size of [{ width: 1093, height: 614 }, { width: 911, height: 512 }]) {
            await page.setViewportSize(size);
            await page.evaluate(() => window.scrollTo(0, 0));
            await measure(`${size.width}x${size.height} CSS viewport approximation`);
            await page.screenshot({ path: `${evidence}/before-${assisted ? "assisted" : "public"}-${language}-${size.width}.png`, fullPage: true });
          }
          await context.close(); return;
        }
        await page.locator(".clara-presets summary").click();
        await page.getByTestId("btn-preset-bed-4").waitFor();
        const input = page.getByTestId("input-chat-message");
        for (const size of [{ width: 1366, height: 768 }, { width: 1280, height: 720 }, { width: 1920, height: 1080 },
          { width: 1093, height: 614 }, { width: 911, height: 512 }, { width: 683, height: 384 }, { width: 390, height: 844 }, { width: 320, height: 640 }]) {
          await page.setViewportSize(size);
          await input.fill("Reviewable draft\nSecond line retained");
          const m = await measure(`${size.width}x${size.height} CSS viewport approximation`);
          assert.equal(m.overflow, false);
          assert.ok(m.input!.width >= Math.min(240, size.width - 112), JSON.stringify(m));
          assert.ok(m.transcript!.height >= 239, JSON.stringify(m));
          assert.equal(await input.inputValue(), "Reviewable draft\nSecond line retained");
          await page.getByTestId("button-attach-menu").click();
          await page.getByTestId("button-upload-document").waitFor();
          await page.keyboard.press("Escape");
          if ([1093, 911].includes(size.width)) {
            await page.evaluate(() => window.scrollTo(0, 0));
            await page.screenshot({ path: `${evidence}/after-${assisted ? "assisted" : "public"}-${language}-${size.width}.png`, fullPage: true });
          }
        }
        await page.setViewportSize({ width: 1366, height: 768 });
        if (assisted) {
          await page.getByRole("button", { name: "Collapse sidebar" }).click();
          await page.waitForTimeout(350);
          assert.equal((await measure("sidebar collapsed")).overflow, false);
          await page.getByRole("button", { name: "Expand sidebar" }).click();
          await page.waitForTimeout(350);
        }
        await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
        await page.waitForTimeout(350);
        const largeText = await measure("200% root text enlargement, not browser zoom");
        assert.equal(largeText.overflow, false, JSON.stringify(largeText));
        await page.getByTestId("btn-preset-bed-4").scrollIntoViewIfNeeded();
        await page.setViewportSize({ width: 683, height: 384 });
        await page.waitForTimeout(350); // dashboard margin/width transitions must settle
        const enlarged = await measure("200% root text at 683x384 reflow");
        assert.equal(enlarged.overflow, false, JSON.stringify(enlarged));
        await page.setViewportSize({ width: 1366, height: 768 });
        await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
        await page.getByTestId("tab-room-living").click();
        await page.getByTestId("btn-plus-chairs").click();
        await page.getByTestId("tab-room-all").click();
        await page.getByTestId("btn-preset-bed-0").click();
        await input.focus();
        await input.fill("Keyboard multiline");
        await input.press("Shift+Enter");
        await input.press("a");
        assert.match(await input.inputValue(), /\na$/);
        await page.keyboard.press("Tab");
        await page.getByTestId("button-microphone").focus();
        await page.keyboard.press("Tab");
        assert.equal(await page.getByTestId("button-send-message").evaluate(el => el === document.activeElement), true);
        chatMode = "error";
        await input.fill("Retain failed message");
        await page.getByTestId("button-send-message").click();
        await page.getByTestId("clara-chat-error").waitFor();
        assert.equal(await input.inputValue(), "Retain failed message");
        chatMode = "ok";
        for (let i = 0; i < 3; i++) {
          await input.fill(`Synthetic message ${i}\n${"Furniture ".repeat(20)}`);
          await input.press("Enter");
          await page.waitForFunction(() => !(document.querySelector('[data-testid="input-chat-message"]') as HTMLTextAreaElement)?.disabled);
        }
        const transcript = page.getByTestId("clara-transcript");
        assert.equal(await transcript.evaluate(el => el.scrollWidth <= el.clientWidth), true);
        await transcript.evaluate(el => { el.scrollTop = 20; });
        await page.setViewportSize({ width: 1280, height: 720 });
        await page.waitForTimeout(100);
        assert.ok(await transcript.evaluate(el => el.scrollTop < 80), "resize must not jump older history to latest");
        await page.getByTestId("button-microphone").click();
        await page.getByTitle(language === "es" ? "Detener grabación" : "Stop recording").waitFor();
        await page.getByTestId("button-microphone").click();
        await page.waitForFunction(() => !(document.querySelector('[data-testid="button-attach-menu"]') as HTMLButtonElement).disabled);
        await page.getByTestId("input-document-upload").setInputFiles({ name: "inventory.csv", mimeType: "text/csv", buffer: Buffer.from("name,quantity\nChair,1") });
        await page.waitForFunction(() => !(document.querySelector('[data-testid="button-attach-menu"]') as HTMLButtonElement).disabled);
        await next.click();
        await page.getByTestId("textarea-client-notes").waitFor();
        await page.getByTestId("textarea-client-notes").fill("Retained layout notes");
        assert.equal(await page.locator("#existing-storage-area").inputValue(), "10");
        await page.screenshot({ path: `${evidence}/services-${assisted ? "assisted" : "public"}-${language}.png`, fullPage: true });
        await next.click();
        await page.getByTestId("driving-route-summary").waitFor();
        assert.match(await page.locator("body").innerText(), /Retained layout notes/);
        await page.screenshot({ path: `${evidence}/review-${assisted ? "assisted" : "public"}-${language}.png`, fullPage: true });
        if (assisted) {
          await page.getByTestId("button-submit-quote").click();
          await page.getByRole("heading", { name: language === "es" ? "Solicitud de mudanza guardada" : "Moving request saved" }).waitFor();
          await page.screenshot({ path: `${evidence}/completion-assisted-${language}.png`, fullPage: true });
        }
        assert.ok(writes.length > 0);
        // Remount the real picker in every catalog state, without contacting a provider.
        for (const mode of ["loading", "empty", "failed"]) {
          catalogMode = mode; submitted = false;
          await page.goto("about:blank"); // a distinct draft visit, not the saved receipt history entry
          await page.goto(url); await page.getByTestId("input-quote-from-address").waitFor();
          await next.click(); if (!assisted) await next.click();
          if (mode === "loading") {
            await page.getByTestId("inventory-loading").waitFor();
            await page.getByTestId("tab-room-living").waitFor();
          } else await page.getByTestId(mode === "failed" ? "inventory-catalog-error" : "inventory-catalog-empty").waitFor();
          if (mode === "failed") {
            catalogMode = "loaded";
            await page.getByRole("button", { name: language === "es" ? "Reintentar catálogo" : "Retry catalog" }).click();
            await page.getByTestId("tab-room-living").waitFor();
          }
        }
        if (assisted) {
          await page.goto(`${origin}/admin/dashboard/quotes/assisted?lang=${language}`);
          await page.getByRole("heading", { name: language === "es" ? "Crear cotización asistida" : "Create assisted quote" }).waitFor();
          assert.equal(await page.getByRole("button", { name: language === "es" ? "Empezar cotización" : "Start quote", exact: true }).isDisabled(), true);
          await page.screenshot({ path: `${evidence}/identity-assisted-${language}.png`, fullPage: true });
        }
        assert.deepEqual(errors, []); assert.deepEqual(external, []);
        await context.close();
      });
    }
    await writeFile(`${evidence}/${baseline ? "before" : "after"}-measurements.json`, JSON.stringify(measurements, null, 2));
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

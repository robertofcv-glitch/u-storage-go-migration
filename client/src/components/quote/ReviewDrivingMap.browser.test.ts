import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";
import { savedRouteIdentity } from "../../../../shared/reviewDrivingRoute";

test("saved driving map follows saved identity, ignores drafts, retries explicitly, and stays accessible", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "review-driving-map-browser-"));
  const app = express();
  const server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    define: { "import.meta.env.VITE_GOOGLE_MAPS_API_KEY": JSON.stringify("") },
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/ReviewDrivingMap.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const identityA = savedRouteIdentity("Saved origin A", "Saved destination A", {
    from: { branchId: "warehouse-A", placeId: null, branch: { address: "Saved origin A", googlePlaceId: "" } },
    to: { branchId: null, placeId: null, branch: null },
  } as any);
  const identityB = savedRouteIdentity("Saved origin B", "Saved destination B", {
    from: { branchId: "warehouse-B", placeId: null, branch: { address: "Saved origin B", googlePlaceId: "" } },
    to: { branchId: null, placeId: null, branch: null },
  } as any);
  const identityC = savedRouteIdentity("Saved origin C", "Saved destination C", {
    from: { branchId: "warehouse-C", placeId: null, branch: { address: "Saved origin C", googlePlaceId: "" } },
    to: { branchId: null, placeId: null, branch: null },
  } as any);
  let requestCount = 0;
  let releaseFirst!: () => void;
  let firstStarted!: () => void;
  const firstStartedPromise = new Promise<void>(resolve => { firstStarted = resolve; });
  const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
  const runtimeErrors: string[] = [];

  await context.route("**/api/admin/quotes/map-fixture/review-route", async route => {
    requestCount++;
    if (requestCount === 1) {
      firstStarted();
      await firstGate;
      return route.fulfill({ json: {
        quoteId: "map-fixture", endpointIdentity: identityA, success: true,
        path: [{ lat: 32.53, lng: -117.02 }, { lat: 25.68, lng: -100.31 }],
        distanceKm: 999.2, durationMinutes: 720, departureTime: "2030-07-16T15:30:00.000Z", timeZone: "America/Mexico_City",
      } });
    }
    if (requestCount === 3) return route.fulfill({ status: 429, json: { code: "RATE_LIMITED" } });
    const isB = requestCount === 2;
    const isC = requestCount === 4;
    return route.fulfill({ json: {
      quoteId: "map-fixture", endpointIdentity: isB ? identityB : isC ? identityC : identityA, success: true,
      path: isB
        ? [{ lat: 19.43, lng: -99.13 }, { lat: 19.45, lng: -99.10 }, { lat: 20.67, lng: -103.35 }]
        : isC
          ? [{ lat: 21.16, lng: -86.85 }, { lat: 20.67, lng: -103.35 }]
        : [{ lat: 32.53, lng: -117.02 }, { lat: 25.68, lng: -100.31 }],
      distanceKm: isB ? 43.7 : isC ? 67.1 : 1876.4, durationMinutes: isB ? 62 : isC ? 85 : 1415,
      departureTime: "2030-07-16T15:30:00.000Z", timeZone: "America/Mexico_City",
    } });
  });
  const page = await context.newPage();
  page.on("pageerror", error => runtimeErrors.push(error.message));
  await page.addInitScript(() => {
    // tsx's esbuild preserves class names through this helper. Playwright
    // serializes the callback, not the surrounding module helper.
    (window as any).__name = new Function("return arguments[0]");
    const stats: any = { polylines: [], markers: [], detached: 0, cleared: 0, mapConstructions: 0, fits: [], throwMapOnce: true };
    const win = window as any;
    win.__mapStats = stats;
    win.google = { maps: {
      SymbolPath: { CIRCLE: "CIRCLE" },
      Map: class {
        constructor() {
          stats.mapConstructions++;
          if (stats.throwMapOnce) { stats.throwMapOnce = false; throw new Error("native map initialization failed"); }
        }
        fitBounds(bounds: any) { stats.fits.push(bounds.points); }
      },
      LatLngBounds: class { points: unknown[] = []; extend(point: unknown) { this.points.push(point); } },
      Polyline: class {
        constructor(options: any) { stats.polylines.push(options.path); }
        setMap(map: any) { if (map === null) stats.detached++; }
      },
      Marker: class {
        constructor(options: any) { stats.markers.push(options); }
        setMap(map: any) { if (map === null) stats.detached++; }
      },
      event: { clearInstanceListeners() { stats.cleared++; } },
    } };
  });
  page.setDefaultTimeout(15000);
  const base = `http://127.0.0.1:${address.port}/`;
  try {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await firstStartedPromise;
    await page.getByLabel("Draft origin address").fill("Unsaved editor address");
    assert.equal(requestCount, 1, "draft edits do not change saved route query identity");
    await page.getByRole("button", { name: "Cancel address edits" }).click();
    assert.equal(requestCount, 1, "canceling an unsaved edit does not refetch saved route evidence");

    await page.getByRole("button", { name: "Save a different route" }).click();
    await page.getByText("43.7 km", { exact: true }).waitFor();
    assert.equal(requestCount, 2, "the changed saved identity gets its own request");
    await page.getByRole("alert").getByRole("button", { name: "Retry Google Maps" }).click();
    await page.getByLabel("Accessible driving route summary").waitFor();
    await page.waitForFunction(() => (window as any).__mapStats.polylines.length === 1).catch(async error => {
      console.log("Native Maps mock state:", await page.evaluate(() => (window as any).__mapStats));
      console.log("Map failure:", await page.getByRole("alert").allTextContents(), runtimeErrors);
      throw error;
    });
    assert.deepEqual(await page.evaluate(() => (window as any).__mapStats.polylines), [[
      { lat: 19.43, lng: -99.13 }, { lat: 19.45, lng: -99.1 }, { lat: 20.67, lng: -103.35 },
    ]], "only the newly saved response draws a real polyline after a late old response");
    releaseFirst();
    await page.waitForTimeout(100);
    assert.deepEqual(await page.evaluate(() => (window as any).__mapStats.polylines).then((paths: unknown[]) => paths.length), 1);

    const map = page.locator('[id^="review-driving-map-"]');
    const box = await map.boundingBox();
    assert.ok(box && box.width < 390 && box.height >= 240 && box.height <= 260, "map fits the narrow viewport");
    assert.equal(await page.evaluate(() => (window as any).__mapStats.markers.length), 2);
    assert.match(await page.evaluate(() => (window as any).__mapStats.markers[0].title), /U-Storage · Warehouse B/);
    assert.deepEqual(await page.evaluate(() => (window as any).__mapStats.fits[0]), [
      { lat: 19.43, lng: -99.13 }, { lat: 19.45, lng: -99.1 }, { lat: 20.67, lng: -103.35 },
    ], "bounds include every route point, not just endpoints");
    const summary = page.getByLabel("Accessible driving route summary");
    await page.getByRole("button", { name: "Switch language" }).focus();
    await page.keyboard.press("Tab");
    assert.equal(await summary.evaluate(element => document.activeElement === element), true, "route summary is keyboard focusable");
    assert.match(await summary.innerText(), /America\/Mexico_City/);
    assert.match(await summary.innerText(), /Driving estimate only/);
    assert.doesNotMatch(await summary.innerText(), /appointment time|loading time/i);

    await page.getByRole("button", { name: "Close route step" }).click();
    await page.getByRole("button", { name: "Open route step" }).click();
    assert.equal(requestCount, 2, "reopening the same route reuses the in-memory identity cache");
    await page.waitForFunction(() => (window as any).__mapStats.polylines.length === 2);
    assert.ok(await page.evaluate(() => (window as any).__mapStats.detached >= 3 && (window as any).__mapStats.cleared >= 4),
      "native overlays and listeners cleaned on close");

    await page.getByRole("button", { name: "Toggle saved review lag" }).click();
    await page.getByText("Waiting for the review", { exact: false }).waitFor();
    assert.equal(await summary.count(), 0, "cached metrics cleared immediately while saved quote and review disagree");
    assert.equal(await page.locator('[id^="review-driving-map-"]').count(), 0);
    assert.equal(requestCount, 2, "a lagging saved review cannot request the old route");
    await page.getByRole("button", { name: "Toggle saved review lag" }).click();
    await summary.waitFor();

    await page.getByRole("button", { name: "Save a different route" }).click();
    await page.getByText("temporary limit", { exact: false }).waitFor();
    assert.equal(requestCount, 3);
    await page.getByRole("button", { name: "Retry route" }).click();
    await page.getByText("67.1 km", { exact: true }).waitFor();
    assert.equal(requestCount, 4, "route API retry is explicit and succeeds without automatic retries");
    await page.getByRole("button", { name: "Switch language" }).click();
    await page.getByLabel("Resumen accesible de la ruta de conducción").getByText("1 h 25 min", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Switch language" }).click();
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/review-driving-map-mobile.png", fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });
    const desktop = await map.boundingBox();
    assert.ok(desktop && desktop.width > 600 && desktop.height === 340);
    await page.screenshot({ path: "generated-artifacts/review-driving-map-desktop.png", fullPage: true });
    await page.getByRole("button", { name: "Toggle missing address" }).click();
    await page.getByText("A saved origin or destination address is missing", { exact: false }).waitFor();
    assert.equal(await summary.count(), 0);
    assert.equal(requestCount, 4);
    await page.getByRole("button", { name: "Toggle missing address" }).click();

    let failureCode = "NO_ROUTE";
    let secondCalls = 0;
    let releaseSecond!: () => void;
    let secondStarted!: () => void;
    const secondGate = new Promise<void>(resolve => { releaseSecond = resolve; });
    const started = new Promise<void>(resolve => { secondStarted = resolve; });
    await context.route("**/api/admin/quotes/second-quote/review-route", async route => {
      secondCalls++;
      if (secondCalls === 1) { secondStarted(); await secondGate; }
      await route.fulfill({ status: 503, json: { success: false, code: failureCode, distanceKm: null, durationMinutes: null } });
    });
    await page.getByRole("button", { name: "Switch quote" }).click();
    await started;
    assert.equal(await summary.count(), 0, "prior quote metrics disappear immediately");
    await page.getByRole("button", { name: "Switch quote" }).click();
    await page.getByText("67.1 km", { exact: true }).waitFor();
    releaseSecond();
    await page.waitForTimeout(50);
    assert.equal(await page.getByText("67.1 km", { exact: true }).isVisible(), true, "late prior quote response cannot restore its view");
    await page.getByRole("button", { name: "Switch quote" }).click();
    await page.getByText("Google found no driving route", { exact: false }).waitFor();
    assert.equal(await summary.count(), 0);
    failureCode = "ROUTES_NOT_ENABLED";
    await page.getByRole("button", { name: "Retry route" }).click();
    await page.getByText("Google Routes needs configuration.", { exact: false }).waitFor();
    failureCode = "PROVIDER_UNAVAILABLE";
    await page.getByRole("button", { name: "Retry route" }).click();
    await page.getByText("The saved route could not be verified.", { exact: true }).waitFor();
    assert.equal(secondCalls, 3);
    assert.equal(await summary.count(), 0, "failures never show invented successful metrics");
    await page.getByRole("button", { name: "Switch quote" }).click();
    await page.getByText("67.1 km", { exact: true }).waitFor();
    await page.evaluate(() => (window as any).gm_authFailure());
    await page.getByRole("alert").getByText("Google did not authorize the map.", { exact: false }).waitFor();
    assert.equal(await page.getByText("67.1 km", { exact: true }).isVisible(), true, "verified route summary is still available when browser map fails");
    assert.equal(requestCount, 4, "browser authorization failure does not call Routes again");
    assert.deepEqual(runtimeErrors, []);

    // A separate browser page exercises the real shared loader's missing-key
    // path, rather than pretending a failed route is a browser-map failure.
    const plain = await context.newPage();
    let plainRequests = 0;
    await plain.route("**/api/admin/quotes/map-fixture/review-route", route => {
      plainRequests++;
      return route.fulfill({ json: {
        quoteId: "map-fixture", endpointIdentity: identityA, success: true,
        path: [{ lat: 19.43, lng: -99.13 }, { lat: 19.45, lng: -99.10 }],
        distanceKm: 12.5, durationMinutes: 25, departureTime: "2030-07-16T14:00:00Z", timeZone: "America/Mexico_City",
      } });
    });
    await plain.goto(base);
    await plain.getByRole("alert").getByText("VITE_GOOGLE_MAPS_API_KEY is missing.", { exact: false }).waitFor();
    await plain.getByRole("button", { name: "Retry Google Maps" }).click();
    await plain.getByRole("alert").getByText("Do not use the server key.", { exact: false }).waitFor();
    assert.equal(plainRequests, 1, "browser-loader retry reuses the matched route without another Routes call");
    await plain.close();
  } finally {
    releaseFirst();
    await context.close();
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

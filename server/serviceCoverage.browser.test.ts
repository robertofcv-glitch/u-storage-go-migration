import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import express from "express";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

const geometry = {
  type: "MultiPolygon",
  coordinates: [[[[-99.4, 19.2], [-99.1, 19.2], [-99.1, 19.5], [-99.4, 19.5], [-99.4, 19.2]]]],
};

const syntheticGoogleMaps = `
(() => {
  const env = window.__nativeGoogleMaps = { maps: [], markers: [] };
  class LatLng { constructor(lat, lng) { this._lat=lat; this._lng=lng; } lat(){return this._lat;} lng(){return this._lng;} }
  class Path {
    constructor(values=[]) { this.values=values.map(p => p instanceof LatLng ? p : new LatLng(p.lat,p.lng)); this.listeners={}; }
    getLength(){return this.values.length;}
    getAt(i){return this.values[i];}
    addListener(name, fn){(this.listeners[name] ||= []).push(fn); return {remove(){}};}
  }
  class Map {
    constructor(node, options){ this.node=node; this.options=options; this.listeners={}; this.polygons=[]; this.markers=[]; this.node.dataset.fakeGoogleMap="rendered"; env.maps.push(this); env.lastMap=this; }
    addListener(name,fn){(this.listeners[name] ||= []).push(fn); return {remove(){}};}
    fire(name,event){(this.listeners[name] || []).forEach(fn=>fn(event));}
    fitBounds(bounds){this.bounds=bounds;}
    panTo(point){this.center=point;}
  }
  class Polygon {
    constructor(options){this.options=options;this.path=new Path(options.paths || []);this.map=options.map;this.map?.polygons.push(this);}
    getPath(){return this.path;}
    setMap(map){this.map=map;}
  }
  class Polyline {
    constructor(options){this.options=options;this.map=options.map;}
    setMap(map){this.map=map;}
  }
  class Marker {
    constructor(options){this.options=options;this.map=options.map;this.map?.markers.push(this);env.markers.push(this);}
    setMap(map){this.map=map;}
  }
  class OverlayView {
    setMap(map){this.map=map;if(map){this.onAdd?.();this.draw?.();}else this.onRemove?.();}
    getPanes(){return {floatPane:this.map.node};}
    getProjection(){return {fromLatLngToDivPixel(){return {x:120,y:80};}};}
  }
  class LatLngBounds { constructor(){this.points=[];} extend(point){this.points.push(point);} }
  window.google={maps:{Map,Polygon,Polyline,Marker,OverlayView,LatLng,LatLngBounds,SymbolPath:{CIRCLE:"circle"}}};
})();
`;

test("service-area recovery map, stale autocomplete protection, and native admin editor actions (synthetic Maps fixture)", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-area-browser-"));
  const app = express();
  const server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const priorKey = process.env.VITE_GOOGLE_MAPS_API_KEY;
  process.env.VITE_GOOGLE_MAPS_API_KEY = "synthetic-browser-only";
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
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/coverage/Coverage.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });

  let draftGeometry: any = null;
  let revision = 8;
  let draftVersion = 0;
  let publishCalls = 0;
  const cityState = () => ({
    revision, enabled: false, allowIntercity: false, draftVersion, publishedVersion: 1,
    draft: draftGeometry,
    published: geometry,
    audit: [],
    branches: [{ id: "branch-1", name: "Centro", address: "Branch Plaza", lat: 19.35, lng: -99.25, googlePlaceId: "branch-place", cityId: "test-city" }],
  });
  const routeApi = async (route: any, stale = false) => {
    const url = new URL(route.request().url());
    if (url.hostname === "maps.googleapis.com") return route.fulfill({ status: 200, contentType: "application/javascript", body: syntheticGoogleMaps });
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname === "/api/places/autocomplete") {
      const input = url.searchParams.get("input") || "";
      if (stale && input === "Old address") await new Promise(resolve => setTimeout(resolve, 450));
      const description = input === "New address" ? "New Street, Test City" : input === "Old address" ? "Old Street, Test City" : "Outside Street, Test City";
      const placeId = input === "New address" ? "place-new" : input === "Old address" ? "place-old" : "place-outside";
      return route.fulfill({ json: { suggestions: [{ placeId, description, mainText: description.split(",")[0], secondaryText: "Test City" }] } });
    }
    if (url.pathname.startsWith("/api/places/details/")) {
      return route.fulfill({ json: { location: { latitude: 19.31, longitude: -99.31 } } });
    }
    if (url.pathname === "/api/coverage/check") {
      return route.fulfill({ status: 422, json: {
        ok: false, code: "COVERAGE_OUTSIDE", revision: 14, enabled: true,
        from: { point: { lat: 19.31, lng: -99.31 }, cityId: "test-city", cityName: "Test City", timezone: "America/Mexico_City" },
        to: { point: { lat: 19.35, lng: -99.25 }, cityId: "test-city", cityName: "Test City", timezone: "America/Mexico_City" },
      } });
    }
    if (url.pathname === "/api/coverage") return route.fulfill({ json: {
      revision: 14, enabled: true, allowIntercity: false, ready: true,
      cities: [{ id: "test-city", name: "Test City", nameEs: "Ciudad Prueba", timezone: "America/Mexico_City", geometry }],
      branches: [{ id: "branch-1", name: "Centro", address: "Branch Plaza", lat: 19.35, lng: -99.25, googlePlaceId: "branch-place", cityId: "test-city" }],
    } });
    if (url.pathname === "/api/admin/cities/test-city/coverage" && route.request().method() === "GET") {
      return route.fulfill({ json: cityState() });
    }
    if (url.pathname === "/api/admin/cities/test-city/coverage" && route.request().method() === "PUT") {
      const body = route.request().postDataJSON();
      assert.ok(body.expectedRevision === revision);
      draftGeometry = body.geometry; revision++; draftVersion++;
      return route.fulfill({ json: cityState() });
    }
    if (url.pathname === "/api/admin/cities/test-city/coverage/preview") {
      return route.fulfill({ json: { includedBranches: [{ id: "branch-1", name: "Centro" }], excludedBranches: [], editableQuoteCount: 2, immutableCommitmentsPreserved: true } });
    }
    if (url.pathname === "/api/admin/cities/test-city/coverage/publish") {
      publishCalls++;
      return route.fulfill({ json: cityState() });
    }
    if (url.pathname === "/api/admin/cities/test-city/coverage/test") {
      return route.fulfill({ json: { ok: true, inside: true } });
    }
    return route.fulfill({ json: {} });
  };

  try {
    for (const lang of ["en", "es"]) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const pageErrors: string[] = [];
      page.on("pageerror", error => pageErrors.push(error.message));
      await page.route("**/*", route => routeApi(route));
      await page.goto(`${base}/?lang=${lang}`);
      const input = page.getByTestId("coverage-address-input");
      await input.fill("Outside address");
      await page.getByTestId("suggestion-place-outside").click();
      const viewArea = page.getByRole("button", { name: lang === "es" ? "Ver área de servicio" : "View service area" });
      await viewArea.waitFor();
      await viewArea.click();
      const dialog = page.getByTestId("coverage-recovery-dialog");
      await dialog.waitFor();
      await page.getByTestId("coverage-recovery-map").waitFor({ state: "attached" });
      await page.waitForFunction(() => document.querySelector('[data-testid="coverage-recovery-map"]')?.dataset.fakeGoogleMap === "rendered");
      assert.match(await dialog.innerText(), lang === "es" ? /fuera del área/ : /outside the service area/);
      assert.match(await dialog.innerText(), lang === "es" ? /misma ciudad/ : /same covered city/);
      assert.ok(await dialog.getByText(lang === "es" ? "Ciudad Prueba" : "Test City", { exact: true }).count() > 0, "published city labels render");
      const bounds = await dialog.boundingBox();
      assert.ok(bounds && bounds.width >= 389 && bounds.height >= 843, "recovery dialog is fullscreen on a phone viewport");
      const counts = await page.evaluate(() => ({
        markers: (window as any).__nativeGoogleMaps?.lastMap?.markers?.length || 0,
        polygons: (window as any).__nativeGoogleMaps?.lastMap?.polygons?.length || 0,
      }));
      assert.equal(counts.polygons, 1, "published coverage polygon is shaded");
      assert.equal(counts.markers, 3, "official branch and both resolved endpoint pins render");
      if (lang === "es") await page.keyboard.press("Escape");
      else await dialog.getByRole("button", { name: "Back to my quote" }).click();
      await page.waitForFunction(() => !document.querySelector('[data-testid="coverage-recovery-dialog"]'));
      assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement)?.innerText), lang === "es" ? "Ver área de servicio" : "View service area", "focus returns to the explicit map action");
      assert.equal(await page.getByTestId("retained-address").innerText(), "Outside Street, Test City", "failed coverage leaves selected quote address intact");
      assert.deepEqual(pageErrors, []);
      await context.close();
    }

    const staleContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const stalePage = await staleContext.newPage();
    await stalePage.route("**/*", route => routeApi(route, true));
    await stalePage.goto(`${base}/?lang=en`);
    const staleInput = stalePage.getByTestId("coverage-address-input");
    await staleInput.fill("Old address");
      await stalePage.waitForRequest(request => request.url().includes("/api/places/autocomplete") && request.url().includes("Old"));
    await staleInput.fill("New address");
    await stalePage.getByTestId("suggestion-place-new").waitFor();
    await stalePage.waitForTimeout(550);
    assert.equal(await stalePage.getByTestId("suggestion-place-old").count(), 0, "late autocomplete results cannot replace newer input");
    assert.equal(await stalePage.getByTestId("retained-address").innerText(), "New address");
    await staleContext.close();

    const editorContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const editorPage = await editorContext.newPage();
    const editorErrors: string[] = [];
    editorPage.on("pageerror", error => editorErrors.push(error.message));
    await editorPage.route("**/*", route => routeApi(route));
    await editorPage.goto(`${base}/?lang=en`);
    await editorPage.getByRole("button", { name: "Open editor" }).click();
    await editorPage.getByTestId("admin-coverage-map").waitFor();
    const publishedStyle = await editorPage.evaluate(`(() => {
      const map = window.__nativeGoogleMaps.lastMap;
      return map.polygons.filter(p => p.map === map).map(p => ({ color: p.options.fillColor, editable: p.options.editable }));
    })()`);
    assert.deepEqual(publishedStyle, [{ color: "#7252a3", editable: false }], "published coverage is shown with a distinct non-editable style");
    await editorPage.getByRole("button", { name: "Draw area" }).click();
    await editorPage.waitForFunction(() => Boolean((window as any).__nativeGoogleMaps?.lastMap));
    await editorPage.evaluate(`(() => {
      const map = window.__nativeGoogleMaps.lastMap;
      const point = (lat, lng) => ({ lat: () => lat, lng: () => lng });
      map.fire("click", { latLng: point(19.25, -99.35) });
      map.fire("click", { latLng: point(19.25, -99.2) });
      map.fire("click", { latLng: point(19.4, -99.2) });
      map.fire("dblclick", {});
    })()`);
    await editorPage.getByRole("button", { name: "Delete area 1" }).waitFor();
    const layeredStyles = await editorPage.evaluate(`(() => {
      const map = window.__nativeGoogleMaps.lastMap;
      return map.polygons.filter(p => p.map === map).map(p => p.options.fillColor);
    })()`);
    assert.ok(layeredStyles.includes("#7252a3") && layeredStyles.includes("#f58a31"), "published and edited draft overlays remain visually distinct");
    await editorPage.getByRole("button", { name: "Delete area 1" }).click();
    await editorPage.getByRole("button", { name: "Draw area" }).click();
    await editorPage.evaluate(`(() => {
      const map = window.__nativeGoogleMaps.lastMap;
      const point = (lat, lng) => ({ lat: () => lat, lng: () => lng });
      map.fire("click", { latLng: point(19.25, -99.35) });
      map.fire("click", { latLng: point(19.25, -99.2) });
      map.fire("click", { latLng: point(19.4, -99.2) });
      map.fire("dblclick", {});
    })()`);
    await editorPage.getByRole("button", { name: "Save draft" }).click();
    await editorPage.getByRole("button", { name: "Review impact" }).click();
    await editorPage.getByText(/immutable commitments preserved: Yes/).waitFor();
    await editorPage.getByRole("button", { name: "Confirm and publish" }).click();
    await editorPage.waitForFunction(() => (window as any).__nativeGoogleMaps?.lastMap?.polygons?.some((polygon: any) => polygon.options.editable === true));
    assert.equal(publishCalls, 1, "publish occurs only after explicit impact review");
    assert.ok(draftGeometry?.coordinates?.length === 1, "newly drawn MultiPolygon geometry is serialized and saved");
    assert.deepEqual(editorErrors, []);
    await editorContext.close();
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
    if (priorKey === undefined) delete process.env.VITE_GOOGLE_MAPS_API_KEY;
    else process.env.VITE_GOOGLE_MAPS_API_KEY = priorKey;
  }
});

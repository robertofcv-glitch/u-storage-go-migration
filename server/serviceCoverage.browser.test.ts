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
    addListener(name, fn){(this.listeners[name] ||= []).push(fn); return {remove:()=>{this.listeners[name]=this.listeners[name].filter(item=>item!==fn);}};}
    fire(name, ...args){(this.listeners[name] || []).slice().forEach(fn=>fn(...args));}
    insertAt(index, value){this.values.splice(index,0,value instanceof LatLng?value:new LatLng(value.lat,value.lng));this.fire("insert_at",index);}
    setAt(index, value){this.values[index]=value instanceof LatLng?value:new LatLng(value.lat,value.lng);this.fire("set_at",index);}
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
    constructor(options){this.options=options;this.map=options.map;this.listeners={};this.map?.markers.push(this);env.markers.push(this);}
    addListener(name,fn){(this.listeners[name] ||= []).push(fn);return {remove:()=>{this.listeners[name]=this.listeners[name].filter(item=>item!==fn);}};}
    fire(name){(this.listeners[name]||[]).slice().forEach(fn=>fn());}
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
    define: { "import.meta.env.VITE_GOOGLE_MAPS_API_KEY": '(window.__missingBrowserKey ? "" : "synthetic-browser-only")' },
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
  let previewCalls = 0;
  let testCalls = 0;
  let putCalls = 0;
  let saveFailure = 0;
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
      const descriptions: Record<string, string> = {
        "New address": "New Street, Test City", "Old address": "Old Street, Test City",
        "Unresolved address": "Unresolved address, Test City", "Provider issue": "Provider issue, Test City",
        "Unknown error": "Unknown error, Test City",
      };
      const description = descriptions[input] || "Outside Street, Test City";
      const placeId = input === "New address" ? "place-new" : input === "Old address" ? "place-old" : input === "Unresolved address" ? "place-unresolved" : input === "Provider issue" ? "place-provider" : input === "Unknown error" ? "place-unknown" : "place-outside";
      return route.fulfill({ json: { suggestions: [{ placeId, description, mainText: description.split(",")[0], secondaryText: "Test City" }] } });
    }
    if (url.pathname.startsWith("/api/places/details/")) {
      return route.fulfill({ json: { location: { latitude: 19.31, longitude: -99.31 } } });
    }
    if (url.pathname === "/api/coverage/check") {
      const body = route.request().postDataJSON();
      const address = String(body.fromAddress || "");
      if (address.includes("Unresolved")) return route.fulfill({ status: 422, json: { ok: false, code: "COVERAGE_UNRESOLVED", revision: 14, enabled: true } });
      if (address.includes("Provider")) return route.fulfill({ status: 503, json: { ok: false, code: "COVERAGE_PROVIDER_UNAVAILABLE", revision: 14, enabled: true } });
      if (address.includes("Unknown")) return route.fulfill({ status: 422, json: { ok: false, code: "UNRECOGNIZED_LOOKUP_FAILURE", revision: 14, enabled: true } });
      if (address.includes("New")) return route.fulfill({ json: { ok: true, enabled: true, revision: 14 } });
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
      putCalls++;
      if (saveFailure) return route.fulfill({status:saveFailure,json:{message:"Failed query SELECT private@example.test"}});
      const body = route.request().postDataJSON();
      assert.ok(body.expectedRevision === revision);
      draftGeometry = body.geometry; revision++; draftVersion++;
      return route.fulfill({ json: cityState() });
    }
    if (url.pathname === "/api/admin/cities/test-city/coverage/preview") {
      previewCalls++;
      return route.fulfill({ json: { includedBranches: [{ id: "branch-1", name: "Centro" }], excludedBranches: [], editableQuoteCount: 2, immutableCommitmentsPreserved: true } });
    }
    if (url.pathname === "/api/admin/cities/test-city/coverage/publish") {
      publishCalls++;
      return route.fulfill({ json: cityState() });
    }
    if (url.pathname === "/api/admin/cities/test-city/coverage/test") {
      testCalls++;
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
       assert.equal(await page.getByTestId("retained-address").innerText(), "Outside Street, Test City", "confirmed outside result preserves the selected address text");
       const outsideNotice = page.getByRole("status").filter({ hasText: lang === "es" ? /fuera del área de servicio/ : /outside the service area/ });
       await outsideNotice.waitFor();
       assert.equal(await outsideNotice.locator('a[href="tel:8009660000"]').count(), 1, "confirmed outside input notice links to the existing Commercial telephone channel");
       await outsideNotice.getByRole("button", { name: lang === "es" ? "Cambiar dirección" : "Change address" }).click();
       assert.equal(await input.evaluate(element => element === document.activeElement), true, "change-address action returns focus to the retained address input");
       await outsideNotice.getByRole("button", { name: lang === "es" ? "Ver área de servicio" : "View service area" }).click();
       const dialog = page.getByTestId("coverage-recovery-dialog");
       await dialog.waitFor();
       await page.getByTestId("coverage-recovery-map").waitFor({ state: "attached" });
       await page.waitForFunction(() => document.querySelector('[data-testid="coverage-recovery-map"]')?.dataset.fakeGoogleMap === "rendered");
       assert.match(await dialog.innerText(), lang === "es" ? /fuera del área/ : /outside the service area/);
       assert.match(await dialog.innerText(), lang === "es" ? /misma ciudad/ : /same covered city/);
       assert.equal(await dialog.locator('a[href="tel:8009660000"]').count(), 1, "confirmed outside recovery dialog includes the Commercial telephone contact");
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
    await staleInput.fill("Outside address");
    await stalePage.getByTestId("suggestion-place-outside").click();
    const staleOutsideNotice = stalePage.getByRole("status").filter({ hasText: /outside the service area/ });
    await staleOutsideNotice.waitFor();
    assert.equal(await staleOutsideNotice.locator('a[href="tel:8009660000"]').count(), 1);
    await staleInput.fill("New address");
    await stalePage.getByTestId("suggestion-place-new").click();
    await stalePage.waitForFunction(() => !Array.from(document.querySelectorAll('[role="status"]')).some(node => /outside the service area/i.test(node.textContent || "")));
    assert.equal(await stalePage.locator('a[href="tel:8009660000"]').count(), 0, "successful new selection clears the previous outside denial and Commercial contact");

    for (const scenario of [
      { query: "Unresolved address", id: "place-unresolved" },
      { query: "Provider issue", id: "place-provider" },
      { query: "Unknown error", id: "place-unknown" },
    ]) {
      await staleInput.fill(scenario.query);
      await stalePage.getByTestId(`suggestion-${scenario.id}`).waitFor();
      await stalePage.getByTestId(`suggestion-${scenario.id}`).click();
      await stalePage.waitForTimeout(100);
      assert.equal(await stalePage.locator('a[href="tel:8009660000"]').count(), 0, `${scenario.query} is not presented as an outside-area denial`);
      assert.equal(await stalePage.getByRole("status").filter({ hasText: /outside the service area/i }).count(), 0, `${scenario.query} does not show outside-area language`);
    }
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
    })()`);
    assert.equal(await editorPage.getByRole("button", { name: /Save draft/ }).isDisabled(), true, "save is disabled while geometry is pending");
    const pendingRequests = { putCalls, previewCalls, testCalls, publishCalls };
    await editorPage.getByPlaceholder("Enter a full address").fill("Test address");
    assert.equal(await editorPage.getByRole("button", { name: "Check" }).isDisabled(), true, "address test is guarded while a polygon is pending");
    assert.equal(await editorPage.getByRole("button", { name: /Review impact/ }).isDisabled(), true, "impact review is disabled while geometry is pending");
    assert.deepEqual({ putCalls, previewCalls, testCalls, publishCalls }, pendingRequests, "pending geometry cannot call persistence, preview, address test, or publication");
    await editorPage.getByRole("button", { name: /Close polygon/ }).waitFor();
    await editorPage.evaluate(() => {
      const map = (window as any).__nativeGoogleMaps.lastMap;
      const start = map.markers.find((marker: any) => marker.map === map && /close the area/i.test(marker.options.title));
      if (!start) throw new Error("distinct pending start marker was not rendered");
      start.fire("click");
    });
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
    })()`);
    await editorPage.getByRole("button", { name: /Close polygon/ }).click();
    const mvcEditResult = await editorPage.evaluate(() => {
      const map = (window as any).__nativeGoogleMaps.lastMap;
      const polygon = map.polygons.find((candidate: any) => candidate.map === map && candidate.options.editable);
      const identity = polygon;
      (window as any).__editedCoveragePolygon = polygon;
      polygon.path.insertAt(3, { lat: 19.325, lng: -99.275 }); // midpoint on the closing edge
      polygon.path.setAt(1, { lat: 19.255, lng: -99.2 }); // native vertex drag
      return { sameObject: map.polygons.includes(identity) && identity === polygon, pathLength: polygon.path.getLength() };
    });
    assert.deepEqual(mvcEditResult, { sameObject: true, pathLength: 4 }, "native MVC midpoint insertion and vertex edits preserve polygon identity");
    await editorPage.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.equal(await editorPage.evaluate(() => {
      const map=(window as any).__nativeGoogleMaps.lastMap;
      return map.polygons.find((p:any)=>p.map===map&&p.options.editable)===(window as any).__editedCoveragePolygon;
    }),true,"React synchronization does not recreate the active polygon after the native edit");
    const invalidWritesBefore = putCalls;
    await editorPage.evaluate(() => {
      const polygon=(window as any).__editedCoveragePolygon;
      polygon.path.setAt(3,polygon.path.getAt(0));
    });
    await editorPage.getByRole("button", { name: /Save draft/ }).click();
    await editorPage.getByRole("status").filter({hasText:/zero-length edge/}).waitFor();
    assert.equal(putCalls,invalidWritesBefore,"a duplicate closing vertex cannot be silently serialized as a smaller valid polygon");
    await editorPage.evaluate(() => {
      const polygon = (window as any).__nativeGoogleMaps.lastMap.polygons.find((candidate: any) => candidate.map && candidate.options.editable);
      polygon.path.setAt(1, { lat: 19.4, lng: -99.2 });
      polygon.path.setAt(2, { lat: 19.4, lng: -99.35 });
      polygon.path.setAt(3, { lat: 19.25, lng: -99.2 });
    });
    await editorPage.getByRole("button", { name: /Save draft/ }).click();
    await editorPage.getByRole("status").filter({ hasText: /crosses itself/ }).waitFor();
    assert.equal(putCalls, invalidWritesBefore, "invalid local geometry is not persisted");
    await editorPage.evaluate(() => {
      const polygon = (window as any).__nativeGoogleMaps.lastMap.polygons.find((candidate: any) => candidate.map && candidate.options.editable);
      polygon.path.setAt(1, { lat: 19.255, lng: -99.2 });
      polygon.path.setAt(2, { lat: 19.4, lng: -99.2 });
      polygon.path.setAt(3, { lat: 19.325, lng: -99.275 });
    });
    const preservedPath=await editorPage.evaluate(() => (window as any).__editedCoveragePolygon.path.values.map((p:any)=>[p.lng(),p.lat()]));
    for (const status of [422,409,503]) {
      saveFailure=status;
      await editorPage.getByRole("button", { name: "Save draft" }).click();
      await editorPage.getByRole("status").filter({hasText:status===422?/server rejected the geometry/:status===409?/changed in another session/:/Changes were not saved/}).waitFor();
      assert.deepEqual(await editorPage.evaluate(() => (window as any).__editedCoveragePolygon.path.values.map((p:any)=>[p.lng(),p.lat()])),preservedPath);
      assert.doesNotMatch(await editorPage.locator("main").innerText(),/SELECT|private@example/);
    }
    saveFailure=0;
    await editorPage.getByRole("button", { name: "Save draft" }).click();
    await editorPage.getByRole("button", { name: "Review impact" }).click();
    await editorPage.getByText(/immutable commitments preserved: Yes/).waitFor();
    await editorPage.getByRole("button", { name: "Confirm and publish" }).click();
    await editorPage.waitForFunction(() => (window as any).__nativeGoogleMaps?.lastMap?.polygons?.some((polygon: any) => polygon.options.editable === true));
    assert.equal(publishCalls, 1, "publish occurs only after explicit impact review");
    assert.ok(draftGeometry?.coordinates?.length === 1, "newly drawn MultiPolygon geometry is serialized and saved");
    assert.equal(draftGeometry.coordinates[0][0].length, 5, "inserted midpoint and dragged corner persist in an explicitly closed GeoJSON ring");
    await editorPage.reload();
    await editorPage.getByRole("button", { name: "Open editor" }).click();
    await editorPage.waitForFunction(() => document.querySelector('[data-testid="admin-coverage-map"]')?.dataset.fakeGoogleMap === "rendered");
    const reloadedVertices = await editorPage.evaluate(() => {
      const polygon = (window as any).__nativeGoogleMaps.lastMap.polygons.find((candidate: any) => candidate.map && candidate.options.editable);
      return polygon.path.getLength();
    });
    assert.equal(reloadedVertices, 4, "reload restores every inserted and moved vertex as an editable draft");
    // Late authorization failures must not discard the unsaved local draft.
    await editorPage.getByRole("button", { name: "Draw area" }).click();
    await editorPage.evaluate(`(() => {
      const map = window.__nativeGoogleMaps.lastMap;
      const point = (lat, lng) => ({ lat: () => lat, lng: () => lng });
      map.fire("click", { latLng: point(19.3, -99.3) });
      map.fire("click", { latLng: point(19.3, -99.22) });
      map.fire("click", { latLng: point(19.38, -99.22) });
    })()`);
    await editorPage.getByRole("button", { name: /Close polygon/ }).click();
    await editorPage.getByRole("button", { name: "Delete area 2" }).waitFor();
    const localPaths = () => editorPage.evaluate(() => {
      const map = (window as any).__nativeGoogleMaps.lastMap;
      return map.polygons.filter((p: any) => p.map === map && p.options.editable).map((p: any) => p.path.values.map((point: any) => [point.lng(), point.lat()]));
    });
    const unsavedPaths = await localPaths();
    assert.equal(draftGeometry.coordinates.length, 1, "second local polygon has not been saved");
    const beforeRetry = await editorPage.getByText(/Current draft:/).innerText();
    await editorPage.evaluate(() => (window as any).gm_authFailure());
    await editorPage.getByRole("alert").getByText(/Google did not authorize/).waitFor();
    await editorPage.getByRole("button", { name: "Retry map" }).click();
    await editorPage.getByRole("alert").waitFor({ state: "detached" });
    assert.equal(await editorPage.getByText(/Current draft:/).innerText(), beforeRetry);
    assert.deepEqual(await localPaths(), unsavedPaths, "retry preserves exact unsaved vertices");
    assert.equal(await editorPage.evaluate(() => document.querySelectorAll('script[src*="maps.googleapis.com/maps/api/js"]').length), 1, "retry removes failed script instead of accumulating loaders");
    const retriedLayers = await editorPage.evaluate(() => {
      const map = (window as any).__nativeGoogleMaps.lastMap;
      return { polygons: map.polygons.filter((p: any) => p.map === map).length, markers: map.markers.filter((m: any) => m.map === map).length };
    });
    assert.deepEqual(retriedLayers, { polygons: 3, markers: 1 });
    await editorPage.getByPlaceholder("Search a city or place").fill("Bellas Artes");
    await editorPage.getByRole("button", { name: "Search", exact: true }).click();
    await editorPage.waitForFunction(() => (window as any).__nativeGoogleMaps.lastMap.center?.lat === 19.31);
    assert.deepEqual(editorErrors, []);
    await editorContext.close();

    const spanishEditorContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const spanishEditorPage = await spanishEditorContext.newPage();
    await spanishEditorPage.route("**/*", route => routeApi(route));
    await spanishEditorPage.goto(`${base}/?lang=es`);
    await spanishEditorPage.getByRole("button", { name: "Open editor" }).click();
    await spanishEditorPage.waitForFunction(() => document.querySelector('[data-testid="admin-coverage-map"]')?.dataset.fakeGoogleMap === "rendered");
    await spanishEditorPage.getByRole("button", { name: "Dibujar zona" }).click();
    await spanishEditorPage.evaluate(`(() => {
      const map = window.__nativeGoogleMaps.lastMap;
      const point = (lat, lng) => ({ lat: () => lat, lng: () => lng });
      map.fire("click", { latLng: point(19.2, -99.3) });
      map.fire("click", { latLng: point(19.2, -99.2) });
      map.fire("click", { latLng: point(19.2, -99.3) });
    })()`);
    assert.equal(await spanishEditorPage.getByRole("button", { name: /Cerrar polígono/ }).isDisabled(), true, "narrow Spanish editor keeps closure unavailable before three corners");
    await spanishEditorPage.getByRole("status").filter({ hasText: "Esa esquina ya existe" }).waitFor();
    assert.equal(await spanishEditorPage.getByRole("button", { name: "Cancelar zona" }).isVisible(), true, "narrow Spanish editor exposes an explicit cancel action");
    await spanishEditorPage.getByRole("button", { name: "Cancelar zona" }).click();
    assert.equal(await spanishEditorPage.getByRole("button", { name: "Eliminar zona 1" }).count(), 1, "canceling pending drawing preserves the saved zone");
    await spanishEditorContext.close();

    // Neither missing configuration nor failed provider startup can write coverage.
    for (const failure of ["missing", "network", "unavailable", "authorization", "timeout"]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      if (failure === "missing") await page.addInitScript(() => { (window as any).__missingBrowserKey = window.name !== "configured"; });
      if (failure === "timeout") await page.clock.install();
      let attempts = 0;
      let writes = 0;
      let reads = 0;
      let fail = true;
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", async route => {
        const request = route.request();
        if (request.url().includes("/api/admin/cities/test-city/coverage")) {
          if (request.method() === "GET") reads++;
          else writes++;
        }
        if (request.url().startsWith("https://maps.googleapis.com/")) {
          attempts++;
          if (fail && failure === "network") return route.abort();
          if (fail && failure === "unavailable") return route.fulfill({ contentType: "application/javascript", body: "/* no Maps namespace */" });
          if (fail && failure === "authorization") return route.fulfill({ contentType: "application/javascript", body: "window.gm_authFailure();" });
          if (fail && failure === "timeout") return; // held until the page closes
        }
        return routeApi(route);
      });
      await page.goto(`${base}/?lang=en`);
      await page.getByRole("button", { name: "Open editor" }).click();
      if (failure === "timeout") {
        await page.waitForFunction(() => document.querySelector('script[src*="maps.googleapis.com"]'));
        await page.clock.fastForward(20_001);
      }
      const alert = page.getByRole("alert");
      await alert.waitFor();
      assert.match(await alert.innerText(), failure === "missing" ? /VITE_GOOGLE_MAPS_API_KEY/ : failure === "authorization" ? /Google did not authorize/ : /Google Maps could not load/);
      assert.equal(await page.getByRole("button", { name: "Draw area" }).isDisabled(), true);
      if (failure === "missing") assert.equal(attempts, 0, "missing configuration never requests Google");
      if (failure === "timeout") await page.clock.resume();
      fail = false;
      await page.evaluate(() => { (window as any).__missingBrowserKey = false; });
      await page.getByRole("button", { name: "Retry map" }).click();
      if (failure === "missing") {
        await alert.getByText(/VITE_GOOGLE_MAPS_API_KEY/).waitFor();
        assert.equal(attempts, 0, "retry cannot configure a missing build-time key");
        // Simulate a newly configured Vite environment on a fresh document.
        await page.evaluate(() => { window.name = "configured"; });
        await page.reload();
        await page.getByRole("button", { name: "Open editor" }).click();
      }
      await alert.waitFor({ state: "detached", timeout: 5_000 }).catch(async error => {
        throw new Error(`${failure} retry failed (requests=${attempts}): ${await alert.innerText()}`, { cause: error });
      });
      await page.waitForFunction(() => document.querySelector('[data-testid="admin-coverage-map"]')?.dataset.fakeGoogleMap === "rendered", null, { timeout: 5_000 }).catch(async error => {
        throw new Error(`${failure} map not rendered (requests=${attempts}, errors=${errors.join(",")}): ${await page.locator("main").innerText()}`, { cause: error });
      });
      assert.equal(reads, failure === "missing" ? 2 : 1, "only a full page reload re-fetches saved coverage");
      assert.equal(writes, 0, "map retry never saves or publishes coverage");
      assert.equal(attempts, failure === "missing" ? 1 : 2);
      assert.deepEqual(errors, []);

      // Exercise the public consumer independently, including late failure recovery.
      await page.getByTestId("coverage-address-input").fill("Outside address");
      await page.getByTestId("suggestion-place-outside").click();
      await page.getByRole("button", { name: "View service area" }).click();
      const dialog = page.getByTestId("coverage-recovery-dialog");
      await page.waitForFunction(() => document.querySelector('[data-testid="coverage-recovery-map"]')?.dataset.fakeGoogleMap === "rendered");
      await page.evaluate(() => (window as any).gm_authFailure());
      await dialog.getByText("The map is unavailable", { exact: true }).waitFor();
      assert.match(await dialog.innerText(), /has not been classified as outside coverage/);
      await dialog.getByRole("button", { name: "Retry", exact: true }).click();
      await dialog.getByText("The map is unavailable", { exact: true }).waitFor({ state: "detached" });
      assert.equal(await page.getByTestId("retained-address").innerText(), "Outside Street, Test City");
      assert.equal(writes, 0);
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
    if (priorKey === undefined) delete process.env.VITE_GOOGLE_MAPS_API_KEY;
    else process.env.VITE_GOOGLE_MAPS_API_KEY = priorKey;
  }
});

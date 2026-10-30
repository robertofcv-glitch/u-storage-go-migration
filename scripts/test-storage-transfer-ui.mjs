// Browser-only synthetic journeys; all API requests are intercepted.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

const base = process.env.TEST_BASE_URL;
const source = await (await fetch(`${base}/src/components/quote/QuoteWizard.tsx`)).text();
const main = await (await fetch(`${base}/src/main.tsx`)).text();
const querySource = await (await fetch(`${base}/src/lib/queryClient.ts`)).text();
const react = source.match(/from "([^"]*\/react\.js\?[^"]+)"/)?.[1];
const dom = main.match(/from "([^"]*react-dom_client\.js\?[^"]+)"/)?.[1];
const query = querySource.match(/from "([^"]*@tanstack_react-query\.js\?[^"]+)"/)?.[1];
assert.ok(react && dom && query);
const origin = { id: "origin-branch", brand: "U-Storage", name: "Synthetic origin branch",
  address: "Synthetic origin branch address", googlePlaceId: "synthetic-origin", lat: "19", lng: "-99" };
const destination = { ...origin, id: "destination-branch", name: "Synthetic destination branch",
  address: "Synthetic destination branch address", googlePlaceId: "synthetic-destination" };
const rental = { code: "exact-destination-unit", usableSizeM2: 5.946, heightM: 2.4,
  capacityM3: 14.2704, dimensions: "2 × 2.973 × 2.4 m", priceMxn: 1234, floor: "PB", fit: "fits" };
const browser = await chromium.launch({
  executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"],
});
let activePage;
try {
  for (const language of ["es", "en"]) for (const assisted of [false, true]) for (const needsUnit of [false, true]) {
    const page = await browser.newPage(); activePage = page;
    page.setDefaultTimeout(12000);
    const errors = [], writes = [], referenceRequests = [];
    let rentalsAvailable = !(language === "es" && assisted && needsUnit);
    page.on("pageerror", error => errors.push(error.message));
    const draft = {
      fromAddress: origin.address, toAddress: destination.address,
      moveAvailabilityStart: "2035-11-20", moveAvailabilityEnd: "2035-11-20",
      preferredMoveDates: ["2035-11-20"], blockedMoveDates: [], homeSize: "medium",
      contactName: "Synthetic client", contactEmail: "synthetic@example.test", contactPhone: "5551234567",
      storageBranchId: destination.id, storageMoveType: "into_storage",
      storageBranchSnapshot: { ...destination, transfer: {
        origin, destination, originAreaM2: 10, originHeightM: null,
      } },
      storageContractStatus: needsUnit ? "needs_unit" : "existing",
      storageExistingAreaM2: needsUnit ? null : 8, storageExistingHeightM: needsUnit ? null : 2.5,
      storageOriginAreaM2: 10, storageOriginHeightM: null,
      inventoryItems: [{ id: "chair", name: "Synthetic chair", category: "chairs", room: "living", quantity: 1 }],
    };
    await page.route("**/api/**", async route => {
      const request = route.request(), url = new URL(request.url()), path = url.pathname;
      let data;
      if (path === "/api/ustorage/service-policy")
        data = { branchMovesEnabled: true, generalMovesEnabled: true, intoStorageEnabled: true, outOfStorageEnabled: true };
      else if (path === "/api/addons") data = { addOns: [], ready: true };
      else if (path === "/api/ustorage/branches") data = { branches: [origin, destination] };
      else if (path === "/api/coverage/check") data = { ok: true, enabled: false, revision: 0 };
      else if (path === "/api/ustorage/reported-sizes") {
        referenceRequests.push(url.searchParams.get("branchId"));
        const from = url.searchParams.get("branchId") === origin.id;
        data = { status: "reported", branchId: from ? origin.id : destination.id, coverage: "partial",
          options: [{ usableSizeM2: from ? 10 : 8, heightM: from ? 3 : 2.5 }] };
      } else if (path === "/api/quotes/storage-recommendation") {
        const body = request.postDataJSON();
        assert.equal(body.fromBranchId, origin.id); assert.equal(body.toBranchId, destination.id);
        data = { existingMeasurementsAvailable: true, recommendation: {
          moveType: "into_storage", branch: destination, distanceKm: 0,
          availability: { status: rentalsAvailable ? "available" : "no_availability",
            options: rentalsAvailable ? [rental] : [] },
        } };
      } else if (path === "/api/quotes/calculate-estimate") data = {
        distanceSource: "google_maps", distanceKm: 5, durationMinutes: 15,
        trafficDepartureTime: "2035-11-20T08:00:00-06:00", trafficTimeZone: "America/Mexico_City",
        estimatedCost: { low: 1000, high: 1500, currency: "MXN" },
        truckRecommendation: { totalVolumeM3: 1, totalWeightKg: 20, recommendedTruck: "Synthetic truck",
          truckCount: 1, includedMovers: 2, estimatedHours: 1 },
      };
      else if (path === "/api/quotes/partial" || path.includes("/assisted-quotes/drafts/")) {
        if (request.method() !== "GET") writes.push(request.postDataJSON());
        data = { id: "synthetic-transfer", quote: { ...draft, id: "synthetic-transfer" } };
      } else if (request.method() === "GET") data = [];
      else throw new Error(`Unexpected request: ${request.method()} ${path}`);
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(data) });
    });
    await page.route("**/__transfer-fixture", route => route.fulfill({
      contentType: "text/html", body: `<html><head><link rel="stylesheet" href="/src/index.css"></head><body>
      <div id="root"></div><script type="module">
      import RefreshRuntime from "/@react-refresh";RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;
      const R=await import(${JSON.stringify(react)}),React=R.default||R;
      const D=await import(${JSON.stringify(dom)}),ReactDOM=D.default||D;
      const {QueryClient,QueryClientProvider}=await import(${JSON.stringify(query)});
      const {default:i18n}=await import("/src/lib/i18n.ts");await i18n.changeLanguage(${JSON.stringify(language)});
      const {QuoteWizard}=await import("/src/components/quote/QuoteWizard.tsx");
      const client=new QueryClient({defaultOptions:{queries:{retry:false,queryFn:async({queryKey})=>(await fetch(queryKey[0])).json()}}});
      ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(QueryClientProvider,{client},
        React.createElement(QuoteWizard,{skipAccountStep:${assisted},submitBeforeAccess:${!assisted},assistedMode:${assisted},
          assistedSessionId:${assisted ? '"synthetic-transfer"' : "undefined"},
          partnerTheme:${!assisted ? JSON.stringify({ id: "u-storage", name: "U-Storage", primaryColor: "#4E2069", secondaryColor: "#FF6C00" }) : "undefined"},
          initialDraftData:sessionStorage.getItem("fixture-local-resume")?undefined:${JSON.stringify(draft)},
          onSubmit:data=>{window.submitted=data;}})));
      </script></body></html>`,
    }));
    await page.goto(`${base}/__transfer-fixture`);
    const next = page.getByTestId("button-next");
    await next.waitFor();
    assert.equal(await page.getByTestId("optional-moveout-size").count(), 0, "No size capture on addresses");
    assert.equal(await page.locator("#existing-storage-area").count(), 0);
    await next.click();
    if (!assisted) {
      await page.locator('[data-testid="step-indicator-contact"][aria-current="step"]').waitFor();
      assert.equal(await page.getByTestId("optional-moveout-size").count(), 0, "No size capture in contact");
      await next.click();
    }
    await page.locator('[data-testid="step-indicator-inventory"][aria-current="step"]').waitFor();
    assert.equal(await page.getByTestId("optional-moveout-size").count(), 0, "No size capture in inventory");
    assert.equal(await page.locator("#existing-storage-area").count(), 0);
    await next.click();
    await page.getByTestId("transfer-size-comparison").waitFor();
    if (!rentalsAvailable) {
      assert.equal(await page.getByTestId(`storage-option-${rental.code}`).count(), 0);
      await next.click();
      await page.getByTestId("button-submit-quote").waitFor();
      await page.getByTestId("button-back").click();
      rentalsAvailable = true;
      await page.getByTestId("storage-availability-options").getByRole("button",
        { name: "Intentar de nuevo", exact: true }).click();
      await page.getByTestId(`storage-option-${rental.code}`).waitFor();
    }
    await page.getByTestId("moveout-size-area").fill("12");
    assert.equal(await page.getByTestId("moveout-size-height").inputValue(), "");
    if (needsUnit) {
      await page.locator('label[for="storage-contract-needs-unit"]').click();
      await page.getByTestId(`storage-option-${rental.code}`).click();
    } else {
      await page.locator('label[for="storage-contract-existing"]').click();
      await page.locator("#existing-storage-area").fill("8");
      await page.locator("#existing-storage-height").fill("2.5");
    }
    const comparison = page.getByTestId("transfer-size-comparison");
    assert.match(await comparison.innerText(), language === "es" ? /Destino más pequeño/ : /Destination is smaller/);
    assert.match(await comparison.innerText(), language === "es" ? /Desconocido/ : /Unknown/);
    await next.click();
    await page.getByTestId("button-submit-quote").waitFor();
    assert.match(await page.getByTestId("transfer-size-comparison").innerText(), /12 m²/);
    if (!assisted) {
      // Resume browser-entered input, not the initial fixture record.
      await page.evaluate(() => sessionStorage.setItem("fixture-local-resume", "true"));
      await page.reload();
      await next.click();
      await page.locator('[data-testid="step-indicator-contact"][aria-current="step"]').waitFor();
      await next.click();
      await page.locator('[data-testid="step-indicator-inventory"][aria-current="step"]').waitFor();
      await next.click();
    } else await page.getByTestId("button-back").click();
    await page.getByTestId("moveout-size-area").waitFor();
    assert.equal(await page.getByTestId("moveout-size-area").inputValue(), "12");
    if (!needsUnit) assert.equal(await page.locator("#existing-storage-area").inputValue(), "8");
    else assert.equal(await page.getByTestId(`storage-option-${rental.code}`).getAttribute("aria-pressed"), "true");
    // Skipping origin disclosure never blocks a smaller destination.
    await page.getByTestId("optional-moveout-size").getByRole("button",
      { name: language === "es" ? "Omitir este dato" : "Skip this information", exact: true }).click();
    await next.click();
    await page.getByTestId("button-submit-quote").click();
    await page.waitForFunction(() => Boolean(window.submitted));
    const submitted = await page.evaluate(() => window.submitted);
    assert.equal(submitted.fromBranchId, origin.id); assert.equal(submitted.toBranchId, destination.id);
    assert.equal(submitted.storageOriginAreaM2, null);
    if (needsUnit) assert.deepEqual(submitted.storageSelectedUnitSnapshot, rental);
    else {
      assert.equal(submitted.storageExistingAreaM2, 8); assert.equal(submitted.storageExistingHeightM, 2.5);
      assert.equal(submitted.storageRentalIntent, "no_reservation");
    }
    assert.ok(referenceRequests.includes(origin.id));
    if (!needsUnit) assert.ok(referenceRequests.includes(destination.id));
    assert.ok(writes.some(write => write.storageOriginAreaM2 === 12 && write.toBranchId === destination.id));
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("Transfer browser journeys passed: bilingual public/embedded and assisted, existing/rental, correct step, independent sizes, skipped origin and review navigation.");
} catch (error) {
  if (activePage && !activePage.isClosed()) console.error(await activePage.locator("body").innerText());
  throw error;
} finally { await browser.close(); }

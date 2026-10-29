// Real wizard, synthetic browser-only responses. No business requests reach the server.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

const origin = process.env.TEST_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}`;
const source = await (await fetch(`${origin}/src/components/quote/QuoteWizard.tsx`)).text();
const main = await (await fetch(`${origin}/src/main.tsx`)).text();
const querySource = await (await fetch(`${origin}/src/lib/queryClient.ts`)).text();
const react = source.match(/from "([^"]*\/react\.js\?[^"]+)"/)?.[1];
const dom = main.match(/from "([^"]*react-dom_client\.js\?[^"]+)"/)?.[1];
const query = querySource.match(/from "([^"]*@tanstack_react-query\.js\?[^"]+)"/)?.[1];
assert.ok(react && dom && query, "Preview must serve Vite-transformed modules");

const cases = [
  [6.6000000000000005, "6.6"],
  [6.678, "6.68"],
  [9.999, "10"],
  [5.940000000000001, "5.94"],
  [5.946, "5.95"],
  [6, "6"],
  [5.9, "5.9"],
  [0, "0"],
];
const options = cases.map(([usableSizeM2], index) => ({
  code: `synthetic-${index}`, usableSizeM2, capacityM3: 17.825,
  priceMxn: 1234.56, dimensions: "2 × 3", floor: "PB", fit: "fits",
}));
const branch = { id: "synthetic-branch", name: "Synthetic branch", address: "Synthetic storage address", lat: 19, lng: -99 };
const draft = {
  fromAddress: "Synthetic origin address", toAddress: branch.address,
  moveAvailabilityStart: "2030-11-20", moveAvailabilityEnd: "2030-11-20",
  preferredMoveDates: ["2030-11-20"], homeSize: "medium",
  storageBranchId: branch.id, storageMoveType: "into_storage", storageBranchSnapshot: branch,
  storageContractStatus: "needs_unit",
};
const browser = await chromium.launch({
  executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
  args: ["--no-sandbox"],
});
let currentPage;
try {
  for (const language of ["es", "en"]) {
    const page = await browser.newPage();
    currentPage = page;
    page.setDefaultTimeout(15000);
    const errors = [];
    const writes = [];
    const unexpected = [];
    page.on("pageerror", error => { errors.push(error.message); console.error("Synthetic wizard error:", error.message); });
    await page.route("**/api/**", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      let data;
      if (path === "/api/ustorage/service-policy") {
        data = { branchMovesEnabled: true, generalMovesEnabled: false, intoStorageEnabled: true, outOfStorageEnabled: true };
      } else if (path === "/api/addons") {
        data = { addOns: [], ready: true };
      } else if (path === "/api/ustorage/branches") {
        data = [branch];
      } else if (path === "/api/coverage/check") {
        data = { ok: true, enabled: false, revision: 0 };
      } else if (path === "/api/quotes/storage-recommendation") {
        data = { recommendation: {
          moveType: "into_storage", branch, distanceKm: 5,
          availability: { status: "available", options },
        } };
      } else if (path === "/api/quotes/calculate-estimate") {
        data = {
          distanceSource: "google_maps", distanceKm: 5, durationMinutes: 15,
          trafficDepartureTime: "2030-11-20T08:00:00-06:00", trafficTimeZone: "America/Mexico_City",
          estimatedCost: { low: 1000, high: 1500, currency: "MXN" },
          truckRecommendation: {
            totalVolumeM3: 17.678, totalWeightKg: 123.678, recommendedTruck: "Synthetic",
            truckCount: 1, includedMovers: 2, estimatedHours: 1.678,
          },
        };
      } else if (path.startsWith("/api/quotes/partial")) {
        writes.push(request.postDataJSON());
        data = { id: "synthetic-quote" };
      } else if (request.method() === "GET") {
        data = [];
      } else {
        unexpected.push(`${request.method()} ${path}`);
        return route.abort();
      }
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(data) });
    });
    await page.route("**/__storage-area-fixture", route => route.fulfill({
      contentType: "text/html",
      body: `<html><head><link rel="stylesheet" href="/src/index.css"></head><body><div id="root"></div><script type="module">
        import RefreshRuntime from "/@react-refresh";
        RefreshRuntime.injectIntoGlobalHook(window);
        window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;
        const R=await import(${JSON.stringify(react)}),React=R.default||R;
        const D=await import(${JSON.stringify(dom)}),ReactDOM=D.default||D;
        const {QueryClient,QueryClientProvider}=await import(${JSON.stringify(query)});
        const {default:i18n}=await import("/src/lib/i18n.ts");
        await i18n.changeLanguage(${JSON.stringify(language)});
        const {QuoteWizard}=await import("/src/components/quote/QuoteWizard.tsx");
        const client=new QueryClient({defaultOptions:{queries:{retry:false,queryFn:async({queryKey})=>(await fetch(queryKey[0])).json()}}});
        ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(QueryClientProvider,{client},
          React.createElement(QuoteWizard,{skipAccountStep:true,initialDraftData:${JSON.stringify(draft)},onSubmit:data=>{window.submitted=data;}})));
      </script></body></html>`,
    }));
    await page.goto(`${origin}/__storage-area-fixture`);
    const next = page.getByTestId("button-next");
    await next.click(); // Details -> inventory
    await page.locator('[data-testid="step-indicator-inventory"][aria-current="step"]').waitFor();
    await next.click(); // Inventory -> services
    await page.locator('label[for="storage-contract-needs-unit"]').click();
    await page.getByTestId("storage-option-synthetic-0").waitFor();
    for (const [index, [original, display]] of cases.entries()) {
      const card = page.getByTestId(`storage-option-synthetic-${index}`);
      const label = `${language === "es" ? "Seleccionar bodega de" : "Select"} ${display} m²`;
      assert.equal(await card.getAttribute("aria-label"), label);
      assert.equal(await card.getByText(`${display} m²`, { exact: true }).count(), 1);
      await card.click();
      assert.equal(await card.getAttribute("aria-pressed"), "true");
      assert.equal(await page.locator('[data-testid^="storage-option-"][aria-pressed="true"]').count(), 1);
      await next.click(); // Services -> review; also waits for the save.
      const summary = page.getByTestId("storage-review-snapshot");
      await summary.waitFor();
      assert.ok((await summary.innerText()).includes(`${display} m² ·`));
      const selectionWrites = writes.filter(write => write.storageSelectedUnitCode === options[index].code);
      assert.ok(selectionWrites.length > 0, "Selection must be saved");
      for (const write of selectionWrites) {
        assert.deepEqual(write.storageSelectedUnitSnapshot, options[index], "Save the exact original option");
        assert.equal(write.storageRentalIntent, "reserve");
        if (write.storageSizeM2 !== undefined) assert.equal(write.storageSizeM2, original);
      }
      await page.getByTestId("button-back").click();
      await card.waitFor();
      assert.equal(await card.getAttribute("aria-pressed"), "true", "Review navigation preserves selection");
    }
    await page.getByTestId("storage-option-synthetic-0").click();
    await next.click();
    await page.getByTestId("button-submit-quote").click();
    await page.waitForFunction(() => !!window.submitted);
    const submitted = await page.evaluate(() => window.submitted);
    assert.deepEqual(submitted.storageSelectedUnitSnapshot, options[0]);
    assert.equal(submitted.storageSelectedUnitCode, options[0].code);
    assert.equal(submitted.storageSelectedUnitSnapshot.usableSizeM2, 6.6000000000000005);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`Storage area: ${language} cards, accessible labels, summaries and unrounded saved snapshots passed.`);
  }
} catch (error) {
  // This page contains browser-only synthetic data. Include the current step
  // in failures instead of silently timing out on stale fixture navigation.
  if (currentPage && !currentPage.isClosed()) console.error(await currentPage.locator("body").innerText());
  throw error;
} finally {
  await browser.close();
}

// Browser-only synthetic fixture. No auth bypass or test endpoint is installed
// in the application, and all API requests are intercepted before the network.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const origin = `https://${process.env.REPLIT_DEV_DOMAIN}`;
const source = await (await fetch(`${origin}/src/components/quote/FinalQuoteReview.tsx`)).text();
const react = source.match(/from "([^"]*\/react\.js\?[^"]+)"/)?.[1];
const query = source.match(/from "([^"]*@tanstack_react-query\.js\?[^"]+)"/)?.[1];
const main = await (await fetch(`${origin}/src/main.tsx`)).text();
const dom = main.match(/from "([^"]*react-dom_client\.js\?[^"]+)"/)?.[1];
assert.ok(react && query && dom, "Use Vite's actual dependency identities");
let mode = "missing";
let sent = 0;
let reconciled = 0;
const revision = {
  id: "fixture-offer", version: 4, amount: "1160.00", currency: "MXN",
  deadline: new Date(Date.now() + 3600000).toISOString(),
  preparedAt: new Date().toISOString(), snapshot: { quote: { contactEmail: "synthetic@example.test" } },
  paymentRequest: { method: "authorized_existing", instructions: "Verified existing payment instructions" },
};
const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(10000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));
await page.route("**/api/**", async route => {
  const url = new URL(route.request().url());
  if (url.pathname.endsWith("/send")) sent++;
  if (url.pathname.endsWith("/reconcile")) reconciled++;
  const ready = mode !== "missing";
  const offers = mode === "missing" || mode === "ready" ? [] : [{
    ...revision, deliveryState: mode === "uncertain" ? "review" : mode === "accepted" ? "accepted" : "prepared",
    acceptedAt: mode === "accepted" ? new Date().toISOString() : null,
  }];
  await route.fulfill({ contentType: "application/json", body: JSON.stringify({
    quoteReviewVersion: 1, details: { originAccess: "Floor 1, elevator none, parking curb, entry clear",
      destinationAccess: "Floor 2, elevator yes, parking curb, entry clear", agreedHours: "08:00–10:00 Mexico City", specialRequirements: "None" },
    contactOutcome: "Synthetic call confirmed all details",
    checklist: Object.fromEntries(["inventory", "route", "timing", "contact", "scope", "pricing"].map(x => [x, ready])),
    calculated: ready, missing: ready ? [] : ["inventory: validation required"], offers,
  }) });
});
await page.route("**/__final-offer-ui-fixture", route => route.fulfill({
  contentType: "text/html", body: `<!doctype html><html><head><link rel="stylesheet" href="/src/index.css"></head><body><div id="root"></div><script type="module">
    import RefreshRuntime from "/@react-refresh";
    RefreshRuntime.injectIntoGlobalHook(window);
    window.$RefreshReg$ = () => {};
    window.$RefreshSig$ = () => type => type;
    window.__vite_plugin_react_preamble_installed__ = true;
    const R = await import(${JSON.stringify(react)}); const React = R.default || R;
    const D = await import(${JSON.stringify(dom)}); const ReactDOM = D.default || D;
    const { QueryClient, QueryClientProvider } = await import(${JSON.stringify(query)});
    const { FinalQuoteReview: Review } = await import("/src/components/quote/FinalQuoteReview.tsx");
    ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(QueryClientProvider, {client:new QueryClient({defaultOptions:{queries:{retry:false}}})},React.createElement(Review,{quoteId:"fixture-quote",lang:"en",canPrepare:true})));
  </script></body></html>`,
}));
const load = async next => {
  mode = next;
  await page.goto(`${origin}/__final-offer-ui-fixture`);
  await page.getByText("Final quote review", { exact: true }).waitFor();
};
try {
  await load("missing");
  assert.equal(await page.getByRole("button", { name: /prepare/i }).isDisabled(), true);
  await load("prepared");
  await page.getByText(/v4|revision 4/i).first().waitFor();
  assert.equal(await page.getByRole("button", { name: /send/i }).isEnabled(), true);
  await load("uncertain");
  assert.equal(await page.getByRole("button", { name: /^send/i }).isDisabled(), true);
  await page.getByRole("button", { name: /check acceptance evidence/i }).click();
  assert.equal(reconciled, 1);
  assert.equal(sent, 0);
  await load("accepted");
  await page.getByText(/provider accepted/i).first().waitFor();
  assert.equal(await page.getByRole("button", { name: /^send/i }).isDisabled(), true);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "No horizontal overflow");
  await mkdir("generated-artifacts", { recursive: true });
  await page.screenshot({ path: "generated-artifacts/final-offer-ui-mobile.jpg", fullPage: true });
  assert.deepEqual(errors, []);
  console.log("Final-offer component: missing/prepared/uncertain/accepted states, no-resend reconciliation, mobile layout passed. Browser-only fixtures; signed-in page not verified.");
} catch (error) {
  console.error({ errors, body: (await page.locator("body").innerText()).slice(0, 1500) });
  throw error;
} finally { await browser.close(); }

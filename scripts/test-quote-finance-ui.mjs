// Synthetic browser-only fixtures: never authenticates or sends business API traffic.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const origin = `https://${process.env.REPLIT_DEV_DOMAIN}`;
const source = await (await fetch(`${origin}/src/components/quote/QuoteFinancePanel.tsx`)).text();
const react = source.match(/from "([^"]*\/react\.js\?[^"]+)"/)?.[1];
const query = source.match(/from "([^"]*@tanstack_react-query\.js\?[^"]+)"/)?.[1];
const main = await (await fetch(`${origin}/src/main.tsx`)).text();
const dom = main.match(/from "([^"]*react-dom_client\.js\?[^"]+)"/)?.[1];
assert.ok(react && query && dom);
let mode = "sent";
const commands = [];
const now = new Date().toISOString();
const fixture = () => ({
  offer: { id: "synthetic-offer", amount: "10000", currency: "MXN", snapshot: { paymentPolicy: { version: "approved-commercial-v1" } }, paymentRequest: { method: "authorized_existing" } },
  timezone: "America/Mexico_City", deadline: now, payable: mode === "sent",
  received: "10000", verified: mode === "sent" ? "0" : "10000", balance: mode === "sent" ? "10000" : "0",
  receipts: [{ id: "synthetic-receipt", amount: "10000", currency: "MXN", status: "awaiting_validation", reference: "synthetic-bank-ref" }],
  exceptions: [], followups: [], canVerify: true, canApprove: true,
  cancellation: mode === "sent" ? null : { id: "synthetic-cancel", status: mode === "pending" ? "pending_approval" : "cancelled",
    reason: "Customer request", reasonCode: "customer_requested", initiator: "customer", requestedAt: now, policy: { version: "approved-commercial-v1" },
    calculation: { paid: "10000", fee: "300", taxes: "0", alreadyReturned: "1000", eligible: "8700", nonRefundable: "300", currency: "MXN" },
    refundAmount: "9700", refundStatus: "pending_review" },
  refunds: mode === "cancelled" ? [{ id: "synthetic-refund", amount: "1000", status: "processing" }] : [],
});
const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.setDefaultTimeout(10000);
const errors = [];
page.on("pageerror", error => errors.push(error.message));
await page.route("**/api/**", async route => {
  if (route.request().method() === "POST") commands.push(route.request().postDataJSON());
  await route.fulfill({ contentType: "application/json", body: JSON.stringify(fixture()) });
});
await page.route("**/__quote-finance-fixture", route => route.fulfill({
  contentType: "text/html", body: `<html><head><link rel="stylesheet" href="/src/index.css"></head><body><div id="root"></div><script type="module">
    import RefreshRuntime from "/@react-refresh";
    RefreshRuntime.injectIntoGlobalHook(window);
    window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;
    const R=await import(${JSON.stringify(react)}),React=R.default||R;
    const D=await import(${JSON.stringify(dom)}),ReactDOM=D.default||D;
    const {QueryClient,QueryClientProvider}=await import(${JSON.stringify(query)});
    const {QuoteFinancePanel}=await import("/src/components/quote/QuoteFinancePanel.tsx");
    ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(QueryClientProvider,{client:new QueryClient({defaultOptions:{queries:{retry:false}}})},React.createElement(QuoteFinancePanel,{quoteId:"synthetic-quote",lang:"en"})));
  </script></body></html>`,
}));
try {
  await page.goto(`${origin}/__quote-finance-fixture`);
  await page.getByText("Payment, loss & cancellation", { exact: true }).waitFor();
  await page.getByText("synthetic-bank-ref").waitFor();
  assert.equal(await page.getByRole("button", { name: /approve cancellation/i }).count(), 0);
  assert.deepEqual(commands, [], "Viewing finance never performs a financial action");
  const inputs = page.locator("input");
  await inputs.nth(0).fill("100.00");
  await inputs.nth(2).fill("2026-10-15T10:00");
  await inputs.nth(3).fill("synthetic-zero-fee-bank-ref");
  await inputs.nth(4).fill("synthetic-receipt-evidence");
  const receiptButton = page.getByRole("button", { name: "Record receipt · not verification", exact: true });
  assert.equal(await receiptButton.isEnabled(), true, "Zero fee does not need invented evidence");
  await inputs.nth(5).fill("1.00");
  assert.equal(await receiptButton.isDisabled(), true, "Positive fee needs evidence");
  await inputs.nth(5).fill("0");
  await receiptButton.click();
  await page.waitForFunction(() => !document.body.textContent.includes("Saving finance action"));
  assert.equal(commands[0].feeEvidence, "");
  assert.equal(commands[0].transactionFee, "0");
  mode = "pending";
  await page.reload();
  await page.getByRole("button", { name: /approve cancellation/i }).waitFor();
  await page.getByText("approved-commercial-v1", { exact: false }).first().waitFor();
  mode = "cancelled";
  await page.reload();
  await page.getByText("processing", { exact: true }).first().waitFor();
  assert.equal(await page.getByRole("button", { name: /approve cancellation/i }).count(), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "No mobile overflow");
  assert.deepEqual(errors, []);
  assert.equal(commands.length, 1, "Only the explicitly clicked synthetic receipt is submitted");
  console.log("Finance UI synthetic Sent/approval/cancelled/pending-refund states and mobile layout passed; real signed-in page not verified.");
} catch (error) {
  console.error({ errors, body: (await page.locator("body").innerText()).slice(0, 1400) });
  throw error;
} finally { await browser.close(); }

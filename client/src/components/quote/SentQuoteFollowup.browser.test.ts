import { selectPlatformOption, platformOptions } from "../../../../server/testSupport/platformSelect";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";

test("sent quote follow-up exposes expired evidence capture, retry-safe handoff, and guarded actions", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "sent-followup-browser-"));
  const app = express();
  const server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false,
    root: process.cwd(),
    cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default()],
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } },
    appType: "custom",
    optimizeDeps: { entries: [path.resolve("client/src/components/quote/SentQuoteFollowup.browser.fixture.tsx")] },
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/SentQuoteFollowup.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const sentActions: Array<Record<string, unknown>> = [];
  const financeActions: Array<Record<string, unknown>> = [];
  let reminder: Record<string, unknown> | null = null;
  let receipt: Record<string, unknown> | null = null;
  let contact: Record<string, unknown> | null = null;
  let tokuBlocked = true;
  await context.route("**/api/admin/quotes/sent-followup-fixture/*", async route => {
    const url = new URL(route.request().url());
    const isFinance = url.pathname.endsWith("/finance");
    const isSentFollowup = url.pathname.endsWith("/sent-followup");
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      (isFinance ? financeActions : sentActions).push(body);
      if (isFinance && body.action === "receipt") {
        receipt = body;
        return route.fulfill({ json: { id: "receipt-fixture", status: "pending" } });
      }
      if (isFinance && body.action === "followup") {
        contact = body;
        return route.fulfill({ json: { id: "contact-fixture" } });
      }
      if (isSentFollowup && body.action === "reminder") {
        reminder = { id: "reminder-fixture", offerRevisionId: "offer-revision-fixture", channel: body.channel, status: "queued", createdAt: "2025-01-01T12:00:00.000Z" };
        return route.fulfill({ json: reminder });
      }
      if (isSentFollowup && body.action === "dispatch") {
        reminder = { ...reminder!, status: "manual_share_only" };
        return route.fulfill({ json: { ...reminder, manualUrl: "https://example.test/contact-only" } });
      }
      if (isSentFollowup && body.action === "recover") return route.fulfill({ json: { recovered: true } });
      return route.fulfill({ status: 400, json: { message: `Unexpected action for ${isFinance ? "finance" : "sent-followup"}` } });
    }
    if (isFinance) return route.fulfill({ json: { receipts: receipt ? [{ id: "receipt-fixture", status: "pending" }] : [] } });
    if (!isSentFollowup) return route.fulfill({ status: 404, json: { message: "Unknown fixture endpoint" } });
    return route.fulfill({ json: {
      finance: {
        offer: { id: "offer-revision-fixture", amount: "18425.50", currency: "MXN", version: 6, deadline: "2020-01-01T00:00:00.000Z" },
        deadline: "2020-01-01T00:00:00.000Z", timezone: "America/Mexico_City",
        received: "0", verified: "0", balance: "18425.50", payable: false, canOperate: true,
        receipts: receipt ? [{ id: "receipt-fixture", source: "bank_transfer", amount: "450", currency: "MXN", status: "pending", reference: "bank-778", evidenceReference: "proof-778" }] : [],
        exceptions: [], followups: contact ? [{ id: "contact-fixture", offerRevisionId: "offer-revision-fixture", channel: "phone", outcome: "contacted", evidenceReference: "call-log-8", createdAt: "2025-01-02T12:00:00.000Z" }] : [],
        providerReversals: false, additionalFundsReviewRequired: false,
      },
      acknowledgment: null, sendEvidence: { currentSend: false, providerEvidence: { offerRevisionId: "offer-revision-fixture", amount: "18425.50", currency: "MXN" } }, lastProviderEvidence: null,
      reminders: [
        { id: "interrupted-email-fixture", offerRevisionId: "offer-revision-fixture", channel: "email", status: "sending", safeError: "in_progress_or_interrupted", createdAt: "2025-01-01T11:00:00.000Z" },
        ...(reminder ? [reminder] : []),
      ],
      toku: { links: [], events: [], blocked: tokuBlocked },
      canOperate: true, canRecover: true, emailReady: false,
    } });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const base = `http://127.0.0.1:${address.port}/`;
  try {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.getByTestId("sent-quote-followup").waitFor();
    await page.getByText("18,425.50 MXN").first().waitFor();
    await page.getByText("v6").waitFor();
    await page.getByText(/Revision: offer-revision-fixture/).waitFor();
    await page.getByText(/Amount: 18,425.50 MXN/).waitFor();
    await page.getByText("Ambiguous").waitFor();
    await page.getByText("In progress or interrupted").waitFor();
    assert.equal((await page.locator('[data-testid="sent-quote-followup"]').textContent())?.includes("in_progress_or_interrupted"), false, "internal delivery tokens are never rendered raw");
    assert.equal(await page.getByRole("button", { name: "Send email" }).isDisabled(), true, "Email remains disabled without approved mailbox readiness");
    await selectPlatformOption(page.getByRole("combobox", { name: "Channel", exact: true }).first(), "manual_whatsapp");
    await page.getByRole("button", { name: "Prepare contact link" }).click();
    await page.getByRole("button", { name: "Open contact link" }).waitFor();
    assert.ok(sentActions.find(body => body.action === "reminder")?.key, "manual queue action includes a retained idempotency key");
    assert.equal(sentActions.filter(body => body.action === "dispatch").length, 1, "manual send is dispatched only after the deliberate send action");
    await page.getByText("Manual sharing is not completed follow-up or delivery evidence.").waitFor();

    const receiptInputs = page.getByTestId("sent-followup-receipt").locator("input");
    await receiptInputs.nth(0).fill("450");
    await receiptInputs.nth(1).fill("MXN");
    await receiptInputs.nth(2).fill("2025-01-02T10:30");
    await receiptInputs.nth(3).fill("bank-778");
    await receiptInputs.nth(4).fill("proof-778");
    await page.getByRole("button", { name: "Record evidence · not verification" }).click();
    await page.waitForFunction(() => document.body.textContent?.includes("450.00 MXN") || false);
    assert.equal(receipt?.source, "bank_transfer");
    assert.equal(receipt?.transactionFee, "0");
    assert.match(String(receipt?.key), /^[0-9a-f-]{36}$/i);
    assert.equal(financeActions.some(body => body.action === "receipt"), true, "receipt action posts only to the finance endpoint");
    assert.equal(sentActions.some(body => body.action === "receipt"), false, "sent-followup endpoint rejects finance commands");
    await page.getByText(/Bank transfer · 450.00 MXN/).waitFor();
    await page.getByText("Pending").last().waitFor();
    assert.equal(await page.getByRole("button", { name: "Open contact link" }).count(), 0, "manual URL is suppressed after funds evidence appears");

    const contactForm = page.getByTestId("sent-followup-contact");
    await selectPlatformOption(contactForm.getByRole("combobox", { name: "Outcome", exact: true }), "contacted");
    await contactForm.locator("input").fill("call-log-8");
    await page.getByRole("button", { name: "Record contact" }).click();
    assert.equal(financeActions.some(body => body.action === "followup" && body.offerRevisionId === "offer-revision-fixture"), true, "contact history action posts to finance with the exact offer revision");
    assert.equal(sentActions.some(body => body.action === "followup"), false, "sent-followup endpoint rejects contact commands");
    await page.getByText(/call-log-8/).waitFor();
    await page.getByText(/offer-revision-fixture/).last().waitFor();
    const storedRecovery = page.getByTestId("stored-event-recovery");
    await storedRecovery.locator("input").nth(0).fill("signed-event-without-transaction");
    await storedRecovery.locator("input").nth(1).fill("Check provider status before replay");
    assert.equal(await storedRecovery.getByRole("button", { name: "Look up and recover" }).isDisabled(), true, "stored-event recovery is disabled while Toku is blocked");
    assert.equal(await page.getByRole("alert").filter({ hasText: "Toku is blocked for this quote" }).count(), 0, "pure bank-transfer history does not show a generic red Toku-blocked alert");
    tokuBlocked = false;
    await page.reload({ waitUntil: "domcontentloaded" });
    await storedRecovery.waitFor();
    await storedRecovery.locator("input").nth(0).fill("signed-event-without-transaction");
    await storedRecovery.locator("input").nth(1).fill("Check provider status before replay");
    await storedRecovery.getByRole("button", { name: "Look up and recover" }).click();
    assert.ok(sentActions.some(body => body.action === "recover" && body.eventId === "signed-event-without-transaction" && body.reason === "Check provider status before replay"));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

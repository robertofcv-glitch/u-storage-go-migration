import { selectPlatformOption, platformOptions } from "../../../../server/testSupport/platformSelect";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";
import { projectSentFollowup, sentFollowupSections, type SentFollowupSection } from "../../../../shared/sentFollowupRead";

test("sent quote follow-up exposes expired evidence capture, retry-safe handoff, and guarded actions", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "sent-followup-browser-"));
  const app = express();
  const server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false,
    root: process.cwd(),
    cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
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
  let confirmationConfirmed = false;
  let historical = false;
  let canVerify = true;
  let guidedVerificationReady = true;
  let structured = false;
  let coreStatus = 200;
  let currentVersion = 6;
  const failures = new Set<SentFollowupSection>();
  const sectionRequests: string[] = [];
  await context.route("**/api/admin/quotes/sent-followup-fixture/*", async route => {
    const url = new URL(route.request().url());
    const isFinance = url.pathname.endsWith("/finance");
    const isSentFollowup = url.pathname.endsWith("/sent-followup");
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      (isFinance ? financeActions : sentActions).push(body);
      if (isFinance && body.action === "receipt") {
        receipt = body;
        return route.fulfill({ json: { id: "receipt-fixture", status: body.verification ? "verified" : "awaiting_validation" } });
      }
      if (isFinance && body.action === "followup") {
        contact = body;
        return route.fulfill({ json: { id: "contact-fixture" } });
      }
      if (isFinance && body.action === "confirm_booking") {
        confirmationConfirmed = true;
        return route.fulfill({ json: { confirmed: true } });
      }
      if (isSentFollowup && body.action === "preview") {
        return route.fulfill({ json: {
          blocked: false, channel: body.channel, offerVersion: 6, subject: "Your moving offer · Q-2048",
          body: 'Hello Maya, your offer is 18,425.50 MXN.\nOffer revision v6 remains valid for review.\nhttps://payments.example.test/request?note=<img src=x onerror="window.__reminderPreviewInjected=true">',
          recipient: body.channel === "email" ? "maya@example.test" : "+52 55 0101 0202",
          previewToken: "preview-fixture",
          expiresAt: "2020-01-01T00:00:00.000Z", notice: "Preview only. No message has been sent.",
        } });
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
    if (coreStatus !== 200) return route.fulfill({ status: coreStatus, json: { message: "Unavailable", supportReference: "core-support-fixture" } });
    const payload = {
      quoteNumber: "Q-2048", paymentState: "partial",
      customerDashboardPath: "/dashboard/quotes/sent-followup-fixture",
      artifactPath: "/api/admin/quotes/sent-followup-fixture/final-offers/offer-revision-fixture/pdf",
      revisions: [
        { id: "offer-revision-fixture", version: 6, amount: "18425.50", currency: "MXN", status: "current" },
        { id: "offer-revision-v5", version: 5, amount: "17100.00", currency: "MXN", status: "superseded" },
      ],
      finance: {
        offer: { id: "offer-revision-fixture", amount: "18425.50", currency: "MXN", version: currentVersion, deadline: "2020-01-01T00:00:00.000Z" },
        deadline: "2020-01-01T00:00:00.000Z", timezone: "America/Mexico_City",
        received: "0", verified: "0", balance: "18425.50", payable: false, canOperate: true, canVerify, guidedVerificationReady,
        historicalUnsent: historical, historicalPaymentEligible: historical,
        confirmation: { confirmed: confirmationConfirmed, eligible: !historical, blocker: null },
        receipts: receipt ? [{ id: "receipt-fixture", offerRevisionId: "offer-revision-fixture", source: "bank_transfer", amount: "450", currency: "MXN",
          status: receipt.verification ? "verified" : "awaiting_validation", reference: receipt.reference, evidenceReference: receipt.evidenceReference }] : [],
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
    };
    if (!structured) return route.fulfill({ json: payload });
    const section = url.searchParams.get("section") as SentFollowupSection | null;
    sectionRequests.push(section || "all");
    const values: Record<SentFollowupSection, unknown> = {
      finance: { ...payload.finance, paymentState: payload.paymentState },
      readiness: { guidedVerificationReady, historicalPaymentEligible: historical },
      contacts: payload.finance.followups, reminders: payload.reminders,
      delivery: { sendEvidence: payload.sendEvidence, acknowledgment: payload.acknowledgment },
      provider: payload.lastProviderEvidence, toku: payload.toku, email: payload.emailReady,
      revisions: payload.revisions, confirmation: payload.finance.confirmation,
    };
    const sections = Object.fromEntries((section ? [section] : sentFollowupSections).map(name => [name,
      failures.has(name)
        ? { status: "unavailable", supportReference: `safe-${name}-reference`, errorClass: "technical", stage: `sent-${name}` }
        : { status: "available", data: values[name] }]));
    return route.fulfill({ json: projectSentFollowup({
      quoteNumber: payload.quoteNumber, offer: payload.finance.offer,
      revisionId: payload.finance.offer.id, revisionVersion: payload.finance.offer.version,
      historicalUnsent: historical, canOperate: true, artifactPath: payload.artifactPath,
      customerDashboardPath: payload.customerDashboardPath, sections,
    }) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const base = `http://127.0.0.1:${address.port}/`;
  try {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.getByTestId("sent-quote-followup").waitFor();
    await page.getByText("Diagnostic details & evidence", { exact: true }).click();
    await page.getByText("Documents and revisions", { exact: true }).click();
    await page.getByText("18,425.50 MXN").first().waitFor();
    await page.getByText("v6").first().waitFor();
    await page.getByText(/Revision: offer-revision-fixture/).waitFor();
    await page.getByText(/Amount: 18,425.50 MXN/).waitFor();
    // Without current-revision send evidence the PDF is only described as prepared.
    assert.equal(await page.getByRole("link", { name: "Prepared document" }).getAttribute("href"), "/api/admin/quotes/sent-followup-fixture/final-offers/offer-revision-fixture/pdf?language=en");
    assert.equal(await page.getByRole("link", { name: "Sent document" }).count(), 0);
    assert.equal(await page.getByRole("link", { name: "Customer dashboard" }).getAttribute("href"), "/dashboard/quotes/sent-followup-fixture");
    await page.getByText("Prior revisions (1)").click();
    assert.equal(await page.getByRole("link", { name: "PDF for this revision" }).getAttribute("href"), "/api/admin/quotes/sent-followup-fixture/final-offers/offer-revision-v5/pdf?language=en");
    await page.getByText(/^Reminders ·/).click();
    await page.getByText("Ambiguous", { exact: true }).waitFor();
    await page.getByText("In progress or interrupted").waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, "mobile summary fits the viewport");
    const confirmation = page.getByTestId("confirm-booking");
    await confirmation.locator("textarea").fill("Customer payment verified against the bank statement");
    await confirmation.getByRole("button", { name: "Confirm booking" }).click();
    await confirmation.waitFor({ state: "detached" });
    assert.equal(financeActions.some(body => body.action === "confirm_booking" && body.reason === "Customer payment verified against the bank statement"), true, "confirmation requires an explicit reason and uses the finance endpoint");
    assert.equal((await page.locator('[data-testid="sent-quote-followup"]').textContent())?.includes("in_progress_or_interrupted"), false, "internal delivery tokens are never rendered raw");
    assert.equal(await page.getByRole("button", { name: "Preview message" }).count(), 0, "reminder form stays hidden until requested");
    await page.getByRole("button", { name: "Send reminder", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: "Preview message" }).isDisabled(), false, "email remains previewable so staff can inspect the exact terms");
    assert.equal(sentActions.some(body => body.action === "reminder"), false, "choosing a channel never sends");
    await page.getByRole("button", { name: "Preview message" }).click();
    const preview = page.getByTestId("sent-followup-preview");
    await preview.waitFor();
    await page.getByText("Hello Maya, your offer is").waitFor();
    assert.equal(await page.getByRole("button", { name: "Send email" }).isDisabled(), true, "email preview cannot bypass mailbox readiness");
    assert.equal(sentActions.some(body => body.action === "reminder"), false, "preview is read-only");
    await selectPlatformOption(page.getByRole("combobox", { name: "Channel", exact: true }).first(), "manual_whatsapp");
    await page.getByTestId("sent-followup-preview").waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Preview message" }).click();
    await page.getByTestId("sent-followup-preview").waitFor();
    const previewBody = page.getByTestId("sent-followup-preview-body");
    assert.ok((await previewBody.innerText()).includes('<img src=x onerror="window.__reminderPreviewInjected=true">'));
    assert.equal(await previewBody.locator("img,script").count(), 0, "stored HTTPS payment URLs are literal text, never HTML");
    assert.equal(await page.evaluate(() => (window as any).__reminderPreviewInjected), undefined);
    assert.equal(await page.getByRole("button", { name: "Create share link" }).isDisabled(), false);
    await page.getByRole("button", { name: "Create share link" }).click();
    await page.getByRole("button", { name: "Open WhatsApp" }).waitFor();
    assert.ok(sentActions.find(body => body.action === "preview" && body.offerRevisionId === "offer-revision-fixture"));
    assert.ok(sentActions.find(body => body.action === "reminder")?.key, "manual queue action includes a retained idempotency key");
    assert.equal(sentActions.filter(body => body.action === "dispatch").length, 1, "manual send is dispatched only after the deliberate send action");
    await page.getByText("Manual sharing is not proof that the message was sent, delivered, or read.").waitFor();

    await page.getByRole("button", { name: "Confirm payment", exact: true }).click();
    const receiptForm = page.getByTestId("sent-followup-receipt");
    await receiptForm.getByLabel("Amount", { exact: true }).fill("450");
    await receiptForm.getByLabel("Currency", { exact: true }).fill("MXN");
    await receiptForm.locator('input[type="datetime-local"]').fill("2025-01-02T10:30");
    await receiptForm.getByLabel("Reference", { exact: true }).fill("bank-778");
    await receiptForm.getByLabel("Evidence reference", { exact: true }).fill("proof-778");
    await page.getByRole("button", { name: "Save receipt", exact: true }).click();
    await page.waitForFunction(() => document.body.textContent?.includes("450.00 MXN") || false);
    assert.equal(receipt?.source, "bank_transfer");
    assert.equal(receipt?.transactionFee, "0");
    assert.match(String(receipt?.key), /^[0-9a-f-]{36}$/i);
    assert.equal(financeActions.some(body => body.action === "receipt"), true, "receipt action posts only to the finance endpoint");
    assert.equal(sentActions.some(body => body.action === "receipt"), false, "sent-followup endpoint rejects finance commands");
    await page.getByText(/Bank transfer · 450.00 MXN/).waitFor();
    await page.getByText("Awaiting validation", { exact: true }).last().waitFor();
    assert.equal(await page.getByRole("button", { name: "Open WhatsApp" }).count(), 0, "manual URL is suppressed after funds evidence appears");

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
    await page.getByText("Diagnostic details & evidence", { exact: true }).click();
    await storedRecovery.waitFor();
    await storedRecovery.locator("input").nth(0).fill("signed-event-without-transaction");
    await storedRecovery.locator("input").nth(1).fill("Check provider status before replay");
    await storedRecovery.getByRole("button", { name: "Look up and recover" }).click();
    assert.ok(sentActions.some(body => body.action === "recover" && body.eventId === "signed-event-without-transaction" && body.reason === "Check provider status before replay"));
    historical = true;
    receipt = null;
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Advanced without sending" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Confirm booking" }).count(), 0);
    await page.getByRole("button", { name: "Confirm payment", exact: true }).click();
    await receiptForm.getByLabel("Amount", { exact: true }).fill("18425.50");
    await receiptForm.locator('input[type="datetime-local"]').fill("2025-01-02T10:30");
    await receiptForm.getByLabel("Reference", { exact: true }).fill("historical-bank");
    await receiptForm.getByLabel("Evidence reference", { exact: true }).fill("historical-statement");
    await page.getByLabel("Verification reason").fill("Matched the transfer");
    assert.equal(await page.getByRole("button", { name: "Record and verify" }).isDisabled(), true);
    await page.getByLabel("Evidence of exact historical agreement").fill("Signed work order");
    await page.getByRole("button", { name: "Record and verify" }).click();
    await page.getByText("Payment verified. No booking was confirmed.").waitFor();
    assert.deepEqual(financeActions.at(-1)?.verification, { reason: "Matched the transfer", historicalTermsEvidence: "Signed work order" });
    historical = false;
    receipt = { reference: "already-pending", evidenceReference: "previous-bank-record" };
    for (const mode of ["record-only staff", "older database"]) {
      canVerify = mode !== "record-only staff";
      guidedVerificationReady = true;
      await page.reload({ waitUntil: "domcontentloaded" });
      if (mode === "older database") {
        await page.getByRole("button", { name: "Confirm payment", exact: true }).click();
        await page.getByRole("button", { name: "Verify payment", exact: true }).waitFor();
        guidedVerificationReady = false;
        await page.getByRole("dialog", { name: "Record evidence" }).waitFor({ timeout: 25000 });
      } else {
        await page.getByRole("button", { name: "Record evidence", exact: true }).click();
      }
      assert.equal(await page.getByRole("button", { name: "Record and verify" }).count(), 0, mode);
      assert.equal(await page.getByRole("combobox", { name: "Receipt to verify" }).count(), 0, mode);
      await receiptForm.getByLabel("Amount", { exact: true }).fill("125.00");
      await receiptForm.locator('input[type="datetime-local"]').fill("2025-01-02T10:30");
      await receiptForm.getByLabel("Reference", { exact: true }).fill(mode);
      await receiptForm.getByLabel("Evidence reference", { exact: true }).fill("new-bank-record");
      await page.getByRole("dialog", { name: "Record evidence" }).getByRole("button", { name: "Save receipt", exact: true }).click();
      await receiptForm.waitFor({ state: "hidden" });
      assert.equal(financeActions.at(-1)?.reference, mode);
      assert.equal(financeActions.at(-1)?.verification, undefined);
    }
    // Optional reads fail independently. No readiness/provider failure hides the offer or contact action.
    structured = true; historical = false; receipt = null; guidedVerificationReady = true;
    for (const name of ["contacts", "provider", "toku", "revisions", "email", "readiness", "confirmation", "reminders", "delivery"] as const) failures.add(name);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("sent-unavailable-contacts").waitFor();
    await page.getByText("18,425.50 MXN").first().waitFor();
    await contactForm.waitFor();
    await selectPlatformOption(contactForm.getByRole("combobox", { name: "Outcome", exact: true }), "contacted");
    await contactForm.locator("input").fill("degraded-contact");
    assert.equal(await page.getByRole("button", { name: "Record contact", exact: true }).isEnabled(), true);
    const contactSaved = page.waitForResponse(response => response.url().endsWith("/finance") && response.request().method() === "POST");
    await page.getByRole("button", { name: "Record contact", exact: true }).click();
    await contactSaved;
    assert.equal(await page.getByRole("button", { name: "Record evidence", exact: true }).isEnabled(), true, "missing guided readiness does not block ordinary evidence capture");
    assert.equal(await page.getByRole("button", { name: "Confirm booking", exact: true }).count(), 0);
    // A deliberate retry requests only its section and preserves independent unavailable sections.
    failures.delete("contacts");
    const beforeRetry = sectionRequests.length;
    await page.getByTestId("sent-unavailable-contacts").getByRole("button", { name: "Retry section" }).click();
    await page.getByTestId("sent-unavailable-contacts").waitFor({ state: "detached" });
    assert.deepEqual(sectionRequests.slice(beforeRetry), ["contacts"]);
    assert.equal(await page.getByTestId("sent-unavailable-provider").count(), 1);
    assert.ok(await page.getByText("safe-provider-reference", { exact: false }).count());
    failures.delete("delivery");
    await page.getByTestId("sent-unavailable-delivery").getByRole("button", { name: "Retry section" }).click();
    await page.getByTestId("sent-unavailable-delivery").waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Send reminder", exact: true }).click();
    await selectPlatformOption(page.getByRole("combobox", { name: "Channel", exact: true }).first(), "manual_whatsapp");
    assert.equal(await page.getByRole("button", { name: "Preview message", exact: true }).isEnabled(), true,
      "an unavailable reminder history does not block an otherwise supported read-only preview");
    await page.getByRole("button", { name: "Preview message", exact: true }).click();
    await page.getByTestId("sent-followup-preview").waitFor();
    assert.equal(await page.getByRole("button", { name: "Create share link", exact: true }).isDisabled(), true,
      "sending still requires reminder history for duplicate protection");
    await page.keyboard.press("Escape");
    // Core ledger failures clear financial authority without hiding the saved agreement or contact work.
    failures.clear(); failures.add("finance");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("sent-unavailable-finance").waitFor();
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/sent-followup-advisory.jpg" });
    assert.equal(await page.getByTestId("sent-payment-state").innerText(), "Status unknown");
    await page.getByText("18,425.50 MXN").first().waitFor();
    assert.equal(await page.getByRole("button", { name: "Record evidence", exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: "Send reminder", exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: "Confirm booking", exact: true }).count(), 0);
    await selectPlatformOption(contactForm.getByRole("combobox", { name: "Outcome", exact: true }), "contacted");
    await contactForm.locator("input").fill("ledger-unavailable-contact");
    assert.equal(await page.getByRole("button", { name: "Record contact", exact: true }).isEnabled(), true);
    failures.clear();
    await page.getByTestId("sent-unavailable-finance").getByRole("button", { name: "Retry section" }).click();
    await page.getByTestId("sent-unavailable-finance").waitFor({ state: "detached" });
    assert.equal(await page.getByRole("button", { name: "Confirm payment", exact: true }).isEnabled(), true);
    // A retry for a changed revision must refresh the whole projection, never merge old dependent state.
    failures.add("finance");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("sent-unavailable-finance").waitFor();
    await selectPlatformOption(contactForm.getByRole("combobox", { name: "Outcome", exact: true }), "contacted");
    await contactForm.locator("input").fill("old-revision-contact");
    failures.clear(); currentVersion = 7;
    const revisionRetryStart = sectionRequests.length;
    await page.getByTestId("sent-unavailable-finance").getByRole("button", { name: "Retry section" }).click();
    await page.getByTestId("sent-offer-reference").filter({ hasText: "v7" }).waitFor();
    assert.deepEqual(sectionRequests.slice(revisionRetryStart), ["finance", "all"]);
    assert.equal(await contactForm.locator("input").inputValue(), "", "revision change retires dependent draft state");
    // Administrative placement never becomes delivery or payment authority through graceful degradation.
    historical = true; failures.add("finance"); failures.add("delivery");
    await page.goto(`${base}?lang=es&unsent=true`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Avanzada sin enviar" }).waitFor();
    await page.getByTestId("sent-followup-not-sent").waitFor();
    assert.equal(await page.getByRole("button", { name: "Enviar recordatorio", exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: "Confirmar reserva", exact: true }).count(), 0);
    await page.getByText("Pagos sin verificar.", { exact: false }).waitFor();
    coreStatus = 403;
    await page.getByTestId("sent-unavailable-finance").getByRole("button", { name: "Reintentar sección" }).click();
    await page.getByText("No se pudo cargar la información de Enviada.", { exact: false }).waitFor();
    assert.equal(await page.getByTestId("sent-quote-followup").count(), 0, "a forbidden retry removes previously cached authority");
    for (const status of [401, 403, 404]) {
      coreStatus = status;
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByText("No se pudo cargar la información de Enviada.", { exact: false }).waitFor();
      assert.equal(await page.getByTestId("sent-quote-followup").count(), 0, "no cached financial or command authority survives core denial");
      assert.equal(await page.getByRole("button", { name: "Enviar recordatorio", exact: true }).count(), 0);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

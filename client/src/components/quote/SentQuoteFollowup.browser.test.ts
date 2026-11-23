import { selectPlatformOption } from "../../../../server/testSupport/platformSelect";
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
import type { ReopenHold } from "../../../../shared/quoteReopening";

test("simple Enviada supports optional payment evidence, warning-based outcomes and safe reminder previews", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "sent-followup-browser-"));
  const app = express(), server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
    optimizeDeps: { entries: [path.resolve("client/src/components/quote/SentQuoteFollowup.browser.fixture.tsx")] },
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/SentQuoteFollowup.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const sentActions: any[] = [], financeActions: any[] = [], commercialActions: any[] = [];
  let receipt: any = null, reminder: any = null;
  let historical = false, canVerify = true, coreStatus = 200, version = 6, missingOffer = false, missingPaymentSetup = true;
  let structured = false, commercialVersion = 42, previewVersionOffset = 0;
  const failures = new Set<SentFollowupSection>();
  let reopenHolds: ReopenHold[] = [], readinessStatus = 200, reopenConflict = false;
  const reconciliations: any[] = [];
  await context.route("**/api/admin/quotes/sent-followup-fixture/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/reopening-readiness")) return route.fulfill({ status: readinessStatus,
      json: readinessStatus === 200 ? { version: commercialVersion, offerRevisionId: "offer-revision-fixture",
        ready: reopenHolds.length === 0, holds: reopenHolds } : { message: "Raw English unavailable evidence" } });
    if (url.pathname.endsWith("/deactivate")) {
      const body = route.request().postDataJSON(); reconciliations.push({ ...body, path: url.pathname });
      await new Promise(resolve => setTimeout(resolve, 100));
      reopenHolds = reopenHolds.filter(hold => !url.pathname.includes(`/${hold.offerId}/`));
      return route.fulfill({ json: { recorded: true, providerEnforced: false } });
    }
    const isFinance = url.pathname.endsWith("/finance"), isCommercial = url.pathname.endsWith("/commercial");
    if (isCommercial) {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON(); commercialActions.push(body);
        if (body.command === "reopen" && reopenConflict) {
          commercialVersion++; reopenConflict = false;
          return route.fulfill({ status: 409, json: { message: "Verify external link deactivation or record explicit manual reconciliation before revision" } });
        }
        commercialVersion++;
        return route.fulfill({ json: { id: "sent-followup-fixture", commercialStage: historical ? "under_review" : "sent",
          workQueueStage: body.command === "reopen" ? "under_review" : body.command === "close_lost" ? "lost" : "confirmed",
          commercialVersion, service: body.command === "transition" ? { id: "service-fixture", serviceNumber: "S-001" } : undefined } });
      }
      return route.fulfill({ json: { stage: historical ? "under_review" : "sent", workQueueStage: "sent", version: commercialVersion,
        offerRevisionId: missingOffer ? null : "offer-revision-fixture", safeguards: { hasFundsOrUncertainty: true, linkedService: true },
        transitions: [{ toStage: "confirmed", blockedReason: canVerify ? "Payment has not been verified; proceed with a warning." : "Separate finance authority is required" }] } });
    }
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON(); (isFinance ? financeActions : sentActions).push(body);
      if (isFinance && body.action === "mark_paid") {
        if (missingPaymentSetup) return route.fulfill({ status: 503, json: {
          code: "QUOTE_PAYMENT_SETUP_REQUIRED", supportReference: "11111111-1111-4111-8111-111111111111",
          message: "Falta preparar la configuración de pagos. Solicita a soporte la instalación revisada; reintentar no la instala.",
        } });
        receipt = { ...body, status: "verified" };
        return route.fulfill({ json: { id: body.receiptId || "receipt-fixture", status: "verified" } });
      }
      if (body.action === "preview") return route.fulfill({ json: { blocked: false, channel: body.channel, offerVersion: version + previewVersionOffset,
        subject: "Your moving offer", body: 'Hello Maya\nhttps://payments.example.test/?note=<img src=x onerror="window.__reminderPreviewInjected=true">',
        recipient: body.channel === "email" ? "maya@example.test" : "+525501010202", previewToken: "preview-fixture",
        notice: "Preview only. No message has been sent." } });
      if (body.action === "reminder") {
        reminder = { id: "reminder-fixture", offerRevisionId: "offer-revision-fixture", channel: body.channel,
          status: "queued", createdAt: "2026-11-19T12:00:00Z" };
        return route.fulfill({ json: reminder });
      }
      if (body.action === "dispatch") {
        reminder = { ...reminder, status: "manual_share_only" };
        return route.fulfill({ json: { ...reminder, manualUrl: "https://example.test/contact-only" } });
      }
      return route.fulfill({ status: 400, json: { message: "Unexpected fixture action" } });
    }
    if (coreStatus !== 200) return route.fulfill({ status: coreStatus, json: { message: "Unavailable" } });
    const offer = missingOffer ? null : { id: "offer-revision-fixture", amount: "18425.50", currency: "MXN", version,
      deadline: "2020-01-01T00:00:00Z" };
    const payload = { quoteNumber: "Q-2048", paymentState: receipt?.status === "verified" ? "confirmed" : "pending",
      finance: { offer, timezone: "America/Mexico_City", verified: receipt?.status === "verified" ? "18425.50" : "0",
        balance: "18425.50", canOperate: true, canVerify, guidedVerificationReady: true,
        historicalUnsent: historical, historicalPaymentEligible: historical,
        confirmation: { confirmed: false, eligible: false, blocker: "Missing payment or sending requirements" },
        receipts: receipt ? [{ id: "receipt-fixture", offerRevisionId: "offer-revision-fixture", source: "external_other",
          amount: "18425.50", currency: "MXN", ...receipt }] : [] },
      sendEvidence: { currentSend: false }, acknowledgment: null,
      reminders: reminder ? [reminder] : [], canOperate: true, emailReady: false,
    };
    if (!structured) return route.fulfill({ json: payload });
    const values: Record<SentFollowupSection, unknown> = {
      finance: { ...payload.finance, paymentState: payload.paymentState },
      readiness: { guidedVerificationReady: true, historicalPaymentEligible: historical },
      contacts: [], reminders: payload.reminders, delivery: { sendEvidence: payload.sendEvidence, acknowledgment: null },
      provider: null, toku: { links: [], events: [], blocked: true }, email: false, revisions: [], confirmation: payload.finance.confirmation,
    };
    const sections = Object.fromEntries(sentFollowupSections.map(name => [name, failures.has(name)
      ? { status: "unavailable", supportReference: `safe-${name}`, errorClass: "technical", stage: `sent-${name}` }
      : { status: "available", data: values[name] }]));
    return route.fulfill({ json: projectSentFollowup({ quoteNumber: payload.quoteNumber, offer,
      revisionId: offer?.id, revisionVersion: offer?.version, historicalUnsent: historical, canOperate: true,
      artifactPath: null, customerDashboardPath: "/dashboard/quotes/fixture", sections }) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  const base = `http://127.0.0.1:${address.port}/`;
  try {
    await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.getByTestId("sent-quote-followup").waitFor({ timeout: 60_000 });
    assert.equal(await page.getByTestId("sent-followup-contact").count(), 0);
    assert.equal(await page.getByTestId("stored-event-recovery").count(), 0);
    assert.equal(await page.getByText("Diagnostic details & evidence", { exact: true }).count(), 0);
    await page.getByText("18,425.50 MXN", { exact: true }).first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);

    // Expiry, missing acceptance and absent sending evidence do not block staff placement.
    await page.getByTestId("program-service").click();
    const scheduledDialog = page.getByRole("dialog");
    await scheduledDialog.getByRole("button", { name: "Confirm Scheduled", exact: true }).click();
    await scheduledDialog.waitFor({ state: "hidden" });
    assert.equal(commercialActions.at(-1).acknowledgeWarnings, true);
    assert.equal(commercialActions.at(-1).expectedVersion, 42);
    assert.equal(financeActions.length, 0, "progression never fabricates a paid ledger");

    await page.getByTestId("mark-paid-open").click();
    const paymentDialog = page.getByRole("dialog");
    assert.equal(await page.getByLabel(/Payment date \(optional\)/).inputValue(), "");
    assert.equal(await page.getByLabel("Evidence or reference (optional)", { exact: true }).inputValue(), "");
    assert.equal(await page.getByTestId("mark-paid-submit").isEnabled(), true);
    await page.getByTestId("mark-paid-submit").click();
    await page.getByRole("alert").filter({ hasText: "11111111-1111-4111-8111-111111111111" }).waitFor();
    assert.equal(await page.getByTestId("mark-paid-submit").isDisabled(), true, "persistent setup errors do not invite blind payment retries");
    assert.equal(receipt, null);
    const setupAttemptKey = financeActions.at(-1).key;
    coreStatus = 503;
    await Promise.all([
      page.waitForResponse(response => response.url().includes("/sent-followup") && response.status() === 503),
      page.getByRole("button", { name: "Check setup", exact: true }).click(),
    ]);
    await page.getByText("Payment status could not be loaded.", { exact: true }).waitFor();
    coreStatus = 200;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByTestId("mark-paid-submit").waitFor();
    assert.equal(await page.getByTestId("mark-paid-submit").isDisabled(), true, "a failed setup read cannot release the payment retry block");
    assert.equal(financeActions.length, 1);
    missingPaymentSetup = false;
    await page.getByRole("button", { name: "Check setup", exact: true }).click();
    await page.getByTestId("mark-paid-submit").click();
    await paymentDialog.waitFor({ state: "hidden" });
    assert.equal(financeActions.at(-1).key, setupAttemptKey, "setup recovery preserves submission identity");
    assert.equal(financeActions.at(-1).action, "mark_paid");
    assert.equal(financeActions.at(-1).amount, undefined, "server derives the exact amount");
    assert.equal(financeActions.at(-1).evidenceReference, undefined);
    assert.equal(financeActions.at(-1).effectiveAt, undefined);
    assert.match(financeActions.at(-1).key, /^[0-9a-f-]{36}$/i);
    await page.getByRole("button", { name: "Send reminder", exact: true }).click();
    assert.equal(await page.getByRole("combobox", { name: "Reminder purpose", exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await page.getByTestId("sent-followup-preview").waitFor();
    assert.equal(sentActions.at(-1).purpose, "move", "paid quotes default to a move-only reminder");
    await page.keyboard.press("Escape");

    receipt = null;
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Send reminder", exact: true }).click();
    previewVersionOffset = -1;
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await page.getByText("The offer changed. Refresh the preview.", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("sent-followup-preview").count(), 0, "a stale preview cannot authorize sending");
    previewVersionOffset = 0;
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await page.getByTestId("sent-followup-preview").waitFor();
    assert.equal(sentActions.filter(a => a.action === "reminder").length, 0);
    assert.equal(await page.getByRole("button", { name: "Send email", exact: true }).isDisabled(), true, "preview cannot activate an unready mailbox");
    await selectPlatformOption(page.getByRole("combobox", { name: "Channel", exact: true }), "manual_whatsapp");
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    const preview = page.getByTestId("sent-followup-preview");
    await preview.waitFor();
    assert.ok((await preview.innerText()).includes("<img"));
    assert.equal(await preview.locator("img,script").count(), 0);
    assert.equal(await page.evaluate(() => (window as any).__reminderPreviewInjected), undefined);
    await page.getByRole("dialog").getByRole("button", { name: "Open WhatsApp", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.ok(sentActions.find(a => a.action === "reminder")?.key);
    assert.equal(sentActions.filter(a => a.action === "dispatch").length, 1);

    // Optional support evidence and city-local date are sent only when supplied.
    receipt = { status: "awaiting_validation" };
    historical = true;
    await page.goto(`${base}?lang=es&unsent=true`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("mark-paid-open").click();
    await page.getByLabel(/Fecha del pago \(opcional\)/).fill("2025-01-02T10:30");
    await page.getByLabel("Comprobante o referencia (opcional)", { exact: true }).fill("bank-statement-reference");
    await page.getByTestId("mark-paid-submit").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(financeActions.at(-1).receiptId, "receipt-fixture");
    assert.equal(financeActions.at(-1).evidenceReference, "bank-statement-reference");
    assert.equal(financeActions.at(-1).effectiveAt, "2025-01-02T16:30:00.000Z");
    await page.getByTestId("reopen-quote").click();
    await page.getByRole("button", { name: "Confirmar regreso", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(commercialActions.at(-1).command, "reopen");

    // The reported dead end: unsent prepared and older outstanding revisions
    // can both record real evidence without leaving Enviada.
    reopenHolds = [1, 2].map(version => ({ code: "external", offerId: `external-${version}`, version, canReconcile: true }));
    await page.getByTestId("reopen-quote").click();
    let returnDialog = page.getByTestId("reopening-dialog");
    await returnDialog.getByText("Oferta v2", { exact: true }).waitFor();
    assert.equal(await returnDialog.getByRole("button", { name: "Confirmar regreso", exact: true }).isDisabled(), true);
    assert.match(await returnDialog.innerText(), /La plataforma no lo desactiva automáticamente/);
    for (const version of [1, 2]) {
      const field = page.locator(`#external-link-reconciliation-evidenceexternal-${version}`);
      await field.fill("too short");
      const save = field.locator("..").getByRole("button", { name: "Registrar conciliación", exact: true });
      assert.equal(await save.isDisabled(), true);
      await field.fill(`Proveedor verificó desactivación, referencia sintética ${version}.`);
      await save.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
      await field.waitFor({ state: "hidden" });
    }
    assert.equal(reconciliations.length, 2, "repeat clicks cannot duplicate evidence writes");
    assert.equal(reconciliations[0].expectedVersion, commercialVersion);
    assert.equal(await returnDialog.getByRole("button", { name: "Confirmar regreso", exact: true }).isEnabled(), true);
    reopenConflict = true;
    await returnDialog.getByRole("button", { name: "Confirmar regreso", exact: true }).click();
    await returnDialog.getByText("La versión cambió.", { exact: false }).waitFor();
    assert.doesNotMatch(await returnDialog.innerText(), /Verify external link/);
    assert.equal(await returnDialog.getByRole("button", { name: "Confirmar regreso", exact: true }).isDisabled(), true);
    await returnDialog.getByRole("button", { name: "Actualizar requisitos", exact: true }).click();
    const beforeReturn = commercialActions.length;
    // Refresh deliberately retires the old identity and disables confirmation.
    // Wait for the refreshed command to become actionable before simulating
    // repeated clicks; evaluate() itself bypasses Playwright's enabled wait.
    await returnDialog.getByRole("button", { name: "Confirmar regreso", exact: true }).click({ trial: true });
    await returnDialog.getByRole("button", { name: "Confirmar regreso", exact: true }).evaluate(button => {
      (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click();
    });
    await returnDialog.waitFor({ state: "hidden" });
    assert.equal(commercialActions.length, beforeReturn + 1);
    assert.equal(commercialActions.at(-1).offerRevisionId, "offer-revision-fixture");

    reopenHolds = [{ code: "managed", version: 3 }, { code: "delivery", version: 4 }, { code: "funds" }, { code: "service" }];
    await page.getByTestId("reopen-quote").click();
    returnDialog = page.getByTestId("reopening-dialog");
    await returnDialog.getByText(/Finanzas debe vencer/).waitFor();
    assert.equal(await returnDialog.getByTestId("external-link-reconciliation").count(), 0);
    assert.equal(await returnDialog.getByRole("button", { name: "Confirmar regreso", exact: true }).isDisabled(), true);
    await returnDialog.getByRole("button", { name: "Ofertas y pagos", exact: true }).click();
    assert.equal(await page.evaluate(() => document.body.dataset.financeOpened), "true");
    readinessStatus = 503;
    await page.getByTestId("reopen-quote").click();
    returnDialog = page.getByTestId("reopening-dialog");
    await returnDialog.getByText(/No se pudieron verificar los requisitos/).waitFor();
    assert.equal(await returnDialog.getByRole("button", { name: "Confirmar regreso", exact: true }).isDisabled(), true);
    assert.doesNotMatch(await returnDialog.innerText(), /Raw English/);
    readinessStatus = 200; reopenHolds = [];
    await returnDialog.getByRole("button", { name: "Actualizar requisitos", exact: true }).click();
    await returnDialog.getByRole("button", { name: "Confirmar regreso", exact: true }).click();
    await returnDialog.waitFor({ state: "hidden" });

    await page.getByTestId("close-lost-sent-followup-fixture").click();
    await page.getByRole("button", { name: "Confirmar pérdida", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(commercialActions.at(-1).command, "close_lost");
    assert.equal(commercialActions.at(-1).acknowledgeWarnings, true);

    receipt = null; structured = true;
    for (const section of ["contacts", "provider", "toku", "revisions", "email", "readiness", "confirmation"] as const) failures.add(section);
    await page.reload({ waitUntil: "domcontentloaded" });
    assert.equal(await page.getByTestId("mark-paid-open").isEnabled(), true, "unrelated optional reads do not prevent payment confirmation");
    failures.add("finance");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByText("El estado de pago no está disponible.", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("mark-paid-open").isDisabled(), true, "unknown ledger cannot authorize a new payment");
    assert.equal(await page.getByTestId("program-service").isEnabled(), true, "a financial read failure does not block administrative placement");
    await page.getByTestId("program-service").click();
    await page.getByRole("button", { name: "Confirmar Programada", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(commercialActions.at(-1).acknowledgeWarnings, true);

    failures.clear(); missingOffer = true;
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("program-service").click();
    await page.getByRole("button", { name: "Confirmar Programada", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(commercialActions.at(-1).offerRevisionId, undefined);
    missingOffer = false; canVerify = false;
    await page.reload({ waitUntil: "domcontentloaded" });
    assert.equal(await page.getByTestId("mark-paid-open").isDisabled(), true, "existing verification permission is still required");

    canVerify = true; structured = false; historical = false;
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("sent-quote-followup").waitFor();
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/sent-followup-simple.jpg", fullPage: true });
    for (const status of [401, 403, 404]) {
      coreStatus = status; await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByText("No se pudo cargar el estado de pago.", { exact: true }).waitFor();
      assert.equal(await page.getByTestId("sent-quote-followup").count(), 0);
      assert.equal(await page.getByTestId("mark-paid-open").count(), 0);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

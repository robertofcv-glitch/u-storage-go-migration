import { selectPlatformOption, platformOptions } from "./testSupport/platformSelect";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createServer as createVite } from "vite";

// Real components and query invalidation; synthetic API, no app auth bypass.
test("finance summaries and guided actions work bilingually on desktop/mobile without charging or sending", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "finance-browser-"));
  const vite = await createVite({ configFile: false, root: path.resolve("client"),
    cacheDir: path.join(directory, "cache"), plugins: [react(), tailwindcss()],
    css: { postcss: { plugins: [] } },
    optimizeDeps: { noDiscovery: true, include: ["react", "react-dom/client", "react/jsx-runtime",
      "react/jsx-dev-runtime", "@tanstack/react-query", "lucide-react", "@radix-ui/react-slot",
      "@radix-ui/react-label", "@radix-ui/react-dialog", "class-variance-authority", "clsx", "tailwind-merge",
      "@radix-ui/react-select", "@radix-ui/react-popover", "cmdk", "react-i18next", "wouter", "use-sync-external-store/shim"] },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: false }, appType: "custom" });
  const app = express();
  app.get("/__finance-fixture", async (req, res) => {
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/financeBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", message => { if (message.type() === "error" && !message.text().includes("Failed to load resource")) errors.push(message.text()); });
  const attempts: any[] = [];
  let failCreate = true, failFinance = false;
  let finance: any = {
    offer: { id: "offer-fixture", amount: "10000.00", currency: "MXN", deadline: "2100-01-02T00:00:00Z",
      snapshot: { paymentPolicy: { version: "approved-commercial-v1" } }, paymentRequest: { hostedUrl: "https://example.test/payment" } },
    state: { deliveryState: "accepted", acceptedAt: "2026-10-21T14:00:00Z" }, deadline: "2100-01-01T00:00:00Z",
    timezone: "America/Mexico_City", payable: true, received: "4000.00", verified: "4000.00", balance: "6000.00",
    verifiedAt: "2026-10-21T16:00:00Z", paymentRequestStatus: "external_unverified",
    charges: [], receipts: [{ id: "pending-fixture", status: "pending", amount: "500.00", currency: "MXN" }], exceptions: [], followups: [], refunds: [],
    canOperate: true, canCreateCharge: true, canSupervise: true, canVerify: true, canApprove: true,
  };
  await page.route("**/api/**", async route => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill(failFinance ? { status: 503, json: { message: "Synthetic unavailable finance" } } : { json: finance });
    const body = req.postDataJSON(); attempts.push(body);
    if (body.action === "create" && failCreate) {
      failCreate = false;
      return route.fulfill({ status: 503, json: { message: "Synthetic retryable request failure" } });
    }
    if (body.action === "create") finance.charges.push({ ...body, id: "charge-fixture", verified: "0.00", balance: body.amount, status: "prepared", receipts: [] });
    if (body.action === "link") {
      Object.assign(finance.charges[0], { status: "ready", hostedUrl: "/api/additional-payment-requests/"+"a".repeat(64) });
    }
    if (body.action === "receipt") finance.charges[0].receipts.push({ ...body, id: "additional-receipt", status: "awaiting_validation" });
    if (body.action === "verify") {
      assert.equal(body.key, undefined);
      finance.charges[0].receipts[0].status = "verified";
      Object.assign(finance.charges[0], { status: "paid", verified: "120.50", balance: "0.00", verifiedAt: "2026-10-22T15:00:00Z" });
      finance.additionalFundsReviewRequired = true;
    }
    if (body.action === "refund") { finance.refunds.push({ id: "authorized-refund", amount: body.amount, status: "approved_pending_execution" }); finance.remainingRefundable = "0.00"; }
    if (body.action === "cancel") finance.cancellation = {
      id: "synthetic-cancellation", status: "pending_approval", initiator: body.initiator,
      requestedBy: "staff-requester-fixture", approvedBy: null, requestedAt: "2026-10-25T12:00:00Z",
      reason: body.reason, reasonCode: body.reasonCode, evidenceReference: body.evidenceReference,
      policy: { version: "approved-commercial-v1" }, calculation: { paid: "10000.00", currency: "MXN",
        eligible: body.initiator === "customer" ? "9700.00" : null,
        eligibility: body.initiator === "customer" ? undefined : "pending_finance_review" },
    };
    return route.fulfill({ json: { id: "operation-fixture" } });
  });
  try {
    await page.setViewportSize({ width: 1150, height: 950 });
    await page.goto(origin+"/__finance-fixture");
    await page.getByText("Pago verificado parcialmente", { exact: false }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Abrir solicitud", exact: true }).getAttribute("href"), "https://example.test/payment");
    assert.equal(await page.locator("details[open]").count(), 0);
    assert.equal(attempts.length, 0);
    await page.locator("summary").click();
    const verify = page.getByRole("button", { name: "Verificar pago", exact: true });
    await verify.waitFor();
    assert.equal(await verify.isDisabled(), true);
    const verifyReason = page.getByLabel("Motivo de validación / conciliación", { exact: true });
    assert.equal(await verifyReason.getAttribute("aria-invalid"), "true");
    await page.getByRole("status").filter({ hasText: "Falta el motivo de validación." }).waitFor();
    await verifyReason.fill("Synthetic validation reason");
    await page.getByLabel("Evidencia adicional", { exact: true }).fill("Synthetic evidence");
    assert.equal(await verify.isEnabled(), true);
    assert.equal(await verifyReason.getAttribute("aria-invalid"), "false");
    finance.receipts = [];
    await page.reload();
    await page.getByRole("button", { name: "Cobro adicional", exact: true }).click();
    assert.equal(attempts.length, 0, "opening a charge must not mutate or send");
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Importe del cargo", exact: true }).fill("120.50");
    await dialog.getByRole("textbox", { name: "Concepto del cargo" }).fill("Empaque adicional");
    await dialog.getByLabel("Vencimiento del cargo").fill("2099-12-01T12:00");
    await dialog.getByRole("textbox", { name: "Instrucciones de pago manual" }).fill("Synthetic transfer instructions only");
    await dialog.getByRole("button", { name: "Guardar como preparado" }).click();
    await dialog.getByRole("alert").getByText("Synthetic retryable request failure").waitFor();
    await dialog.getByRole("button", { name: "Reintentar" }).click();
    await page.getByText("Empaque adicional", { exact: false }).first().waitFor();
    assert.equal(attempts[0].key, attempts[1].key);
    assert.equal(finance.charges.length, 1);
    assert.equal(finance.charges[0].status, "prepared");
    await page.getByRole("button", { name: "Detalles y acciones" }).click();
    await page.getByLabel("Autorización externa", { exact: true }).fill("Synthetic approved instructions");
    await page.getByLabel("Referencia de evidencia del enlace").fill("Synthetic authorization evidence");
    await page.getByRole("button", { name: "Generar solicitud de pago", exact: true }).click();
    await page.getByRole("link", { name: "Abrir", exact: true }).waitFor();
    assert.match((await page.getByRole("link", { name: "Abrir", exact: true }).getAttribute("href"))!, /\/api\/additional-payment-requests\/a{64}$/);
    await page.getByLabel("Importe recibido", { exact: true }).fill("120.50");
    await page.getByLabel("Referencia del comprobante", { exact: true }).fill("Synthetic bank transfer");
    await page.getByLabel("Fecha efectiva del pago").fill("2026-10-22T12:00");
    await page.getByLabel("Referencia de evidencia del pago").fill("Synthetic settlement evidence");
    await page.getByRole("button", { name: "Registrar recibido · no verificado" }).click();
    await page.getByText("Synthetic bank transfer", { exact: false }).first().waitFor();
    assert.equal(finance.charges[0].verified, "0.00");
    await page.getByLabel("Motivo de verificación", { exact: true }).fill("Reviewed synthetic settlement");
    await page.getByLabel("Evidencia adicional", { exact: true }).fill("Synthetic statement");
    await page.getByRole("button", { name: "Verificar con evidencia" }).click();
    await page.getByText("Pago registrado", { exact: true }).waitFor();
    assert.equal(finance.verified, "4000.00");
    assert.equal(finance.balance, "6000.00");
    assert.ok(attempts.every(b => !["send", "debit", "charge_saved_method"].includes(b.action)));
    await page.getByRole("button", { name: "Cerrar detalles", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1));
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/finance-additional-mobile.jpg", fullPage: true });
    // Independent original-only cancellation fixture, with no extra funds.
    finance = { ...finance, charges: [], additionalFundsReviewRequired: false, cancellation: { id: "cancel-fixture", status: "cancelled", calculation: { paid: "10000.00", fee: "300.00",
      eligible: "7700.00", alreadyReturned: "2000.00", currency: "MXN", taxes: "0.00" }, policy: { version: "approved-commercial-v1" } },
      remainingRefundable: "7000.00", refunds: [{ id: "pending-refund", amount: "700.00", status: "approved_pending_execution" }] };
    await page.reload();
    await page.getByRole("button", { name: "Reembolsar", exact: true }).click();
    await dialog.getByRole("button", { name: /^Total autorizado restante/ }).click();
    assert.equal(await dialog.getByLabel("Importe del reembolso", { exact: true }).inputValue(), "7000.00");
    await dialog.getByLabel("Importe del reembolso", { exact: true }).fill("7000.01");
    assert.equal(await dialog.getByRole("button", { name: "Registrar autorización" }).isDisabled(), true);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1));
    await mkdir("generated-artifacts", { recursive: true });
    await page.screenshot({ path: "generated-artifacts/finance-refund-mobile.jpg", fullPage: true });
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("dialog").count(), 0);
    await page.screenshot({ path: "generated-artifacts/finance-overview-mobile.jpg", fullPage: true });
    finance = { ...finance, payable: false, deadline: "2020-01-01T00:00:00Z", providerReversals: true, canCreateCharge: false, canApprove: false };
    await page.goto(origin+"/__finance-fixture?lang=en");
    await page.getByText("A reversal is recorded.", { exact: false }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Open request", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Additional charge", exact: true }).isDisabled(), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1));
    failFinance = true;
    await page.reload();
    await page.getByRole("button", { name: "Retry", exact: true }).waitFor();
    failFinance = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByRole("button", { name: "Refund", exact: true }).waitFor();
    finance.additionalFundsReviewRequired = true;
    finance.remainingRefundable = null;
    finance.cancellation.status = "pending_approval";
    finance.canApprove = true;
    await page.reload();
    await page.getByText("Additional funds are recorded", { exact: false }).waitFor();
    await page.getByRole("button", { name: "Refund", exact: true }).click();
    await dialog.getByLabel("Approval reason", { exact: true }).fill("Synthetic review attempt");
    assert.equal(await dialog.getByRole("button", { name: "Approve cancellation", exact: true }).isDisabled(), true);
    assert.equal(await dialog.getByRole("button", { name: "Record authorization", exact: true }).count(), 0);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    finance = { ...finance, state: { deliveryState: "failed", acceptedAt: null }, sentAt: null, verifiedAt: null,
      providerReversals: false, additionalFundsReviewRequired: false, verified: "0.00", balance: "10000.00", receipts: [], charges: [], cancellation: null, remainingRefundable: null };
    await page.reload();
    await page.getByText("Failed", { exact: true }).waitFor();
    await page.getByText("No send acceptance is recorded.", { exact: false }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Additional charge", exact: true }).isDisabled(), true);
    finance.state.deliveryState = "queued";
    await page.reload();
    await page.getByText("Send pending", { exact: true }).waitFor();
    assert.equal(await page.getByText("Sent", { exact: true }).count(), 0);
    for (const lang of ["es", "en"]) for (const initiator of ["customer", "admin", "provider"]) {
      const es = lang === "es";
      finance = { ...finance, commercialStage: "confirmed", canCancel: true, canSupervise: true,
        canCloseLost: false, canCreateCharge: false, canApprove: false, additionalFundsReviewRequired: false,
        payable: false, received: "10000.00", verified: "10000.00", balance: "0.00", cancellation: null,
        receipts: [], refunds: [], exceptions: [], charges: [] };
      await page.goto(`${origin}/__finance-fixture?lang=${lang}`);
      await page.locator("summary").click();
      await selectPlatformOption(page.getByLabel(es ? "Quién inicia la cancelación (no quién la registra)" : "Cancellation initiator (not the staff requester)", { exact: true }), initiator);
      await page.getByLabel(es ? "Detalle de cancelación" : "Cancellation details", { exact: true }).fill("Synthetic service cancellation");
      await page.getByLabel(es ? "Evidencia de solicitud" : "Request evidence", { exact: true }).fill("synthetic-initiator-evidence");
      await page.getByRole("button", { name: es ? "Solicitar cancelación" : "Request cancellation", exact: true }).click();
      await page.getByText("staff-requester-fixture", { exact: false }).waitFor();
      assert.equal(attempts.at(-1).initiator, initiator);
      assert.equal(attempts.at(-1).action, "cancel");
      if (initiator !== "customer")
        await page.getByText(es ? /Fondos preservados: elegibilidad pendiente/ : /Funds preserved: refund eligibility requires/).waitFor();
      assert.equal(await page.getByRole("button", { name: es ? "Aprobar cancelación" : "Approve cancellation", exact: true }).count(), 0,
        "requester does not acquire approval authority");
    }
    finance = { ...finance, cancellation: null, commercialStage: "sent", canCancel: false, canSupervise: false };
    await page.reload();
    await page.locator("summary").click();
    assert.equal(await page.getByRole("button", { name: "Request cancellation", exact: true }).isDisabled(), true);
    finance = { ...finance, adjustments: null, charges: null, commercialStage: "under_review", canRecordFollowup: true,
      canOperate: false, canVerify: false, canApprove: false,
      canAmend: false, canManageAdjustments: false, canCreateCharge: false, canSupervise: false,
      adjustmentAvailability: { status: "unavailable", errorClass: "setup", supportReference: "11111111-1111-4111-8111-111111111111" } };
    const beforeUnavailable = attempts.length;
    await page.goto(origin+"/__finance-fixture?lang=es");
    await page.getByRole("alert").filter({ hasText: "No se puede verificar el historial de ajustes" }).waitFor();
    await page.getByText("11111111-1111-4111-8111-111111111111", { exact: false }).waitFor();
    await page.getByText("Cargos adicionales no verificables", { exact: false }).waitFor();
    assert.equal(await page.getByText("Todavía no hay cargos adicionales.", { exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Cobro adicional", exact: true }).isDisabled(), true);
    await page.locator("summary").click();
    const followupPanel = page.getByRole("heading", { name: "Seguimiento comercial", exact: true }).locator("../..");
    await followupPanel.getByRole("combobox").nth(1).click();
    await page.getByRole("option", { name: "Contactado", exact: true }).click();
    await followupPanel.getByRole("textbox").fill("Contacto sintético; no se envió ningún mensaje.");
    assert.equal(await followupPanel.getByRole("button", { name: "Registrar seguimiento", exact: true }).isEnabled(), true,
      "independent contact recording is not disabled by unavailable adjustment history");
    assert.equal(attempts.length, beforeUnavailable);
    finance.adjustmentAvailability = { status: "available" };
    finance.charges = [];
    await page.getByRole("button", { name: "Verificar disponibilidad", exact: true }).click();
    await page.getByText("Todavía no hay cargos adicionales.", { exact: true }).waitFor();
    assert.equal(await page.getByText("No se puede verificar el historial de ajustes", { exact: false }).count(), 0);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Finance browser errors:", errors);
    console.error("Finance rendered body:", await page.locator("body").innerText());
    throw error;
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

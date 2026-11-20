import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";

test("manual commercial transitions and offer delivery require confirmation and remain retryable", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "commercial-stage-actions-"));
  const app = express();
  const server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: [
      { find: "@/hooks/useAuth", replacement: path.resolve("client/src/components/quote/CommercialStageActions.browser.auth.ts") },
      { find: "@", replacement: path.resolve("client/src") },
      { find: "@shared", replacement: path.resolve("shared") },
    ] },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/CommercialStageActions.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const transitionBodies: Array<Record<string, unknown>> = [];
  const sendRequests: string[] = [];
  let reconcileRequests = 0;
  let transitionFail = true;
  let legacyGenericFail = false;
  let staleTransition = false;
  let commercialVersion = 12;
  let permissionBlocked = false;
  let sendFail = true;
  let legacyGenericDeliveryFail = false;
  let bookingMode = false;
  let bookingBlocker: string | null = null;
  let bookingCreated = false;
  let bookingFail = false;
  let bookingOffer = "booking-offer-1";
  let staleBookingOffer = false;
  // Optional workspace failures must not prevent the real Enviada parent from
  // mounting its independent, authoritative stage control.
  await context.route("**/api/**", route => route.fulfill({ status: 503, json: { message: "Synthetic optional workspace unavailable" } }));
  await context.route("**/api/admin/quotes/eligible-owners", route => route.fulfill({ json: { teamMembers: [] } }));
  await context.route("**/api/admin/services**", route => route.fulfill({ json: {
    services: bookingCreated ? [{ id: "service-stage-1", serviceNumber: "USG-000692" }] : [],
  } }));
  await context.route("**/api/admin/quotes/guard-fixture/sent-followup", route => route.fulfill({ json: {
    canOperate: true, quoteNumber: "Q-421", paymentState: "pending", reminders: [],
    finance: { offer: { id: bookingOffer, amount: "4000", currency: "MXN", version: 1 },
      canOperate: true, canVerify: false, receipts: [], confirmation: { confirmed: false, eligible: false } },
  } }));
  await context.route("**/api/admin/quotes/guard-fixture/commercial", async route => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      transitionBodies.push(body);
      if (bookingMode) {
        assert.equal(body.toStage, "confirmed");
        assert.equal(body.offerRevisionId, "booking-offer-1");
        if (staleBookingOffer) {
          staleBookingOffer = false; bookingOffer = "booking-offer-2";
          return route.fulfill({ status: 409, json: { message: "The offer changed; refresh before confirming this booking" } });
        }
        if (bookingFail) {
          bookingFail = false;
          return route.fulfill({ status: 503, json: { message: "Service numbering schema requires approved installation before confirmation" } });
        }
        bookingCreated = true;
        return route.fulfill({ json: { commercialStage: "confirmed", service: { id: "service-stage-1", serviceNumber: "USG-000692" } } });
      }
      if (transitionFail) {
        transitionFail = false;
        return route.fulfill({ status: 500, json: { code: "SERVICE_OPERATION_FAILED", message: "secret database text", supportReference: "safe-ref-421" } });
      }
      if (legacyGenericFail) {
        legacyGenericFail = false;
        return route.fulfill({ status: 500, json: { message: "Service operation failed" } });
      }
      if (staleTransition) {
        staleTransition = false;
        commercialVersion = 13;
        permissionBlocked = true;
        return route.fulfill({ status: 409, json: { code: "VERSION_CONFLICT", message: "Quote changed" } });
      }
      return route.fulfill({ json: { ok: true } });
    }
    if (bookingMode) return route.fulfill({ json: {
      stage: bookingCreated ? "confirmed" : "sent", version: commercialVersion + (bookingCreated ? 1 : 0),
      offerRevisionId: bookingOffer,
      service: bookingCreated ? { id: "service-stage-1", serviceNumber: "USG-000692" } : null,
      ambiguous: false, ownerId: null, creatorId: null, ownerAtSendId: null, ownerAtConfirmationId: null,
      transitions: [{ toStage: "confirmed", blockedReason: bookingBlocker },
        { toStage: "completed", blockedReason: bookingCreated ? null : "Service must be completed" }], audit: [],
    } });
    return route.fulfill({ json: {
      stage: "under_review", version: commercialVersion, ambiguous: false, creatorId: null, ownerId: "owner-1",
      ownerAtSendId: null, ownerAtConfirmationId: null, transitions: [{ toStage: "sent", blockedReason: permissionBlocked ? "Permission changed" : null }],
      safeguards: { currentSend: false, fullyPaid: false, hasFundsOrUncertainty: false }, audit: [],
    } });
  });
  await context.route("**/api/admin/quotes/guard-fixture/final-offers/offer-421/send", async route => {
    sendRequests.push(route.request().method());
    if (sendFail) {
      sendFail = false;
      return route.fulfill({ status: 500, json: { code: "SERVICE_OPERATION_FAILED", message: "secret provider response", supportReference: "send-ref-421" } });
    }
    if (legacyGenericDeliveryFail) {
      legacyGenericDeliveryFail = false;
      return route.fulfill({ status: 500, json: { message: "Service operation failed" } });
    }
    await new Promise(resolve => setTimeout(resolve, 180));
    return route.fulfill({ json: { ok: true } });
  });
  await context.route("**/api/admin/quotes/guard-fixture/final-offers/offer-421/email-preview", route => route.fulfill({
    json: { recipient: "client@example.test", recipientName: "Synthetic stage customer", language: "es",
      subject: "Synthetic quote", html: "<p>Synthetic quote preview</p>", version: 3 },
  }));
  await context.route("**/api/admin/quotes/guard-fixture/final-offers/offer-421/reconcile", route => {
    reconcileRequests++;
    return route.fulfill({ json: { state: "accepted" } });
  });
  const page = await context.newPage();
  // A fresh isolated Vite cache can take longer than an action assertion.
  page.setDefaultNavigationTimeout(60_000);
  page.setDefaultTimeout(15000);
  const runtimeErrors: string[] = [];
  page.on("pageerror", error => runtimeErrors.push(error.message));
  const base = `http://127.0.0.1:${address.port}/`;
  try {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    assert.equal(await page.getByLabel("Transition note (optional)").count(), 0, "note is not rendered outside the confirmation");
    const transition = page.getByRole("button", { name: "Sent to customer", exact: true });
    await transition.waitFor().catch(async cause => {
      throw new Error(`Stage action unavailable in synthetic harness: ${runtimeErrors.join("; ")}; ${await page.locator("body").innerText()}`, { cause });
    });
    await transition.click();
    const dialog = page.getByTestId("commercial-transition-dialog");
    await dialog.waitFor();
    assert.equal(await page.getByTestId("confirm-commercial-transition").isEnabled(), true, "an optional note does not prevent progression");
    assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true, "transition confirmation receives keyboard focus");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await transition.evaluate(el => el === document.activeElement), true, "cancel restores focus to the manual transition trigger");
    assert.equal(transitionBodies.length, 0, "cancel does not send a transition command");
    await transition.click();
    await dialog.getByLabel("Transition note (optional)").fill("Confirmed the next step with the customer");
    const confirm = page.getByTestId("confirm-commercial-transition");
    await confirm.evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
    await dialog.getByText(/The operation could not be completed/).waitFor();
    await dialog.getByText("safe-ref-421").waitFor();
    assert.equal(transitionBodies.length, 1, "synchronous duplicate confirmation dispatch sends one command");
    assert.equal(await dialog.getByText("secret database text").count(), 0, "technical response details remain private");
    assert.equal(await confirm.isEnabled(), true, "failed operation remains retryable");
    const transitionKey = transitionBodies[0].key;
    await confirm.click();
    await page.getByTestId("commercial-transition-dialog").waitFor({ state: "detached" });
    assert.equal(transitionBodies.length, 2);
    assert.equal(transitionBodies[1].key, transitionKey, "retry keeps the operation identity");
    staleTransition = true;
    await transition.click();
    await dialog.getByLabel("Transition note (optional)").fill("Confirmed the next step with the customer");
    await confirm.click();
    await dialog.getByText(/stage or version changed/i).waitFor();
    assert.equal(await confirm.isDisabled(), true, "a refreshed version or permission blocker disables stale confirmation");
    assert.equal(transitionBodies.length, 3, "a stale action is not automatically replayed");

    bookingMode = true;
    bookingBlocker = "Verified payment must cover 100% of the final total without unresolved funds, with commercial acceptance";
    await page.goto(`${base}?booking=1&lang=es`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("stage-service-cache").getByText("No linked service · 0").waitFor();
    const bookingButton = page.getByRole("button", { name: "Programar servicio", exact: true });
    await bookingButton.waitFor();
    assert.equal(await bookingButton.count(), 1, "Enviada has exactly one scheduling action");
    assert.equal(await page.getByTestId("commercial-guard-controls").count(), 0, "the legacy stage card does not duplicate Enviada");
    assert.equal(await page.getByTestId("manual-stage-action").count(), 0, "manual header transitions are not duplicated");
    assert.equal(await page.getByRole("button", { name: "Cerrada – Realizada", exact: true }).count(), 0, "future completion is absent in Enviada");
    const bookingDialog = page.getByRole("dialog", { name: "Programar servicio", exact: true });
    const confirmBooking = bookingDialog.getByRole("button", { name: "Confirmar Programada", exact: true });
    await bookingButton.click();
    await bookingDialog.getByText(/Puedes avanzar; quedarán registrados como advertencias/).waitFor();
    await confirmBooking.waitFor();
    assert.equal(await confirmBooking.isEnabled(), true, "missing financial evidence is a warning, not a progression limit");
    assert.equal(transitionBodies.length, 3, "opening a blocked booking cannot create a service");
    await bookingDialog.getByRole("button", { name: "Cancelar", exact: true }).click();
    bookingBlocker = "Separate finance or sales-supervisor authority is required";
    await page.reload({ waitUntil: "domcontentloaded" });
    await bookingButton.click();
    await bookingDialog.getByText(/Puedes avanzar; quedarán registrados como advertencias/).waitFor();
    assert.equal(await confirmBooking.isEnabled(), true, "financial verification authority is not required for administrative progression");
    await bookingDialog.getByRole("button", { name: "Cancelar", exact: true }).click();
    bookingBlocker = null;
    staleBookingOffer = true;
    await page.reload({ waitUntil: "domcontentloaded" });
    await bookingButton.click();
    await confirmBooking.click();
    await bookingDialog.getByText(/The offer changed; refresh before confirming this booking/).waitFor();
    assert.equal(await confirmBooking.isDisabled(), true, "changed offer identity blocks confirmation even if the stage version did not change");
    assert.equal(await page.getByTestId("stage-linked-service").count(), 0);
    bookingOffer = "booking-offer-1";
    bookingFail = true;
    await page.reload({ waitUntil: "domcontentloaded" });
    await bookingButton.click();
    await bookingDialog.getByText(/Avanzar no acredita pago, aceptación ni envío/).waitFor();
    assert.equal(await confirmBooking.isEnabled(), true, "scheduling does not require a note");
    await confirmBooking.evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
    await bookingDialog.getByText(/Service numbering schema/).waitFor();
    assert.equal(await page.getByTestId("stage-linked-service").count(), 0, "failed creation never renders booking success");
    const failedBooking = transitionBodies.at(-1)!;
    await confirmBooking.click();
    await bookingDialog.waitFor({ state: "detached" });
    await page.getByTestId("commercial-guard-stage").getByText("Cerrada – Programada", { exact: true }).waitFor();
    const serviceLink = page.getByTestId("stage-linked-service").getByRole("link", { name: /USG-000692/ });
    await serviceLink.waitFor();
    await page.getByTestId("stage-service-cache").getByText("USG-000692 · 1").waitFor();
    assert.equal(await serviceLink.getAttribute("href"), "/admin/dashboard/services/service-stage-1");
    assert.equal(transitionBodies.at(-1)!.key, failedBooking.key, "service creation retry keeps its action identity");
    assert.equal(transitionBodies.at(-1)!.acknowledgeWarnings, true, "the sole Enviada action retains explicit warning acknowledgment");
    assert.equal(transitionBodies.length, 6, "one stale attempt, one failed booking and one retry; duplicate clicks are ignored");
    assert.equal(await page.getByRole("button", { name: "Cerrada – Realizada", exact: true }).count(), 1, "completion belongs to the confirmed stage");
    bookingMode = false;

    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(`${base}?delivery=1&dirty=1`, { waitUntil: "domcontentloaded" });
    assert.equal(await page.getByRole("button", { name: "Send email" }).isDisabled(), true,
      "unsaved preparation prevents opening a delivery confirmation");
    assert.equal(await page.getByRole("dialog").count(), 0);
    await page.goto(`${base}?delivery=1`, { waitUntil: "domcontentloaded" });
    const send = page.getByRole("button", { name: "Send email" });
    await send.click();
    const sendDialog = page.getByTestId("offer-send-confirmation");
    await sendDialog.waitFor();
    assert.equal(sendRequests.length, 0, "opening delivery confirmation does not contact the provider");
    assert.equal(await sendDialog.evaluate(el => el.contains(document.activeElement)), true, "delivery confirmation receives keyboard focus");
    await page.keyboard.press("Escape");
    await sendDialog.waitFor({ state: "hidden" });
    assert.equal(await send.evaluate(el => el === document.activeElement), true, "Escape restores focus to the portal send action");
    assert.equal(sendRequests.length, 0, "cancel does not send");
    await send.click();
    const confirmSend = page.getByTestId("confirm-offer-send");
    await confirmSend.click();
    await sendDialog.getByText("The outcome could not be confirmed. Check send status; no new email will be started.").waitFor();
    const forwardedDeliveryError = page.getByTestId("forwarded-action-error");
    await forwardedDeliveryError.getByText("The outcome could not be confirmed. Check send status; no new email will be started.").waitFor();
    assert.equal(await forwardedDeliveryError.getByText("secret provider response").count(), 0, "parent alert receives safe copy, not raw provider text");
    assert.equal(await sendDialog.getByText("secret provider response").count(), 0);
    assert.equal(await confirmSend.isDisabled(), true, "merged delivery protections block another send after an uncertain outcome");
    await confirmSend.evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
    assert.equal(sendRequests.length, 1, "uncertain sends cannot be repeated");
    await sendDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: "Check send status", exact: true }).click();
    await forwardedDeliveryError.waitFor({ state: "detached" });
    assert.equal(reconcileRequests, 1, "checking the existing delivery recovers accepted evidence");
    assert.equal(sendRequests.length, 1, "recovery does not send again");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "mobile dialogs do not create horizontal overflow");
    legacyGenericFail = true;
    permissionBlocked = false;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}?lang=es`, { waitUntil: "domcontentloaded" });
    assert.equal(await page.getByLabel("Nota de avance (opcional)").count(), 0);
    await page.getByRole("button", { name: "Enviada al cliente", exact: true }).click();
    const spanishDialog = page.getByTestId("commercial-transition-dialog");
    await spanishDialog.getByLabel("Nota de avance (opcional)").fill("Se confirmó el siguiente paso con el cliente");
    await page.getByTestId("confirm-commercial-transition").click();
    await spanishDialog.getByText("No se pudo completar la operación. Reintenta; si continúa, contacta soporte.").waitFor();
    assert.equal(await spanishDialog.getByText("Service operation failed", { exact: true }).count(), 0, "legacy generic 500 is localized instead of exposing the English response in Spanish");
    await context.route("**/api/admin/quotes/guard-fixture/final-review", route => route.fulfill({
      json: { availability: "setup_required", code: "QUOTE_REVIEW_SETUP_REQUIRED", readOnly: true, quoteReviewVersion: 1 },
    }));
    for (const language of ["es", "en"]) {
      await page.goto(`${base}?setup=1&lang=${language}`, { waitUntil: "domcontentloaded" });
      const setup = page.getByTestId("final-review-setup-required");
      await setup.waitFor();
      await setup.getByRole("status").getByText(language === "es" ? /no significa que no existan/ : /does not mean none exist/).waitFor();
      assert.equal(await page.getByTestId("offer-send-confirmation").count(), 0);
      assert.equal(await page.getByRole("textbox").count(), 0, "incomplete setup exposes no preparation or payment editor");
      await setup.getByRole("button", { name: language === "es" ? "Verificar de nuevo" : "Check again" }).click();
      await setup.waitFor();
    }
    legacyGenericDeliveryFail = true;
    await page.goto(`${base}?delivery=1&lang=es`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Enviar correo" }).click();
    const legacyDeliveryDialog = page.getByTestId("offer-send-confirmation");
    await page.getByTestId("confirm-offer-send").click();
    await legacyDeliveryDialog.getByText("No se pudo confirmar el resultado. Verifica el envío; no se iniciará otro correo.").waitFor();
    const legacyExternal = page.getByTestId("forwarded-action-error");
    await legacyExternal.getByText("No se pudo confirmar el resultado. Verifica el envío; no se iniciará otro correo.").waitFor();
    assert.equal(await page.getByTestId("confirm-offer-send").isDisabled(), true, "legacy 500 responses also require checking the existing send");
    assert.equal(await legacyExternal.getByText("Service operation failed", { exact: true }).count(), 0,
      "legacy generic send failure is localized in the parent alert as well as the confirmation");
    assert.deepEqual(runtimeErrors, []);
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

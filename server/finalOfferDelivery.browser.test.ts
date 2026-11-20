import { selectPlatformOption, platformOptions } from "./testSupport/platformSelect";
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { chromium } from "playwright";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { renderFinalOfferPreview } from "./services/finalOffers";
import { finalOfferPresentation } from "@shared/finalOfferPresentation";

test("final-offer orchestration shows honest approval, binding, send, ambiguity and manual-share states on desktop/mobile", { timeout: 120000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "final-offer-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ configFile: false, root: path.resolve("client"), plugins: [react(), tailwindcss()],
    css: { postcss: { plugins: [] } }, cacheDir: path.join(directory, "cache"),
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared"), "@assets": path.resolve("attached_assets") } },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__delivery", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/finalOfferDeliveryBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const [lang, width] of [["es", 320], ["en", 430], ["es", 1280]] as const) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const offer: any = { id: "offer", version: 3, deadline: new Date(Date.now() + 86400000).toISOString(),
        paymentRequest: { method: "toku_pending" }, paymentReadiness: { state: "awaiting_request", ready: false, dispatchReady: true },
        deliveryState: "prepared", emailReady: true, amount: "8475.35", currency: "MXN",
        snapshot: { communicationVersion: 5, taxInclusiveTotal: true,
          quote: { quoteNumber: "UG-FIXTURE", contactName: "María de la Cotización", contactEmail: "fixture@example.test", contactPhone: "55 1234 5678", fromAddress: "Calle de origen 12", toAddress: "Avenida de destino 24" },
          terms: "Términos aprobados para esta revisión.", exclusions: "No incluye renta de bodega.",
          agreedServiceStart: "2020-03-06T15:00:00Z", serviceTimezone: "America/Mexico_City",
          historicalService: { version: 1, serviceDate: "2020-03-06T15:00:00Z", validityBasis: "48h_from_preparation" },
          customerDashboardUrl: "https://example.test/dashboard/quotes/fixture",
          fulfillment: { mode: "deferred_mover", resources: "not_reserved" }, inventory: [{ itemName: "Caja", quantity: 8 }] } };
      let requests = 0, binds = 0, sends = 0, shares = 0, previews = 0, pdfs = 0;
      let testSends = 0, readinessReads = 0, testOutcome: string | null = null;
      let previewHash = "stale-reviewed-payload";
      let sendMode = "validation", reconciliations = 0;
      await page.route("**/fixture-state", route => route.fulfill({ json: offer }));
      await page.route("**/api/admin/quotes/fixture/final-offers/offer/**", async route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith("/test-readiness")) {
          readinessReads++;
          if (testSends === 1 && readinessReads >= 4) testOutcome = "accepted";
          return route.fulfill({ json: { ready: true, recipient: "qa-inbox@example.test", recipientName: "Administrador de pruebas", reason: "",
            intent: `test-intent-${Math.max(1, readinessReads)}`, payloadHash: "payload-hash-v3",
            supportReference: "12345678-1234-1234-1234-123456789abc",
            outcome: testOutcome ? { state: testOutcome } : null } });
        }
        if (url.pathname.endsWith("/test-send")) {
          testSends++;
          const body = route.request().postDataJSON();
          assert.deepEqual(Object.keys(body).sort(), ["intent", "payloadHash"]);
          assert.equal(body.payloadHash, "payload-hash-v3");
          if (testSends === 1) {
            await new Promise(resolve => setTimeout(resolve, 120));
            testOutcome = "pending";
            return route.fulfill({ status: 503, json: { message: "Temporary network failure" } });
          }
          if (testSends === 3) {
            testOutcome = "blocked";
            return route.fulfill({ json: { state: "blocked", reason: "Delivery storage blocks this test",
              supportReference: "12345678-1234-1234-1234-123456789abc" } });
          }
          testOutcome = "accepted";
          return route.fulfill({ json: { state: "accepted" } });
        }
        if (url.pathname.endsWith("/email-preview")) {
          previews++;
          return route.fulfill({ json: { html: renderFinalOfferPreview(offer, "es"), subject: "Cotización UG-FIXTURE · v3",
            recipient: "fixture@example.test", recipientName: offer.snapshot.quote.contactName, version: 3, language: "es", paymentLinkPending: true, testPayloadHash: previewHash,
            attachment: { filename: "Final_v3.pdf", url: "/api/admin/quotes/fixture/final-offers/offer/pdf?language=es", sha256: "synthetic" } } });
        }
        if (url.pathname.endsWith("/pdf")) {
          pdfs++;
          return route.fulfill({ contentType: "application/pdf", body: Buffer.from("%PDF-1.4\n% isolated synthetic attachment\n") });
        }
        if (url.pathname.endsWith("/request")) {
          requests++; offer.paymentReadiness.state = "approval_required";
          return route.fulfill({ json: { state: "approval_required" } });
        }
        if (url.pathname.endsWith("/bind")) {
          binds++; offer.paymentReadiness = { state: "bound", ready: true }; offer.paymentRequest.method = "toku_bound";
          return route.fulfill({ json: { state: "bound" } });
        }
        if (url.pathname.endsWith("/send")) {
          sends++;
          assert.deepEqual(route.request().postDataJSON().recipientBinding, {
            name: offer.snapshot.quote.contactName, email: offer.snapshot.quote.contactEmail, phone: offer.snapshot.quote.contactPhone,
          });
          if (sendMode === "validation") return route.fulfill({ status: 400, json: { message: "Required recipient must be corrected in Customer." } });
          offer.deliveryState = "review";
          if (sendMode === "lost-accepted") {
            offer.deliveryState = "accepted"; offer.acceptedAt = new Date().toISOString();
            return route.abort("failed");
          }
          if (sendMode === "lost") return route.abort("failed");
          return route.fulfill({ status: 409, json: { message: "Ambiguous outcome: do not resend" } });
        }
        if (url.pathname.endsWith("/reconcile")) {
          reconciliations++;
          assert.deepEqual(route.request().postDataJSON(), {});
          if (sendMode !== "lost") return route.fulfill({ status: 409, json: { message: "No durable provider acceptance found; do not resend." } });
          offer.deliveryState = "accepted"; offer.acceptedAt = new Date().toISOString();
          return route.fulfill({ json: { state: "accepted" } });
        }
        if (url.pathname.endsWith("/share") || url.pathname.endsWith("/share-check")) {
          shares++;
          assert.ok(["prepared", "accepted"].includes(offer.deliveryState), "only a final prepared or accepted revision can share");
          const message = offer.acceptedAt ? "Hola María, cotización UG-FIXTURE · https://example.test/quote-access?reference=UG-FIXTURE" : "Hola María, consulta el PDF de tu cotización UG-FIXTURE.";
          return route.fulfill({ json: { message, recipientName: offer.snapshot.quote.contactName,
            recipient: "525512345678", displayPhone: "+525512345678", payloadHash: "a".repeat(64),
            state: "manual_handoff", sentByApplication: false,
            waUrl: `https://wa.me/525512345678?text=${encodeURIComponent(message)}` } });
        }
        throw new Error("Unexpected orchestration request " + url.pathname);
      });
      const go = () => page.goto(`http://127.0.0.1:${address.port}/__delivery?lang=${lang}`);
      const archived: any[] = [];
      let archiveAttempts = 0, archiveKey: string | null = null, administrativelyAdvanced = false;
      await page.route("**/api/admin/quotes/fixture/payment-link-records", async route => {
        if (route.request().method() === "GET") return route.fulfill({ json: { canManage: true, records: archived } });
        const body = route.request().postDataJSON();
        archiveAttempts++;
        if (archiveAttempts === 1) {
          archiveKey = body.key;
          return route.fulfill({ status: 503, json: { message: "Temporary archive interruption" } });
        }
        assert.equal(body.key, archiveKey, "Archive retries retain their original command identity");
        const record = { ...body, id: "archived-link", recordedAt: new Date().toISOString(), actorName: "Archive administrator", recordOnly: true };
        archived.push(record);
        return route.fulfill({ status: 201, json: record });
      });
      await page.route("**/api/admin/quotes/fixture/administrative-progression", async route => {
        if (route.request().method() === "POST") {
          const body = route.request().postDataJSON();
          assert.equal(body.acknowledgeNoSend, true);
          assert.equal(Object.hasOwn(body, "payment"), false);
          assert.equal(Object.hasOwn(body, "acceptance"), false);
          administrativelyAdvanced = body.action === "advance";
        }
        return route.fulfill({ json: { canManage: true, available: true, advanced: administrativelyAdvanced,
          emailRecorded: !!offer.acceptedAt } });
      });
      await go();
      await page.getByTestId("historical-quotation-warning").waitFor();
      await page.getByTestId("historical-catchup-warning").waitFor();
      const archive = page.getByTestId("quote-payment-link-records");
      await archive.locator("summary").click();
      await archive.getByLabel(lang === "es" ? "Enlace existente" : "Existing link", { exact: true }).fill("https://pay.example.com/toku/historical");
      await archive.getByLabel(lang === "es" ? "Creación del enlace (opcional)" : "Link creation date (optional)", { exact: true }).fill("2020-02-01");
      await archive.getByLabel(lang === "es" ? "Vencimiento del enlace (opcional)" : "Link expiry date (optional)", { exact: true }).fill("2020-03-01");
      const archiveSave = archive.getByRole("button", { name: lang === "es" ? "Guardar referencia" : "Save reference", exact: true });
      await archiveSave.click();
      await archive.getByRole("alert").waitFor();
      assert.equal(await archive.getByLabel(lang === "es" ? "Enlace existente" : "Existing link", { exact: true }).inputValue(), "https://pay.example.com/toku/historical");
      await archiveSave.click();
      await archive.locator("article").getByText(lang === "es" ? /Vencido · solo archivo/ : /Expired · archive only/).waitFor();
      assert.equal(archived.length, 1);
      assert.equal(await archive.getByRole("button", { name: lang === "es" ? "Usar en envío" : "Use for sending", exact: true }).count(), 0);
      const progression = page.getByTestId("quote-administrative-advance");
      await progression.getByRole("button", { name: lang === "es" ? "Avanzar sin enviar" : "Advance without sending", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: lang === "es" ? "Confirmar avance" : "Confirm progression", exact: true }).click();
      await progression.getByRole("heading", { name: lang === "es" ? "Avanzada sin enviar" : "Advanced without sending", exact: true }).waitFor();
      assert.equal(sends, 0); assert.equal(requests, 0); assert.equal(testSends, 0);
      const testButtonName = lang === "es" ? "Enviarme prueba" : "Send me test";
      const testButton = page.getByRole("button", { name: testButtonName, exact: true }).first();
      await testButton.waitFor();
      await page.getByText("qa-inbox@example.test", { exact: false }).first().waitFor();
      await page.getByText(lang === "es" ? /No contacta al cliente/ : /does not contact the customer/).first().waitFor();
      offer.emailReady = false;
      await testButton.dblclick();
      await page.getByRole("alert").filter({ hasText: lang === "es" ? "no se pudo confirmar" : "could not be confirmed" }).waitFor();
      assert.equal(testSends, 1, "duplicate clicks must not create a second test send");
      await page.getByText("12345678-1234-1234-1234-123456789abc", { exact: false }).first().waitFor();
      assert.equal(await page.getByRole("button", { name: testButtonName, exact: true }).count(), 0,
        "uncertain test outcome replaces send action with status refresh");
      const refreshTest = page.getByRole("button", { name: lang === "es" ? "Actualizar estado de prueba" : "Refresh test status" }).first();
      await refreshTest.click();
      await page.getByText(lang === "es" ? "Prueba pendiente" : "Test pending", { exact: false }).first().waitFor();
      assert.equal(await page.getByRole("button", { name: testButtonName, exact: true }).count(), 0);
      await go();
      await page.getByText(lang === "es" ? "Prueba pendiente" : "Test pending", { exact: false }).first().waitFor();
      assert.equal(testSends, 1, "reloading a pending attempt only reads status");
      await refreshTest.click();
      await page.getByText(lang === "es" ? "Prueba aceptada" : "Test accepted", { exact: false }).first().waitFor();
      offer.emailReady = false;
      await go();
      assert.equal(await page.getByRole("button", { name: lang === "es" ? "Enviar correo" : "Send email", exact: true }).isDisabled(), true,
        "customer email readiness is independent from self-test readiness");
      const prepareRepeat = page.getByRole("button", { name: lang === "es" ? "Preparar otra prueba" : "Prepare another test" }).first();
      await prepareRepeat.click();
      await page.getByText(lang === "es" ? "Confirma por separado" : "Confirm separately", { exact: false }).waitFor();
      assert.equal(await page.getByRole("button", { name: testButtonName, exact: true }).isEnabled(), true,
        "self-test readiness remains independent from customer email readiness");
      assert.equal(testSends, 1, "refreshing and preparing a repeat never sends automatically");
      offer.emailReady = true;
      await go();
      await page.getByRole("button", { name: lang === "es" ? "Preparar otra prueba" : "Prepare another test", exact: true }).first().click();
      const request = page.getByRole("button", { name: lang === "es" ? "Solicitar enlace" : "Request link", exact: true });
      const bind = page.getByRole("button", { name: lang === "es" ? "Vincular enlace" : "Bind link", exact: true });
      const send = page.getByRole("button", { name: lang === "es" ? "Enviar correo" : "Send email", exact: true });
      await request.waitFor();
      await page.getByRole("button", { name: lang === "es" ? "Revisar correo" : "Review email", exact: true }).focus();
      await page.keyboard.press("Enter");
      const emailDialog = page.getByRole("dialog");
      await emailDialog.getByText("Cotización UG-FIXTURE · v3", { exact: false }).waitFor();
      assert.equal(await emailDialog.getByRole("button", { name: testButtonName, exact: true }).isDisabled(), true);
      await emailDialog.getByRole("alert").filter({ hasText: lang === "es" ? "El correo cambió" : "The email changed" }).waitFor();
      await emailDialog.getByRole("button", { name: lang === "es" ? "Cerrar vista previa" : "Close preview", exact: true }).click();
      previewHash = "payload-hash-v3";
      await page.getByRole("button", { name: lang === "es" ? "Revisar correo" : "Review email", exact: true }).click();
      await emailDialog.getByText("Cotización UG-FIXTURE · v3", { exact: false }).waitFor();
      await emailDialog.getByText("qa-inbox@example.test", { exact: false }).waitFor();
      await emailDialog.getByText(lang === "es" ? /No contacta al cliente/ : /does not contact the customer/).waitFor();
      const testButtonInPreview = emailDialog.getByRole("button", { name: testButtonName, exact: true });
      assert.equal(await testButtonInPreview.isEnabled(), true);
      await testButtonInPreview.click();
      await emailDialog.getByText(lang === "es" ? "Prueba aceptada" : "Test accepted", { exact: false }).first().waitFor();
      assert.equal(testSends, 2, "only the explicit preview-footer click sends the prepared repeat");
      assert.equal(sends, 0, "test messages never invoke customer delivery");
      assert.equal(previews, 2); assert.equal(sends, 0, "reviewing actual rendered HTML never sends");
      await emailDialog.getByRole("button", { name: lang === "es" ? "Preparar otra prueba" : "Prepare another test" }).click();
      await emailDialog.getByRole("button", { name: testButtonName, exact: true }).click();
      await emailDialog.getByText("Delivery storage blocks this test", { exact: false }).waitFor();
      await emailDialog.getByText("12345678-1234-1234-1234-123456789abc", { exact: false }).waitFor();
      await emailDialog.getByRole("status").filter({ hasText: lang === "es" ? "Prueba bloqueada" : "Test blocked" }).waitFor();
      assert.equal(testSends, 3, "explicit policy blocks are not presented as uncertain delivery");
      const email = page.frameLocator("iframe");
      await email.getByText("Tu cotización final", { exact: true }).waitFor();
      await email.getByText(`${finalOfferPresentation(offer).total} MXN`, { exact: true }).waitFor();
      await email.getByText("Imagen de ruta no disponible. Consulta las direcciones de origen y destino.", { exact: true }).waitFor();
      assert.equal(await email.locator("html").evaluate(el => el.scrollWidth <= (el.ownerDocument.defaultView?.innerWidth || 0)), true,
        "production email fits the mobile preview iframe");
      await email.locator("body").evaluate(body => {
        const nodes = [...body.querySelectorAll<HTMLElement>("p,h1,h2,a,td")];
        const sizes = nodes.map(node => parseFloat(getComputedStyle(node).fontSize));
        nodes.forEach((node, index) => { node.style.fontSize = `${sizes[index] * 2}px`; });
      });
      assert.equal(await email.locator("html").evaluate(el => el.scrollWidth <= (el.ownerDocument.defaultView?.innerWidth || 0)), true,
        `the real email renderer tolerates doubled text without horizontal overflow: ${JSON.stringify(await email.locator("body").evaluate(body =>
          [...body.querySelectorAll("*")].filter(el => el.getBoundingClientRect().right > window.innerWidth + 1)
            .slice(0, 8).map(el => ({ tag: el.tagName, width: el.getBoundingClientRect().width, text: el.textContent?.slice(0, 80) }))))}`);
      const pdfLink = emailDialog.getByRole("link", { name: /PDF/ });
      assert.match((await pdfLink.getAttribute("href"))!, /offer\/pdf\?language=es/);
      assert.equal(await page.evaluate(async () => (await fetch("/api/admin/quotes/fixture/final-offers/offer/pdf?language=es")).status), 200);
      assert.equal(pdfs, 1);
      await emailDialog.getByRole("button", { name: lang === "es" ? "Enviar cotización" : "Send quotation", exact: true }).click();
      await page.getByTestId("offer-send-confirmation").waitFor();
      assert.equal(sends, 0, "email review proceeds to confirmation, never sends automatically");
      await page.keyboard.press("Escape");
      assert.equal(await send.isDisabled(), false, "optional payment link does not block explicit quotation sending");
      await send.click();
      const noLinkConfirmation = page.getByTestId("offer-send-confirmation");
      await noLinkConfirmation.waitFor();
      assert.equal(await noLinkConfirmation.getByTestId("confirm-offer-send").isEnabled(), true);
      assert.equal(sends, 0, "no-link delivery also requires explicit confirmation");
      await noLinkConfirmation.getByRole("button", { name: lang === "es" ? "Cancelar" : "Cancel", exact: true }).click();
      await request.click();
      await page.getByRole("status").filter({ hasText: lang === "es" ? "Finanzas" : "Finance" }).waitFor();
      assert.equal(await request.isDisabled(), true);
      assert.equal(await bind.isDisabled(), true);
      await go(); assert.equal(await request.isDisabled(), true);
      assert.equal(requests, 1, "reload does not recreate payment intent");
      offer.paymentReadiness.state = "ready_to_bind";
      await go(); await bind.click();
      await page.getByRole("status").filter({ hasText: lang === "es" ? "listo" : "ready" }).waitFor();
      assert.equal(binds, 1);
      offer.emailReady = false;
      await go(); assert.equal(await send.isDisabled(), true);
      offer.emailReady = true; await go();
      await selectPlatformOption(page.getByRole("combobox"), "whatsapp");
      assert.equal(await page.getByRole("button", { name: lang === "es" ? "Compartir WhatsApp" : "Share WhatsApp" }).isDisabled(), false);
      assert.equal(shares, 0); assert.equal(sends, 0); assert.equal(offer.deliveryState, "prepared");
      await page.getByRole("button", { name: lang === "es" ? "Compartir WhatsApp" : "Share WhatsApp" }).click();
      await page.getByRole("button", { name: lang === "es" ? "Abrir WhatsApp" : "Open WhatsApp", exact: true }).waitFor();
      assert.equal(shares, 1); assert.equal(sends, 0);
      assert.equal(await send.isVisible(), true, "email action remains available beside WhatsApp");
      await selectPlatformOption(page.getByRole("combobox"), "email"); await send.click();
       const confirmation = page.getByTestId("offer-send-confirmation");
       await confirmation.waitFor();
       assert.equal(sends, 0, "opening the confirmation does not contact the provider");
       await confirmation.getByText("fixture@example.test", { exact: false }).waitFor();
       await confirmation.getByTestId("confirm-offer-send").click();
        await confirmation.getByRole("alert").filter({ hasText: "Required recipient" }).waitFor();
        assert.equal(await confirmation.getByTestId("confirm-offer-send").isEnabled(), true,
          "a specific validation rejection is not uncertain provider delivery");
        assert.equal(await page.getByRole("button", { name: lang === "es" ? "Verificar envío" : "Check send status", exact: true }).count(), 0);
        sendMode = "review";
        await confirmation.getByTestId("confirm-offer-send").click();
       await confirmation.getByRole("alert").filter({ hasText: "Ambiguous outcome" }).waitFor();
       assert.equal(await confirmation.getByTestId("confirm-offer-send").isDisabled(), true);
       await confirmation.getByRole("button", { name: lang === "es" ? "Cancelar" : "Cancel", exact: true }).click();
       assert.equal(await send.isDisabled(), true); assert.equal(sends, 2);
      await go(); assert.equal(await send.isDisabled(), true);
       const verify = page.getByRole("button", { name: lang === "es" ? "Verificar envío" : "Check send status", exact: true });
       await verify.click();
       await page.getByRole("alert").filter({ hasText: "No durable provider acceptance" }).last().waitFor();
       assert.equal(await send.isDisabled(), true);
       assert.equal(sends, 2, "reconciliation without evidence cannot resend or fabricate acceptance");
       offer.deliveryState = "prepared"; sendMode = "lost";
       await go(); await send.click();
       await page.getByTestId("confirm-offer-send").click();
       await page.getByRole("alert").filter({ hasText: lang === "es" ? "no se pudo confirmar" : "could not be confirmed" }).first().waitFor();
       assert.equal(await page.getByTestId("confirm-offer-send").isDisabled(), true);
       await page.getByTestId("offer-send-confirmation").getByRole("button", { name: lang === "es" ? "Cancelar" : "Cancel", exact: true }).click();
       await verify.click();
       await page.getByText(lang === "es" ? "Proveedor aceptó el correo." : "Provider accepted the email.", { exact: false }).waitFor();
       assert.equal(sends, 3); assert.equal(reconciliations, 2);
       assert.equal(await send.isDisabled(), true);
       await go(); assert.equal(await send.isDisabled(), true);
       assert.equal(sends, 3, "lost response and reload resolve the existing revision, never another send");
       offer.deliveryState = "prepared"; offer.acceptedAt = null; sendMode = "lost-accepted";
       await go(); await send.click();
       await page.getByTestId("confirm-offer-send").click();
       await page.getByText(lang === "es" ? "Proveedor aceptó el correo." : "Provider accepted the email.", { exact: false }).waitFor();
       await page.getByRole("alert").filter({ hasText: lang === "es" ? "no se pudo confirmar" : "could not be confirmed" }).waitFor({ state: "hidden" });
       assert.equal(await send.isDisabled(), true);
       assert.equal(await verify.count(), 0, "a refreshed authoritative acceptance resolves a lost HTTP response directly");
       assert.equal(sends, 4); assert.equal(reconciliations, 2);
       await selectPlatformOption(page.getByRole("combobox"), "whatsapp");
       await page.getByRole("button", { name: lang === "es" ? "Compartir WhatsApp" : "Share WhatsApp" }).click();
       await page.getByRole("button", { name: lang === "es" ? "Abrir WhatsApp" : "Open WhatsApp", exact: true }).waitFor();
       await page.getByText(/María de la Cotización · \+525512345678/).last().waitFor();
       assert.equal(shares, 2);
       assert.equal(sends, 4, "preparing WhatsApp doesn't dispatch or advance a stage");
       administrativelyAdvanced = false;
       await go();
       await page.getByTestId("quote-administrative-advance").getByRole("button", {
          name: lang === "es" ? "Avanzar" : "Advance", exact: true,
       }).click();
       await page.getByRole("dialog").getByRole("button", {
         name: lang === "es" ? "Confirmar avance" : "Confirm progression", exact: true,
       }).click();
       await page.getByText(lang === "es" ? "Enviada · avance confirmado" : "Sent · progression confirmed", { exact: true }).waitFor();
       assert.equal(administrativelyAdvanced, true);
       assert.equal(sends, 4, "manual progression does not send another email");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      await page.close();
    }
   } catch (error) {
     for (const context of browser.contexts()) for (const page of context.pages())
       console.error("Synthetic delivery state:", (await page.locator("body").innerText()).slice(-6000));
     throw error;
   } finally { await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true }); }
});

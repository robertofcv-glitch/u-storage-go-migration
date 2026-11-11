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
    for (const lang of ["es", "en"]) {
      const page = await browser.newPage({ viewport: lang === "es" ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
      const offer: any = { id: "offer", version: 3, deadline: new Date(Date.now() + 86400000).toISOString(),
        paymentRequest: { method: "toku_pending" }, paymentReadiness: { state: "awaiting_request", ready: false, dispatchReady: true },
        deliveryState: "prepared", emailReady: true, snapshot: { quote: { contactEmail: "fixture@example.test" } } };
      let requests = 0, binds = 0, sends = 0, shares = 0;
      await page.route("**/fixture-state", route => route.fulfill({ json: offer }));
      await page.route("**/api/admin/quotes/fixture/final-offers/offer/**", async route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith("/request")) {
          requests++; offer.paymentReadiness.state = "approval_required";
          return route.fulfill({ json: { state: "approval_required" } });
        }
        if (url.pathname.endsWith("/bind")) {
          binds++; offer.paymentReadiness = { state: "bound", ready: true }; offer.paymentRequest.method = "toku_bound";
          return route.fulfill({ json: { state: "bound" } });
        }
        if (url.pathname.endsWith("/send")) {
          sends++; offer.deliveryState = "review";
          return route.fulfill({ status: 409, json: { message: "Ambiguous outcome: do not resend" } });
        }
        if (url.pathname.endsWith("/share")) {
          shares++;
          return route.fulfill({ json: { message: "Quote v3 · 100 MXN · https://example.test/pay/exact",
            waUrl: "https://wa.me/525512345678?text=Quote%20v3" } });
        }
        throw new Error("Unexpected orchestration request " + url.pathname);
      });
      const go = () => page.goto(`http://127.0.0.1:${address.port}/__delivery?lang=${lang}`);
      await go();
      const request = page.getByRole("button", { name: lang === "es" ? "Solicitar enlace" : "Request link", exact: true });
      const bind = page.getByRole("button", { name: lang === "es" ? "Vincular enlace" : "Bind link", exact: true });
      const send = page.getByRole("button", { name: lang === "es" ? "Enviar correo" : "Send email", exact: true });
      await request.waitFor();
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
      assert.equal(await page.getByRole("button", { name: lang === "es" ? "Envío no habilitado" : "Send unavailable" }).isDisabled(), true);
      await page.getByRole("button", { name: lang === "es" ? "Preparar mensaje manual" : "Prepare manual message" }).click();
      const handoff = page.getByRole("link", { name: lang === "es" ? "Abrir WhatsApp (no enviado)" : "Open WhatsApp (not sent)" });
      await handoff.waitFor(); assert.ok((await handoff.getAttribute("href"))?.startsWith("https://wa.me/525512345678"));
      assert.equal(shares, 1); assert.equal(sends, 0); assert.equal(offer.deliveryState, "prepared");
      await selectPlatformOption(page.getByRole("combobox"), "email"); await send.click();
       const confirmation = page.getByTestId("offer-send-confirmation");
       await confirmation.waitFor();
       assert.equal(sends, 0, "opening the confirmation does not contact the provider");
       await confirmation.getByText("fixture@example.test", { exact: false }).waitFor();
       await confirmation.getByTestId("confirm-offer-send").click();
       await confirmation.getByRole("alert").filter({ hasText: "Ambiguous outcome" }).waitFor();
       assert.equal(await confirmation.getByTestId("confirm-offer-send").isDisabled(), true);
       await confirmation.getByRole("button", { name: lang === "es" ? "Cancelar" : "Cancel", exact: true }).click();
      assert.equal(await send.isDisabled(), true); assert.equal(sends, 1);
      await go(); assert.equal(await send.isDisabled(), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      await page.close();
    }
  } finally { await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true }); }
});

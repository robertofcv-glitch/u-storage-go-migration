import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { fallbackAncillaryServices } from "@shared/ancillaryServices";

test("public arrivals survive SPA navigation, QR, denied storage and trusted iframe forwarding", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "quote-origin-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "cache"),
    server: { middlewareMode: true, hmr: false }, appType: "custom" });
  app.get(["/", "/quote", "/origin", "/QR", "/qr/", "/qR", "/embed/u-storage"], async (req, res) =>
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/quoteAttributionBrowser.tsx")}"></script></body></html>`)));
  app.get("/host", (_req, res) => res.type("html").send(`<html><body><iframe src="/embed/u-storage"></iframe></body></html>`));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const scenario of ["tagged", "referral", "qr", "denied-storage", "qr-denied-storage", "assisted"]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      const writes: any[] = [], errors: string[] = [], unexpected: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      if (scenario.includes("denied-storage")) await page.addInitScript(`
        for (const method of ["getItem", "setItem", "removeItem"]) Object.defineProperty(Storage.prototype, method, {
          value: () => { throw new DOMException("Denied", "SecurityError"); },
        });
      `);
      await page.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url()), p = url.pathname;
        if (url.origin !== origin) return route.abort();
        if (!p.startsWith("/api/")) return route.continue();
        if (p === "/api/ustorage/service-policy") return route.fulfill({ json: {
          generalMovesEnabled: true, branchMovesEnabled: true, intoStorageEnabled: true, outOfStorageEnabled: true,
        } });
        if (p === "/api/coverage/check") return route.fulfill({ json: { ok: true, enabled: false, revision: 0 } });
        if (p.startsWith("/api/places/details/")) return route.fulfill({ json: {
          location: { lat: 19.43, lng: -99.13 }, address: "Synthetic origin",
        } });
        if (p === "/api/addons") return route.fulfill({ json: { addOns: fallbackAncillaryServices(), ready: false } });
        if (["/api/scheduling/cities", "/api/inventory-categories", "/api/inventory-rooms", "/api/inventory-catalog", "/api/preset-inventories"].includes(p)) return route.fulfill({ json: [] });
        if (p === "/api/clara/config") return route.fulfill({ json: { enabled: false } });
        if (p === "/api/quotes/partial" || p === "/api/admin/assisted-quotes/drafts") {
          writes.push(request.postDataJSON());
          return route.fulfill({ json: { quote: { id: "synthetic-origin-quote" } } });
        }
        unexpected.push(p); return route.abort();
      });
      const isQr = scenario.startsWith("qr");
      if (isQr) {
        for (const variant of ["/QR", "/qr/", "/qR"]) {
          await page.goto(origin + variant);
          await page.getByTestId("qr-landing").waitFor();
          assert.equal(await page.getByTestId("qr-phone").getAttribute("href"), "tel:8009660000");
          assert.equal(await page.getByTestId("qr-quote").getAttribute("href"), "/quote");
        }
        await page.goto(origin + "/QR?utm_campaign=van-launch&qr_id=van-01&qr_placement=side-panel&token=discard&gclid=discard");
        await page.getByTestId("qr-landing").waitFor();
        // This must use the real same-tab link, retaining memory-only capture too.
        await page.getByTestId("qr-quote").click();
        await page.waitForURL(url => url.pathname === "/quote");
      } else {
        await page.goto(origin + (scenario === "referral" ? "/" : "/?utm_source=google&utm_medium=cpc&utm_campaign=launch&gclid=discard&token=discard") + (scenario === "assisted" ? "&fixture_assisted=1" : ""),
          scenario === "referral" ? { referer: "https://l.instagram.com/path?private=discard" } : {});
        await page.getByRole("link", { name: "Start quote" }).click();
      }
      await Promise.all([page.waitForResponse(response => response.url().endsWith(scenario === "assisted" ? "/api/admin/assisted-quotes/drafts" : "/api/quotes/partial")),
        page.getByTestId("button-next").click()]);
      assert.ok(writes.length, `No draft saved for ${scenario}`);
      if (scenario === "assisted") {
        assert.equal(writes[0].acquisition, undefined);
        assert.equal(writes[0].campaignEvidence, undefined);
        assert.equal(writes[0].utmSource, undefined);
        assert.equal(writes[0].utmCampaign, undefined);
        assert.deepEqual(errors, []);
        assert.deepEqual(unexpected, []);
        await context.close();
        continue;
      }
      const acquisition = writes[0].acquisition;
      assert.equal(acquisition.first.source, scenario === "referral" ? "instagram" : isQr ? "qr" : "google");
      assert.equal(acquisition.first.channel, scenario === "referral" ? "organic_social" : isQr ? "qr" : "paid_search");
      assert.equal(acquisition.first.landingPage, isQr ? "/QR" : "/");
      if (isQr) {
        assert.equal(acquisition.latest.utmCampaign, "van-launch");
        assert.equal(acquisition.latest.qrId, "van-01");
        assert.equal(acquisition.latest.qrPlacement, "side-panel");
      }
      assert.ok(!JSON.stringify(acquisition).includes("discard"));
      if (scenario === "tagged") {
        await page.goto(origin + "/?utm_campaign=second");
        await page.getByRole("link", { name: "Start quote" }).click();
        await Promise.all([page.waitForResponse(response => response.url().endsWith("/api/quotes/partial")),
          page.getByTestId("button-next").click()]);
        const second = writes.at(-1).acquisition;
        assert.deepEqual(second.first, acquisition.first);
        assert.equal(second.latest.utmCampaign, "second");
        assert.equal(second.latest.utmSource, undefined);
        assert.equal(second.latest.utmMedium, undefined);
        assert.equal(second.latest.utmTerm, undefined);
        // An untagged direct return must keep the complete second campaign.
        await page.goto(origin + "/quote");
        await Promise.all([page.waitForResponse(response => response.url().endsWith("/api/quotes/partial")),
          page.getByTestId("button-next").click()]);
        assert.deepEqual(writes.at(-1).acquisition, second);
      }
      await page.getByRole("link", { name: "Origin evidence" }).click();
      await page.getByText("First arrival", { exact: true }).waitFor();
      assert.equal(await page.getByTestId("acquisition-touch").count(), 2);
      assert.ok(await page.getByTestId("lead-capture").innerText() === "Public form (self-service)");
      if (!scenario.includes("denied-storage")) {
        await page.goto(origin + "/origin?lang=es");
        await page.getByText("Primera llegada", { exact: true }).waitFor();
        assert.equal(await page.getByTestId("acquisition-touch").count(), 2);
        assert.match(await page.getByTestId("lead-capture").innerText(), /Formulario público/);
      }
      assert.deepEqual(errors, []);
      assert.deepEqual(unexpected, []);
      await context.close();
    }
    const page = await browser.newPage();
    await page.goto(origin + "/host");
    const frame = page.frames().find(frame => frame.url().endsWith("/embed/u-storage"))!;
    await frame.getByText("Embedded fixture ready").waitFor();
    await frame.evaluate(() => window.dispatchEvent(new MessageEvent("message", {
      source: window.parent, origin: "https://evil.example.test",
      data: { type: "ruku-embed:params", params: { utm_source: "evil" } },
    })));
    assert.equal(await frame.evaluate(() => localStorage.getItem("ruku_attribution_v2")), null);
    await page.evaluate(() => document.querySelector("iframe")!.contentWindow!.postMessage({
      type: "ruku-embed:params", params: { utm_source: "instagram", utm_medium: "paid_social", utm_campaign: "trusted", landingPage: "/u-storage" },
    }, location.origin));
    await frame.waitForFunction(() => !!localStorage.getItem("ruku_attribution_v2"));
    const stored = await frame.evaluate(() => JSON.parse(localStorage.getItem("ruku_attribution_v2")!));
    assert.equal(stored.acquisition.first.source, "instagram");
    assert.equal(stored.acquisition.first.utmCampaign, "trusted");
    await page.close();
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

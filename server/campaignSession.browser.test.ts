import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { USTORAGE_CAMPAIGNS } from "@shared/campaignLinks";

test("shared campaign sessions survive navigation/reload/auth, distinguish arrivals and honor privacy and expiry", { timeout: 120000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "campaign-session-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "cache"),
    server: { middlewareMode: true, hmr: false }, appType: "custom" });
  app.get(["/", "/quote", "/about", "/sign-in"], async (req, res) =>
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/campaignSessionBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const tracks: any[] = [], errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/api/track/pageview") {
        tracks.push(route.request().postDataJSON());
        return route.fulfill({ status: 201, json: { success: true } });
      }
      return route.continue();
    });
    const read = () => page.evaluate(() => (window as any).campaignEvidenceForTest());
    const arrival = (url: string) => origin + new URL(url).pathname + new URL(url).search;
    await page.goto(arrival(USTORAGE_CAMPAIGNS[0].url), { referer: "https://u-storage.com.mx/reserva" });
    await page.getByRole("heading").waitFor();
    const first = await read();
    assert.equal(first.session.first.utmContent, "gracias");
    await page.getByRole("link", { name: "Browse", exact: true }).click();
    const browsed = await read();
    assert.equal(browsed.session.id, first.session.id);
    assert.deepEqual(browsed.session.last, first.session.last);
    await page.getByRole("link", { name: "Quote", exact: true }).click();
    await page.reload();
    await page.getByRole("heading").waitFor();
    assert.deepEqual((await read()).session.first, first.session.first);
    assert.equal((await read()).session.id, first.session.id);
    await page.goto(origin + "/sign-in");
    await page.goto(origin + "/quote", { referer: origin + "/sign-in" });
    assert.equal((await read()).session.id, first.session.id);
    await page.goto(arrival(USTORAGE_CAMPAIGNS[1].url), { referer: "https://mail.example.test/" });
    await page.getByRole("heading").waitFor();
    const second = await read();
    assert.equal(second.session.id, first.session.id);
    assert.deepEqual(second.session.first, first.session.first);
    assert.equal(second.session.last.utmMedium, "email");
    assert.equal(second.session.last.utmContent, "correo_confirmacion");
    await page.reload();
    await page.getByRole("heading").waitFor();
    assert.deepEqual((await read()).session.last, second.session.last, "Reload is not a qualifying arrival");
    await page.evaluate(() => {
      const s = JSON.parse(sessionStorage.getItem("ruku_campaign_session_v1")!);
      s.activeAt = Date.now() - 31 * 60000; sessionStorage.setItem("ruku_campaign_session_v1", JSON.stringify(s));
    });
    const expired = await read();
    assert.notEqual(expired.session.id, first.session.id);
    assert.equal(expired.session.first.utmSource, undefined, "Expired reload must not re-attribute stale tags");
    await page.evaluate(() => document.querySelector<HTMLAnchorElement>('a[href^="tel:"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
    await page.waitForTimeout(150);
    assert.ok(tracks.some(t => t.contactEvent === "phone"));
    for (const t of tracks) assert.ok(!JSON.stringify(t).includes("fixture@example.test"));
    assert.deepEqual(errors, []);
    await context.close();
    for (const privacy of ["dnt", "gpc", "storage"]) {
      const c = await browser.newContext(), p = await c.newPage();
      await c.route("**/*", route => new URL(route.request().url()).origin === origin
        ? route.request().url().includes("/api/") ? route.fulfill({ status: 201, json: { success: true } }) : route.continue()
        : route.abort());
      await p.addInitScript(privacy => {
        if (privacy === "dnt") Object.defineProperty(navigator, "doNotTrack", { value: "1" });
        if (privacy === "gpc") Object.defineProperty(navigator, "globalPrivacyControl", { value: true });
        if (privacy === "storage") for (const method of ["getItem", "setItem"])
          Object.defineProperty(Storage.prototype, method, { value() { throw new DOMException("Denied", "SecurityError"); } });
      }, privacy);
      await p.goto(arrival(USTORAGE_CAMPAIGNS[0].url)); await p.getByRole("heading").waitFor();
      const evidence = await p.evaluate(() => (window as any).campaignEvidenceForTest());
      assert.equal(evidence.status, privacy === "storage" ? "recorded" : "excluded");
      if (privacy === "storage") {
        await p.getByRole("link", { name: "Quote", exact: true }).click();
        const next = await p.evaluate(() => (window as any).campaignEvidenceForTest());
        assert.equal(next.session.id, evidence.session.id);
      }
      await c.close();
    }
  } finally { await browser.close(); await vite.close(); await new Promise<void>(r => server.close(() => r())); await rm(directory, { recursive: true, force: true }); }
});

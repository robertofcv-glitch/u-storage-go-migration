import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

test("bilingual storage summaries, capacities, percentages and Mover money round without changing selections", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "number-presentation-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "cache"),
    server: { middlewareMode: true, hmr: false }, appType: "custom" });
  app.get("/", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/numberPresentationBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const lang of ["es", "en"]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      const errors: string[] = [], requests: string[] = [];
      page.on("pageerror", e => errors.push(e.message));
      await page.route("**/api/**", route => { requests.push(route.request().url()); return route.abort(); });
      await page.goto(`http://127.0.0.1:${address.port}/?lang=${lang}`);
      const first = page.getByTestId("precision-0"), second = page.getByTestId("precision-1");
      await first.waitFor();
      assert.equal(await first.getAttribute("aria-label"), "6.6 m² · 2.68 m · 17.68 m³");
      for (const [index, card] of [first, second].entries()) {
        await card.click();
        assert.equal(await card.getAttribute("aria-pressed"), "true");
        assert.equal(await page.locator('[data-reference-index][aria-pressed="true"]').count(), 1);
        const expected = index === 0
          ? { usableSizeM2: 6.6000000000000005, heightM: 2.678, capacityM3: 17.678 }
          : { usableSizeM2: 6.600000000000001, heightM: 2.6781, capacityM3: 17.6781 };
        assert.deepEqual(await page.evaluate(() => (window as any).rawSelection),
          { a: String(expected.usableSizeM2), h: String(expected.heightM), key: JSON.stringify(expected) });
        const summary = await page.getByTestId("storage-reference-summary-precision").innerText();
        for (const value of ["6.6", "2.68", "17.68"]) assert.ok(summary.includes(value), summary);
      }
      const body = await page.locator("body").innerText();
      for (const expected of ["6.68 m²", "2.68 m", "10.68 m³", "17.88 m³", "1,234.57", "6.68%"]) assert.ok(body.includes(expected), `${lang}: ${expected}`);
      assert.doesNotMatch(body, /6\.60000000000000|2\.678|17\.678|NaN|Infinity/);
      assert.deepEqual(errors, []); assert.deepEqual(requests, []);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

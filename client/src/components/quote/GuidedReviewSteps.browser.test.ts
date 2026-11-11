import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";

test("guided review shell preserves step order, default expansion, evidence status and mobile width", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "guided-review-shell-"));
  const app = express(), server = createServer(app);
  const vite = await (await import("vite")).createServer({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/GuidedReviewSteps.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await page.goto(`http://127.0.0.1:${address.port}`, { waitUntil: "domcontentloaded" });
    const shell = page.getByTestId("guided-review-steps");
    await shell.waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid="guided-step-contact"]')?.getAttribute("aria-expanded") === "true");
    assert.deepEqual(await shell.locator("ol > li button").evaluateAll(buttons =>
      buttons.map(button => `${button.querySelector(":scope > span:first-child")?.textContent} ${button.querySelector(":scope > span:nth-child(2) > span > span:first-child")?.textContent}`.trim())),
    ["01 Customer", "02 Route & storage", "03 Inventory & add-ons", "04 Estimate", "05 Allocation", "06 Price & date", "07 Preview & send"]);
    assert.equal(await page.getByTestId("guided-step-contact").getAttribute("aria-expanded"), "true");
    assert.match(await page.getByTestId("guided-review-progress").innerText(), /^0 of 7$/);
    await page.getByTestId("guided-step-route").click();
    assert.equal(await page.getByTestId("guided-step-route").getAttribute("aria-expanded"), "true");
    assert.match(await page.getByTestId("guided-review-progress").innerText(), /^0 of 7$/, "opening never marks complete");
    await page.getByRole("button", { name: "Toggle contact evidence" }).click();
    assert.equal(await page.getByTestId("guided-step-route").getAttribute("aria-expanded"), "true",
      "sibling evidence updates must not close the explicitly selected section");
    await page.getByRole("button", { name: "Toggle contact evidence" }).click();
    assert.equal(await page.getByTestId("guided-step-route").getAttribute("aria-expanded"), "true");
    await page.getByTestId("guided-step-contact").click();
    await page.getByRole("button", { name: "Toggle contact evidence" }).click();
    await page.getByText("Done · review-admin", { exact: false }).waitFor();
    assert.match(await page.getByTestId("guided-review-progress").innerText(), /^1 of 7$/);
    await page.getByRole("button", { name: "Load reused estimate" }).click();
    assert.match(await page.getByTestId("guided-review-progress").innerText(), /^2 of 7$/);
    assert.match(await page.getByTestId("guided-step-estimate").innerText(), /Done.*No changes; original range retained/s);
    await page.getByTestId("guided-step-contact").click();
    await page.getByRole("button", { name: "Toggle contact evidence" }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="guided-review-progress"]')?.textContent === "1 of 7");
    assert.match(await page.getByTestId("guided-step-contact").innerText(), /Pending/);
    assert.match(await page.getByTestId("guided-step-estimate").innerText(), /Done.*No changes; original range retained/s,
      "withdrawing a manual check does not undo completed estimation");
    await page.getByRole("button", { name: "Toggle contact evidence" }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="guided-review-progress"]')?.textContent === "2 of 7");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "step shell fits a phone viewport");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

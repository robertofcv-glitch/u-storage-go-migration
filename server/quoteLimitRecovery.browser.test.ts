import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { quoteRecoveryMessage } from "@shared/quoteLimitRecovery";

test("bilingual public notices retain input, provide callable help, distinguish failures and retire on internal navigation", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "quote-limit-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "cache"),
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get(["/quote", "/admin/dashboard"], async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/quoteLimitBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const language of ["es", "en"]) {
      const page = await browser.newPage();
      let code = "QUOTE_BUDGET_SUBMISSION_LIMIT";
      await page.route("**/api/quotes/test-budget", route => route.fulfill({
        status: code === "QUOTE_BUDGET_UNAVAILABLE" ? 503 : code === "QUOTE_BUDGET_INPUT" ? 413 : 429,
        json: { code, ...(code.includes("LIMIT") ? { retryAt: new Date(Date.now() + 900_000).toISOString() } : {}) },
      }));
      await page.goto(`http://127.0.0.1:${address.port}/quote?language=${language}`);
      await page.getByRole("textbox").fill("Sofa and boxes");
      await page.getByRole("button", { name: "Request", exact: true }).click();
      const notice = page.getByRole("alert");
      await notice.waitFor();
      assert.match(await notice.innerText(), language === "es" ? /Has llegado a tu límite de cotizaciones/ : /reached your quote limit/);
      assert.equal(await notice.locator('a[href="tel:8009660000"]').count(), 1);
      assert.equal(await notice.locator('a[href="/quote-access"]').count(), 1);
      assert.equal(await notice.locator("time").count(), 1);
      assert.doesNotMatch(await notice.innerText(), /manualmente|manually|IA|AI estimate/);
      assert.equal(await page.getByRole("textbox").inputValue(), "Sofa and boxes");
      for (const [nextCode, kind] of [["QUOTE_BUDGET_LIMIT", "capacity"], ["QUOTE_BUDGET_UNAVAILABLE", "unavailable"], ["QUOTE_BUDGET_INPUT", "input"], ["QUOTE_BUDGET_SAFETY", "safety"]] as const) {
        code = nextCode;
        await page.getByRole("button", { name: "Request", exact: true }).click();
        await page.getByText(quoteRecoveryMessage(kind, language === "es"), { exact: true }).waitFor();
        assert.equal(await notice.locator("time").count(), nextCode === "QUOTE_BUDGET_LIMIT" ? 1 : 0);
        assert.equal(await page.getByRole("textbox").inputValue(), "Sofa and boxes");
      }
      await page.getByRole("button", { name: "Admin", exact: true }).click();
      await notice.waitFor({ state: "detached" });
      await Promise.all([page.waitForResponse("**/api/quotes/test-budget"),
        page.getByRole("button", { name: "Request", exact: true }).click()]);
      assert.equal(await page.getByRole("alert").count(), 0);
      assert.doesNotMatch(await page.locator("body").innerText(), /800 966/);
      await page.getByRole("button", { name: "Public", exact: true }).click();
      assert.equal(await page.getByRole("alert").count(), 0, "no stale public banner");
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

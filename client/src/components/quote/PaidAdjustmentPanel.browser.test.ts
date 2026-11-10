import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createHttpServer } from "node:http";
import { chromium } from "playwright";

test("paid adjustment draft requires complete proposed terms and exact pricing breakdown", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "paid-adjustment-browser-"));
  const app = express();
  const server = createHttpServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default()],
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
    optimizeDeps: { entries: [path.resolve("client/src/components/quote/PaidAdjustmentPanel.browser.fixture.tsx")] },
  });
  let submitted: Record<string, unknown> | null = null;
  app.use(express.json());
  app.post("/api/admin/quotes/adjustment-fixture/price-adjustments", (req, res) => {
    submitted = req.body;
    res.json({ id: "draft-fixture", ...req.body });
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/PaidAdjustmentPanel.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  try {
    await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: "domcontentloaded" });
    const panel = page.getByTestId("adjustment-draft");
    await panel.waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, "panel stays within a narrow viewport");
    const textareas = panel.locator("textarea");
    await textareas.nth(0).fill("Add packing and a second pickup");
    await textareas.nth(1).fill("Customer requested the revised scope");
    await textareas.nth(2).fill("Packing and pickup service");
    await textareas.nth(3).fill("12 cartons and 1 wardrobe");
    await textareas.nth(4).fill("Two-person crew; proposed only");
    const inputs = panel.locator("input");
    await inputs.nth(0).fill("2026-08-10");
    await inputs.nth(1).fill("09:00–13:00");
    await inputs.nth(2).fill("One day");
    await inputs.nth(3).fill("900");
    await inputs.nth(4).fill("100");
    await inputs.nth(5).fill("0");
    await inputs.nth(6).fill("1000");
    await inputs.nth(7).fill("calc-sheet-41");
    await inputs.nth(8).fill("ops-review-22");
    const create = page.getByRole("button", { name: "Create adjustment draft" });
    assert.equal(await create.isDisabled(), false, "all required terms and exact breakdown enable drafting");
    await create.click();
    assert.equal(submitted?.action, "draft");
    assert.equal(submitted?.expectedReviewVersion, 5);
    assert.deepEqual(submitted?.terms, {
      scope: "Packing and pickup service", inventory: "12 cartons and 1 wardrobe",
      allocation: "Two-person crew; proposed only", requestedDate: "2026-08-10",
      hours: "09:00–13:00", storage: "One day", subtotal: "900", taxes: "100", fees: "0",
      calculationEvidence: "calc-sheet-41", operationsEvidence: "ops-review-22",
    });
    await page.goto(`http://127.0.0.1:${address.port}/?customer`, { waitUntil: "domcontentloaded" });
    const customer = page.getByTestId("customer-price-adjustments"); await customer.waitFor();
    await customer.getByText("Total original", { exact: true }).waitFor();
    await customer.getByText("Ajuste pendiente", { exact: true }).waitFor();
    await customer.getByText("En proceso · no acredita devolución", { exact: false }).waitFor();
    assert.match(await customer.innerText(), /Fallido/);
    assert.equal(await customer.getByRole("link", { name: "Documento exacto del ajuste" }).getAttribute("href"),
      "/api/client/quotes/fixture/price-adjustments/customer-adjustment/pdf");
    assert.equal(await customer.getByRole("link").count(), 1, "refund proposals cannot invent payment links");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    assert.deepEqual(pageErrors, []);
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

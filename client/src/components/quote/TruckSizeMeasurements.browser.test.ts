import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";

test("staff enter real item measurements and see the truck-size explanation", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "truck-size-measurements-"));
  const app = express(), server = createServer(app);
  const vite = await (await import("vite")).createServer({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared"), "@assets": path.resolve("attached_assets") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/TruckSizeMeasurements.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
  try {
    await page.goto(`http://127.0.0.1:${address.port}`, { waitUntil: "domcontentloaded" });
    const review = page.getByTestId("review-editor");
    await review.getByTestId("button-edit-item-sofa-1").click();
    // Invalid values are rejected with a clear message and nothing changes.
    await review.getByTestId("input-edit-item-measuredLengthM-sofa-1").fill("-2");
    await review.getByTestId("button-save-edit-sofa-1").click();
    await page.getByText("Medida no válida", { exact: true }).first().waitFor();
    assert.doesNotMatch(await page.getByTestId("draft-json").innerText(), /measuredLengthM/);
    // En revisión draft: measurements stay in the draft until the workspace saves it.
    await review.getByTestId("input-edit-item-measuredLengthM-sofa-1").fill("2.2");
    await review.getByTestId("input-edit-item-measuredWidthM-sofa-1").fill("0.9");
    await review.getByTestId("input-edit-item-measuredHeightM-sofa-1").fill("0,8");
    await review.getByTestId("button-save-edit-sofa-1").click();
    await review.getByTestId("text-item-measured-sofa-1").waitFor();
    assert.match(await review.getByTestId("text-item-measured-sofa-1").innerText(), /Medidas reales: 2\.2 × 0\.9 × 0\.8 m/);
    const draft = JSON.parse(await page.getByTestId("draft-json").innerText())[0];
    assert.deepEqual([draft.measuredLengthM, draft.measuredWidthM, draft.measuredHeightM].map(Number), [2.2, 0.9, 0.8]);

    // Saved inventory editor: existing measurements are prefilled; blank clears one.
    const saved = page.getByTestId("saved-editor");
    assert.match(await saved.getByTestId("text-item-measured-sofa-2").innerText(), /2\.1/);
    await saved.getByTestId("button-edit-item-sofa-2").click();
    assert.equal(await saved.getByTestId("input-edit-item-measuredLengthM-sofa-2").inputValue(), "2.1");
    await saved.getByTestId("input-edit-item-measuredLengthM-sofa-2").fill("");
    await saved.getByTestId("input-edit-item-measuredHeightM-sofa-2").fill("1.05");
    await saved.getByTestId("button-save-edit-sofa-2").click();
    await page.waitForFunction(() => (window as any).__patches.length === 1);
    const [patch] = await page.evaluate(() => (window as any).__patches);
    assert.equal(patch.measuredLengthM, null);
    assert.equal(patch.measuredWidthM, null);
    assert.equal(Number(patch.measuredHeightM), 1.05);

    // Customer-facing editor never offers measurement inputs.
    const customer = page.getByTestId("customer-editor");
    await customer.getByTestId("button-edit-item-sofa-3").click();
    assert.equal(await customer.getByTestId("measurements-sofa-3").count(), 0);

    // Size explanation and oversized flag; older evidence shows nothing.
    const notice = page.getByTestId("estimate-truck-size");
    assert.equal(await notice.getByTestId("estimate-truck-size-driver").innerText(), "Se requiere camión de 2.5 Ton por: Sofá grande (largo)");
    const flag = notice.getByTestId("estimate-truck-size-oversized");
    assert.match(await flag.innerText(), /Artículo sobredimensionado: revisar/);
    assert.match(await flag.innerText(), /antes de preparar una oferta firme/);
    const publicFallback = page.getByTestId("public-fallback");
    assert.match(await publicFallback.innerText(), /\$3,000.*\$3,900 MXN/);
    assert.match(await publicFallback.innerText(), /Estimado preliminar.*el precio puede cambiar/);
    assert.match(await publicFallback.innerText(), /transporte.*no está confirmado/);
    assert.equal(await page.getByTestId("historical-fallback").getByTestId("preliminary-size-estimate").count(), 0);
    assert.match(await flag.innerText(), /Escultura \(largo, alto\) · 9\.0 × 3\.0 × 3\.0 m · se cotizó con 2\.5 Ton/);
    assert.equal(await page.getByTestId("legacy-truck-size").count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    const wide = await page.evaluate(() => [...document.querySelectorAll("body *")].filter(element => !element.closest("ol.fixed") &&
      element.getBoundingClientRect().right > innerWidth + 1)
      .map(element => `${element.tagName}.${element.getAttribute("data-testid") || element.className}`).slice(0, 8));
    assert.deepEqual(wide, [], "fits a phone viewport");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

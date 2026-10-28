import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

test("branch-scoped sizes retire delayed responses; bilingual accessible assessment statuses and retry preserve edits", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "reported-sizes-browser-"));
  const app = express();
  const server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: false }, appType: "custom",
  });
  app.get("/", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/storageAssessmentBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    let releaseA!: () => void;
    const delayed = new Promise<void>(resolve => { releaseA = resolve; });
    let delayA = true;
    let mode = "reported";
    let calls = 0;
    await page.route("**/api/ustorage/reported-sizes?**", async route => {
      calls++;
      const branchId = new URL(route.request().url()).searchParams.get("branchId");
      if (branchId === "a" && delayA) await delayed;
      await route.fulfill({ json: { branchId: mode === "wrong" ? "wrong" : branchId, status: mode === "empty" ? "empty" : "reported",
        coverage: "partial", options: mode === "empty" ? [] : [{ usableSizeM2: branchId === "a" ? 99 : 10, heightM: 10 }] } }).catch(() => {});
    });
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page.getByText("Consultando tamaños…", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Switch branch" }).click();
    const option = page.getByTestId("existing-storage-size-0");
    await option.waitFor();
    assert.match(await option.innerText(), /^10 m²/);
    releaseA(); delayA = false;
    await page.waitForTimeout(100);
    assert.match(await option.innerText(), /^10 m²/, "Old branch response cannot overwrite current sizes");
    await option.focus(); await page.keyboard.press("Space");
    const result = page.getByTestId("existing-storage-result");
    assert.equal(await result.getAttribute("data-tone"), "green");
    const volume = page.getByLabel("Inventory volume");
    await volume.fill("85");
    await page.locator('[data-testid="existing-storage-result"][data-tone="yellow"]').waitFor();
    assert.match(await result.innerText(), /85%/);
    await volume.fill("101");
    await page.locator('[data-testid="existing-storage-result"][data-tone="red"]').waitFor();
    await volume.fill("");
    await page.getByTestId("existing-storage-fit").getByText(/Falta el volumen/).waitFor();
    assert.match(await result.innerText(), /100 m³/, "Known capacity remains visible with unknown inventory");
    const area = page.locator("#existing-storage-area");
    await area.fill("12,5");
    mode = "wrong";
    await page.getByRole("button", { name: "Reintentar consulta" }).click();
    await page.getByRole("alert").waitFor();
    assert.equal(await area.inputValue(), "12,5");
    mode = "empty";
    await page.getByRole("button", { name: "Reintentar consulta" }).click();
    await page.getByText(/No hay tamaños verificables/).waitFor();
    assert.equal(await area.inputValue(), "12,5");
    await page.getByRole("button", { name: "Switch direction" }).click();
    const optionalArea = page.getByTestId("moveout-size-area");
    await optionalArea.fill("10");
    await page.getByTestId("moveout-size-height").fill("10");
    const moveout = page.getByTestId("moveout-size-comparison");
    await volume.fill("24.999");
    await page.locator('[data-testid="moveout-size-comparison"][data-tone="yellow"]').waitFor();
    assert.match(await moveout.innerText(), /solo se traslada parte|solo parte/);
    assert.match(await moveout.innerText(), /25%/);
    await volume.fill("25");
    await page.locator('[data-testid="moveout-size-comparison"][data-tone="green"]').waitFor();
    await volume.fill("101");
    await page.locator('[data-testid="moveout-size-comparison"][data-tone="red"]').waitFor();
    await page.getByRole("button", { name: "Switch language" }).click();
    await page.getByRole("button", { name: "Switch audience" }).click();
    assert.match(await moveout.innerText(), /only some contents may be moving/);
    assert.match(await moveout.innerText(), /does not increase truck size/);
    assert.equal(await moveout.getAttribute("aria-live"), "polite");
    assert.equal(await moveout.getAttribute("aria-atomic"), "true");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    assert.equal(calls, 4, "Inventory edits, direction and audience never trigger rental-size ranking");
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

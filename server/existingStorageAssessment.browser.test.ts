import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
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
    assert.match(await option.innerText(), /10\s*m²/);
    releaseA(); delayA = false;
    await page.waitForTimeout(100);
    assert.match(await option.innerText(), /10\s*m²/, "Old branch response cannot overwrite current sizes");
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

test("reference cards preserve variants and precision across both pickers, audiences, languages and responsive text sizes", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "storage-cards-browser-"));
  const screenshots = path.resolve("generated-artifacts/storage-size-cards");
  await mkdir(screenshots, { recursive: true });
  const app = express();
  const server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    cacheDir: path.join(directory, "cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get("/", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/storageAssessmentBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const options = [
    { usableSizeM2: 2.25, heightM: 2.4, capacityM3: 5.4 },
    { usableSizeM2: 3.4, heightM: 3, capacityM3: 10.2 },
    { usableSizeM2: 4, heightM: 2.4, capacityM3: 9.6 },
    { usableSizeM2: 4.5, heightM: 2.4, capacityM3: 10.8 },
    { usableSizeM2: 5.46, heightM: 2.4, capacityM3: 13.104 },
    { usableSizeM2: 6.9, heightM: 2.4, capacityM3: 16.56 },
    { usableSizeM2: 8.74, heightM: 2.4, capacityM3: 20.976 },
    { usableSizeM2: 9, heightM: 2.4, capacityM3: 21.6 },
    { usableSizeM2: 13.5, heightM: 2.4, capacityM3: 32.4 },
    { usableSizeM2: 15, heightM: 2.4, capacityM3: 36 },
    { usableSizeM2: 15.36, heightM: 2.4, capacityM3: 36.864 },
    { usableSizeM2: 16.5, heightM: 2.4, capacityM3: 39.6 },
    { usableSizeM2: 18, heightM: 2.4, capacityM3: 43.2 },
    { usableSizeM2: 24, heightM: 2.4, capacityM3: 57.6 },
    { usableSizeM2: 27, heightM: 2.4, capacityM3: 64.8 },
    { usableSizeM2: 27, heightM: 3, capacityM3: 81 },
    { usableSizeM2: 27, heightM: 3, capacityM3: 82 },
    { usableSizeM2: 28 },
    { usableSizeM2: 29.1234567891, heightM: 2.98765432109, capacityM3: 87.0123456789 },
  ];
  try {
    for (const out of [false, true]) for (const es of [true, false]) for (const assisted of [true, false]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, reducedMotion: "reduce" });
      const errors: string[] = [], unexpected: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.pathname === "/api/ustorage/reported-sizes") return route.fulfill({ json: {
          branchId: "a", status: "reported", coverage: "partial", options,
        } });
        if (url.origin === origin && !url.pathname.startsWith("/api/")) return route.continue();
        unexpected.push(url.pathname);
        return route.abort();
      });
      await page.goto(origin);
      if (out) await page.getByRole("button", { name: "Switch direction" }).click();
      if (!es) await page.getByRole("button", { name: "Switch language" }).click();
      if (!assisted) await page.getByRole("button", { name: "Switch audience" }).click();
      const prefix = out ? "moveout-size-option-" : "existing-storage-size-";
      const cards = page.locator(`[data-testid^="${prefix}"]`);
      await cards.nth(18).waitFor();
      assert.equal(await cards.count(), 19);
      const area = page.locator(out ? "#moveout-size-area" : "#existing-storage-area");
      const height = page.locator(out ? "#moveout-size-height" : "#existing-storage-height");
      for (const index of [14, 15, 16]) {
        await cards.nth(index).focus();
        await page.keyboard.press(index === 15 ? "Space" : "Enter");
        assert.equal(await area.inputValue(), "27");
        assert.equal(await height.inputValue(), index === 14 ? "2.4" : "3");
        assert.equal(await cards.nth(index).getAttribute("aria-pressed"), "true");
        assert.equal(await cards.nth(index).locator("svg").count(), 1, "Selected card has a non-color selection indicator");
        assert.equal(await page.locator(`[data-testid^="${prefix}"][aria-pressed="true"]`).count(), 1);
      }
      await area.fill("27.5");
      assert.equal(await page.locator(`[data-testid^="${prefix}"][aria-pressed="true"]`).count(), 0, "Manual override clears selection");
      await cards.nth(17).click();
      assert.equal(await height.inputValue(), "");
      assert.match(await cards.nth(17).innerText(), es ? /No disponible/ : /Unavailable/);
      assert.doesNotMatch(await cards.nth(17).innerText(), /\b0 m/);
      const longCard = cards.nth(18);
      await longCard.click();
      assert.equal(await area.inputValue(), "29.1234567891");
      assert.equal(await height.inputValue(), "2.98765432109");
      assert.match(await longCard.innerText(), /29\.12/);
      assert.doesNotMatch(await longCard.innerText(), /29\.12345679/);
      assert.match(await cards.first().innerText(), es ? /Altura/ : /height/i);
      assert.match(await cards.first().innerText(), es ? /Volumen total/ : /Total volume/);
      const grid = page.getByRole("region", { name: es ? "Tamaños de referencia" : "Reference sizes", exact: true });
      const stem = `${out ? "move-out" : "move-in"}-${es ? "es" : "en"}-${assisted ? "assisted" : "customer"}`;
      for (const [name, width, fontSize] of [["desktop", 1280, "100%"], ["mobile", 320, "100%"], ["mobile-large-text", 320, "200%"]] as const) {
        await page.setViewportSize({ width, height: 1000 });
        await page.evaluate(size => { document.documentElement.style.fontSize = size; }, fontSize);
        await longCard.focus();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Shift+Tab");
        assert.equal(await longCard.evaluate(el => el === document.activeElement && el.matches(":focus-visible") && getComputedStyle(el).boxShadow !== "none"), true, "Keyboard focus is visible");
        assert.notEqual(await longCard.evaluate(el => getComputedStyle(el).backgroundColor), await cards.first().evaluate(el => getComputedStyle(el).backgroundColor), "Selected card has a distinct surface");
        const boxes = await cards.evaluateAll(elements => elements.map(el => {
          const box = el.getBoundingClientRect();
          return { width: box.width, height: box.height, overflow: el.scrollWidth > el.clientWidth + 1 };
        }));
        assert.ok(boxes.every(box => Math.abs(box.width - boxes[0].width) < 1 && Math.abs(box.height - boxes[0].height) < 1), `${stem} ${name}: equal geometry`);
        assert.ok(boxes.every(box => !box.overflow), `${stem} ${name}: no clipped card contents`);
        const gridBox = await grid.boundingBox();
        assert.ok(gridBox && gridBox.x >= 0 && gridBox.x + gridBox.width <= width, `${stem} ${name}: grid stays within viewport`);
        // Enlarged-text checks target the redesigned grid. Existing surrounding
        // disclosures, comparison panels and retry controls are not redesigned here.
        if (fontSize === "100%") assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${stem} ${name}: no page overflow`);
        await grid.screenshot({ path: path.join(screenshots, `${stem}-${name}.png`) });
        if (name !== "desktop") {
          await longCard.scrollIntoViewIfNeeded();
          await page.screenshot({ path: path.join(screenshots, `${stem}-${name}-detail.png`) });
        }
      }
      await page.getByRole("button", { name: "Switch read-only" }).click();
      assert.equal(await cards.count(), 0);
      assert.equal(await area.count(), 0);
      assert.match(await page.locator("main").innerText(), /29\.12 m²/);
      await page.getByRole("button", { name: "Switch read-only" }).click();
      await cards.nth(16).focus();
      await cards.nth(16).click();
      await page.getByRole("button", { name: "Switch read-only" }).click();
      await page.getByRole("button", { name: "Switch read-only" }).click();
      assert.equal(await cards.nth(16).getAttribute("aria-pressed"), "true", "Temporary read-only views retain exact selected variant");
      assert.deepEqual(errors, []);
      assert.deepEqual(unexpected, []);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

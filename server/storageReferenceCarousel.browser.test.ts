import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

test("compact references: range, endpoints, focus, touch, comparison and scoped variant continuity", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "storage-carousel-"));
  const screenshots = path.resolve("generated-artifacts/storage-reference-carousel");
  await mkdir(screenshots, { recursive: true });
  const app = express(), server = createServer(app);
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
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const large = [
    ...Array.from({ length: 33 }, (_, i) => ({ usableSizeM2: i + 1, heightM: 2.4, capacityM3: (i + 1) * 2.4 })),
    { usableSizeM2: 34, heightM: 3, capacityM3: 102 },
    { usableSizeM2: 34, heightM: 3, capacityM3: 103 },
    { usableSizeM2: 35 },
    { usableSizeM2: 36.1234567891, heightM: 2.98765432109, capacityM3: 107.123456789 },
  ];
  try {
    for (const out of [false, true]) for (const es of [true, false]) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, hasTouch: true, reducedMotion: "reduce" });
      const page = await context.newPage();
      const errors: string[] = [], unexpected: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      let listing = large;
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.pathname === "/api/ustorage/reported-sizes") return route.fulfill({ json: {
          branchId: url.searchParams.get("branchId"), status: listing.length ? "reported" : "empty", coverage: "partial", options: listing,
        } });
        if (url.origin === origin && !url.pathname.startsWith("/api/")) return route.continue();
        unexpected.push(url.pathname); return route.abort();
      });
      await page.goto(origin);
      if (out) await page.getByRole("button", { name: "Switch direction" }).click();
      if (!es) await page.getByRole("button", { name: "Switch language" }).click();
      const prefix = out ? "moveout-size-option" : "existing-storage-size";
      const cards = page.locator(`[data-testid^="${prefix}-"]`);
      const target = (part: string) => page.getByTestId(`storage-reference-${part}-${prefix}`);
      const range = target("range"), previous = target("previous"), next = target("next"), toggle = target("toggle");
      const viewport = target("viewport");
      const region = page.getByRole("region", { name: es ? "Tamaños de referencia" : "Reference sizes", exact: true });
      const area = page.locator(out ? "#moveout-size-area" : "#existing-storage-area");
      const height = page.locator(out ? "#moveout-size-height" : "#existing-storage-height");
      await cards.last().waitFor();
      await previous.waitFor();
      assert.equal(await previous.isDisabled(), true);
      assert.match(await range.innerText(), es ? /1–\d+ de 37/ : /1–\d+ of 37/);
      assert.equal(await region.locator('[aria-pressed="true"]').count(), 0);
      const stem = `${out ? "out" : "in"}-${es ? "es" : "en"}`;
      await region.screenshot({ path: path.join(screenshots, `${stem}-desktop-unselected.png`) });
      await page.setViewportSize({ width: 320, height: 1000 });
      await region.screenshot({ path: path.join(screenshots, `${stem}-phone-unselected.png`) });
      await page.setViewportSize({ width: 1280, height: 1000 });
      await next.click();
      assert.equal(await area.inputValue(), "");
      assert.equal(await height.inputValue(), "");
      assert.equal(await previous.isEnabled(), true);
      for (let step = 0; step < large.length && await next.isEnabled(); step++) await next.click();
      assert.equal(await next.isDisabled(), true, "Next reaches the end without looping");
      await previous.click();
      assert.equal(await next.isEnabled(), true);
      await cards.first().focus();
      await page.keyboard.press("End");
      assert.equal(await cards.last().evaluate(el => el === document.activeElement), true);
      assert.equal(await next.isDisabled(), true);
      await page.waitForFunction(id => /–37 (de|of) 37/.test(document.querySelector(`[data-testid="${id}"]`)?.textContent ?? ""), `storage-reference-range-${prefix}`, { timeout: 5000 }).catch(async error => {
        console.log("End geometry", await range.innerText(), await viewport.evaluate(el => ({
          scrollLeft: el.scrollLeft, box: el.getBoundingClientRect().toJSON(),
          transform: getComputedStyle(el.firstElementChild!).transform,
          last: el.querySelector("button:last-child")?.getBoundingClientRect().toJSON(),
        })));
        await region.screenshot({ path: path.join(screenshots, `${stem}-end-failure.png`) });
        throw error;
      });
      await page.keyboard.press("Home");
      assert.equal(await previous.isDisabled(), true);
      // Tab reaches offscreen cards without changing the form.
      await page.keyboard.press("Tab");
      assert.equal(await cards.nth(1).evaluate(el => el === document.activeElement), true);
      await page.keyboard.press("ArrowRight");
      assert.equal(await cards.nth(2).evaluate(el => el === document.activeElement), true);
      assert.equal(await area.inputValue(), "");
      await cards.first().focus();
      for (let index = 1; index < large.length; index++) {
        await page.keyboard.press("Tab");
        await page.waitForFunction(({ prefix, index }) => {
          const el = document.querySelector(`[data-testid="${prefix}-${index}"]`);
          if (!el || el !== document.activeElement) return false;
          const card = el.getBoundingClientRect(), view = el.closest('[data-testid^="storage-reference-viewport-"]')!.getBoundingClientRect();
          return card.left >= view.left - 1 && card.right <= view.right + 1;
        }, { prefix, index }, { timeout: 5000 });
        const focusGeometry = await cards.nth(index).evaluate(el => {
          const card = el.getBoundingClientRect(), view = el.closest('[data-testid^="storage-reference-viewport-"]')!.getBoundingClientRect();
          return { focused: el === document.activeElement, left: card.left, right: card.right, viewLeft: view.left, viewRight: view.right };
        });
        assert.ok(focusGeometry.focused && focusGeometry.left >= focusGeometry.viewLeft - 1 && focusGeometry.right <= focusGeometry.viewRight + 1, `Tab reveals reference ${index + 1}: ${JSON.stringify(focusGeometry)}`);
      }
      assert.equal(await area.inputValue(), "", "Traversing every reference never writes measurements");
      await cards.nth(34).focus(); await page.keyboard.press("Enter");
      assert.equal(await area.inputValue(), "34"); assert.equal(await height.inputValue(), "3");
      assert.equal(await cards.nth(34).getAttribute("aria-pressed"), "true");
      await cards.first().focus();
      assert.match(await target("summary").innerText(), /103 m³/);
      assert.equal(await area.inputValue(), "34");
      await region.screenshot({ path: path.join(screenshots, `${stem}-desktop-selected-browsing.png`) });
      await toggle.click();
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");
      assert.equal(await next.count(), 0);
      assert.equal(await cards.nth(34).getAttribute("aria-pressed"), "true");
      await region.screenshot({ path: path.join(screenshots, `${stem}-desktop-expanded.png`) });
      await toggle.click();
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      assert.equal(await cards.nth(34).getAttribute("aria-pressed"), "true");
      const revealed = async (index: number) => {
        await page.waitForFunction(({ prefix, index }) => {
          const card = document.querySelector(`[data-testid="${prefix}-${index}"]`)?.getBoundingClientRect();
          const view = document.querySelector(`[data-testid="storage-reference-viewport-${prefix}"]`)?.getBoundingClientRect();
          return card && view && card.x >= view.x - 1 && card.right <= view.right + 1;
        }, { prefix, index }, { timeout: 5000 }).catch(async error => {
          console.log("Reveal geometry", index, await range.innerText(), await viewport.evaluate(el => ({
            scrollLeft: el.scrollLeft, box: el.getBoundingClientRect().toJSON(), transform: getComputedStyle(el.firstElementChild!).transform,
            focused: document.activeElement?.getAttribute("data-testid"),
          })), await cards.nth(index).boundingBox());
          await region.screenshot({ path: path.join(screenshots, `${stem}-reveal-failure.png`) });
          throw error;
        });
        const card = await cards.nth(index).boundingBox(), view = await viewport.boundingBox();
        assert.ok(card && view && card.x >= view.x - 1 && card.x + card.width <= view.x + view.width + 1, "Focused/selected card is fully revealed");
      };
      await revealed(34);
      // Editing and restoring an ambiguous pair must not resurrect capacity evidence.
      await area.fill("34.5"); await area.fill("34");
      assert.equal(await region.locator('[aria-pressed="true"]').count(), 0);
      await cards.nth(34).focus(); await page.keyboard.press("Enter");
      await page.getByRole("button", { name: "Switch read-only" }).click();
      await page.getByRole("button", { name: "Switch read-only" }).click();
      assert.equal(await cards.nth(34).getAttribute("aria-pressed"), "true");
      // A changed listing with the same ambiguous pair retires the exact capacity.
      listing = [...large, { usableSizeM2: 40, heightM: 2 }];
      await page.getByRole("button", { name: es ? "Reintentar consulta" : "Retry size check" }).click();
      await cards.nth(37).waitFor();
      assert.equal(await region.locator('[aria-pressed="true"]').count(), 0);
      assert.equal(await area.inputValue(), "34");
      await cards.last().focus(); await page.keyboard.press("Enter");
      await page.setViewportSize({ width: 320, height: 1000 });
      await cards.first().focus();
      await revealed(0);
      const first = await cards.first().boundingBox(), second = await cards.nth(1).boundingBox(), view = await viewport.boundingBox();
      assert.ok(first && second && view && first.width > view.width * .75 && second.x < view.x + view.width, "Phone has a comfortable card and next-card cue");
      await region.screenshot({ path: path.join(screenshots, `${stem}-phone-browsing.png`) });
      // Real touch events exercise Embla drag rather than a navigation button.
      const session = await context.newCDPSession(page);
      await viewport.scrollIntoViewIfNeeded();
      const touchBox = await viewport.boundingBox(); assert.ok(touchBox);
      const y = touchBox.y + touchBox.height / 2;
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: touchBox.x + touchBox.width * .85, y }] });
      for (let i = 1; i <= 5; i++) await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: touchBox.x + touchBox.width * (.85 - i * .13), y }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForFunction(id => !document.querySelector(`[data-testid="${id}"]`)?.textContent?.trim().startsWith("1–"), `storage-reference-range-${prefix}`);
      assert.equal(await area.inputValue(), "40", "Swiping does not select");
      await cards.nth(36).focus(); await page.keyboard.press("Enter");
      assert.equal(await area.inputValue(), "36.1234567891");
      assert.equal(await height.inputValue(), "2.98765432109");
      await region.screenshot({ path: path.join(screenshots, `${stem}-phone-selected.png`) });
      await toggle.click();
      await region.screenshot({ path: path.join(screenshots, `${stem}-phone-expanded.png`) });
      await toggle.click();
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      await cards.nth(36).focus(); await revealed(36);
      assert.equal(await cards.nth(36).evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
      await region.screenshot({ path: path.join(screenshots, `${stem}-phone-enlarged.png`) });
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) console.log("Page overflow", await page.evaluate(() =>
        Array.from(document.querySelectorAll("body *")).filter(el => !el.closest('[data-testid^="storage-reference-viewport-"]') && el.getBoundingClientRect().right > innerWidth + 1)
          .map(el => ({ tag: el.tagName, testId: el.getAttribute("data-testid"), text: el.textContent?.slice(0, 70), width: el.getBoundingClientRect().width, right: el.getBoundingClientRect().right }))));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
      await page.getByRole("button", { name: "Switch language" }).click();
      await page.getByRole("button", { name: "Switch audience" }).click();
      assert.equal(await cards.nth(36).getAttribute("aria-pressed"), "true");
      await area.fill("12.345");
      await height.focus(); await page.keyboard.press("ArrowLeft");
      assert.equal(await area.inputValue(), "12.345");
      assert.equal(await region.locator('[aria-pressed="true"]').count(), 0);
      // Branch change resets navigation even for identical lists.
      await page.getByRole("button", { name: "Switch branch" }).click();
      await cards.last().waitFor();
      assert.equal(await previous.isDisabled(), true);
      for (const count of [1, 2, 0]) {
        listing = large.slice(0, count);
        const changedEs = !es;
        await page.getByRole("button", { name: changedEs ? "Reintentar consulta" : "Retry size check" }).click();
        if (!count) {
          await page.getByText(changedEs ? /No hay tamaños verificables/ : /No verifiable sizes/).waitFor();
          assert.equal(await cards.count(), 0);
        } else {
          await page.waitForFunction(({ prefix, count }) => document.querySelectorAll(`[data-testid^="${prefix}-"]`).length === count, { prefix, count });
          if (count === 1) { assert.equal(await next.count(), 0); assert.equal(await toggle.count(), 0); }
          await page.setViewportSize({ width: 1280, height: 1000 });
          await page.waitForFunction(id => !document.querySelector(`[data-testid="${id}"]`), `storage-reference-next-${prefix}`);
          assert.equal(await toggle.count(), 0, "No browsing controls for a fitting list");
        }
      }
      assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
      await context.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

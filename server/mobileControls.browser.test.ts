import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";

test("mobile controls reflow, dialogs, keyboard viewport, tabs and local table actions", { timeout: 180_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mobile-controls-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(dir, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__mobile", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/mobileControlsBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const lang of ["es", "en"]) for (const width of [320, 360, 390, 430, 768, 820, 1024, 1280, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: "reduce" });
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${address.port}/__mobile?lang=${lang}`);
      await page.getByRole("heading", { name: lang === "es" ? "Controles móviles" : "Mobile controls" }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${lang}/${width} reflow`);
      const lastTab = page.getByRole("tab").last();
      await lastTab.focus(); await page.keyboard.press("Enter");
      await page.getByRole("tabpanel").filter({ hasText: "Panel 7" }).waitFor();
      await page.getByRole("button", { name: "Row action 11", exact: true }).focus();
      assert.ok(await page.getByRole("button", { name: "Row action 11", exact: true }).isVisible());
      await page.getByRole("button", { name: "Edit", exact: true }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await page.setViewportSize({ width, height: 390 }); // keyboard/short landscape approximation, not native keyboard
      await page.waitForFunction(() => {
        const box = document.querySelector('[role="dialog"]')?.getBoundingClientRect();
        return box && box.y >= 0 && box.bottom <= innerHeight + 1;
      });
      const rect = await dialog.boundingBox(); assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= 391, "dialog fits short viewport");
      await dialog.getByLabel("Field 0", { exact: true }).fill("Synthetic member");
      assert.ok(Number.parseFloat(await dialog.locator("input").first().evaluate(el => getComputedStyle(el).fontSize)) >= 16 || width >= 768);
      await dialog.getByRole("combobox").click();
      const option = page.getByRole("option").last();
      await option.scrollIntoViewIfNeeded(); await option.click();
      await dialog.getByRole("button", { name: "Save changes" }).click();
      await dialog.getByRole("status").filter({ hasText: "Saved" }).waitFor();
      if (width === 320) {
        await mkdir("generated-artifacts/mobile/controls", { recursive: true });
        await page.screenshot({ path: `generated-artifacts/mobile/controls/${lang}-short-dialog.png` });
      }
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.getByRole("button", { name: "Edit", exact: true }).first().evaluate(el => el === document.activeElement), true);
      if (width === 320) {
        await page.addStyleTag({ content: "html { font-size: 200%; }" });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "200% root text remains locally scrollable");
        await lastTab.focus();
        await page.keyboard.press("Enter");
        await page.getByRole("tabpanel").filter({ hasText: "Panel 7" }).waitFor();
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
    for (const lang of ["es", "en"]) for (const width of [320, 390, 820]) {
      const page = await browser.newPage({ viewport: { width, height: 650 }, reducedMotion: "reduce" });
      let attempts = 0;
      await page.route("**/api/**", async route => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === "/api/clara/config") return route.fulfill({ json: { availability: "ready", audioAvailable: true } });
        if (pathname === "/api/clara/inventory-upload") {
          attempts++;
          return route.fulfill(attempts === 1 ? { status: 503, json: { message: "Synthetic upload unavailable" } }
            : { json: { items: [{ name: `Synthetic cabinet ${attempts}`, room: "living", category: "furniture", quantity: 1 }] } });
        }
        return route.fulfill({ json: [] });
      });
      await page.goto(`http://127.0.0.1:${address.port}/__mobile?inventory=1&lang=${lang}`);
      await page.getByTestId("input-chat-message").waitFor();
      await page.waitForFunction(() => !(document.querySelector('[data-testid="input-chat-message"]') as HTMLInputElement)?.disabled);
      const file = { name: "synthetic-room.png", mimeType: "image/png", buffer: Buffer.from("synthetic-image") };
      await page.getByTestId("input-image-upload").setInputFiles(file);
      await page.getByText("Synthetic upload unavailable", { exact: true }).waitFor();
      await page.getByTestId("input-image-upload").setInputFiles(file);
      await page.getByTestId("uploaded-items").filter({ hasText: "Synthetic cabinet 2" }).waitFor();
      await page.getByTestId("input-audio-upload").setInputFiles({ name: "synthetic-inventory.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("synthetic-audio") });
      await page.getByTestId("uploaded-items").filter({ hasText: "Synthetic cabinet 3" }).waitFor();
      assert.equal(attempts, 3, "retry and audio use synthetic upload only");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Clara upload/error controls reflow");
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});

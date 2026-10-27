import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { chromium } from "playwright";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { selectPlatformOption, platformOptions } from "./testSupport/platformSelect";

test("styled dropdown contracts: keyboard, empty values, validation, forms, resets, search, dialogs and calendar", { timeout: 120000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "platform-dropdowns-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const entry = path.resolve("server/testSupport/platformDropdownsBrowser.tsx");
  const vite = await createVite({ configFile: false, root: path.resolve("client"), plugins: [react(), tailwindcss()],
    css: { postcss: { plugins: [] } }, resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom",
    optimizeDeps: { entries: [entry] } });
  app.get(/.*/, async (req, res, next) => {
    if (req.path.includes(".") || req.path.startsWith("/@") || req.path.startsWith("/node_modules")) return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl, `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${entry}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  await mkdir("generated-artifacts/dropdowns", { recursive: true });
  try {
    for (const lang of ["en", "es"]) {
      const page = await browser.newPage({ viewport: lang === "es" ? { width: 390, height: 844 } : { width: 1280, height: 900 }, reducedMotion: "reduce", hasTouch: lang === "es" });
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${address.port}/controls?lang=${lang}`);
      const choice = page.getByRole("combobox", { name: lang === "es" ? "Selección obligatoria" : "Required choice", exact: true });
      await choice.waitFor();
      assert.ok(await choice.evaluate(button => {
        const bounds = button.getBoundingClientRect(), icon = button.querySelector("svg")!.getBoundingClientRect();
        return getComputedStyle(button).display === "flex" && icon.bottom <= bounds.bottom && icon.right <= bounds.right;
      }), "legacy block display classes cannot displace the shared chevron outside the trigger");
      await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" });
      await page.getByRole("button", { name: "Submit", exact: true }).click();
      assert.equal(await choice.getAttribute("aria-invalid"), "true");
      assert.equal(await page.getByRole("alert").filter({ hasText: /Please select an option|Selecciona una opción/ }).count(), 1);
      assert.equal(await choice.evaluate(el => el === document.activeElement), true);
      if (lang === "es") await choice.tap();
      else await choice.press("Space");
      assert.equal(await page.getByLabel("writes", { exact: true }).textContent(), "0", "open/focus never changes state");
      await page.getByRole("option", { name: /Unavailable|No disponible/ }).waitFor();
      assert.equal(await page.getByRole("option", { name: /Unavailable|No disponible/ }).getAttribute("aria-disabled"), "true");
      if (lang === "es") {
        await page.getByRole("option", { name: "Primera opción", exact: true }).tap();
      } else {
        await page.keyboard.press("Home");
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("Enter");
      }
      await page.getByRole("listbox").waitFor({ state: "hidden" });
      assert.match(await choice.textContent() || "", /First option|Primera opción/);
      assert.equal(await page.getByLabel("dirty", { exact: true }).textContent(), "true", "selection bubbles to workspace dirty tracking");
      await page.getByRole("button", { name: "Submit", exact: true }).click();
      assert.equal(await page.getByLabel("payload", { exact: true }).textContent(), "first");
      await choice.click();
      await page.keyboard.press("Escape");
      await page.getByRole("listbox").waitFor({ state: "hidden" });
      assert.equal(await choice.evaluate(el => el === document.activeElement), true);
      await selectPlatformOption(choice, "");
      assert.match(await choice.textContent() || "", /No selection|Sin selección/);
      await selectPlatformOption(choice, "second");
      await page.getByRole("button", { name: "Clear", exact: true }).click();
      assert.equal(await choice.getAttribute("data-value"), "");
      await selectPlatformOption(page.getByRole("combobox", { name: "Uncontrolled", exact: true }), "second");
      await page.getByRole("button", { name: "Reset", exact: true }).click();
      assert.equal(await page.getByRole("combobox", { name: "Uncontrolled", exact: true }).textContent(), "First");
      await selectPlatformOption(page.getByRole("combobox", { name: "Child", exact: true }), "a");
      await selectPlatformOption(page.getByRole("combobox", { name: "Parent", exact: true }), "b");
      assert.equal(await page.getByRole("combobox", { name: "Child", exact: true }).textContent(), "None");
      const before = Number(await page.getByLabel("writes", { exact: true }).textContent());
      const action = page.getByRole("combobox", { name: "Action", exact: true });
      await selectPlatformOption(action, "apply");
      await selectPlatformOption(action, "apply");
      assert.equal(Number(await page.getByLabel("writes", { exact: true }).textContent()), before + 2);
      const declined = page.getByRole("combobox", { name: "Declined confirmation", exact: true });
      await selectPlatformOption(declined, "second");
      assert.equal(await declined.getAttribute("data-value"), "first", "a rejected confirmation cannot visually commit a new choice");
      const uncontrolledAction = page.getByRole("combobox", { name: "Uncontrolled action", exact: true });
      const beforeAction = Number(await page.getByLabel("writes", { exact: true }).textContent());
      await selectPlatformOption(uncontrolledAction, "apply");
      assert.equal(await uncontrolledAction.getAttribute("data-value"), "");
      await selectPlatformOption(uncontrolledAction, "apply");
      assert.equal(Number(await page.getByLabel("writes", { exact: true }).textContent()), beforeAction + 2);
      assert.equal(await page.getByRole("combobox", { name: "Disabled", exact: true }).isDisabled(), true);
      assert.equal(await page.getByRole("combobox", { name: "Recovery", exact: true }).isDisabled(), true);
      await page.getByRole("button", { name: "Retry", exact: true }).click();
      await selectPlatformOption(page.getByRole("combobox", { name: "Recovery", exact: true }), "ready");
      await page.getByRole("button", { name: "Dialog", exact: true }).click();
      const account = page.getByRole("combobox", { name: lang === "es" ? "Usuario existente" : "Existing user", exact: true });
      await account.click();
      const search = page.getByRole("combobox", { name: /Search options|Buscar opciones/ });
      await search.fill("account-23@example.test");
      await page.getByRole("option", { name: /Synthetic Account 23/ }).waitFor();
      // Enlarged text in a narrow dialog, with a portaled list and long labels.
      await page.addStyleTag({ content: "html{font-size:32px}" });
      const list = page.getByRole("listbox");
      const box = await list.boundingBox(); assert.ok(box);
      const viewport = page.viewportSize()!;
      assert.ok(box.x >= 0 && box.x + box.width <= viewport.width + 1);
      assert.ok(box.y >= 0 && box.y + box.height <= viewport.height + 1);
      await page.screenshot({ path: `generated-artifacts/dropdowns/shared-${lang}.png` });
      if (lang === "es") await page.getByRole("option", { name: /Synthetic Account 23/ }).tap();
      else await page.getByRole("option", { name: /Synthetic Account 23/ }).click();
      await list.waitFor({ state: "hidden" });
      assert.match(await account.textContent() || "", /account-23@example.test/);
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.addStyleTag({ content: "html{font-size:16px}" });
      const month = page.getByRole("combobox", { name: /Choose the Month/i });
      await month.waitFor();
      const months = await platformOptions(month);
      assert.equal(months.length, 12);
      await selectPlatformOption(month, "10");
      await selectPlatformOption(page.getByRole("combobox", { name: /Choose the Year/i }), "2027");
      assert.equal(await page.getByLabel("date", { exact: true }).textContent(), "", "navigation does not choose a date");
      assert.equal(await page.locator("select:not([aria-hidden=true])").count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

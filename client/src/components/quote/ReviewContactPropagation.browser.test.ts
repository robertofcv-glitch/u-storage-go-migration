import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";

test("contact review and save remain distinct, localized, accessible and retryable", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "contact-guidance-"));
  const app = express(), server = createServer(app);
  const vite = await (await import("vite")).createServer({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/components/quote/ReviewContactPropagation.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  try {
    for (const lang of ["es", "en"]) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      let previewCount = 0, saveCount = 0, fail = false, conflict = false, disconnected = false;
      let entryMode = false, entryFail = true;
      let savedContact = { contactName: "Synthetic customer", contactEmail: "synthetic@example.test", contactPhone: "5551112233" };
      await page.route("**/api/**", route => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname.endsWith("/commercial")) {
          if (route.request().method() === "GET") return route.fulfill({ json: { stage: entryMode ? "submitted_new" : "under_review", version: 1, ownerId: null } });
          const command = route.request().postDataJSON();
          assert.ok(command.reason.trim());
          if (entryFail) return route.fulfill({ status: 503, json: { code: "SERVICE_OPERATION_FAILED", message: "synthetic unavailable" } });
          entryMode = false;
          return route.fulfill({ json: { id: "contact-fixture", commercialStage: "under_review", commercialVersion: 2, followUpOwnerId: "synthetic-admin", owner: null } });
        }
        if (route.request().method() === "GET") return route.fulfill({ json: savedContact });
        const after = route.request().postDataJSON();
        if (pathname.endsWith("/preview")) {
          previewCount++;
          if (disconnected) return route.abort("failed");
          if (fail) return route.fulfill({ status: 503, json: { message: "Customer contact propagation is unavailable" } });
          return route.fulfill({ json: { token: "a".repeat(64), expiresAt: Date.now() + 600000, customer: { id: "synthetic", name: "Synthetic customer" }, affected: [], protected: [],
            before: { contactName: "Synthetic customer" }, after } });
        }
        if (pathname.endsWith("/save")) {
          saveCount++;
          if (conflict) return route.fulfill({ status: 409, json: { message: "Records changed" } });
          assert.equal(after.token, "a".repeat(64));
          assert.ok(after.expiresAt > Date.now());
          savedContact = { contactName: after.contactName, contactEmail: after.contactEmail, contactPhone: after.contactPhone };
          return route.fulfill({ json: { saved: true } });
        }
        return route.fulfill({ json: {} });
      });
      await page.goto(`http://127.0.0.1:${address.port}/?lang=${lang}`);
      const review = page.getByRole("button", { name: lang === "es" ? "Revisar cambios" : "Review changes", exact: true });
      const save = page.getByRole("button", { name: lang === "es" ? "Actualizar datos" : "Update details", exact: true });
      await review.waitFor(); assert.equal(await review.isDisabled(), true);
      const name = page.locator("#review-name-contact-fixture"), email = page.locator("#review-email-contact-fixture");
      await name.fill("");
      await review.click();
      assert.equal(await name.getAttribute("aria-invalid"), "true");
      assert.equal(await name.evaluate(el => el === document.activeElement), true);
      assert.equal(previewCount, 0);
      await name.fill("Corrected synthetic");
      await email.fill("invalid");
      await review.click();
      assert.equal(await email.getAttribute("aria-invalid"), "true");
      await email.fill("corrected@example.test");
      fail = true;
      await review.click();
      await page.getByRole("alert").waitFor();
      assert.equal(await name.inputValue(), "Corrected synthetic");
      assert.equal(await name.getAttribute("aria-invalid"), "false", "outages do not mark valid inputs");
      if (lang === "es") assert.doesNotMatch(await page.getByRole("alert").innerText(), /Customer contact propagation/);
      fail = false;
      disconnected = true;
      await review.click();
      await page.getByRole("alert").waitFor();
      assert.doesNotMatch(await page.getByRole("alert").innerText(), /Failed to fetch|Load failed|NetworkError/);
      assert.equal(await name.getAttribute("aria-invalid"), "false");
      assert.equal(await name.inputValue(), "Corrected synthetic");
      disconnected = false;
      await review.click(); await save.waitFor();
      assert.equal(saveCount, 0, "preview never saves");
      await name.fill("Edited after preview"); assert.equal(await save.count(), 0);
      await review.click(); await save.waitFor();
      conflict = true;
      await save.click(); await page.getByRole("alert").waitFor();
      assert.equal(await save.count(), 0);
      const countAfterConflict = previewCount;
      assert.equal(await name.inputValue(), "Edited after preview");
      conflict = false;
      await review.click(); await save.waitFor();
      assert.equal(previewCount, countAfterConflict + 1, "conflict needs explicit fresh review");
      await save.focus(); await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.querySelector('#contact-state-contact-fixture')?.textContent?.includes("sin cambios pendientes") ||
        document.querySelector('#contact-state-contact-fixture')?.textContent?.includes("no pending changes"));
      assert.equal(await review.isDisabled(), true);
      assert.equal(saveCount, 2);
      await page.reload();
      await review.waitFor();
      assert.equal(await name.inputValue(), "Edited after preview");
      assert.equal(await review.isDisabled(), true, "reload shows saved contact without suggesting an update");
      await page.getByTestId("guided-step-delivery").click();
      await page.getByRole("button", { name: lang === "es" ? "Ir al requisito" : "Go to requirement" }).click();
      assert.equal(await page.getByTestId("guided-step-contact").getAttribute("aria-expanded"), "true");
      await page.waitForFunction(() => document.activeElement?.id === "review-name-contact-fixture");
      await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      entryMode = true;
      await page.goto(`http://127.0.0.1:${address.port}/?lang=${lang}&entry`);
      await page.getByRole("button", { name: lang === "es" ? "Pasar a Revisión" : "Move to review", exact: true }).click();
      const dialog = page.getByTestId("nueva-claim-dialog");
      const confirm = page.getByTestId("confirm-nueva-claim");
      assert.equal(await confirm.isDisabled(), true);
      const reason = dialog.locator("textarea");
      assert.equal(await reason.getAttribute("aria-invalid"), "true");
      await dialog.getByRole("button", { name: lang === "es" ? "Ir al requisito" : "Go to requirement", exact: true }).click();
      assert.equal(await reason.evaluate(el => el === document.activeElement), true);
      await reason.fill("Synthetic review entry reason");
      await confirm.click();
      await dialog.getByRole("alert").waitFor();
      assert.equal(await reason.inputValue(), "Synthetic review entry reason");
      assert.equal(await reason.getAttribute("aria-invalid"), "false", "service failures never mark a valid reason");
      entryFail = false;
      await confirm.click();
      await dialog.waitFor({ state: "hidden" });
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

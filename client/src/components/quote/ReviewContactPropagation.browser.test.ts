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
      let setupMissing = false, saveFail = false, saveDisconnected = false, malformedSave = false, expiry = 600000;
      let releasePreview: (() => void) | undefined, releaseSave: (() => void) | undefined;
      let previewGate: Promise<void> | undefined, saveGate: Promise<void> | undefined;
      let entryMode = false, entryFail = true;
      let contactValidated = true, reviewReads = 0;
      let savedContact = { contactName: "Synthetic customer", contactEmail: "synthetic@example.test", contactPhone: "5551112233" };
      await page.route("**/api/**", async route => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname.endsWith("/commercial")) {
          if (route.request().method() === "GET") return route.fulfill({ json: { stage: entryMode ? "submitted_new" : "under_review", version: 1, ownerId: null } });
          const command = route.request().postDataJSON();
          assert.ok(command.reason.trim());
          if (entryFail) return route.fulfill({ status: 503, json: { code: "SERVICE_OPERATION_FAILED", message: "synthetic unavailable" } });
          entryMode = false;
          return route.fulfill({ json: { id: "contact-fixture", commercialStage: "under_review", commercialVersion: 2, followUpOwnerId: "synthetic-admin", owner: null } });
        }
        if (pathname.endsWith("/final-review")) {
          if (route.request().method() === "PATCH") {
            assert.equal(route.request().postDataJSON().guidedStep, "contact");
            contactValidated = true;
            return route.fulfill({ json: { saved: true } });
          }
          reviewReads++;
          return route.fulfill({ json: { contactValidated } });
        }
        if (route.request().method() === "GET") return route.fulfill({ json: savedContact });
        const after = route.request().postDataJSON();
        if (pathname.endsWith("/preview")) {
          previewCount++;
          await previewGate;
          if (setupMissing) return route.fulfill({ status: 503, json: { code: "CONTACT_SETUP_REQUIRED",
            supportReference: "synthetic-setup-reference", fields: ["contactEmail"] } });
          if (disconnected) return route.abort("failed");
          if (fail) return route.fulfill({ status: 503, json: { message: "Customer contact propagation is unavailable" } });
          return route.fulfill({ json: { token: "a".repeat(64), expiresAt: Date.now() + expiry, customer: { id: "synthetic", name: "Synthetic customer" },
            affected: [{ id: "open-synthetic", quoteNumber: "OPEN-001", stage: "under_review" }],
            protected: [{ id: "protected-synthetic", quoteNumber: "CLOSED-001", stage: "lost", reason: "Closed lifecycle record" }],
            before: savedContact, after } });
        }
        if (pathname.endsWith("/save")) {
          saveCount++;
          await saveGate;
          if (setupMissing) return route.fulfill({ status: 503, json: { code: "CONTACT_SETUP_REQUIRED", supportReference: "synthetic-setup-reference" } });
          if (saveDisconnected) return route.abort("failed");
          if (saveFail) return route.fulfill({ status: 503, json: { message: "synthetic unavailable" } });
          if (malformedSave) return route.fulfill({ json: {} });
          if (conflict) return route.fulfill({ status: 409, json: { message: "Records changed" } });
          assert.equal(after.token, "a".repeat(64));
          assert.ok(after.expiresAt > Date.now());
          savedContact = { contactName: after.contactName, contactEmail: after.contactEmail, contactPhone: after.contactPhone };
          contactValidated = false;
          return route.fulfill({ json: { saved: true } });
        }
        return route.fulfill({ json: {} });
      });
      await page.goto(`http://127.0.0.1:${address.port}/?lang=${lang}`);
      const review = page.getByRole("button", { name: lang === "es" ? "Guardar cambios" : "Save changes", exact: true });
      const dialog = page.getByRole("alertdialog", { name: lang === "es" ? "Confirmar guardado" : "Confirm save" });
      const save = dialog.getByRole("button", { name: lang === "es" ? "Confirmar guardado" : "Confirm save", exact: true });
      const cancel = dialog.getByRole("button", { name: lang === "es" ? "Cancelar" : "Cancel", exact: true });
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
       const phone = page.locator("#review-phone-contact-fixture");
       await phone.fill("123");
       await review.click();
       assert.equal(await phone.getAttribute("aria-invalid"), "true");
       assert.equal(await phone.evaluate(el => el === document.activeElement), true);
       assert.equal(previewCount, 0);
       await phone.fill("5551112233");
      setupMissing = true;
      await review.click();
      await page.getByRole("alert").waitFor();
      assert.match(await page.getByRole("alert").innerText(), lang === "es" ? /preparación técnica/ : /technical setup/);
      assert.match(await page.getByRole("alert").innerText(), /synthetic-setup-reference/);
      assert.equal(await email.getAttribute("aria-invalid"), "false", "setup errors cannot mark contact fields invalid");
      assert.equal(await name.inputValue(), "Corrected synthetic");
      assert.equal(await dialog.count(), 0);
      const setupRequests = previewCount;
      await page.waitForTimeout(250);
      assert.equal(previewCount, setupRequests, "setup recovery is deliberately retried, never automatic");
      assert.equal(saveCount, 0);
      setupMissing = false;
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
       previewGate = new Promise(resolve => { releasePreview = resolve; });
       const beforeCheck = previewCount;
       await review.evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
       await page.waitForFunction(() => document.querySelector("#contact-state-contact-fixture")?.textContent?.match(/Comprobando|Checking/));
       assert.equal(previewCount, beforeCheck + 1, "duplicate save entry clicks only request one impact check");
       assert.equal(await name.isDisabled(), true);
       releasePreview!(); previewGate = undefined;
       await dialog.waitFor();
       assert.match(await dialog.innerText(), /OPEN-001/);
       assert.match(await dialog.innerText(), /CLOSED-001/);
       assert.match(await dialog.innerText(), /Corrected synthetic/);
       assert.equal(await cancel.evaluate(el => el === document.activeElement), true, "safe cancel gets initial keyboard focus");
       assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
       await cancel.click();
       await dialog.waitFor({ state: "hidden" });
       assert.equal(saveCount, 0, "cancelling never saves");
       assert.equal(await name.inputValue(), "Corrected synthetic");
       assert.equal(await review.evaluate(el => el === document.activeElement), true);
      await review.click(); await save.waitFor();
      assert.equal(saveCount, 0, "preview never saves");
       await page.keyboard.press("Escape");
       await dialog.waitFor({ state: "hidden" });
       await name.fill("Edited after preview"); assert.equal(await save.count(), 0);
       await review.click(); await dialog.waitFor();
       const beforeRefresh = previewCount;
       savedContact = { ...savedContact, contactName: "Changed by another staff member" };
       await page.evaluate(() => document.dispatchEvent(new Event("fixture-contact-refresh")));
       await dialog.waitFor({ state: "hidden" });
       assert.equal(await name.inputValue(), "Edited after preview", "server refresh retains local edits");
       assert.equal(await page.getByTestId("contact-pending").innerText(), "true");
       assert.match(await page.getByTestId("review-contact-propagation").innerText(), lang === "es" ? /datos actuales cambiaron/ : /current details changed/);
       assert.equal(saveCount, 0, "record refresh retires old confirmation");
       expiry = 500;
       await review.click(); await dialog.waitFor();
       assert.equal(previewCount, beforeRefresh + 1);
       await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
       assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "dialog fits at enlarged text size");
       await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
       await dialog.waitFor({ state: "hidden" });
       assert.match(await page.getByTestId("review-contact-propagation").innerText(), lang === "es" ? /confirmación venció/ : /confirmation expired/);
       assert.equal(saveCount, 0, "expired evidence never saves");
       expiry = 600000;
      await review.click(); await save.waitFor();
      conflict = true;
      await save.click(); await page.getByRole("alert").waitFor();
      assert.equal(await save.count(), 0);
      const countAfterConflict = previewCount;
      assert.equal(await name.inputValue(), "Edited after preview");
      conflict = false;
       await review.click(); await save.waitFor();
       const readsBeforeSave = reviewReads;
      assert.equal(previewCount, countAfterConflict + 1, "conflict needs explicit fresh review");
       saveFail = true;
       await save.click(); await page.getByRole("alert").waitFor();
       assert.equal(await save.count(), 0, "failed saves discard confirmation authority");
       assert.equal(await name.inputValue(), "Edited after preview");
       assert.doesNotMatch(await page.getByTestId("review-contact-propagation").innerText(), /Cambios guardados|Changes saved/);
       saveFail = false;
       await review.click(); await save.waitFor();
       setupMissing = true;
       await save.click(); await page.getByRole("alert").waitFor();
       assert.match(await page.getByRole("alert").innerText(), lang === "es" ? /preparación técnica/ : /technical setup/);
       assert.equal(await save.count(), 0);
       assert.equal(await name.inputValue(), "Edited after preview");
       setupMissing = false;
       for (const mode of ["network", "malformed"]) {
         saveDisconnected = mode === "network"; malformedSave = mode === "malformed";
         await review.click(); await save.waitFor(); await save.click();
         await page.getByRole("alert").waitFor();
         assert.match(await page.getByRole("alert").innerText(), lang === "es" ? /No fue posible confirmar/ : /Could not confirm/);
         assert.equal(await save.count(), 0);
         assert.equal(await name.inputValue(), "Edited after preview");
       }
       saveDisconnected = false; malformedSave = false;
       await review.click(); await save.waitFor();
       const beforeSave = saveCount;
       saveGate = new Promise(resolve => { releaseSave = resolve; });
       await save.focus(); await page.keyboard.press("Enter");
       await page.waitForFunction(() => document.querySelector('[role="alertdialog"] button:last-child')?.textContent?.match(/Guardando|Saving/));
       await dialog.getByRole("button").last().evaluate(el => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
       assert.equal(saveCount, beforeSave + 1, "duplicate confirmations never overlap saves");
       assert.equal(await cancel.isDisabled(), true);
       await page.keyboard.press("Escape");
       assert.equal(await dialog.isVisible(), true, "pending save cannot be dismissed as cancellation");
       releaseSave!(); saveGate = undefined;
      await page.waitForFunction(() => document.querySelector('#contact-state-contact-fixture')?.textContent?.includes("sin cambios pendientes") ||
        document.querySelector('#contact-state-contact-fixture')?.textContent?.includes("no pending changes"));
      assert.equal(await review.isDisabled(), true);
       assert.equal(saveCount, beforeSave + 1);
       assert.ok(reviewReads > readsBeforeSave, "confirmed save refreshes dependent review state");
       assert.equal(await page.getByTestId("contact-validated").innerText(), "false", "saving never validates Cliente automatically");
       assert.equal(await page.getByTestId("contact-pending").innerText(), "false");
       assert.match(await page.getByTestId("review-contact-propagation").innerText(), lang === "es" ? /Cambios guardados/ : /Changes saved/);
      await page.reload();
      await review.waitFor();
      assert.equal(await name.inputValue(), "Edited after preview");
      assert.equal(await review.isDisabled(), true, "reload shows saved contact without suggesting an update");
      assert.equal(await page.getByTestId("contact-validated").innerText(), "false");
      await page.getByTestId("approve-contact").click();
      await page.waitForFunction(() => document.querySelector('[data-testid="contact-validated"]')?.textContent === "true");
      await page.reload(); await review.waitFor();
      assert.equal(await page.getByTestId("contact-validated").innerText(), "true", "independent approval survives reload");
      await page.getByTestId("guided-step-delivery").click();
      await page.getByRole("button", { name: lang === "es" ? "Ir al requisito" : "Go to requirement" }).click();
      assert.equal(await page.getByTestId("guided-step-contact").getAttribute("aria-expanded"), "true");
      await page.waitForFunction(() => document.activeElement?.id === "review-name-contact-fixture");
      await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      entryMode = true;
      await page.goto(`http://127.0.0.1:${address.port}/?lang=${lang}&entry`);
      await page.getByRole("button", { name: lang === "es" ? "Pasar a Revisión" : "Move to review", exact: true }).click();
       const entryDialog = page.getByTestId("nueva-claim-dialog");
      const confirm = page.getByTestId("confirm-nueva-claim");
      assert.equal(await confirm.isDisabled(), true);
       const reason = entryDialog.locator("textarea");
      assert.equal(await reason.getAttribute("aria-invalid"), "true");
       await entryDialog.getByRole("button", { name: lang === "es" ? "Ir al requisito" : "Go to requirement", exact: true }).click();
      assert.equal(await reason.evaluate(el => el === document.activeElement), true);
      await reason.fill("Synthetic review entry reason");
      await confirm.click();
       await entryDialog.getByRole("alert").waitFor();
      assert.equal(await reason.inputValue(), "Synthetic review entry reason");
      assert.equal(await reason.getAttribute("aria-invalid"), "false", "service failures never mark a valid reason");
      entryFail = false;
      await confirm.click();
       await entryDialog.waitFor({ state: "hidden" });
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

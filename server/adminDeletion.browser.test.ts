import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import type { DeletionPreview } from "@shared/adminDeletion";
import { companyDeletionIdentity } from "./adminDeletion/companyIdentity";
import { describeRelationship } from "./adminDeletion/relationships";

test("real deletion dialogs identify linked quotes, require confirmation, and fail closed in both languages and phone layouts", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "admin-deletion-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite-cache"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__deletion-fixture", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/adminDeletionBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox"] });
  let authorized = true, failCapability = false, conflict = false, stress = false;
  let companyCase: { name: string | null; blocked?: boolean } | undefined;
  const deletes: any[] = [], errors: string[] = [];
  // Exercise the actual server-owned bilingual descriptions, not copied prose.
  const intakeDependencies = await Promise.all(["quote_client_intakes", "quote_prospects"].map(table =>
    describeRelationship({} as any, "public", table, "quote_id=$1", "synthetic-quotes", "owned", "delete", 1, new Set())));
  const historyDependencies = await Promise.all(["quote_activity_log", "quote_status_history"].map(table =>
    describeRelationship({} as any, "public", table, "quote_id=$1", "synthetic-quotes", "quote_id", "retain", 1, new Set())));
  const context = await browser.newContext();
  await context.route("**/__fixture/provider-session", route => route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "deletion-fixture" } }));
  await context.route("**/api/**", async route => {
    const request = route.request(), pathname = new URL(request.url()).pathname;
    if (pathname === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "admin-fixture", roles: [], activePlatformRole: "super_admin" }, isImpersonated: false } });
    if (pathname === "/api/admin/deletion-capabilities")
      return route.fulfill({ status: failCapability ? 503 : 200, json: {
        canDelete: authorized, reason: authorized ? "ready" : "superadmin_required",
      } });
    const kind = pathname.split("/")[4] as DeletionPreview["kind"];
    const id = `synthetic-${kind}`;
    if (request.method() === "DELETE") {
      deletes.push(request.postDataJSON());
      return route.fulfill({ status: conflict ? 409 : 200, json: conflict ? { code: "REFRESH_PREVIEW" } : { deleted: true, kind, id } });
    }
    const preview: DeletionPreview = {
      kind, id, label: kind === "quotes" ? "TEST-QUOTE-001" : "Synthetic account", canDelete: kind === "quotes",
      blockers: kind === "quotes" ? [] : [{ code: "LINKED_QUOTES", count: 1 }],
      linkedQuotes: kind === "quotes" ? [] : [{ id: "linked", reference: "TEST-LINKED-002", href: "/admin/dashboard/quotes/linked" }],
      linkedCompanies: [], affected: [{ table: kind, count: 1, action: "delete" }],
      retainedAudit: true, removesSignInAccount: kind === "users", recovery: false,
      confirmationText: "DELETE TEST-QUOTE-001", previewToken: "synthetic-preview-token",
      dependencies: kind === "quotes" ? [...intakeDependencies, ...historyDependencies] : undefined,
    };
    if (kind === "companies" && companyCase) {
      Object.assign(preview, companyDeletionIdentity(id, companyCase.name), {
        canDelete: !companyCase.blocked, blockers: companyCase.blocked ? [{ code: "LINKED_QUOTES", count: 1 }] : [],
        linkedQuotes: companyCase.blocked ? preview.linkedQuotes : [],
      });
    }
    if (stress) {
      const long = "unbroken".repeat(70);
      preview.label = long;
      preview.id = `synthetic-${kind}`;
      preview.account = { fullName: `Same Name ${long}`, email: `${long}@example.test` };
      preview.businessClassification = "both";
      preview.confirmationText = `DELETE ${long}`;
      preview.dependencies = Array.from({ length: 12 }, (_, group) => ({
        key: `dependency-${group}`, disposition: group % 2 ? "retain" : "block",
        label: { en: `Long dependency ${long}`, es: `Dependencia ${long}` },
        reason: { en: long, es: long }, count: 12,
        records: Array.from({ length: 12 }, (_, i) => ({ id: `${long}-${i}`,
          label: `Same Name · ${i === 1 ? "Account email unavailable" : `same-name-${i}@example.test`} · ${long}`,
          href: `/admin/dashboard/users/account-${i}` })),
      }));
    }
    return route.fulfill({ json: preview });
  });
  const page = await context.newPage();
  const confirmButton = page.getByRole("dialog").getByRole("button", { name: /^(Eliminar definitivamente|Delete permanently)$/ });
  page.on("pageerror", error => errors.push(error.message));
  const base = `http://127.0.0.1:${address.port}/__deletion-fixture`;
  try {
    for (const lang of ["en", "es"]) {
      await page.setViewportSize({ width: lang === "es" ? 390 : 1280, height: 844 });
      await page.goto(`${base}?lang=${lang}`);
      await page.locator('[data-delete-kind="users"] button').click();
      let dialog = page.getByRole("dialog");
      await dialog.getByRole("link", { name: "TEST-LINKED-002" }).waitFor();
      assert.equal(await dialog.getByRole("link", { name: "TEST-LINKED-002" }).getAttribute("href"), "/admin/dashboard/quotes/linked?cleanupReturn=%2Fadmin%2Fdashboard%2Fusers%2Fsynthetic-users");
      assert.equal(await confirmButton.isDisabled(), true);
      assert.equal(deletes.length, lang === "en" ? 0 : 1);
      await page.keyboard.press("Escape");
      await page.locator('[data-delete-kind="quotes"] button').click();
      dialog = page.getByRole("dialog");
      await dialog.getByText("TEST-QUOTE-001", { exact: true }).waitFor();
      for (const dependency of intakeDependencies) {
        await dialog.getByText(`${dependency.label[lang as "es" | "en"]} · 1`, { exact: true }).waitFor();
      }
      const retained = dialog.getByRole("heading", { name: lang === "es" ? "Se conservará" : "Will remain" }).locator("..");
      for (const dependency of historyDependencies) {
        await retained.getByText(`${dependency.label[lang as "es" | "en"]} · 1`, { exact: true }).waitFor();
      }
      assert.equal(await dialog.getByText(/Retained unchanged|Se conserva íntegro/).count(), 2);
      assert.equal(await dialog.getByText(/Order:|Orden:/).count(), 0);
      assert.equal(await dialog.getByText(/Only this quote's intake|Solo se eliminan los registros/).count(), 2);
      assert.equal(await dialog.getByText(/Quote intake record.*1|Registro de captura de cotización.*1/).count(), 1);
      if (lang === "es") await page.screenshot({ path: path.join(tmpdir(), "quote-intake-deletion-es.png"), fullPage: true, animations: "disabled" });
      assert.equal(await confirmButton.isDisabled(), true);
      await dialog.locator("input[id^='delete-confirm-']").fill("DELETE wrong quote");
      await dialog.locator("textarea").fill("Synthetic cleanup");
      assert.equal(await confirmButton.isDisabled(), true);
      await dialog.locator("input[id^='delete-confirm-']").fill("DELETE TEST-QUOTE-001");
      await confirmButton.click();
      await page.getByTestId("deleted-kind").getByText("quotes", { exact: true }).waitFor();
      assert.equal(deletes.at(-1).confirmation, "DELETE TEST-QUOTE-001");
    }
    stress = true;
    for (const width of [320, 390, 1280, 640]) {
      for (const lang of ["es", "en"]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`${base}?lang=${lang}`);
        if (width === 640 || width === 320) await page.addStyleTag({ content: "html{font-size:32px!important}" });
        for (const kind of ["users", "companies"]) {
          await page.locator(`[data-delete-kind="${kind}"] button`).click();
          const populated = page.getByRole("dialog");
          await populated.getByText(/Long dependency|Dependencia/).first().waitFor();
          const moreRecords = populated.getByRole("button", { name: /^(Show more records|Ver más registros)$/ });
          while (await moreRecords.count()) await moreRecords.first().click();
          assert.ok(await populated.getByRole("link", { name: /same-name-11@example.test/ }).count());
          const overflowing = await populated.evaluate(dialog => [dialog, ...dialog.querySelectorAll("div,section,ul,li,p,button,a,h2,h3")]
            .filter(node => node.scrollWidth > node.clientWidth + 2 && node.clientWidth > 0)
            .map(node => `${node.tagName}:${node.className}:${node.scrollWidth}/${node.clientWidth}`));
          assert.deepEqual(overflowing, [], `no horizontal scrolling: ${width}px ${lang} ${kind}`);
          await populated.locator("textarea").scrollIntoViewIfNeeded();
          assert.equal(await populated.locator("textarea").isVisible(), true);
          await populated.getByRole("button", { name: /^(Cancel|Cancelar)$/ }).click();
        }
      }
    }
    stress = false;
    conflict = true;
    await page.goto(`${base}?lang=es`);
    await page.reload();
    await page.locator('[data-delete-kind="quotes"] button').click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("input[id^='delete-confirm-']").fill("DELETE TEST-QUOTE-001");
    await dialog.locator("textarea").fill("Synthetic cleanup");
    await confirmButton.click();
    await page.getByText("No se pudo eliminar. Actualiza la vista previa antes de intentarlo de nuevo.", { exact: true }).waitFor();
    assert.equal(deletes.length, 3, "DELETE is never automatically retried");
    assert.equal(await dialog.isVisible(), true);
    conflict = false;
    for (const lang of ["en", "es"]) {
      for (const name of [null, "", "     ", "Named Company", "  Padded Company  "]) {
        companyCase = { name };
        await page.goto(`${base}?lang=${lang}`);
        await page.locator('[data-delete-kind="companies"] button').click();
        const companyDialog = page.getByRole("dialog");
        const expected = companyDeletionIdentity("synthetic-companies", name);
        await companyDialog.getByText(expected.label, { exact: true }).waitFor();
        await companyDialog.getByText(/(Record ID|Identificador): synthetic-companies/).waitFor();
        await companyDialog.locator("textarea").fill("Synthetic company cleanup");
        for (const wrong of ["DELETE", "DELETE COMPANY", "DELETE COMPANY another-company"]) {
          await companyDialog.locator("input").fill(wrong);
          assert.equal(await confirmButton.isDisabled(), true);
        }
        await companyDialog.locator("input").fill(expected.confirmationText);
        assert.equal(await confirmButton.isEnabled(), true);
        await confirmButton.click();
        await companyDialog.waitFor({ state: "hidden" });
        assert.equal(deletes.at(-1).confirmation, expected.confirmationText);
      }
    }
    companyCase = { name: "     ", blocked: true };
    await page.reload();
    await page.locator('[data-delete-kind="companies"] button').click();
    await page.getByRole("dialog").getByText(companyDeletionIdentity("synthetic-companies", null).label, { exact: true }).waitFor();
    assert.equal(await confirmButton.isDisabled(), true);
    {
      // Blocked previews still accept drafting; only submission is withheld.
      const blockedDialog = page.getByRole("dialog");
      const notice = blockedDialog.getByTestId("deletion-blocked-reason");
      await notice.locator('[data-blocker-kind="record-restrictions"]').waitFor();
      assert.equal(await notice.locator('[data-blocker-kind="schema-prerequisite"]').count(), 0);
      const blockedPhrase = companyDeletionIdentity("synthetic-companies", null).confirmationText;
      for (const [field, text] of [["input", blockedPhrase], ["textarea", "Synthetic blocked cleanup"]] as const) {
        const control = blockedDialog.locator(field);
        assert.equal(await control.isEnabled(), true);
        assert.notEqual(await control.evaluate(el => getComputedStyle(el).cursor), "not-allowed");
        await control.click();
        assert.equal(await control.evaluate(el => el === document.activeElement), true);
        await page.keyboard.type(text);
        assert.equal(await control.inputValue(), text);
        assert.equal(await control.getAttribute("aria-describedby"), await notice.getAttribute("id"));
      }
      const deletesBefore = deletes.length;
      assert.equal(await confirmButton.isDisabled(), true);
      await confirmButton.evaluate((button: HTMLButtonElement) => button.click());
      await page.waitForTimeout(200);
      assert.equal(deletes.length, deletesBefore, "a blocked preview never submits DELETE");
    }
    companyCase = undefined;
    authorized = false;
    const ordinaryResponse = page.waitForResponse(response => response.url().includes("/api/admin/deletion-capabilities"));
    await page.reload();
    await ordinaryResponse;
    assert.equal(await page.getByRole("button", { name: /Permanently delete|Eliminar .* permanentemente/ }).count(), 0);
    authorized = true;
    failCapability = true;
    const deniedResponse = page.waitForResponse(response => response.url().includes("/api/admin/deletion-capabilities"));
    await page.reload();
    await deniedResponse;
    assert.equal(await page.getByRole("button", { name: /Permanently delete|Eliminar .* permanentemente/ }).count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

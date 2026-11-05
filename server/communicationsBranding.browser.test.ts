import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import { communicationPreviews } from "./services/communicationPreviews";
import { composeCatalogEmail, syntheticTemplateValues } from "./services/catalogEmail";
import { pool } from "./db";
import { applyUStorageGoEmailBrand } from "./emailService";
import { EMAIL_DELIVERY_PATHS } from "@shared/emailDeliveryInventory";
import { defaultEditorial, editorialKeys } from "./services/communicationEditorial";
import { catalogWrite, validateCatalogContent } from "./services/catalogTemplateValidation";

test("Plantillas shows real system renderers, Spanish defaults under English UI, safe previews and inspectable source revisions", { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "communications-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/admin/dashboard/communications", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/communicationsBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const template = { id: "synthetic-template", templateKey: "quote_confirmation", category: "transactional", channel: "email",
    sendMode: "manual", triggerId: null, senderId: null, nameEs: "Acuse heredado", nameEn: "Legacy acknowledgement",
    subjectEs: "Solicitud de {{userName}}", subjectEn: "Request from {{userName}}", bodyHtmlEs: applyUStorageGoEmailBrand("<p>Hola {{userName}}</p>"),
    bodyHtmlEn: applyUStorageGoEmailBrand("<p>Hello {{userName}}</p>"), bodyTextEs: null, bodyTextEn: null, isActive: false };
  const originalBrandedHtml = template.bodyHtmlEs;
  const requests: string[] = [], mutations: string[] = [], errors: string[] = [];
  const editorial: any = Object.fromEntries(editorialKeys.map(key => [key, { ...defaultEditorial }]));
  const templates: any[] = [template];
  await context.route("**/*", async route => {
    const url = new URL(route.request().url()), p = url.pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic" } });
    if (!p.startsWith("/api/")) return route.continue();
    if (p === "/api/admin/communication-workspace") return route.fulfill({ json: {
      paths: EMAIL_DELIVERY_PATHS, templates, editorial,
      triggers: [{ id: "legacy", eventKey: "made.up", isEnabled: true, executable: false }],
      availability: { ready: false, reason: "migration_safeguards" },
    } });
    if (p === "/api/admin/communication-previews") {
      const input = route.request().method() === "POST" ? route.request().postDataJSON() : Object.fromEntries(url.searchParams);
      requests.push(JSON.stringify(input));
      return route.fulfill({ json: communicationPreviews(input.language === "en" ? "en" : "es", input.content === "minimal" ? "minimal" : "full", { ...editorial, ...input.editorial }) });
    }
    if (p === "/api/admin/email-templates/preview-content") {
      const input = route.request().postDataJSON();
      try {
        validateCatalogContent(input.content);
        return route.fulfill({ json: composeCatalogEmail(input.content, syntheticTemplateValues, input.language, true) });
      } catch (error: any) {
        return route.fulfill({ status: 400, json: { message: error.message } });
      }
    }
    if (p.startsWith("/api/admin/communication-editorial/")) {
      editorial[decodeURIComponent(p.split("/").pop()!)] = route.request().postDataJSON();
      mutations.push(p);
      return route.fulfill({ json: editorial[decodeURIComponent(p.split("/").pop()!)] });
    }
    if (p === `/api/admin/email-templates/${template.id}` && route.request().method() === "PUT") {
      Object.assign(template, catalogWrite(route.request().postDataJSON(), template));
      mutations.push(p);
      return route.fulfill({ json: template });
    }
    if (p === "/api/admin/email-templates" && route.request().method() === "POST") {
      const created = { ...route.request().postDataJSON(), id: "created", isActive: false };
      templates.push(created);
      mutations.push(p);
      return route.fulfill({ status: 201, json: created });
    }
    if (p.endsWith("/preview")) {
      return route.fulfill({ json: { ...composeCatalogEmail(template, syntheticTemplateValues, route.request().postDataJSON().language, true), synthetic: true } });
    }
    if (p.endsWith("/brand-review")) return route.fulfill({ json: { before: template,
      proposed: { ...template, bodyHtmlEs: applyUStorageGoEmailBrand(template.bodyHtmlEs), bodyHtmlEn: applyUStorageGoEmailBrand(template.bodyHtmlEn) },
      applied: false } });
    if (route.request().method() !== "GET") mutations.push(p);
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "synthetic-staff", fullName: "Staff fixture", userType: "admin",
      email: "staff@example.test", roles: [{ role: "admin" }], activePlatformRole: "super_admin", platformRoles: ["super_admin"], effectivePermissions: ["*"] } } });
    if (p === "/api/admin/email-templates") return route.fulfill({ json: [template] });
    if (p === "/api/features") return route.fulfill({ json: { migrationBlocked: true, features: {
      payments: { available: false }, email: { available: false }, whatsapp: { available: false }, crm: { available: false }, audio: { available: false },
    } } });
    if (p === "/api/admin/service-readiness") return route.fulfill({ json: { migrationBlocked: true, services: {} } });
    if (p === "/api/admin/pre-quote-communications") return route.fulfill({ status: 503, json: { message: "Synthetic unavailable" } });
    if (p === "/api/admin/email-config") return route.fulfill({ json: { isConfigured: false, provider: "gmail", functionalEmailsEnabled: false } });
    if (p.endsWith("/gmail-status")) return route.fulfill({ json: { isConnected: false, sendAsAddresses: [] } });
    if (p.endsWith("/whatsapp-config")) return route.fulfill({ json: { isConfigured: false } });
    if (p.endsWith("/email-stats")) return route.fulfill({ json: { total: 0, sent: 0, pending: 0, failed: 0, delivered: 0, read: 0 } });
    return route.fulfill({ json: [] });
  });
  try {
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.stack || error.message));
    await page.goto(`http://127.0.0.1:${address.port}/admin/dashboard/communications`);
    try {
      await page.getByRole("tab", { name: "Templates", exact: true }).click({ timeout: 15000 });
    } catch (error) {
      throw new Error(`Templates did not render: ${errors.join("; ")}. Body: ${(await page.locator("body").innerText()).slice(0, 2000)}`);
    }
    assert.equal(await page.getByRole("tab").count(), 2);
    assert.equal(await page.getByRole("tab", { name: "Campaigns" }).count(), 0);
    const intro = page.getByLabel(/Introduction · Spanish/).first();
    await intro.fill("Introducción aún sin guardar");
    await page.getByText("Introducción aún sin guardar", { exact: true }).first().waitFor();
    const renderButton = page.getByRole("button", { name: "Render current proposal", exact: true });
    await renderButton.click();
    await page.locator('iframe[sandbox=""]').first().waitFor();
    assert.ok(requests.some(query => query.includes('"language":"es"') && query.includes('"content":"full"')));
    const frame = page.frameLocator('iframe[sandbox=""]').first();
    await frame.getByAltText("U-Storage Go").waitFor();
    assert.match(await frame.locator("body").innerText(), /no es una cotización final/);
    assert.match(await frame.locator("body").innerText(), /Introducción aún sin guardar/);
    assert.equal(mutations.length, 0);
    await page.getByRole("combobox", { name: "Preview detail", exact: true }).click();
    await page.getByRole("option", { name: "Minimal", exact: true }).click();
    assert.equal(await page.locator('iframe[sandbox=""]').count(), 0, "Changing examples retires stale previews");
    await renderButton.click();
    await page.locator('iframe[sandbox=""]').first().waitFor();
    assert.doesNotMatch(await frame.locator("body").innerText(), /Silla de ejemplo/);
    await page.getByRole("combobox", { name: "Preview language", exact: true }).click();
    await page.getByRole("option", { name: "English · preview", exact: true }).click();
    await renderButton.click();
    await page.locator('iframe[sandbox=""]').first().waitFor();
    assert.match(await frame.locator("body").innerText(), /not a final quote/);
    await page.getByRole("button", { name: "Save editorial copy", exact: true }).first().click();
    await page.reload();
    await page.getByRole("tab", { name: "Templates", exact: true }).waitFor();
    assert.equal(await intro.inputValue(), "Introducción aún sin guardar");
    // Measure actual email viewport widths independently of the dashboard's
    // reserved sidebar and controls. No production markup is changed for tests.
    const emailPage = await context.newPage();
    for (const width of [1280, 390, 320]) {
      await emailPage.setViewportSize({ width, height: 900 });
      for (const detail of ["full", "minimal"] as const) {
        for (const language of ["es", "en"] as const) {
          for (const preview of communicationPreviews(language, detail).previews) {
            await emailPage.setContent(preview.html);
            assert.ok(await emailPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
              `Email ${preview.key} ${detail} ${language} overflow at ${width}px`);
          }
        }
      }
    }
    await emailPage.close();
    await page.getByRole("tab", { name: "Triggers", exact: true }).click();
    await page.getByText(/non-executable|Not executable/i).first().waitFor();
    assert.equal(await page.getByRole("button", { name: /create trigger|enable trigger/i }).count(), 0);
    await page.getByRole("tab", { name: "Templates", exact: true }).click();
    await page.getByRole("button", { name: "Edit content", exact: true }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Asunto: Solicitud de Cliente de ejemplo", { exact: true }).waitFor();
    assert.equal(await dialog.locator('iframe[sandbox=""]').count(), 1);
    await page.getByRole("button", { name: /Review brand update|Revisar actualización de marca/i }).click();
    await page.getByText("Sin cambios de contenido.", { exact: true }).first().waitFor();
    assert.equal(mutations.length, 1, "Only the explicit editorial save may persist");
    await page.getByLabel("Spanish subject", { exact: true }).fill("Cambio seguro {{userName}}");
    await dialog.getByText("Asunto: Cambio seguro Cliente de ejemplo", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Save content only", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.reload();
    await page.getByText("Cambio seguro {{userName}}", { exact: true }).waitFor();
    assert.equal(template.bodyHtmlEs, originalBrandedHtml, "A harmless branded-template edit preserves the exact logo/source");
    assert.equal(mutations.length, 2);
    await page.getByRole("button", { name: "New manual template", exact: true }).click();
    await page.getByLabel("Stable key", { exact: true }).fill("custom.browser");
    await page.getByLabel("Spanish name", { exact: true }).fill("Creada en navegador");
    await page.getByLabel("Spanish subject", { exact: true }).fill("Hola {{userName}}");
    await page.getByLabel("Spanish HTML", { exact: true }).fill("<p>Hola {{userName}}</p>");
    await page.getByRole("button", { name: "Save as manual", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.reload();
    await page.getByText("Creada en navegador", { exact: true }).waitFor({ state: "attached" });
    assert.equal(mutations.length, 3);
    assert.equal(templates[1].isActive, false);
    assert.equal(mutations.some(path => /send|campaign|trigger/.test(path)), false);
    assert.deepEqual(errors, []);
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true }); await pool.end();
  }
});

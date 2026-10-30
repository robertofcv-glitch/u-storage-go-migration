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
    subjectEs: "Solicitud de {{userName}}", subjectEn: "Request from {{userName}}", bodyHtmlEs: "<p>Hola {{userName}}</p>",
    bodyHtmlEn: "<p>Hello {{userName}}</p>", bodyTextEs: null, bodyTextEn: null, isActive: false };
  const requests: string[] = [], mutations: string[] = [], errors: string[] = [];
  await context.route("**/*", async route => {
    const url = new URL(route.request().url()), p = url.pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic" } });
    if (!p.startsWith("/api/")) return route.continue();
    if (p === "/api/admin/communication-previews") {
      requests.push(url.search);
      return route.fulfill({ json: communicationPreviews(url.searchParams.get("language") === "en" ? "en" : "es", url.searchParams.get("content") === "minimal" ? "minimal" : "full") });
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
    await page.getByText("Mensajes gestionados por el sistema", { exact: true }).waitFor();
    assert.equal(await page.getByText("Pre-cotización recibida", { exact: true }).count(), 1);
    assert.equal(await page.getByText("Confirmación de servicio pagado", { exact: true }).count(), 1);
    assert.ok(requests.some(query => query.includes("language=es") && query.includes("content=full")));
    await page.getByText("Not a paid confirmation.", { exact: true }).waitFor();
    assert.equal(await page.locator('iframe[sandbox=""]').count(), 3);
    const frame = page.frameLocator('iframe[sandbox=""]').first();
    await frame.getByAltText("U-Storage Go").waitFor();
    assert.match(await frame.locator("body").innerText(), /no es una cotización final/);
    await page.getByRole("button", { name: "Móvil", exact: true }).click();
    assert.ok(await page.locator('iframe[sandbox=""]').first().evaluate(el => el.getBoundingClientRect().width <= 390));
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
    await page.getByRole("combobox", { name: "Preview detail" }).click();
    await page.getByRole("option", { name: "Mínimo" }).click();
    await page.waitForFunction(() => [...document.querySelectorAll("iframe")].every(f => !f.srcdoc.includes("Silla de ejemplo")));
    await page.getByRole("combobox", { name: "Preview language" }).click();
    await page.getByRole("option", { name: "English", exact: true }).click();
    await page.getByText("English is a future synthetic preview only.", { exact: true }).waitFor();
    assert.ok(requests.some(query => query.includes("language=en")));
    await page.getByTestId("button-preview-template-quote_confirmation").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Solicitud de Cliente de ejemplo", { exact: true }).waitFor();
    assert.equal(await dialog.locator('iframe[sandbox=""]').count(), 1);
    await page.keyboard.press("Escape");
    await page.getByTestId("button-edit-template-quote_confirmation").click();
    await page.getByRole("button", { name: "Revisar actualización de marca", exact: true }).click();
    await page.getByText("bodyHtmlEs · contenido modificado", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(mutations.length, 0, "Inspecting previews must not send, save, or activate anything");
    assert.deepEqual(errors, []);
  } finally {
    await context.close(); await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true }); await pool.end();
  }
});

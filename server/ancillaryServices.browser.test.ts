import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { chromium } from "playwright";
import { fallbackAncillaryServices } from "@shared/ancillaryServices";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

test("bilingual desktop/mobile catalog configuration, restoration, unavailable scope, pricing and errors", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "ancillary-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ configFile: false, root: path.resolve("client"), plugins: [react(), tailwindcss()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared"), "@assets": path.resolve("attached_assets") } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__ancillary", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/ancillaryBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const lang of ["en", "es"]) {
      const page = await browser.newPage({ viewport: lang === "en" ? { width: 1280, height: 900 } : { width: 390, height: 844 } });
      page.setDefaultTimeout(12000);
      const errors: string[] = [];
      page.on("pageerror", e => errors.push(e.message));
      const items = fallbackAncillaryServices();
      items[0].legacyAliases = ["old-insurance"];
      items[1] = { ...items[1], pricingMode: "fixed", fixedAmount: "125.10" };
      let catalogError = false, adminCatalogError = false, ready = true, writes: any[] = [];
      let savedQuote: any = { id: "fixture", updatedAt: "2026-01-01", quoteReviewVersion: 0,
        commercialStage: "under_review", workflowMode: "dispatch", fromAddress: "Fixture origin",
        toAddress: "Fixture destination", needsInsurance: true, quoteServices: [],
        quoteAddOns: [{ addOn: { id: "old-insurance", nameEn: "Insurance", nameEs: "Seguro" } }],
        finalReview: { ancillarySelections: [items[0]] }, inventoryItems: [], offers: [] };
      await page.route("**/api/**", async route => {
        const p = new URL(route.request().url()).pathname;
        if (p === "/api/addons") return route.fulfill(catalogError
          ? { status: 503, json: { message: "SELECT private_schema.ancillary_service_config failed" } }
          : { json: { addOns: items, ready } });
        if (p === "/api/admin/addons/readiness") return route.fulfill({ json: {
          ready: false, missingRequirements: ["ancillary_service_config.configuration"], aliasConflicts: [], potentialDuplicateLegacyIds: [],
        } });
        if (p === "/api/admin/addons" && route.request().method() === "GET")
          return route.fulfill(adminCatalogError ? { status: 503, json: { message: "Configuration invalid" } } : { json: { addOns: items, ready, readiness: { missingRequirements: ready ? [] : ["ancillary_service_config.configuration"], aliasConflicts: [], potentialDuplicateLegacyIds: [] } } });
        if (p.startsWith("/api/admin/addons")) {
          const body = route.request().postDataJSON(); writes.push(body);
          return route.fulfill({ json: { addOn: { ...body, id: "new-id", version: 1 } } });
        }
        if (p.endsWith("/final-review")) return route.fulfill({ json: {
          quoteReviewVersion: 0, details: {}, contactOutcome: "", checklist: {}, missing: [], calculated: true, offers: [],
          ancillary: { selected: items.slice(0, 2) },
        } });
        if (p === "/api/admin/quotes/fixture") return route.fulfill({ json: savedQuote });
        if (p.endsWith("/addon-catalog")) return route.fulfill({ json: { addOns: items, ready, canManageCatalog: lang === "en" } });
        if (p.endsWith("/review-workspace")) {
          if (route.request().method() === "PATCH") {
            const body = route.request().postDataJSON();
            writes.push(body);
            savedQuote = { ...savedQuote, ...body.intake, updatedAt: "2026-01-02",
              quoteReviewVersion: 1, quoteAddOns: [], finalReview: {
                ancillarySelections: items.filter(item => body.addOnIds.includes(item.id)),
              } };
          }
          return route.fulfill({ json: { editable: true, quote: savedQuote } });
        }
        if (p.endsWith("/commercial")) return route.fulfill({ json: { stage: "under_review" } });
        if (p === "/api/services") return route.fulfill({ json: { services: [] } });
        if (p.startsWith("/api/admin/services")) return route.fulfill({ json: { services: [] } });
        if (p.endsWith("/attachments")) return route.fulfill({ json: { attachments: [] } });
        return route.fulfill({ json: {} });
      });
      const visit = (query = "") => page.goto(`http://127.0.0.1:${address.port}/__ancillary?lang=${lang}&${query}`);
      await visit();
      const boxLabel = lang === "en" ? "Boxes" : "Cajas";
      await page.getByRole("checkbox", { name: new RegExp(boxLabel) }).check();
      assert.match(await page.getByTestId("selection").innerText(), /ancillary-boxes/);
      await visit();
      assert.equal(await page.getByRole("checkbox", { name: new RegExp(boxLabel) }).isChecked(), true);
      await page.getByRole("checkbox", { name: new RegExp(boxLabel) }).uncheck();
      await visit();
      assert.equal(await page.getByRole("checkbox", { name: new RegExp(boxLabel) }).isChecked(), false);
      assert.ok(await page.getByText(/125[.,]10/).count());
      assert.ok(await page.getByText(lang === "en" ? /Price confirmed during review/ : /Precio confirmado durante/).count());
      await visit("missing=1");
      await page.getByRole("button", { name: lang === "en" ? "Frozen old scope · Remove" : "Alcance anterior · Quitar" }).click();
      assert.equal(await page.getByTestId("selection").innerText(), "");
      catalogError = true;
      await visit();
      await page.getByRole("button", { name: lang === "en" ? "Retry" : "Reintentar", exact: true }).waitFor();
      assert.doesNotMatch(await page.locator("body").innerText(), /SELECT|private_schema|ancillary_service_config/);
      catalogError = false;
      await page.getByRole("button", { name: lang === "en" ? "Retry" : "Reintentar", exact: true }).click();
      await page.getByRole("checkbox", { name: new RegExp(boxLabel) }).waitFor();
      await visit("mode=settings");
      await page.locator("#addon-identity").fill("fragile-care");
      await page.locator("#addon-name-en").fill("Fragile care");
      await page.locator("#addon-name-es").fill("Cuidado frágil");
      await page.locator("#addon-description-en").fill("Reviewed handling");
      await page.locator("#addon-description-es").fill("Manejo revisado");
      await page.getByRole("checkbox", { name: lang === "en" ? "Customer visible" : "Visible al cliente", exact: true }).uncheck();
      await page.getByRole("button", { name: lang === "en" ? "Create service" : "Crear servicio", exact: true }).click();
      await page.getByRole("status").filter({ hasText: lang === "en" ? "Configuration saved" : "Configuración guardada" }).waitFor();
      assert.equal(writes.at(-1).customerVisible, false);
      assert.equal(writes.at(-1).fixedAmount, null);
      await page.getByRole("button").filter({ hasText: new RegExp(boxLabel) }).first().click();
      assert.equal(await page.locator("#addon-identity").isDisabled(), true);
      await page.locator("#addon-sort-order").fill("12");
      await page.getByRole("button", { name: lang === "en" ? "Save full configuration" : "Guardar configuración completa", exact: true }).click();
      await page.getByRole("status").filter({ hasText: lang === "en" ? "Configuration saved" : "Configuración guardada" }).waitFor();
      assert.equal(writes.at(-1).expectedVersion, 0);
      assert.equal(writes.at(-1).sortOrder, 12);
      await visit("mode=review");
      await page.locator("#addon-base-subtotal").fill("1000.01");
      const apply = page.getByRole("button", { name: lang === "en" ? "Apply to subtotal" : "Aplicar al subtotal", exact: true });
      assert.equal(await apply.isDisabled(), true, "request-only price is not silently zero");
      await page.locator("#addon-amount-ancillary-insurance").fill("0.20");
      assert.equal(await apply.isEnabled(), true);
      await apply.click();
      assert.ok(await page.locator("input").evaluateAll(inputs => inputs.some(input => input.value === "1125.31")));
      adminCatalogError = true;
      await visit("mode=settings");
      await page.getByText(lang === "en" ? /This is not compatibility mode/ : /Esto no es modo de compatibilidad/).waitFor();
      assert.equal(await page.getByRole("button", { name: lang === "en" ? "Create service" : "Crear servicio", exact: true }).isDisabled(), true);
      await page.getByRole("button", { name: lang === "en" ? "Check setup (read-only)" : "Comprobar configuración (solo lectura)", exact: true }).click();
      await page.getByText("ancillary_service_config.configuration", { exact: true }).waitFor();
      adminCatalogError = false;
      await page.getByRole("button", { name: lang === "en" ? "Retry" : "Reintentar", exact: true }).click();
      await page.getByText(lang === "en" ? "Catalog ready to configure" : "Catálogo listo para configurar", { exact: true }).waitFor();
      ready = false;
      await visit("mode=settings");
      await page.getByText(lang === "en" ? /Add-on configuration is not ready/ : /La configuración de adicionales no está lista/).waitFor();
      assert.equal(await page.getByRole("button", { name: lang === "en" ? "Create service" : "Crear servicio", exact: true }).isDisabled(), true);
      await page.getByRole("button", { name: lang === "en" ? "Check again (read-only)" : "Verificar de nuevo (solo lectura)" }).click();
      await page.getByText("ancillary_service_config.configuration", { exact: true }).waitFor();
      await visit();
      assert.equal(await page.getByText(/compatibility|compatibilidad|backend|ancillary_service_config/).count(), 0, "customers never see setup details");
      const insurance = lang === "en" ? "Insurance" : "Seguro";
      await page.getByRole("checkbox", { name: new RegExp(insurance) }).check();
      await visit();
      assert.equal(await page.getByRole("checkbox", { name: new RegExp(insurance) }).isChecked(), true);
      await page.getByRole("checkbox", { name: new RegExp(insurance) }).uncheck();
      await visit();
      assert.equal(await page.getByRole("checkbox", { name: new RegExp(insurance) }).isChecked(), false);
      await visit("mode=summary");
      const summary = page.getByTestId("ancillary-selection-summary");
      await summary.getByText(insurance, { exact: true }).waitFor();
      assert.equal(await summary.getByText(insurance, { exact: true }).count(), 1);
      assert.equal(await summary.getByText(/Storage|Almacenaje/).count(), 0);
      assert.ok(await summary.getByText(lang === "en" ? /not free/ : /no gratuito/).count());
      // Actual review component: one control per extra, aliases deduplicated,
      // a background catalog check must not resurrect a removed legacy flag.
      await visit("mode=workspace");
      await page.getByRole("button", { name: lang === "en" ? "Open intake details" : "Abrir datos de intake", exact: true }).click();
      const dialog = page.getByRole("dialog");
      const insuranceChoice = dialog.getByRole("checkbox", { name: new RegExp(insurance) });
      assert.equal(await insuranceChoice.count(), 1);
      await insuranceChoice.uncheck();
      await page.evaluate(() => window.dispatchEvent(new Event("ancillary-refetch")));
      assert.equal(await insuranceChoice.isChecked(), false);
      assert.equal(await dialog.locator('a[href="/admin/dashboard/ancillary-services"]').count(), lang === "en" ? 1 : 0);
      await dialog.getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.deepEqual(writes.at(-1).addOnIds, []);
      assert.equal(writes.at(-1).intake.needsInsurance, false);
      await visit("mode=workspace");
      await page.getByRole("button", { name: lang === "en" ? "Open intake details" : "Abrir datos de intake", exact: true }).click();
      assert.equal(await page.getByRole("dialog").getByRole("checkbox", { name: new RegExp(insurance) }).isChecked(), false);
      await page.getByRole("dialog").getByRole("checkbox", { name: new RegExp(boxLabel) }).check();
      await page.getByRole("dialog").getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      assert.deepEqual(writes.at(-1).addOnIds, ["ancillary-boxes"]);
      ready = true;
      await visit("mode=workspace");
      await page.getByRole("button", { name: lang === "en" ? "Open intake details" : "Abrir datos de intake", exact: true }).click();
      await page.getByRole("dialog").getByRole("checkbox", { name: new RegExp(boxLabel) }).uncheck();
      await page.evaluate(() => window.dispatchEvent(new Event("ancillary-refetch")));
      await page.getByRole("dialog").getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      assert.deepEqual(writes.at(-1).addOnIds, []);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

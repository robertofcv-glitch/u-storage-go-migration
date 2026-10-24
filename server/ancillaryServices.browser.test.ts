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
import { translateAncillaryContent } from "./services/ancillaryTranslation";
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
      const catalogService = { ...items[0], id: "fixture-catalog", identity: "fixture-catalog", legacyFlag: null, legacyAliases: undefined,
        name: "Packing materials", nameEs: "Materiales de empaque", pricingMode: "catalog" as const, fixedAmount: null,
        items: [
          { id: "soft-wrap", name: "Soft wrap", nameEs: "Envoltura suave", unitPrice: "15.25", active: true },
          { id: "large-carton", name: "Large carton", nameEs: "Caja grande", unitPrice: "20.50", active: true },
        ], itemQuantities: { "soft-wrap": 2, "large-carton": 3 } };
      const percentageService = { ...items[0], id: "fixture-percentage", identity: "fixture-percentage", legacyFlag: null, legacyAliases: undefined,
        name: "Handling rate", nameEs: "Tarifa de manejo", pricingMode: "percentage" as const, fixedAmount: null, percentageRate: "10" };
      items.push(catalogService, percentageService);
      let reviewSelection: any[] = items.slice(0, 2);
      let catalogError = false, adminCatalogError = false, translationError = false, ready = true, writes: any[] = [];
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
        if (p === "/api/admin/addons/translate") {
          if (translationError) return route.fulfill({ status: 502, json: { message: "No se pudo traducir. No se guardaron cambios." } });
          const body = route.request().postDataJSON();
          const translations: Record<string, string> = {
            "Cuidado frágil": "Fragile care", "Manejo revisado": "Reviewed handling", "Envoltura suave": "Soft wrap",
          };
          const english = await translateAncillaryContent(body.source, items.find(item => item.id === body.serviceId), async texts =>
            Object.fromEntries(Object.entries(texts).map(([key, text]) => {
              assert.ok(translations[text], `Unexpected translation fixture: ${text}`);
              return [key, translations[text]];
            })));
          return route.fulfill({ json: english });
        }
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
           ancillary: { selected: reviewSelection },
        } });
        if (p === "/api/admin/quotes/fixture") return route.fulfill({ json: savedQuote });
        if (p.endsWith("/addon-catalog")) return route.fulfill({ json: { addOns: items, ready, canManageCatalog: lang === "en" } });
        if (p.endsWith("/review-workspace")) {
          if (route.request().method() === "PATCH") {
            const body = route.request().postDataJSON();
            writes.push(body);
             savedQuote = { ...savedQuote, ...body.intake, addOnIds: body.addOnIds, updatedAt: `2026-01-0${Math.min(9, (savedQuote.quoteReviewVersion || 0) + 2)}`,
               quoteReviewVersion: (savedQuote.quoteReviewVersion || 0) + 1, quoteAddOns: [], finalReview: {
                 ancillarySelections: items.filter(item => body.addOnIds.includes(item.id)).map(item =>
                   item.pricingMode === "catalog" ? { ...item, itemQuantities: body.addOnQuantities?.[item.id] || {} } : item),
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
      assert.ok(await page.getByText(lang === "en" ? /Price pending configuration/ : /Precio pendiente de configurar/).count());
      await page.getByText(lang === "en" ? "Disassembly and packing service" : "Servicio de desarmado y empaque").waitFor();
      await page.getByText(lang === "en" ? "Arranging service" : "Servicio de Acomodo").waitFor();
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
       assert.equal(await page.locator("#addon-identity").count(), 0, "technical identity stays hidden");
      assert.equal(await page.locator("#addon-name-en, #addon-description-en").count(), 0, "No duplicate English authoring fields");
      await page.locator("#addon-name-es").fill("Cuidado frágil");
       await page.locator("#addon-pricing-mode").click();
       await page.getByRole("option", { name: lang === "en" ? "Item catalog" : "Catálogo por artículo", exact: true }).waitFor();
       await page.getByRole("option", { name: lang === "en" ? "Fixed price" : "Precio fijo", exact: true }).waitFor();
       await page.getByRole("option", { name: lang === "en" ? "Percentage of base subtotal" : "Porcentaje del subtotal base", exact: true }).waitFor();
       await page.getByRole("option", { name: lang === "en" ? "Pending · confirm during review" : "Pendiente · confirmar en revisión", exact: true }).waitFor();
       await page.getByRole("option", { name: lang === "en" ? "Item catalog" : "Catálogo por artículo", exact: true }).click();
       await page.getByRole("button", { name: lang === "en" ? "Add item" : "Agregar", exact: true }).click();
       await page.locator('[id^="addon-item-name-"]').last().fill("Envoltura suave");
       await page.locator('input[inputmode="decimal"]').last().fill("25.50");
      await page.locator("#addon-description-es").fill("Manejo revisado");
      const writeCount = writes.length;
      translationError = true;
      await page.getByRole("button", { name: lang === "en" ? "Create service" : "Crear servicio", exact: true }).click();
      await page.getByText("No se pudo traducir. No se guardaron cambios.", { exact: true }).waitFor();
      assert.equal(writes.length, writeCount, "Failed translation must not send a partial catalog save");
      assert.equal(await page.locator("#addon-name-es").inputValue(), "Cuidado frágil", "Spanish draft survives a translation failure");
      translationError = false;
      await page.getByRole("button", { name: lang === "en" ? "Create service" : "Crear servicio", exact: true }).click();
      await page.getByRole("status").filter({ hasText: lang === "en" ? "Configuration saved" : "Configuración guardada" }).waitFor();
       assert.match(writes.at(-1).identity, /^service-[a-f0-9]{8}$/);
       assert.equal(writes.at(-1).customerVisible, true);
      assert.equal(writes.at(-1).fixedAmount, null);
       assert.equal(writes.at(-1).name, "Fragile care");
       assert.equal(writes.at(-1).nameEs, "Cuidado frágil");
       assert.equal(writes.at(-1).description, "Reviewed handling");
       assert.equal(writes.at(-1).descriptionEs, "Manejo revisado");
       assert.equal(writes.at(-1).items[0].name, "Soft wrap");
       assert.equal(writes.at(-1).items[0].nameEs, "Envoltura suave");
       assert.equal(writes.at(-1).pricingMode, "catalog");
       assert.equal(writes.at(-1).items[0].unitPrice, "25.50");
      await page.getByRole("button").filter({ hasText: new RegExp(boxLabel) }).first().click();
      await page.locator("#addon-sort-order").fill("12");
      await page.getByRole("button", { name: lang === "en" ? "Save full configuration" : "Guardar configuración completa", exact: true }).click();
      await page.getByRole("status").filter({ hasText: lang === "en" ? "Configuration saved" : "Configuración guardada" }).waitFor();
      assert.equal(writes.at(-1).expectedVersion, 0);
      assert.equal(writes.at(-1).sortOrder, 12);
      await visit("mode=review");
      await page.locator("#addon-base-subtotal").fill("1000.01");
      const apply = page.getByRole("button", { name: lang === "en" ? "Apply to subtotal" : "Aplicar al subtotal", exact: true });
      assert.equal(await apply.isDisabled(), true, "request-only price is not silently zero");
       assert.equal(await page.locator("#addon-amount-ancillary-insurance").count(), 0, "manual request-only price is retired");
       await page.getByText(lang === "en" ? "Price pending configuration" : "Precio pendiente de configurar", { exact: true }).first().waitFor();
       reviewSelection = [items[1], percentageService, catalogService];
       await visit("mode=review");
       await page.locator("#addon-base-subtotal").fill("1000.01");
       const configuredApply = page.getByRole("button", { name: lang === "en" ? "Apply to subtotal" : "Aplicar al subtotal", exact: true });
       assert.equal(await configuredApply.isEnabled(), true);
       await page.getByText(lang === "en" ? /Soft wrap/ : /Envoltura suave/).waitFor();
       await page.getByText(/30\.50/).waitFor();
       await page.getByText(/61\.50/).waitFor();
       await page.getByText(lang === "en" ? /10% of base subtotal/ : /10% del subtotal base/).waitFor();
       await configuredApply.click();
       assert.ok(await page.locator("input").evaluateAll(inputs => inputs.some(input => input.value === "1317.11")));
        await page.locator("#addon-base-subtotal").fill("1001.01");
        await page.getByTestId("ancillary-subtotal-not-applied").waitFor();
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
      await page.getByText(lang === "en" ? "Catalog setup needs activation" : "Falta activar la configuración del catálogo", { exact: true }).waitFor();
      assert.equal(await page.getByText("ancillary_service_config.configuration", { exact: true }).isVisible(), false,
        "Technical setup diagnostics are not the primary explanation");
      await page.getByText(lang === "en" ? "Setup details" : "Detalles de configuración", { exact: true }).click();
      assert.equal(await page.getByRole("button", { name: lang === "en" ? "Create service" : "Crear servicio", exact: true }).isDisabled(), true);
      await page.getByRole("button", { name: lang === "en" ? "Check again (read-only)" : "Verificar de nuevo (solo lectura)" }).click();
      await page.getByText("ancillary_service_config.configuration", { exact: true }).waitFor();
      await visit();
      assert.equal(await page.getByText(/compatibility|compatibilidad|backend|ancillary_service_config/).count(), 0, "customers never see setup details");
       const insurance = lang === "en" ? "Additional insurance" : "Seguro adicional";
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
       assert.ok(await summary.getByText(lang === "en" ? /Price pending configuration/ : /Precio pendiente de configurar/).count());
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
       await visit("mode=workspace");
       await page.getByRole("button", { name: lang === "en" ? "Open intake details" : "Abrir datos de intake", exact: true }).click();
       const quantityDialog = page.getByRole("dialog");
       const catalogServiceChoice = quantityDialog.getByRole("checkbox", { name: /Packing materials|Materiales de empaque/ });
       await catalogServiceChoice.check();
       const softWrap = quantityDialog.getByRole("spinbutton", { name: /Soft wrap|Envoltura suave/ });
       const carton = quantityDialog.getByRole("spinbutton", { name: /Large carton|Caja grande/ });
       await softWrap.fill("2");
       await carton.fill("3");
       await quantityDialog.getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).click();
       await quantityDialog.waitFor({ state: "hidden" });
       assert.deepEqual(writes.at(-1).addOnIds, ["fixture-catalog"]);
       assert.deepEqual(writes.at(-1).addOnQuantities, { "fixture-catalog": { "soft-wrap": 2, "large-carton": 3 } });
       await visit("mode=workspace");
       await page.getByRole("button", { name: lang === "en" ? "Open intake details" : "Abrir datos de intake", exact: true }).click();
       const restoredDialog = page.getByRole("dialog");
       assert.equal(await restoredDialog.getByRole("spinbutton", { name: /Soft wrap|Envoltura suave/ }).inputValue(), "2");
       assert.equal(await restoredDialog.getByRole("spinbutton", { name: /Large carton|Caja grande/ }).inputValue(), "3");
       await restoredDialog.getByRole("spinbutton", { name: /Soft wrap|Envoltura suave/ }).fill("4");
       await restoredDialog.getByRole("spinbutton", { name: /Large carton|Caja grande/ }).fill("0");
       await restoredDialog.getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).click();
       await restoredDialog.waitFor({ state: "hidden" });
       assert.deepEqual(writes.at(-1).addOnQuantities, { "fixture-catalog": { "soft-wrap": 4 } });
       await visit("mode=workspace");
       await page.getByRole("button", { name: lang === "en" ? "Open intake details" : "Abrir datos de intake", exact: true }).click();
       const removeDialog = page.getByRole("dialog");
       await removeDialog.getByRole("checkbox", { name: /Packing materials|Materiales de empaque/ }).uncheck();
       await removeDialog.getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).click();
       await removeDialog.waitFor({ state: "hidden" });
       assert.deepEqual(writes.at(-1).addOnIds, []);
       assert.deepEqual(writes.at(-1).addOnQuantities, {});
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

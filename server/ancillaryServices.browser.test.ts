import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { chromium } from "playwright";
import { fallbackAncillaryServices, hasAncillaryPrice } from "@shared/ancillaryServices";
import { translateAncillaryContent } from "./services/ancillaryTranslation";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

test("bilingual desktop/mobile catalog configuration, restoration, unavailable scope, pricing and errors", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "ancillary-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ configFile: false, root: path.resolve("client"), plugins: [{
    name: "ancillary-current-policy-fixture", enforce: "pre",
    resolveId(source) { if (source === "@/hooks/useAuth" || source.endsWith("/hooks/useAuth")) return "\0ancillary-policy.ts"; },
    load(id) {
      if (id !== "\0ancillary-policy.ts") return;
      return `const user={id:"ancillary-fixture",activePlatformRole:"ancillary-manager",
        effectivePermissions:["module:settings","action:settings:manage","module:quotes","action:quotes:manage"]};
        const sessionData={user,isImpersonated:false};
        export const useAuth=()=>({user,sessionData,identityError:null});
        export const useCurrentIdentity=()=>({data:sessionData,error:null,sessionId:"ancillary-session"});`;
    },
  }, react(), tailwindcss()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared"), "@assets": path.resolve("attached_assets") } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get("/__ancillary", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
     `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/ancillaryBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const lang of ["en", "es"]) {
      const page = await browser.newPage({ viewport: lang === "en" ? { width: 1280, height: 900 } : { width: 390, height: 844 }, hasTouch: lang === "es" });
      page.setDefaultTimeout(12000);
      // Cold Vite compilation is navigation setup, not an action assertion.
      page.setDefaultNavigationTimeout(45000);
      const errors: string[] = [];
      page.on("pageerror", e => { errors.push(e.message); console.error("Synthetic ancillary browser:", e.message); });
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
      items.push(...[1, 2, 3].map(index => ({ ...items[0], id: `historical-${index}`, identity: `historical-${index}`,
        name: `Historical ${index}`, nameEs: `Histórico ${index}`, active: false, customerVisible: false, retired: true })));
      const catalogItems = () => items.map(item => hasAncillaryPrice(item) ? item : { ...item, active: false, customerVisible: false })
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
      let reviewSelection: any[] = items.slice(0, 2);
      let catalogError = false, adminCatalogError = false, translationError = false, reorderError = false, ready = true, writes: any[] = [];
      const reorderWrites: any[] = [];
      let unavailableServices: "empty" | "inactive" | null = null;
      let legacyCatalogRequests = 0;
      let savedQuote: any = { id: "fixture", updatedAt: "2026-01-01", quoteReviewVersion: 0,
        commercialStage: "under_review", workflowMode: "dispatch", fromAddress: "Fixture origin",
        toAddress: "Fixture destination", needsInsurance: true, quoteServices: [],
        quoteAddOns: [{ addOn: { id: "old-insurance", nameEn: "Insurance", nameEs: "Seguro" } }],
        finalReview: { ancillarySelections: [items[0]] }, inventoryItems: [], offers: [] };
      await page.route("**/api/**", async route => {
        try {
        const p = new URL(route.request().url()).pathname;
        if (p === "/api/addons") return route.fulfill(catalogError
          ? { status: 503, json: { message: "SELECT private_schema.ancillary_service_config failed" } }
          : { json: { addOns: unavailableServices === "empty" ? [] : unavailableServices === "inactive"
            ? catalogItems().map(item => ({ ...item, active: false, customerVisible: false }))
            : catalogItems().filter(item => item.active && item.customerVisible && !item.retired), ready } });
        if (p === "/api/admin/addons/reorder") {
          const body = route.request().postDataJSON();
          reorderWrites.push(body);
          if (reorderError) return route.fulfill({ status: 409, json: { message: lang === "en" ? "Catalog changed; reload before ordering." : "El catálogo cambió. Recarga antes de ordenar." } });
          for (const [index, entry] of body.services.entries()) {
            const item = items.find(item => item.id === entry.id)!;
            assert.equal(entry.expectedVersion, item.version);
            if (item.sortOrder !== index + 1) { item.sortOrder = index + 1; item.version++; }
          }
          return route.fulfill({ json: { addOns: catalogItems(), ready } });
        }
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
          return route.fulfill(adminCatalogError ? { status: 503, json: { message: "Configuration invalid" } } : { json: { addOns: catalogItems(), ready, readiness: { missingRequirements: ready ? [] : ["ancillary_service_config.configuration"], aliasConflicts: [], potentialDuplicateLegacyIds: [] } } });
        if (p.startsWith("/api/admin/addons")) {
          const body = route.request().postDataJSON(); writes.push(body);
          const index = items.findIndex(item => p === `/api/admin/addons/${item.id}`);
          if (route.request().method() === "PATCH" && index >= 0)
            assert.equal(body.expectedVersion, items[index].version, "Saving after a reorder must use the current version");
          const saved = { ...body, id: index >= 0 ? items[index].id : "new-id", version: index >= 0 ? items[index].version + 1 : 1 };
          if (index >= 0) items[index] = saved;
          else items.push(saved);
          return route.fulfill({ json: { addOn: saved } });
        }
        if (p.endsWith("/final-review")) return route.fulfill({ json: {
          quoteReviewVersion: 0, details: {}, contactOutcome: "", checklist: {}, missing: [], calculated: true, offers: [],
           ancillary: { selected: reviewSelection },
        } });
        if (p.endsWith("/commercial")) return route.fulfill({ json: {
          stage: "under_review", version: 0, ambiguous: false, ownerId: null, creatorId: null,
          ownerAtSendId: null, ownerAtConfirmationId: null, audit: [], transitions: [],
          safeguards: { currentSend: false, fullyPaid: false, hasFundsOrUncertainty: false },
        } });
        if (p === "/api/admin/quotes/fixture/sourcing/partners") return route.fulfill({ json: { partners: [] } });
        if (p === "/api/admin/quotes/fixture/sourcing") return route.fulfill({ json: {
          enabled: false, required: false, version: 0, reviewVersion: 0, commercialVersion: 0,
          editable: false, current: null, issue: null, holdsEnabled: false,
          resourceReadiness: "not_reserved", state: "not_started", history: [],
        } });
        if (p === "/api/admin/quotes/fixture") return route.fulfill({ json: savedQuote });
         if (p.endsWith("/addon-catalog")) {
           if (adminCatalogError) return route.fulfill({ status: 503, json: { message: "private_schema failure" } });
           const choices = ready ? items.filter(item => item.active && !item.retired).sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
             .map(item => ({ ...item, priceReady: hasAncillaryPrice(item) })) : [];
           const retainedSelections = (savedQuote.finalReview?.ancillarySelections || []).filter((item: any) =>
             !choices.some(choice => choice.id === item.id && choice.priceReady)).map((item: any) => ({ ...item, unavailable: true }));
           return route.fulfill({ json: { addOns: choices, retainedSelections, ready, canManageCatalog: lang === "en" } });
         }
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
         if (p === "/api/services") {
           legacyCatalogRequests++;
           return route.fulfill({ status: 503, json: { message: "Legacy catalog must not be needed for review" } });
         }
        if (p.startsWith("/api/admin/services")) return route.fulfill({ json: { services: [] } });
        if (p.endsWith("/attachments")) return route.fulfill({ json: { attachments: [] } });
        return route.fulfill({ json: {} });
        } catch (error) {
          errors.push(String(error));
          console.error("Synthetic ancillary browser fixture failed:", String(error));
          await route.fulfill({ status: 500, json: { message: "Synthetic fixture failed" } });
        }
      });
      const visit = async (query = "") => {
        await page.goto(`http://127.0.0.1:${address.port}/__ancillary?lang=${lang}&${query}`, { waitUntil: "domcontentloaded" });
        if (query === "mode=workspace") await page.locator('[data-record-section="editors"] > summary').click()
          .catch(error => { throw new Error(`${error.message}\nBrowser errors: ${errors.join("; ")}\n${page.url()}`); });
      };
      await visit();
      const boxLabel = lang === "en" ? "Boxes" : "Cajas";
      await page.getByRole("checkbox", { name: new RegExp(boxLabel) }).waitFor();
      assert.equal(await page.getByTestId("ancillary-services-empty").count(), 0, "Active services are shown instead of the empty message");
      for (const state of ["empty", "inactive"] as const) {
        unavailableServices = state;
        await visit();
        const empty = page.getByTestId("ancillary-services-empty");
        await empty.waitFor();
        assert.equal(await empty.innerText(), lang === "es" ? "Por el momento no hay servicios adicionales para ofrecer." : "There are no additional services available at the moment.");
        assert.equal(await page.getByRole("checkbox").count(), 0, "No inactive services can be selected");
        assert.equal(await page.getByText(/The base estimate excludes add-ons|La estimación base excluye servicios adicionales/).count(), 0);
      }
      unavailableServices = null;
      await visit();
      await page.getByRole("checkbox", { name: new RegExp(boxLabel) }).check();
      assert.match(await page.getByTestId("selection").innerText(), /ancillary-boxes/);
      await visit();
      assert.equal(await page.getByRole("checkbox", { name: new RegExp(boxLabel) }).isChecked(), true);
      await page.getByRole("checkbox", { name: new RegExp(boxLabel) }).uncheck();
      await visit();
      assert.equal(await page.getByRole("checkbox", { name: new RegExp(boxLabel) }).isChecked(), false);
      assert.ok(await page.getByText(/125[.,]10/).count());
      assert.equal(await page.getByRole("checkbox", { name: lang === "en" ? "Disassembly and packing service" : "Servicio de desarmado y empaque" }).count(), 0);
      assert.equal(await page.getByRole("checkbox", { name: lang === "en" ? "Arranging service" : "Servicio de Acomodo" }).count(), 0,
        "Unconfigured services are not offered in quoting");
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
      await page.getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: lang === "en" ? "Create service" : "Crear servicio", exact: true }).count(), 0,
        "An existing catalog initially opens in edit mode");
      const visibleCount = items.filter(item => !item.retired).length;
      assert.equal(await page.getByTestId("ancillary-catalog-count").innerText(), String(visibleCount));
      await page.getByRole("button", { name: lang === "en" ? "Show history" : "Mostrar historial", exact: true }).click();
      assert.equal(await page.getByTestId("ancillary-catalog-count").innerText(), String(items.length));
      await page.getByRole("button", { name: lang === "en" ? "Hide history" : "Ocultar historial", exact: true }).click();
      assert.equal(await page.getByTestId("ancillary-catalog-count").innerText(), String(visibleCount));
      await page.getByRole("button", { name: lang === "en" ? "Add service" : "Agregar servicio", exact: true }).click();
      const newAvailability = page.getByRole("switch", { name: lang === "en" ? "Available in quotes" : "Disponible en cotizaciones", exact: true });
      assert.equal(await newAvailability.isChecked(), false, "New services start disabled");
      assert.equal(await newAvailability.isDisabled(), true, "A pending price cannot be activated");
      assert.equal((await page.locator("#addon-pricing-mode").innerText()).trim(), "", "Unset pricing type is blank");
       assert.equal(await page.locator("#addon-identity").count(), 0, "technical identity stays hidden");
      assert.equal(await page.locator("#addon-name-en, #addon-description-en").count(), 0, "No duplicate English authoring fields");
      await page.locator("#addon-name-es").fill("Cuidado frágil");
       await page.locator("#addon-pricing-mode").click();
       await page.getByRole("option", { name: lang === "en" ? "Item catalog" : "Catálogo por artículo", exact: true }).waitFor();
       await page.getByRole("option", { name: lang === "en" ? "Fixed price" : "Precio fijo", exact: true }).waitFor();
       await page.getByRole("option", { name: lang === "en" ? "Percentage of base subtotal" : "Porcentaje del subtotal base", exact: true }).waitFor();
       assert.equal(await page.getByRole("option", { name: /Pending|Pendiente/ }).count(), 0, "No pending option in the pricing dropdown");
       await page.getByRole("option", { name: lang === "en" ? "Item catalog" : "Catálogo por artículo", exact: true }).click();
       await page.getByRole("button", { name: lang === "en" ? "Add item" : "Agregar", exact: true }).click();
       await page.locator('[id^="addon-item-name-"]').last().fill("Envoltura suave");
      assert.equal(await newAvailability.isDisabled(), true, "An unpriced item prevents activation");
       await page.locator('input[inputmode="decimal"]').last().fill("25.50");
      assert.equal(await newAvailability.isEnabled(), true, "A fully priced catalog can be activated");
      await newAvailability.check();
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
      await page.getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).waitFor();
      assert.equal(await page.locator("#addon-name-es").inputValue(), "Cuidado frágil", "Saving keeps the created service open for editing");
      assert.equal(await page.getByRole("button", { name: lang === "en" ? "Create service" : "Crear servicio", exact: true }).count(), 0);
      assert.equal(await page.getByTestId("ancillary-catalog-count").innerText(), String(visibleCount + 1));
      await page.getByRole("button").filter({ hasText: new RegExp(boxLabel) }).first().click();
      await page.locator("#addon-sort-order").fill("12");
      await page.getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).click();
      await page.getByRole("status").filter({ hasText: lang === "en" ? "Configuration saved" : "Configuración guardada" }).waitFor();
      assert.equal(writes.at(-1).expectedVersion, 0);
      assert.equal(writes.at(-1).sortOrder, 12);
      // Availability is reversible and saved together with the pricing choice.
      const originalBoxes = structuredClone(items[1]);
      await page.getByRole("button").filter({ hasText: new RegExp(boxLabel) }).first().click();
      const availability = page.getByRole("switch", { name: lang === "en" ? "Available in quotes" : "Disponible en cotizaciones", exact: true });
      assert.equal(await availability.isChecked(), true);
      const beforeToggle = writes.length;
      await availability.uncheck();
      assert.equal(writes.length, beforeToggle, "The switch edits the draft; Save applies it");
      await page.locator("#addon-pricing-mode").click();
      await page.getByRole("option", { name: lang === "en" ? "Fixed price" : "Precio fijo", exact: true }).click();
      await page.locator("#addon-fixed-amount").fill("45.50");
      await page.getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).click();
      await page.getByRole("status").filter({ hasText: lang === "en" ? "Configuration saved" : "Configuración guardada" }).waitFor();
      assert.equal(writes.at(-1).active, false);
      assert.equal(writes.at(-1).customerVisible, false);
      assert.equal(writes.at(-1).pricingMode, "fixed");
      assert.equal(writes.at(-1).fixedAmount, "45.50");
      await visit();
      await page.getByRole("checkbox").first().waitFor();
      assert.equal(await page.getByRole("checkbox", { name: new RegExp(boxLabel) }).count(), 0, "Disabled service is not a new quote option");
      await visit("mode=settings");
      await page.getByRole("button").filter({ hasText: new RegExp(boxLabel) }).first().click();
      assert.equal(await availability.isChecked(), false, "Disabled service remains reachable without opening history");
      assert.equal(await page.locator("#addon-fixed-amount").inputValue(), "45.50", "Pricing persists after reload");
      await availability.check();
      await page.locator("#addon-pricing-mode").click();
      await page.getByRole("option", { name: lang === "en" ? "Percentage of base subtotal" : "Porcentaje del subtotal base", exact: true }).click();
      await page.locator("#addon-percentage").fill("7.25");
      await page.getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).click();
      await page.getByRole("status").filter({ hasText: lang === "en" ? "Configuration saved" : "Configuración guardada" }).waitFor();
      assert.equal(writes.at(-1).active, true);
      assert.equal(writes.at(-1).customerVisible, true);
      assert.equal(writes.at(-1).pricingMode, "percentage");
      assert.equal(writes.at(-1).percentageRate, "7.25");
      assert.equal(writes.at(-1).fixedAmount, null);
      await visit();
      await page.getByRole("checkbox", { name: new RegExp(boxLabel) }).waitFor();
      await visit("mode=settings");
      await page.getByRole("button").filter({ hasText: new RegExp(boxLabel) }).first().click();
      assert.equal(await availability.isChecked(), true);
      assert.equal(await page.locator("#addon-percentage").inputValue(), "7.25");
      await page.locator("#addon-pricing-mode").click();
      await page.getByRole("option", { name: lang === "en" ? "Fixed price" : "Precio fijo", exact: true }).click();
      await page.locator("#addon-fixed-amount").fill(originalBoxes.fixedAmount!);
      await page.getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).click();
      await page.getByRole("status").filter({ hasText: lang === "en" ? "Configuration saved" : "Configuración guardada" }).waitFor();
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
      await visit("mode=settings");
      await page.getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).waitFor();
      const rowIds = () => page.getByTestId("ancillary-service-row").evaluateAll(rows => rows.map(row => row.getAttribute("data-service-id")));
      const beforeOrder = await rowIds();
      const movingIndex = beforeOrder.indexOf(percentageService.id);
      assert.ok(movingIndex > 1);
      const dragHandle = page.getByRole("button", { name: lang === "en" ? `Drag to reorder ${percentageService.name}` : `Arrastrar para reordenar ${percentageService.nameEs}`, exact: true });
      const liftWithKeyboard = async () => {
        await dragHandle.press("Space");
        await page.locator('[data-dragging="true"]').waitFor();
      };
      const moveWithKeyboard = async (key: "ArrowUp" | "ArrowDown") => {
        await dragHandle.press(key);
        await page.locator('[data-drop-position]').waitFor();
      };
      await page.locator("#addon-description-es").fill("Manejo revisado");
      await liftWithKeyboard();
      await dragHandle.press("Space");
      await page.locator('[data-dragging="true"]').waitFor({ state: "detached" });
      assert.equal(reorderWrites.length, 0, "Dropping without moving does not save");
      await liftWithKeyboard();
      await moveWithKeyboard("ArrowUp");
      await dragHandle.press("Escape");
      await page.locator('[data-dragging="true"]').waitFor({ state: "detached" });
      assert.deepEqual(await rowIds(), beforeOrder, "Escape cancels without reordering");
      assert.equal(reorderWrites.length, 0);
      const reordered = [...beforeOrder];
      [reordered[movingIndex - 1], reordered[movingIndex]] = [reordered[movingIndex], reordered[movingIndex - 1]];
      const keyboardResponse = page.waitForResponse(response => response.url().endsWith("/api/admin/addons/reorder"));
      await liftWithKeyboard();
      await moveWithKeyboard("ArrowUp");
      await dragHandle.press("Space");
      assert.equal((await keyboardResponse).status(), 200);
      await page.getByRole("status").filter({ hasText: lang === "en" ? "Order updated." : "Orden actualizado." }).waitFor();
      assert.deepEqual(await rowIds(), reordered, "Keyboard drop saves the new order");
      assert.equal(await page.locator("#addon-description-es").inputValue(), "Manejo revisado", "Reordering preserves unsaved fields");
      assert.ok(reorderWrites[0].services.every((entry: any) => !entry.id.startsWith("historical-")), "History is never reordered");
      reorderError = true;
      const failedResponse = page.waitForResponse(response => response.url().endsWith("/api/admin/addons/reorder"));
      await liftWithKeyboard();
      await moveWithKeyboard("ArrowDown");
      await dragHandle.press("Space");
      assert.equal((await failedResponse).status(), 409);
      await page.getByRole("alert").filter({ hasText: lang === "en" ? "previous order was restored" : "Se restauró el orden anterior" }).waitFor();
      assert.deepEqual(await rowIds(), reordered, "A failed save rolls the visible order back");
      assert.equal(await page.locator("#addon-description-es").inputValue(), "Manejo revisado");
      reorderError = false;
      await dragHandle.scrollIntoViewIfNeeded();
      const source = await dragHandle.boundingBox();
      const target = await page.locator(`[data-service-id="${reordered[movingIndex - 2]}"]`).boundingBox();
      assert.ok(source && target);
      const x = source.x + source.width / 2, y = source.y + source.height / 2;
      const targetY = target.y + target.height / 2;
      const pointerResponse = page.waitForResponse(response => response.url().endsWith("/api/admin/addons/reorder"));
      if (lang === "es") {
        const touch = await page.context().newCDPSession(page);
        await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - 8 }] });
        await page.locator('[data-dragging="true"]').waitFor();
        for (let step = 1; step <= 10; step++)
          await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + (targetY - y) * step / 10 }] });
        await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await touch.detach();
      } else {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y - 8, { steps: 2 });
        await page.locator('[data-dragging="true"]').waitFor();
        await page.mouse.move(x, targetY, { steps: 12 });
        await page.mouse.up();
      }
      assert.equal((await pointerResponse).status(), 200);
      await page.getByRole("status").filter({ hasText: lang === "en" ? "Order updated." : "Orden actualizado." }).waitFor();
      [reordered[movingIndex - 2], reordered[movingIndex - 1]] = [reordered[movingIndex - 1], reordered[movingIndex - 2]];
      assert.deepEqual(await rowIds(), reordered, lang === "es" ? "Touch drag saves the order" : "Mouse drag saves the order");
      assert.equal(await page.locator("#addon-description-es").inputValue(), "Manejo revisado");
      await page.getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).click();
      await page.getByRole("status").filter({ hasText: lang === "en" ? "Configuration saved." : "Configuración guardada." }).waitFor();
      assert.equal(writes.at(-1).descriptionEs, "Manejo revisado", "The editor remains saveable after reordering");
      await page.getByTestId("ancillary-sortable-list").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `/tmp/ancillary-drag-${lang}.png` });
      await visit("mode=settings");
      await page.getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).waitFor();
      assert.deepEqual(await rowIds(), reordered, "Order survives reload");
      await visit();
      await page.getByRole("checkbox", { name: new RegExp(lang === "en" ? percentageService.name : percentageService.nameEs) }).waitFor();
      const quoteText = await page.locator("body").innerText();
      assert.ok(quoteText.indexOf(lang === "en" ? percentageService.name : percentageService.nameEs) <
        quoteText.indexOf(lang === "en" ? catalogService.name : catalogService.nameEs), "Quote options use the saved catalog order");
      adminCatalogError = true;
      await visit("mode=settings");
      await page.getByText(lang === "en" ? /The catalog could not be loaded/ : /No pudimos cargar el catálogo/).waitFor();
      assert.equal(await page.getByRole("button", { name: /^(Create service|Crear servicio|Save changes|Guardar cambios)$/ }).isDisabled(), true);
      assert.equal(await page.getByRole("button", { name: /read-only|solo lectura/ }).count(), 0, "No manual setup tool in normal catalog management");
      adminCatalogError = false;
      await page.getByRole("button", { name: lang === "en" ? "Retry" : "Reintentar", exact: true }).click();
      await page.locator("#addon-name-es:enabled").waitFor();
      assert.equal(await page.getByText(/Catalog ready to configure|Catálogo listo para configurar/).count(), 0, "Healthy catalogs do not display setup banners");
      assert.equal(await page.getByRole("button", { name: /Check again|Verificar de nuevo/ }).count(), 0, "Healthy catalogs do not require a setup recheck");
      ready = false;
      await visit("mode=settings");
      await page.getByRole("alert").filter({ hasText: lang === "en" ? "Changes cannot be saved right now" : "No se pueden guardar cambios en este momento" }).waitFor();
      assert.equal(await page.getByText("ancillary_service_config.configuration", { exact: true }).isVisible(), false,
        "Technical setup diagnostics are not the primary explanation");
      await page.getByText(lang === "en" ? "Setup details" : "Detalles de configuración", { exact: true }).click();
      assert.equal(await page.getByRole("button", { name: /^(Create service|Crear servicio|Save changes|Guardar cambios)$/ }).isDisabled(), true);
      await page.getByRole("button", { name: lang === "en" ? "Retry" : "Reintentar", exact: true }).click();
      await page.getByText("ancillary_service_config.configuration", { exact: true }).waitFor();
      await visit();
      assert.equal(await page.getByText(/compatibility|compatibilidad|backend|ancillary_service_config/).count(), 0, "customers never see setup details");
      // Configure the live catalog before testing a fresh selection. The
      // original quote snapshot still points at the old unpriced object.
      items[0] = { ...items[0], pricingMode: "fixed", fixedAmount: "15.00", active: true, customerVisible: true };
      ready = true;
      await visit();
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
      ready = true;
      await visit("mode=workspace");
      await page.getByRole("button", { name: lang === "en" ? "Open intake details" : "Abrir datos de intake", exact: true }).click();
      const dialog = page.getByRole("dialog");
      const insuranceChoice = dialog.getByRole("checkbox", { name: new RegExp(insurance) });
      assert.equal(await insuranceChoice.count(), 1);
      assert.equal(await dialog.getByTestId("review-legacy-scope").count(), 0, "Fresh quotes have no empty historical panel");
      assert.equal(await dialog.getByText(/Base services \(not extras|Servicios base \(no adicionales/).count(), 0);
      const optional = dialog.getByTestId("review-optional-services");
      await dialog.evaluate(async el => { await Promise.all(el.getAnimations().map(animation => animation.finished)); });
      const optionalLayout = await optional.evaluate(el => {
        const parent = el.parentElement!.getBoundingClientRect(), box = el.getBoundingClientRect();
        return { parentWidth: parent.width, width: box.width, left: box.left, right: box.right, viewport: innerWidth };
      });
      assert.ok(Math.abs(optionalLayout.parentWidth - optionalLayout.width) < 2 && optionalLayout.left >= 0 && optionalLayout.right <= optionalLayout.viewport,
        `Optional services use the full available width on desktop and mobile: ${JSON.stringify(optionalLayout)}`);
      // A legacy service can share a label with a Finance option; IDs and scope
      // must remain independent, including an inactive saved association.
      const legacyLinks = [
        { id: "saved-active-link", serviceId: "old-boxes", service: { id: "old-boxes", name: "Boxes", nameEs: "Cajas", active: true } },
        { id: "saved-inactive-link", serviceId: "old-packing", service: { id: "old-packing", name: "Previously packed", nameEs: "Empaque anterior", active: false } },
      ];
      await insuranceChoice.uncheck();
      await page.evaluate(() => window.dispatchEvent(new Event("ancillary-refetch")));
      assert.equal(await insuranceChoice.isChecked(), false);
      assert.equal(await dialog.locator('a[href="/admin/dashboard/ancillary-services"]').count(), lang === "en" ? 1 : 0);
      await dialog.getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.deepEqual(writes.at(-1).addOnIds, []);
      assert.equal(writes.at(-1).intake.needsInsurance, false);
      assert.equal(Object.hasOwn(writes.at(-1), "serviceIds"), false);
      savedQuote.quoteServices = structuredClone(legacyLinks);
      await visit("mode=workspace");
      await page.getByRole("button", { name: lang === "en" ? "Open intake details" : "Abrir datos de intake", exact: true }).click();
      const history = page.getByTestId("review-legacy-scope");
      await history.getByText(lang === "en" ? "Previously saved scope · Read only" : "Alcance guardado anteriormente · Solo lectura", { exact: true }).waitFor();
      assert.match(await history.innerText(), lang === "en" ? /Previously packed/ : /Empaque anterior/);
      assert.equal(await history.getByRole("checkbox").count(), 0);
      assert.equal(await history.getByRole("spinbutton").count(), 0);
      assert.equal(await page.getByText(/Pending changes|Cambios pendientes/).count(), 0, "Legacy hydration does not dirty the draft");
      await page.getByRole("dialog").locator("textarea").first().fill("Unrelated customer notes");
      await page.getByRole("dialog").getByRole("button", { name: /Save changes|Guardar cambios/, exact: true }).click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      assert.equal(Object.hasOwn(writes.at(-1), "serviceIds"), false, "Unrelated saves omit legacy scope");
      assert.deepEqual(savedQuote.quoteServices, legacyLinks);
      await visit("mode=workspace");
      await page.getByRole("button", { name: /Open intake details|Abrir datos de intake/ }).click();
      await history.waitFor();
      assert.equal(await page.getByText(/Pending changes|Cambios pendientes/).count(), 0);
      await history.scrollIntoViewIfNeeded();
      await mkdir("generated-artifacts", { recursive: true });
      await page.screenshot({ path: `generated-artifacts/review-services-${lang}.png`, animations: "disabled" });
      assert.equal(await page.getByRole("dialog").getByRole("checkbox", { name: new RegExp(insurance) }).isChecked(), false);
      await page.getByRole("dialog").getByRole("checkbox", { name: new RegExp(boxLabel) }).check();
      await page.getByRole("dialog").getByRole("button", { name: lang === "en" ? "Save changes" : "Guardar cambios", exact: true }).click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      assert.deepEqual(writes.at(-1).addOnIds, ["ancillary-boxes"]);
      assert.deepEqual(savedQuote.quoteServices, legacyLinks, "Selecting similarly named extras does not replace historical services");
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
       assert.deepEqual(savedQuote.quoteServices, legacyLinks, "Quantity edits and explicit add-on removals preserve historical scope");
       assert.equal(Object.hasOwn(writes.at(-1), "serviceIds"), false);
       assert.equal(legacyCatalogRequests, 0, "The review editor never loads the active legacy catalog");
      // Current options and retained evidence have distinct states in the real editor.
      const baselineItems = structuredClone(items);
      const oldQuote = structuredClone(savedQuote);
      const unknown = { ...catalogService, id: "unknown-saved-service", identity: "unknown-saved-identity",
        name: "Frozen custom service", nameEs: "Servicio histórico propio", itemQuantities: { "soft-wrap": 7 } };
      savedQuote = { ...savedQuote, updatedAt: "2026-06-01", finalReview: { ancillarySelections: [unknown] },
        addOnIds: [unknown.id], needsBox: true };
      await visit("mode=workspace");
      await page.getByRole("button", { name: /Open intake details|Abrir datos de intake/ }).click();
      const retainedDialog = page.getByRole("dialog");
      const retained = retainedDialog.getByTestId("review-extra-retained");
      await retained.getByText(/Frozen custom service|Servicio histórico propio/).waitFor();
      assert.match(await retained.innerText(), /unknown-saved-service/);
      assert.match(await retained.innerText(), /× 7/);
      assert.equal(await retained.getByRole("spinbutton").count(), 0, "Historical quantities are evidence, not new item choices");
      assert.equal(await retainedDialog.getByRole("checkbox", { name: /Historical [123]|Histórico [123]/ }).count(), 0);
      await retained.getByRole("checkbox").first().click();
      await retained.waitFor({ state: "detached" });
      await retainedDialog.getByRole("button", { name: /Refresh catalog|Actualizar catálogo/ }).click();
      assert.equal(await retainedDialog.getByTestId("review-extra-retained").count(), 0, "Refetch cannot resurrect an explicitly removed unknown selection");
      const liveChoice = retainedDialog.getByRole("checkbox", { name: /Packing materials|Materiales de empaque/ });
      await liveChoice.check();
      await retainedDialog.getByRole("spinbutton", { name: /Soft wrap|Envoltura suave/ }).fill("6");
      const liveIndex = items.findIndex(item => item.id === catalogService.id);
      items[liveIndex] = { ...items[liveIndex], sortOrder: 0, name: "Updated live service", nameEs: "Servicio vigente actualizado",
        items: items[liveIndex].items!.map(item => ({ ...item, unitPrice: "40.00" })) };
      await retainedDialog.getByRole("button", { name: /Refresh catalog|Actualizar catálogo/ }).click();
      await retainedDialog.getByRole("checkbox", { name: /Updated live service|Servicio vigente actualizado/ }).waitFor();
      assert.equal(await retainedDialog.getByRole("spinbutton", { name: /Soft wrap|Envoltura suave/ }).inputValue(), "6");
      await retainedDialog.getByText(/240[.,]00/).first().waitFor();
      items[liveIndex] = { ...items[liveIndex], active: false };
      await retainedDialog.getByRole("button", { name: /Refresh catalog|Actualizar catálogo/ }).click();
      await retainedDialog.getByTestId("review-extra-retained").waitFor();
      assert.equal(await retainedDialog.getByTestId("review-extra-retained").getByRole("spinbutton").count(), 0);
      assert.equal(await retainedDialog.getByRole("button", { name: /^(Save changes|Guardar cambios)$/ }).isDisabled(), true);
      // Empty, setup-incomplete and failed reads do not invent selectable defaults.
      savedQuote = { ...oldQuote, updatedAt: "2026-07-01", addOnIds: [], finalReview: { ancillarySelections: [] } };
      items.splice(0, items.length);
      await visit("mode=workspace");
      await page.getByRole("button", { name: /Open intake details|Abrir datos de intake/ }).click();
      await page.getByTestId("review-extras-empty").waitFor();
      assert.equal(await page.getByTestId("review-legacy-scope").getByRole("listitem").count(), legacyLinks.length);
      assert.equal(await page.getByTestId("review-extra-choice").count(), 0);
      ready = false;
      await page.getByRole("button", { name: /Refresh catalog|Actualizar catálogo/ }).click();
      await page.getByText(/Catalog setup is incomplete|La configuración del catálogo está incompleta/).waitFor();
      assert.equal(await page.getByTestId("review-legacy-scope").getByRole("listitem").count(), legacyLinks.length);
      assert.equal(await page.getByTestId("review-extras-empty").count(), 0);
      assert.equal(await page.getByText(/four requests|cuatro solicitudes/).count(), 0);
      adminCatalogError = true;
      await page.getByRole("button", { name: /Refresh catalog|Actualizar catálogo/ }).click();
      await page.getByText(/Could not load the current catalog|No se pudo cargar el catálogo vigente/).waitFor();
      assert.equal(await page.getByTestId("review-legacy-scope").getByRole("listitem").count(), legacyLinks.length, "Historical scope does not depend on catalog availability");
      assert.doesNotMatch(await page.getByRole("dialog").innerText(), /private_schema/);
      assert.equal(await page.getByRole("dialog").getByRole("button", { name: /^(Save changes|Guardar cambios)$/ }).isDisabled(), true);
      adminCatalogError = false; ready = true;
      items.push(...baselineItems);
      items[0] = { ...items[0], active: true, retired: false, pricingMode: "review", fixedAmount: null, percentageRate: null };
      await page.getByRole("alert").filter({ hasText: /Could not load the current catalog|No se pudo cargar el catálogo vigente/ })
        .getByRole("button", { name: /^(Retry|Reintentar)$/ }).click();
      const pendingChoice = page.getByTestId("review-extra-choice").filter({ hasText: lang === "en" ? items[0].name : items[0].nameEs });
      await pendingChoice.getByRole("checkbox").waitFor();
      assert.equal(await pendingChoice.getByRole("checkbox").isDisabled(), true, "Active without configured pricing is explicitly not selectable");
      await pendingChoice.getByText(/not ready for an offer|no listo para una oferta/).waitFor();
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

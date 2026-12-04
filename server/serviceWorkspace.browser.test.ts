import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import { formatAppointment } from "@shared/cityTime";

test("Services destinations, restored views, four spaces and shared finance retain authority", { timeout: 240_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-workspace-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get(["/admin/dashboard/service-overview", "/admin/dashboard/service-stages", "/admin/dashboard/services", "/admin/dashboard/services/:serviceId", "/admin/dashboard/quotes/source"], async (req, res) =>
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root" data-persistent-dashboard></div><script type="module" src="/@fs/${path.resolve("server/testSupport/paidHandoffBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const currentAppointment = { serviceStart: "2020-01-01T06:30:00Z", timezone: "America/Tijuana",
    city: "Tijuana", cityId: "synthetic-tj", source: "working_appointment", available: true, valid: true };
  const frozenAppointment = { agreedServiceStart: "2042-01-01T18:00:00Z", serviceTimezone: "America/Mexico_City" };
  const currentLabel = formatAppointment(currentAppointment.serviceStart, currentAppointment, "es");
  let permissions = ["*"], financeReads = 0, activityReads = 0;
  let quoteHistoryDenied = false;
  let unlinked = false;
  const writes: any[] = [], errors: string[] = [];
  const rows = [
    { id: "current", currentAppointment, serviceNumber: "USG-000123", quoteId: "source", quoteNumber: "QUOTE-SOURCE", customerName: "Ana fixture", stage: "preparing", readinessStatus: "pending", snapshot: { commercialTerms: { snapshot: frozenAppointment }, contact: { name: "Ana fixture" }, quoteNumber: "QUOTE-SOURCE" }, alerts: ["existing_alert"] },
    { id: "historical", serviceNumber: "USG-000124", quoteId: "old-source", customerName: "Historical fixture", stage: "finished", snapshot: {} },
    { id: "unknown", quoteId: "unknown-source", customerName: "Unknown fixture", stage: "retained_custom_stage", snapshot: {} },
  ];
  const finance: any = {
    offer: { id: "frozen-offer", amount: "10000.00", currency: "MXN", deadline: "2100-01-02T00:00:00Z",
      snapshot: { paymentPolicy: { version: "approved-commercial-v1" }, serviceTimezone: "America/Mexico_City" } },
    commercialStage: "confirmed", deadline: "2100-01-01T00:00:00Z", timezone: "America/Mexico_City",
    payable: true, received: "10000.00", verified: "10000.00", balance: "0.00", charges: [], receipts: [], exceptions: [], followups: [], refunds: [],
    canOperate: true, canCreateCharge: true, canVerify: true, canApprove: true,
  };
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic" } });
    if (!p.startsWith("/api/")) {
      if (url.origin !== origin) return route.abort();
      return route.continue();
    }
    if (req.method() !== "GET") {
      const body = req.postDataJSON(); writes.push({ path: p, body });
      if (p === "/api/admin/quotes/source/additional-charges" && body.action === "create") {
        if (!finance.charges.some((charge: any) => charge.key === body.key))
          finance.charges.push({ ...body, id: "shared-charge", status: "prepared", verified: "0.00", balance: body.amount, receipts: [] });
      }
      return route.fulfill({ json: { ok: true } });
    }
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "staff-fixture", fullName: "Staff", email: "staff@example.test", roles: [{ role: "admin" }], activePlatformRole: "custom", effectivePermissions: permissions } } });
    if (p === "/api/admin/services") return route.fulfill({ json: { services: rows } });
    if (p === "/api/admin/services/numbering-compatibility") return route.fulfill({ json: { historical_unnumbered: 1, installed: true, sequence_installed: true } });
    if (/^\/api\/admin\/services\/(current|historical|unknown)$/.test(p)) {
      const row = rows.find(item => item.id === p.split("/").at(-1))!;
      return route.fulfill({ json: { service: { ...row, quoteId: unlinked ? null : row.quoteId, fulfillment: {}, customer: { fullName: row.customerName } },
        quote: { id: row.quoteId, commercialStage: "confirmed" }, checklist: [],
        timeline: [{ id: "own-event", action: "synthetic_service_event", actorName: "Operations fixture", notes: "Original service history" }] } });
    }
    if (p === "/api/admin/quotes/source/finance") { financeReads++; return route.fulfill({ json: finance }); }
    if (p === "/api/admin/quotes/source/commercial") return route.fulfill({ json: { stage: "confirmed", transitions: [], audit: [] } });
    if (p === "/api/admin/quotes/source/paid-handoff") return route.fulfill({ json: { service: null, confirmation: null, receipts: [] } });
    if (p === "/api/admin/quotes/source/review-workspace") return route.fulfill({ json: { editable: false } });
    if (p === "/api/admin/quotes/source/addon-catalog") return route.fulfill({ json: { addOns: [] } });
    if (p === "/api/admin/quotes/source/attachments") return route.fulfill({ json: { attachments: [] } });
    if (p.endsWith("/manual-activities")) { activityReads++; return route.fulfill({ json: { canManage: false, customerId: null, activities: [] } }); }
    if (p.endsWith("/dossier")) return route.fulfill({ json: { items: [], unavailable: [], canUpload: false, nextOffset: null, quoteReviewVersion: 0 } });
    if (p.endsWith("/timeline") && quoteHistoryDenied) return route.fulfill({ status: 403, json: { message: "Cotización restringida" } });
    if (p.endsWith("/timeline")) return route.fulfill({ json: { events: [{
      id: "activity:service:own-event", occurredAt: "2026-11-01T12:00:00Z", category: "operational",
      title: { es: "Actividad del servicio", en: "Service activity" },
      details: [{ es: "Original service history", en: "Original service history" }],
      actor: { kind: "staff", name: "Operations fixture", availability: "recorded" }, sources: ["activity:service:own-event"],
    }], sources: { activity: "ok", history: "ok", audit: "ok", platform: "ok", actors: "ok", service: "ok" } } });
    if (p.endsWith("/review-workspace")) return route.fulfill({ json: { editable: false } });
    if (p.endsWith("/commercial")) return route.fulfill({ json: { stage: "confirmed", safeguards: {}, transitions: [], audit: [] } });
    if (p.endsWith("/detail")) return route.fulfill({ json: { quote: { id: "source", workflowMode: "dispatch" }, assignments: [] } });
    if (p.endsWith("/addon-catalog")) return route.fulfill({ json: { addOns: [] } });
    if (p.endsWith("/branches")) return route.fulfill({ json: { branches: [] } });
    if (p.endsWith("/partner-workspace")) return route.fulfill({ status: 404, json: { message: "No assignment" } });
    return route.fulfill({ json: [] });
  });
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(60000);
  page.on("pageerror", error => errors.push(error.stack || error.message));
  try {
    await mkdir("generated-artifacts", { recursive: true });
    for (const workspace of ["admin-operations", "admin-customer-care"]) {
      await page.goto(`${origin}/admin/dashboard/service-overview?lang=es&workspace=${workspace}`);
      await page.getByRole("heading", { name: "Resumen de servicios", exact: true }).waitFor();
      await page.getByRole("button", { name: /Servicios accesibles/ }).waitFor();
      if (workspace === "admin-operations") await page.screenshot({ path: "generated-artifacts/services-overview.jpg" });
      for (const label of ["Resumen", "Servicios", "Etapas del servicio"]) {
        const link = page.getByRole("link", { name: label, exact: true });
        await link.waitFor();
      }
      await page.evaluate(() => localStorage.setItem("admin-service-stage-presentation", JSON.stringify([
        { key: "preparing", labelEs: "Nombre antiguo de preparación" },
        { key: "operations_preparing", labelEs: "Nombre antiguo de operaciones" },
        { key: "ready_for_service", labelEs: "Nombre antiguo de lista" },
      ])));
      await page.goto(`${origin}/admin/dashboard/service-stages?lang=es&workspace=${workspace}`);
      await page.getByRole("heading", { name: "Etapas del servicio", exact: true }).first().waitFor();
      await page.getByText(/alcance cosmético local/).waitFor();
      for (const label of ["Preparación Experiencia del Cliente", "Preparación Operaciones", "Lista para servicio"])
        await page.getByText(label, { exact: true }).waitFor();
      assert.equal(await page.getByText(/Nombre antiguo/).count(), 0, "saved cosmetics cannot rename the canonical preparation phases");
      await page.goto(`${origin}/admin/dashboard/services?lang=es&workspace=${workspace}&quoteWorkspace=admin-sales&search=Ana&stage=preparing&view=board`);
      await page.getByRole("button", { name: /USG-000123/ }).waitFor();
      assert.match(await page.getByRole("button", { name: /USG-000123/ }).innerText(), /Tijuana.*2019.*22:30/);
      assert.equal(await page.getByText("Historical fixture", { exact: true }).count(), 0);
      await page.getByRole("button", { name: "Lista", exact: true }).click();
      await page.getByText("USG-000123", { exact: true }).waitFor();
      await page.getByRole("cell", { name: currentLabel, exact: true }).waitFor();
      assert.equal(await page.getByRole("link", { name: "QUOTE-SOURCE", exact: true }).getAttribute("href"), "/admin/dashboard/quotes/source?workspace=admin-sales");
      await page.getByRole("button", { name: "Kanban", exact: true }).click();
      const listUrl = page.url();
      await page.getByRole("button", { name: /USG-000123/ }).click();
      await page.getByRole("tab", { name: "Espacio de etapa", exact: true }).waitFor();
      assert.ok((await page.getByTestId("service-current-appointment").innerText()).includes(currentLabel));
      if (workspace === "admin-operations") {
        const session = await context.newCDPSession(page);
        for (const timezoneId of ["Asia/Tokyo", "UTC", "America/Los_Angeles"]) {
          await session.send("Emulation.setTimezoneOverride", { timezoneId });
          await page.reload();
          await page.getByTestId("service-current-appointment").waitFor();
          assert.ok((await page.getByTestId("service-current-appointment").innerText()).includes(currentLabel),
            `current service appointment is independent of viewer timezone ${timezoneId}`);
        }
        await session.detach();
      }
      assert.equal(new URL(page.url()).searchParams.get("quoteWorkspace"), "admin-sales");
      await page.getByRole("button", { name: "Ver cotización", exact: true }).click();
      assert.equal(new URL(page.url()).searchParams.get("workspace"), "admin-sales");
      await page.goBack();
      await page.getByRole("tab", { name: "Espacio de etapa", exact: true }).waitFor();
      if (workspace === "admin-operations") await page.screenshot({ path: "generated-artifacts/services-detail.jpg" });
      assert.equal(await page.getByRole("tab", { name: "Espacio de etapa", exact: true }).getAttribute("aria-selected"), "true");
      assert.equal(await page.getByRole("button", { name: "Programar servicio", exact: true }).count(), 0);
      assert.equal(await page.getByTestId("service-performance-records").isVisible(), false);
      assert.equal(await page.getByTestId("service-reference-alerts").isVisible(), false);
      await page.getByRole("tab", { name: "Todos los detalles", exact: true }).click();
      assert.equal(new URL(page.url()).searchParams.get("space"), "details");
      const detailPanel = page.getByRole("tabpanel", { name: "Todos los detalles", exact: true });
      await detailPanel.getByTestId("service-saved-scope").waitFor();
      assert.ok((await detailPanel.getByTestId("service-saved-scope").innerText()).includes(currentLabel));
      const handoff = detailPanel.getByText("Cita al entregar a Servicios (hora local del origen)", { exact: true });
      await handoff.locator("xpath=ancestor::details").locator("summary").click();
      await handoff.waitFor();
      assert.ok((await detailPanel.innerText()).includes("2042"), "the original quotation appointment remains separately labeled");
      const groups = await detailPanel.locator("h2, h3").allTextContents();
      const ordered = groups.filter(text => /^[1-5]\. /.test(text));
      assert.deepEqual(ordered, ["1. Datos actuales del servicio", "2. Asignación y recursos planificados",
        "3. Registro de lo realizado", "4. Acuerdo original y ajustes", "5. Notas y registros de referencia"]);
      assert.equal(await page.getByTestId("service-performance-records").isVisible(), true);
      assert.equal(await page.getByTestId("service-reference-alerts").isVisible(), true);
      await page.reload();
      assert.equal(await page.getByRole("tab", { name: "Todos los detalles", exact: true }).getAttribute("aria-selected"), "true");
      await page.getByRole("tab", { name: "Actividad e historial", exact: true }).click();
      await page.getByText("Original service history", { exact: true }).waitFor();
      await page.getByText("No hay un cliente vinculado", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Volver a servicios", exact: true }).click();
      const restored = new URL(page.url()), original = new URL(listUrl);
      for (const key of ["workspace", "quoteWorkspace", "search", "stage", "view"])
        assert.equal(restored.searchParams.get(key), original.searchParams.get(key), `restored ${key}`);
    }
    await page.goto(`${origin}/admin/dashboard/services?lang=es&view=board`);
    await page.getByText("Historical fixture", { exact: true }).waitFor();
    assert.equal(await page.getByText("Unknown fixture", { exact: true }).count(), 0);
    await page.getByTestId("service-compatibility-notice").getByRole("link").click();
    await page.getByRole("cell", { name: "Unknown fixture", exact: true }).waitFor();
    await page.getByText(/retained_custom_stage/).waitFor();
    assert.equal(writes.length, 0, "navigation and board never change stages or send messages");
    await page.goto(`${origin}/admin/dashboard/services/current?lang=es&space=finance`);
    await page.getByRole("button", { name: "Cobro adicional", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Importe del cargo", exact: true }).fill("120.50");
    await dialog.getByRole("textbox", { name: "Concepto del cargo" }).fill("Empaque adicional — ancillary concept");
    await dialog.getByLabel("Vencimiento del cargo").fill("2099-12-01T12:00");
    await dialog.getByRole("textbox", { name: "Instrucciones de pago manual" }).fill("Synthetic instructions, no external sending");
    await dialog.getByRole("button", { name: "Guardar como preparado" }).click();
    await page.getByText(/Empaque adicional — ancillary concept/).first().waitFor();
    assert.equal(finance.charges.length, 1);
    assert.equal(writes.length, 1); assert.ok(writes[0].body.key);
    assert.equal(finance.offer.amount, "10000.00", "original agreement unchanged");
    await page.reload();
    await page.getByText(/Empaque adicional — ancillary concept/).first().waitFor();
    assert.equal(finance.charges.length, 1, "reads never create a second charge");
    await page.goto(`${origin}/admin/dashboard/quotes/source?lang=es`);
    await page.locator("#quote-workspace-finance").getByText(/Empaque adicional — ancillary concept/).first().waitFor();
    assert.equal(finance.charges.length, 1, "Commercial shows the same originating-quote charge without copying it");
    assert.equal(writes.length, 1, "opening Commercial never repeats the charge mutation");
    await page.goto(`${origin}/admin/dashboard/services/current?lang=es&space=finance`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("tab", { name: "Espacio de etapa", exact: true }).click();
    await page.getByRole("tab", { name: "Espacio de etapa", exact: true }).press("End");
    assert.equal(await page.getByRole("tab", { name: "Ofertas y pagos", exact: true }).getAttribute("aria-selected"), "true");
    const zoomStyle = await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2), "mobile zoom has no document overflow");
    await mkdir("generated-artifacts", { recursive: true });
    await zoomStyle.evaluate(element => element.remove());
    await page.screenshot({ path: "generated-artifacts/services-mobile.jpg" });
    permissions = ["capability:services:read"];
    await page.goto(`${origin}/admin/dashboard/services/current?lang=es&space=finance`);
    await page.getByText(/El espacio financiero requiere acceso autorizado/).waitFor();
    const readsBefore = financeReads, activityBefore = activityReads;
    await page.getByRole("tab", { name: "Actividad e historial", exact: true }).click();
    await page.getByText(/La actividad de cotización no está disponible/).waitFor();
    await page.getByRole("region", { name: "Historial del servicio", exact: true }).getByText("Original service history", { exact: true }).waitFor();
    assert.equal(financeReads, readsBefore); assert.equal(activityReads, activityBefore);
    permissions = ["*"]; quoteHistoryDenied = true;
    await page.goto(`${origin}/admin/dashboard/services/current?lang=es&space=activity`);
    await page.getByText("Cotización restringida", { exact: true }).waitFor();
    await page.getByRole("region", { name: "Historial del servicio", exact: true }).getByText("Original service history", { exact: true }).waitFor();
    await page.getByRole("link", { name: "Fotos, archivos y documentos", exact: true }).click();
    await page.getByRole("heading", { name: "Expediente compartido", exact: true }).waitFor();
    quoteHistoryDenied = false;
    unlinked = true;
    const beforeUnlinked = activityReads;
    await page.goto(`${origin}/admin/dashboard/services/current?lang=es&space=activity`);
    await page.getByText("Este servicio no tiene una cotización vinculada.", { exact: true }).waitFor();
    await page.getByRole("region", { name: "Historial del servicio", exact: true }).getByText("Original service history", { exact: true }).waitFor();
    assert.equal(activityReads, beforeUnlinked, "unlinked services never infer quotation identity from the snapshot");
    unlinked = false;
    permissions = ["module:quotes", "action:quotes:manage", "policy:split:quotes:v1", "section:sales:overview"];
    await page.goto(`${origin}/admin/dashboard/services/current?lang=es&space=finance`);
    await page.getByText(/El espacio financiero requiere acceso autorizado/).waitFor();
    assert.equal(financeReads, readsBefore, "explicit quote-section revocation retires finance requests");
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Synthetic services errors", errors, await page.locator("body").innerText());
    throw error;
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

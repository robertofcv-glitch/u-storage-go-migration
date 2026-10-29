import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { chromium } from "playwright";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

test("rendered ES/EN mobile/desktop partner privacy, expiry, renewal, roles and operations catalogue/reviews", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "documents-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const contextPath = path.resolve("server/testSupport/documentsBrowserContext.tsx");
  const vite = await createVite({
    configFile: false, root: path.resolve("client"), plugins: [react(), tailwindcss()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: {
      "@/components/layout/DashboardLayout": contextPath, "@/contexts/PartnerCompanyContext": contextPath,
      "@/hooks/useAuth": contextPath,
      "@": path.resolve("client/src"), "@shared": path.resolve("shared"), "@assets": path.resolve("attached_assets"),
    } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom",
    optimizeDeps: { entries: [path.resolve("server/testSupport/documentsBrowser.tsx")] },
  });
  app.get("/__documents", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/documentsBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const lang of ["es", "en"]) {
      const es = lang === "es";
      const page = await browser.newPage({ viewport: es ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
      page.setDefaultTimeout(12000);
      const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
      const type = (id: string, patch = {}) => ({ id, key: id, nameEs: id === "private" ? "Archivo privado" : "Seguro", nameEn: id === "private" ? "Private record" : "Insurance",
        descriptionEs: "Ejemplo de registro", descriptionEn: "Example record", scope: "company", handlingMode: "review", requiresExpiry: false,
        isRequired: true, isActive: true, sortOrder: 0, ...patch });
      const types = [type("private", { handlingMode: "private", isRequired: false }), type("review"), type("vehicle", { scope: "vehicle" }),
        type("legacy-review", { nameEs: "Revisión anterior", nameEn: "Legacy review", isRequired: false }),
        type("changes-type", { nameEs: "Documento con cambios", nameEn: "Changes document" })];
      const archived = type("archived", { nameEs: "Registro archivado", nameEn: "Archived record", archivedAt: "2025-01-01", isActive: false });
      let rows: any[] = [
        { id: "saved", documentTypeId: "private", documentType: types[0], fileName: "private.pdf", handlingMode: "private", scope: "company", isCurrent: true, status: "saved", uploadedAt: "2026-01-01" },
        { id: "approved", documentTypeId: "review", documentType: types[1], fileName: "expired.pdf", handlingMode: "review", scope: "company", isCurrent: true, status: "approved", expiresOn: "2020-01-01", uploadedAt: "2026-01-01" },
        { id: "changes", documentTypeId: "changes-type", documentType: types[4], fileName: "changes-needed.pdf", handlingMode: "review", scope: "company", isCurrent: true, status: "changes_requested", uploadedAt: "2026-01-02" },
        { id: "archived", documentTypeId: "archived", documentType: archived, fileName: "retained.pdf", handlingMode: "review", isCurrent: true, status: "approved", uploadedAt: "2026-01-01" },
      ];
      let failDocuments = false, switched = false;
      let uploadFailure = 0;
      const writes: any[] = [];
      await page.route("**/api/**", async route => {
        const url = new URL(route.request().url()), p = url.pathname, method = route.request().method();
        if (p.endsWith("/history")) return route.fulfill({ json: [{ id: "event", documentId: "fixture", actorName: "Synthetic reviewer", action: "approved", createdAt: "2026-01-02" }] });
        if (p === "/api/mover/document-vehicles") return route.fulfill({ json: [{ id: "v1", name: "Truck One", isActive: true }, { id: "v2", name: "Truck Two", isActive: true }] });
        if (p === "/api/mover/document-types") return route.fulfill({ json: types });
        if (p === "/api/mover/documents" && method === "GET") return route.fulfill(failDocuments ? { status: 503, json: {} } : { json: switched ? [] : rows });
        if (p === "/api/mover/documents" && method === "POST") {
          if (uploadFailure) return route.fulfill({ status: uploadFailure, json: {
            code: uploadFailure === 423 ? "DOCUMENT_READ_ONLY" : "DOCUMENT_SCHEMA_UNAVAILABLE",
            message: uploadFailure === 423 ? "Document writes are paused: read-only connection." : "Document database preparation required.",
            supportReference: "22222222-2222-4222-8222-222222222222",
          } });
          const body = route.request().postDataJSON(); writes.push(body);
          assert.equal(body.expectedCompanyId, "company-a");
          assert.ok(body.fileData);
          assert.ok(!("handlingMode" in body) && !("isRequired" in body), "The partner does not choose document classification");
          const selectedType = types.find(t => t.id === body.documentTypeId)!;
          assert.ok(selectedType);
          if (selectedType.scope === "vehicle") assert.ok(["v1", "v2"].includes(body.vehicleId));
          else assert.equal(body.vehicleId, null);
          rows = rows.map(r => r.documentTypeId === body.documentTypeId && (r.vehicleId || null) === body.vehicleId ? { ...r, isCurrent: false } : r);
          rows.unshift({ id: `upload-${writes.length}`, documentTypeId: selectedType.id, documentType: selectedType, vehicleId: body.vehicleId,
            handlingMode: selectedType.handlingMode, scope: selectedType.scope, uploadedAt: "2026-01-01",
            fileName: body.fileName, isCurrent: true, status: selectedType.handlingMode === "private" ? "saved" : "submitted" });
          return route.fulfill({ status: 201, json: rows[0] });
        }
        if (p === "/api/admin/document-types" && method === "GET") return route.fulfill({ json: types });
        if (p.startsWith("/api/admin/document-types/") && method === "PUT") {
          const body = route.request().postDataJSON(); writes.push(body);
          assert.ok(!("createdAt" in body)); assert.ok(!("archivedAt" in body));
          Object.assign(types[0], body); return route.fulfill({ json: types[0] });
        }
        if (p === "/api/admin/partner-documents") return route.fulfill({ json: [{ ...rows[1], id: "queue", isCurrent: true, status: "submitted", companyName: "Synthetic company", fileName: "shared.pdf", documentType: types[1] }] });
        if (p === "/api/admin/documents/queue/review") {
          const body = route.request().postDataJSON(); writes.push(body);
          assert.equal(body.status, "rejected"); assert.ok(body.reviewNote.trim());
          return route.fulfill({ json: {} });
        }
        return route.fulfill({ json: {} });
      });
      await page.goto(`http://127.0.0.1:${address.port}/__documents?lang=${lang}`);
      await page.getByText("private.pdf", { exact: true }).waitFor().catch(async error => {
        throw new Error(`${error.message}\nBODY: ${await page.locator("body").innerText()}\nERRORS: ${errors.join("; ")}`);
      });
      assert.ok(await page.getByText(es ? "Vencido" : "Expired", { exact: true }).count());
      assert.ok(await page.getByText("retained.pdf", { exact: true }).count());
      assert.ok(await page.getByText(es ? "Cambios solicitados" : "Changes requested", { exact: true }).count());
      assert.ok((await page.locator("body").innerText()).includes(es ? "Guardado" : "Saved"));
      await page.getByRole("combobox", { name: es ? "Estado" : "Status", exact: true }).click();
      await page.getByRole("option", { name: es ? "Cambios solicitados" : "Changes requested", exact: true }).click();
      await page.getByText("changes-needed.pdf", { exact: true }).waitFor();
      assert.equal(await page.getByText("expired.pdf", { exact: true }).count(), 0, "changes requested has its own document filter state");
      await page.getByRole("combobox", { name: es ? "Estado" : "Status", exact: true }).click();
      await page.getByRole("option", { name: es ? "Todos los estados" : "All statuses", exact: true }).click();
      const companyTab = page.getByRole("tab", { name: es ? "Documentos de empresa" : "Company documents", exact: true });
      const vehicleTab = page.getByRole("tab", { name: es ? "Documentos de vehículos" : "Vehicle documents", exact: true });
      assert.equal(await companyTab.getAttribute("aria-selected"), "true");
      assert.equal(await page.getByTestId("document-target-vehicle-v1").count(), 0);
      await companyTab.focus();
      await page.keyboard.press("ArrowRight");
      await page.getByTestId("document-target-vehicle-v1").waitFor();
      assert.equal(await vehicleTab.getAttribute("aria-selected"), "true");
      assert.equal(await page.getByText("private.pdf", { exact: true }).count(), 0);
      await page.getByRole("combobox", { name: es ? "Vehículo" : "Vehicle", exact: true }).click();
      await page.getByRole("option", { name: "Truck Two", exact: true }).click();
      assert.equal(await page.getByTestId("document-target-vehicle-v1").count(), 0);
      await page.getByTestId("document-target-vehicle-v2").waitFor();
      await page.getByRole("combobox", { name: es ? "Tipo de documento" : "Document type", exact: true }).click();
      assert.deepEqual(await page.getByRole("option").allTextContents(), [es ? "Todos los tipos" : "All types", es ? "Seguro" : "Insurance"]);
      await page.keyboard.press("Escape");
      await vehicleTab.focus();
      await page.keyboard.press("ArrowLeft");
      await page.getByText("private.pdf", { exact: true }).waitFor();
      assert.equal(await companyTab.getAttribute("aria-selected"), "true");
      assert.equal(await page.getByRole("combobox", { name: es ? "Vehículo" : "Vehicle", exact: true }).count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.getByText(es ? "U-Storage define los requisitos" : "U-Storage sets the requirements", { exact: true }).waitFor();
      assert.equal(await page.getByText(es ? "Dos destinos. Tú eliges." : "Two destinations. Your choice.", { exact: true }).count(), 0);
      const internalCard = page.getByTestId("document-target-private-company");
      await internalCard.getByText(es ? "Interno" : "Internal", { exact: true }).waitFor();
      assert.equal(await internalCard.getByText(es ? "Obligatorio" : "Required", { exact: true }).count(), 0);
      await page.getByTestId("document-target-review-company").getByText(es ? "Obligatorio" : "Required", { exact: true }).waitFor();
      await internalCard.getByRole("button", { name: es ? "Usar para un requisito" : "Use for a requirement", exact: true }).click();
      const requirementDialog = page.getByRole("dialog");
      await requirementDialog.getByRole("combobox", { name: es ? "Requisito de U-Storage" : "U-Storage requirement" }).click();
      assert.deepEqual(await page.getByRole("option").allTextContents(), [es ? "Seguro" : "Insurance", es ? "Documento con cambios" : "Changes document"], "Only U-Storage-defined required company types can receive a copy");
      await page.keyboard.press("Escape");
      await requirementDialog.getByRole("button", { name: es ? "Cancelar" : "Cancel", exact: true }).click();
      await page.getByRole("button", { name: es ? "Renovar versión" : "Renew version" }).nth(1).click();
      await page.locator('input[type="file"]').setInputFiles({ name: "renewal.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\nsynthetic\n%%EOF") });
      await page.getByText("renewal.pdf", { exact: true }).waitFor();
      assert.equal(writes[0].documentTypeId, "review");
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("document-company", { detail: { role: "viewer" } })));
      await page.waitForTimeout(100);
      assert.equal(await page.getByRole("button", { name: es ? "Renovar versión" : "Renew version" }).count(), 0);
      assert.equal(await page.getByRole("button", { name: es ? "Subir" : "Upload", exact: true }).count(), 0);
      switched = true;
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("document-company", { detail: { id: "company-b" } })));
      await page.getByText("private.pdf", { exact: true }).waitFor({ state: "hidden" });
      assert.equal(await page.getByText("private.pdf", { exact: true }).count(), 0);
      failDocuments = true;
      await page.reload();
      await page.getByRole("button", { name: es ? "Reintentar" : "Retry", exact: true }).waitFor();
      // First uploads must work with configured types and absolutely no rows.
      // Missing requirements is actionable for both company and each vehicle.
      failDocuments = false; switched = false; rows = [];
      await page.reload();
      const companyTarget = page.getByTestId("document-target-review-company");
      await companyTarget.getByRole("button", { name: es ? "Subir" : "Upload", exact: true }).waitFor();
      await page.getByRole("combobox", { name: es ? "Estado" : "Status", exact: true }).click();
      await page.getByRole("option", { name: es ? "Requisitos faltantes" : "Missing requirements", exact: true }).click();
      assert.equal(await page.getByTestId("document-target-private-company").count(), 0, "private types are not required review");
      await companyTarget.getByRole("button", { name: es ? "Subir" : "Upload", exact: true }).click();
      await page.locator('input[type="date"]').fill("2028-01-01");
      await page.locator('input[type="file"]').setInputFiles({ name: "first-company.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\nfirst company\n%%EOF") });
      await page.getByText("first-company.pdf", { exact: true }).waitFor();
      assert.equal(writes.find(write => write.fileName === "first-company.pdf").expiresOn, "2028-01-01");
      await vehicleTab.click();
      assert.equal(await companyTarget.count(), 0, "Company uploads do not appear in the vehicle tab");
      for (const vehicle of ["v1", "v2"]) {
        await page.getByTestId(`document-target-vehicle-${vehicle}`).getByRole("button", { name: es ? "Subir" : "Upload", exact: true }).click();
        if (vehicle === "v1") {
          const file = { name: `first-${vehicle}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\nfirst vehicle\n%%EOF") };
          uploadFailure = 423;
          await page.locator('input[type="file"]').setInputFiles(file);
          await page.getByRole("alert").filter({ hasText: /read-only connection/ }).waitFor();
          assert.equal(rows.some(row => row.fileName === file.name), false);
          uploadFailure = 503;
          await page.locator('input[type="file"]').setInputFiles(file);
          await page.getByRole("alert").filter({ hasText: /database preparation required/ }).waitFor();
          assert.ok((await page.locator("body").innerText()).includes("22222222-2222-4222-8222-222222222222"));
          assert.equal(rows.some(row => row.fileName === file.name), false, "failures never fabricate an uploaded document");
          uploadFailure = 0;
        }
        await page.locator('input[type="file"]').setInputFiles({ name: `first-${vehicle}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\nfirst vehicle\n%%EOF") });
        await page.getByText(`first-${vehicle}.pdf`, { exact: true }).waitFor();
      }
      assert.equal(rows.filter(row => row.documentTypeId === "vehicle" && row.isCurrent).length, 2);
      await companyTab.click();
      await page.getByText("first-company.pdf", { exact: true }).waitFor();
      assert.equal(await page.getByText("first-v1.pdf", { exact: true }).count(), 0);
      // Newly configured types are reachable in a populated library as well.
      types.push(type("new-type", { nameEs: "Tipo nuevo", nameEn: "New type" }));
      await page.reload();
      await page.getByTestId("document-target-new-type-company").getByRole("button", { name: es ? "Subir" : "Upload", exact: true }).waitFor();
      await page.goto(`http://127.0.0.1:${address.port}/__documents?lang=${lang}&mode=admin`);
      await page.getByRole("heading", { name: es ? "Documentos de Movers" : "Mover documents", exact: true }).waitFor();
      await page.locator("article").filter({ has: page.getByRole("heading", { name: es ? "Archivo privado" : "Private record", exact: true }) })
        .getByRole("button", { name: es ? "Editar" : "Edit", exact: true }).click();
      await page.getByRole("combobox", { name: es ? "Clasificación de U-Storage" : "U-Storage classification" }).waitFor();
      const configurationSaved = page.waitForResponse(response => new URL(response.url()).pathname === "/api/admin/document-types/private" && response.request().method() === "PUT");
      await page.getByRole("button", { name: es ? "Guardar tipo" : "Save type", exact: true }).click();
      await configurationSaved;
      const configurationWrite = writes.find(write => write.key === "private");
      assert.equal(configurationWrite.isRequired, false);
      assert.equal(configurationWrite.handlingMode, "private");
      await page.getByRole("button", { name: es ? "Revisiones" : "Reviews", exact: false }).click();
      await page.getByText("shared.pdf", { exact: true }).waitFor();
      await page.getByRole("button", { name: es ? "Revisar" : "Review", exact: true }).click();
      await page.locator("textarea").fill("Please replace unreadable endorsement");
      await page.getByRole("button", { name: es ? "Rechazar" : "Reject", exact: true }).click();
      await page.waitForTimeout(150);
      assert.ok(writes.some(w => w.reviewNote === "Please replace unreadable endorsement"));
      assert.deepEqual(errors, []);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

test("synthetic Mover onboarding role controls, waiver audit and lifecycle-scoped exact review return", { timeout: 120000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "mover-onboarding-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const entryPath = path.resolve("server/testSupport/moverOnboardingBrowser.tsx");
  const identityPath = path.resolve("server/testSupport/moverOnboardingBrowserIdentity.tsx");
  const vite = await createVite({
    configFile: false, root: path.resolve("client"), plugins: [react(), tailwindcss()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: {
      "@/hooks/useAuth": identityPath,
      "@": path.resolve("client/src"), "@shared": path.resolve("shared"), "@assets": path.resolve("attached_assets"),
    } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom",
    optimizeDeps: { entries: [entryPath] },
  });
  app.get("/admin/dashboard/partner-documents", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><body><div id="root"></div><script type="module" src="/@fs/${entryPath}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    page.setDefaultTimeout(12000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const makeRequirement = (id: string, name: string, patch: Record<string, unknown> = {}) => ({
      documentTypeId: id, nameEs: name, nameEn: name, scope: "company", targetId: "company", targetName: "Synthetic mover",
      state: "missing", documentId: "doc-active", waiverVersion: 0, policy: { version: 0, waivability: "unknown", reason: null },
      waiver: null, history: [], ...patch,
    });
    const waiverActor = {
      id: "waiver-event-1", documentTypeId: "insurance", scope: "company", targetId: "company", action: "grant",
      version: 2, policyVersion: 1, actorId: "immutable-actor-123", actorName: null,
      reason: "Temporary exception", effectiveAt: "2025-01-01T00:00:00.000Z", expiresAt: "2025-01-02T00:00:00.000Z",
      createdAt: "2025-01-01T00:00:00.000Z",
    };
    const mover = {
      id: "mover-active", companyName: "Synthetic mover", lifecycle: "active", profileComplete: false,
      contact: { name: "Mover contact", email: "contact@example.test", phone: "555-0100" },
      available: true, waiverAvailable: true,
      requirements: [
        makeRequirement("certificate", "Safety certificate"),
        makeRequirement("insurance", "Insurance record", {
          state: "expired", waiverVersion: 2, policy: { version: 4, waivability: "forbidden", reason: "Policy currently forbids grants" },
          waiver: waiverActor, history: [waiverActor],
        }),
      ],
    };
    const movers = [
      mover,
      { ...mover, id: "mover-applied", companyName: "Other mover", lifecycle: "applied", requirements: [] },
    ];
    const unavailableMover = {
      ...mover, id: "mover-unavailable", companyName: "Unavailable waiver prerequisites", waiverAvailable: false,
      requirements: [
        makeRequirement("legacy-type", "Legacy requirement", {
          state: "expired", waiverVersion: 7, waiver: waiverActor, history: [waiverActor],
          policy: { version: 1, waivability: "allowed", reason: "Old policy" },
        }),
        makeRequirement("blocked-type", "Unavailable grant requirement"),
      ],
    };
    const docs = [
      { id: "doc-active", moverProfileId: "mover-active", companyName: "Equal name", companyLifecycle: "active", vehicleId: "vehicle-active", vehicleName: "Same truck", fileName: "active-review.pdf", fileType: "application/pdf", fileSize: 100, status: "submitted", reviewNote: null, reviewedAt: null, createdAt: "2026-01-01", uploadedAt: "2026-01-01", scope: "company", documentTypeId: "certificate", documentType: { id: "certificate", key: "certificate", nameEn: "Safety certificate", nameEs: "Certificado", descriptionEn: null, descriptionEs: null, scope: "company", handlingMode: "review", isRequired: true, isActive: true, requiresExpiry: false, sortOrder: 0 } },
      { id: "doc-applied", moverProfileId: "mover-applied", companyName: "Equal name", companyLifecycle: "applied", vehicleId: "vehicle-applied", vehicleName: "Same truck", fileName: "applied-review.pdf", fileType: "application/pdf", fileSize: 100, status: "submitted", reviewNote: null, reviewedAt: null, createdAt: "2026-01-01", uploadedAt: "2026-01-01", scope: "company", documentTypeId: "certificate", documentType: { id: "certificate", key: "certificate", nameEn: "Safety certificate", nameEs: "Certificado", descriptionEn: null, descriptionEs: null, scope: "company", handlingMode: "review", isRequired: true, isActive: true, requiresExpiry: false, sortOrder: 0 } },
    ];
    const archivedAudit = { ...waiverActor, id: "archived-event", documentTypeId: "archived-type", actorId: "retained-archived-actor", actorName: null, action: "revoke", version: 3 };
    const writes: Array<{ path: string; method: string; body: any }> = [];
    let retainedAuditRequests = 0;
    await page.route("**/api/**", async route => {
      const request = route.request(), url = new URL(request.url()), method = request.method();
      if (url.pathname === "/api/admin/document-types" && method === "GET") return route.fulfill({ json: [] });
      if (url.pathname === "/api/admin/partner-documents" && method === "GET") return route.fulfill({ json: docs });
      if (url.pathname === "/api/admin/mover-onboarding" && method === "GET") return route.fulfill({ json: movers });
      if (url.pathname.startsWith("/api/admin/movers/") && url.pathname.endsWith("/onboarding") && method === "GET") {
        const id = url.pathname.split("/")[4];
        return route.fulfill({ json: id === "mover-unavailable" ? unavailableMover : mover });
      }
      if (url.pathname === "/api/admin/movers/mover-active/document-waivers" && method === "GET") {
        retainedAuditRequests += 1;
        return route.fulfill({ json: [archivedAudit, waiverActor] });
      }
      if (url.pathname === "/api/admin/document-types/certificate/waiver-policy" && method === "PUT") {
        const body = request.postDataJSON(); writes.push({ path: url.pathname, method, body });
        assert.equal(body.expectedVersion, 0);
        Object.assign(mover.requirements[0].policy, { version: 1, waivability: body.waivability, reason: body.reason });
        return route.fulfill({ json: mover.requirements[0].policy });
      }
      if (url.pathname === "/api/admin/movers/mover-active/document-waivers" && method === "POST") {
        const body = request.postDataJSON(); writes.push({ path: url.pathname, method, body });
        const requirement = mover.requirements.find(item => item.documentTypeId === body.documentTypeId)!;
        assert.equal(body.targetId, "company");
        const event = { ...body, id: `waiver-${writes.length}`, version: body.expectedVersion + 1, actorId: "synthetic-super", createdAt: new Date().toISOString() };
        requirement.waiverVersion = event.version;
        requirement.waiver = event;
        requirement.history.unshift(event);
        requirement.state = body.action === "grant" ? "waived" : "expired";
        return route.fulfill({ status: 201, json: event });
      }
      return route.fulfill({ status: 404, json: { message: "Unexpected synthetic request" } });
    });
    const base = `http://127.0.0.1:${address.port}`;
    await page.goto(`${base}/admin/dashboard/partner-documents?tab=onboarding&lifecycle=active&company=mover-active&vehicle=vehicle-active&identity=super`);
    await page.getByRole("heading", { name: "Mover onboarding requirements", exact: true }).waitFor();
    await page.getByRole("button", { name: /Synthetic mover/ }).waitFor();
    assert.equal(await page.getByRole("button", { name: /Other mover/ }).count(), 0, "lifecycle filter applies to onboarding queue");
    await page.getByRole("button", { name: /Synthetic mover/ }).click();
    await page.getByText("Required profile information is incomplete.", { exact: true }).waitFor();
    await page.getByText("Complete the company profile.").waitFor();
    await page.getByTestId("onboarding-requirement-insurance-company-company").locator("summary").click();
    await page.getByText("immutable-actor-123").waitFor();
    await page.getByText("Policy version 1").waitFor();

    const certificate = page.getByTestId("onboarding-requirement-certificate-company-company");
    await certificate.getByRole("combobox", { name: "Waiver policy · Safety certificate" }).click();
    await page.getByRole("option", { name: "Allowed", exact: true }).click();
    await certificate.getByLabel("Policy rationale · Safety certificate").fill("Approved for this policy window");
    const policyUpdated = page.waitForResponse(response => response.url().endsWith("/api/admin/document-types/certificate/waiver-policy"));
    await certificate.getByRole("button", { name: "Save policy", exact: true }).click();
    await policyUpdated;
    assert.ok(writes.some(write => write.method === "PUT"));
    await certificate.getByRole("button", { name: "Grant waiver", exact: true }).click();
    await certificate.getByLabel("Required reason").fill("Temporary operational reason");
    const waiverGranted = page.waitForResponse(response => response.url().endsWith("/api/admin/movers/mover-active/document-waivers") && response.request().method() === "POST");
    await certificate.getByRole("button", { name: "Confirm waiver", exact: true }).click();
    await waiverGranted;
    assert.ok(writes.some(write => write.body.action === "grant"));

    const expiredRequirement = page.getByTestId("onboarding-requirement-insurance-company-company");
    await expiredRequirement.getByRole("button", { name: "Revoke waiver", exact: true }).click();
    await expiredRequirement.getByLabel("Required reason").fill("Revoke expired grant");
    const waiverRevoked = page.waitForResponse(response => response.url().endsWith("/api/admin/movers/mover-active/document-waivers") && response.request().method() === "POST");
    await expiredRequirement.getByRole("button", { name: "Confirm revoke", exact: true }).click();
    await waiverRevoked;
    assert.ok(writes.some(write => write.body.action === "revoke" && write.body.expectedVersion === 2), "expired grant remains revocable despite forbidden policy");
    await page.getByRole("button", { name: "Inspect retained history", exact: true }).click();
    await page.getByText("retained-archived-actor").waitFor();
    assert.ok(retainedAuditRequests > 0, "full audit route is fetched for direct super admin");

    await expiredRequirement.getByRole("link", { name: "Open exact document for review", exact: true }).click();
    await page.getByText("Reviewing the requested exact document · doc-active").waitFor().catch(async error => {
      throw new Error(`${error.message}\nURL: ${page.url()}\nBODY: ${await page.locator("body").innerText()}\nERRORS: ${errors.join("; ")}`);
    });
    await page.getByText("active-review.pdf", { exact: true }).waitFor();
    assert.equal(await page.getByText("applied-review.pdf", { exact: true }).count(), 0, "document query selects exact record");
    await page.getByRole("button", { name: "Back to filters", exact: true }).click();
    await page.getByText("active-review.pdf", { exact: true }).waitFor();
    assert.equal(await page.getByText("applied-review.pdf", { exact: true }).count(), 0, "lifecycle and company filters restore after exact review");
    assert.match(page.url(), /lifecycle=active/);
    assert.match(page.url(), /company=mover-active/);
    assert.match(page.url(), /vehicle=vehicle-active/);
    await page.getByRole("combobox", { name: "Filter by company" }).click();
    const equalCompanyOptions = page.getByRole("option", { name: "Equal name", exact: true });
    assert.equal(await equalCompanyOptions.count(), 2);
    await equalCompanyOptions.nth(1).click();
    assert.match(page.url(), /company=mover-applied/);
    await page.getByRole("combobox", { name: "Filter by company" }).click();
    await page.getByRole("option", { name: "Equal name", exact: true }).first().click();
    assert.match(page.url(), /company=mover-active/);
    await page.getByRole("combobox", { name: "Filter by vehicle" }).click();
    const equalVehicleOptions = page.getByRole("option", { name: "Same truck", exact: true });
    assert.equal(await equalVehicleOptions.count(), 2);
    await equalVehicleOptions.nth(1).click();
    assert.match(page.url(), /vehicle=vehicle-applied/);

    await page.goto(`${base}/admin/dashboard/partner-documents?tab=onboarding&onboardingMover=mover-unavailable&identity=super`);
    const unavailableRequirement = page.getByTestId("onboarding-requirement-legacy-type-company-company");
    await unavailableRequirement.getByRole("button", { name: "Revoke waiver", exact: true }).waitFor();
    assert.equal(await unavailableRequirement.getByRole("button", { name: "Revoke waiver", exact: true }).isDisabled(), true);
    const unavailableGrant = page.getByTestId("onboarding-requirement-blocked-type-company-company");
    assert.equal(await unavailableGrant.getByRole("button", { name: "Save policy", exact: true }).isDisabled(), true);
    assert.equal(await unavailableGrant.getByRole("button", { name: "Grant waiver", exact: true }).isDisabled(), true);

    await page.goto(`${base}/admin/dashboard/partner-documents?tab=onboarding&onboardingMover=mover-active&identity=operations`);
    await page.getByText("Synthetic mover", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Save policy", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Revoke waiver", exact: true }).count(), 0);
    await page.goto(`${base}/admin/dashboard/partner-documents?tab=onboarding&onboardingMover=mover-active&identity=impersonated`);
    await page.getByText("Synthetic mover", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Save policy", exact: true }).count(), 0, "impersonated super admin never gets waiver controls");
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser.close(); await vite.close();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

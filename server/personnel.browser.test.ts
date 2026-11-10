import { selectPlatformOption, capturePlatformOptions } from "./testSupport/platformSelect";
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

test("rendered personnel tabs, profiles, availability, allocations, company retirement and bilingual agenda", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "personnel-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const contextPath = path.resolve("server/testSupport/personnelBrowserContext.tsx");
  const vite = await createVite({ configFile: false, root: path.resolve("client"), plugins: [react(), tailwindcss()],
    css: { postcss: { plugins: [] } }, resolve: { alias: {
      "@/components/layout/DashboardLayout": contextPath, "@/contexts/PartnerCompanyContext": contextPath,
      "@": path.resolve("client/src"), "@shared": path.resolve("shared"), "@assets": path.resolve("attached_assets"),
    } }, cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom",
    optimizeDeps: { entries: [path.resolve("server/testSupport/personnelBrowser.tsx")] } });
  app.get(/.*/, async (req, res, next) => {
    if (req.path.includes(".") || req.path.startsWith("/@") || req.path.startsWith("/node_modules")) return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl, `<html><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/personnelBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  try {
    for (const lang of ["es", "en"]) {
      const es = lang === "es";
      const page = await browser.newPage({ viewport: es ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
      page.setDefaultTimeout(10000);
      const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
      const people = [{ id: "person", name: "Synthetic Driver", role: "driver", identityKind: "individual", isActive: true, weeklyHours: [], phone: "private-contact" },
        { id: "legacy", name: "Legacy Team", role: "crew", identityKind: "legacy_team", isActive: true }];
      const writes: Array<{ path: string; body: any }> = [];
      const docType = { id: "identity", key: "identity", scope: "personnel", handlingMode: "private", nameEs: "Identificación", nameEn: "Identification", isActive: true, isRequired: false, requiresExpiry: false, sortOrder: 0 };
      const now = new Date().toISOString().slice(0, 10);
      const start = `${now}T16:00:00.000Z`, end = `${now}T18:00:00.000Z`;
      let switched = false;
      let schemaFailure: "same" | "different" | "" = "";
      await page.route("**/api/**", async route => {
        const req = route.request(), url = new URL(req.url()), p = url.pathname;
        const job = { id: "synthetic-assignment", serviceId: "private-service-uuid", serviceNumber: "USG-000987",
          startsAt: start, endsAt: end, originAddress: "Synthetic origin", destinationAddress: "Synthetic destination",
          serviceTimezone: "America/Mexico_City", agreedServiceStart: start };
        if (p === "/api/partner/operational/profile") return route.fulfill({ json: { personnel: people[0], membership: { id: "member", role: "operative", status: "active" } } });
        if (p === "/api/partner/operational/jobs") return route.fulfill({ json: { jobs: [job] } });
        if (p === "/api/partner/operational/jobs/synthetic-assignment") return route.fulfill({ json: { job } });
        if (schemaFailure && req.method() === "GET" && ["/api/partner/dispatch/crews", "/api/partner/dispatch/personnel"].includes(p))
          return route.fulfill({ status: 503, json: { code: "DISPATCH_SCHEMA_UNAVAILABLE",
            problemKey: (schemaFailure === "different" && p.endsWith("/personnel") ? "b" : "a").repeat(24),
            supportReference: p.endsWith("/personnel") ? "11111111-1111-1111-1111-111111111111" : "22222222-2222-2222-2222-222222222222" } });
        if (p === "/api/partner/company") {
          const role = await page.evaluate(() => (window as any).__personnelRole || "owner");
          return route.fulfill({ json: { company: { id: req.headers()["x-partner-company"], companyName: "", partnerStatus: "active", onboardingComplete: false, operatingToolsOverride: true }, membership: { id: "synthetic", role, status: "active" }, permissions: role === "owner" ? ["*"] : ["company:read"] } });
        }
        if (req.method() !== "GET") {
          const body = req.postDataJSON(); writes.push({ path: p, body });
          if (p.endsWith("/preview")) return route.fulfill({ json: { commitments: [],
            roster: [{ crewId: body.moverProfileId === "west-company" ? "west-person" : "person", vehicleId: body.moverProfileId === "west-company" ? "west-truck" : "truck", source: "regular" }],
            personnel: body.moverProfileId === "west-company" ? [{ id: "west-person", name: "Western Driver", role: "driver", isActive: true, identityKind: "individual" }] : people,
            conflicts: [], staffingStatus: "staffed" } });
          return route.fulfill({ json: { id: "saved", ...body } });
        }
        if (p === "/api/admin/dispatch/fleet") return route.fulfill({ json: [
          { vehicle: { id: "truck", name: "Synthetic Truck", isActive: true, moverProfileId: "company" }, partner: { id: "company", companyName: "Company A", operatingTimezone: "America/Mexico_City" } },
          { vehicle: { id: "west-truck", name: "Western Local Morning", isActive: true, moverProfileId: "west-company" }, partner: { id: "west-company", companyName: "Western Partner", operatingTimezone: "America/Hermosillo" } },
        ] });
        if (p.endsWith("/detail")) return route.fulfill({ json: { quote: { workflowMode: "dispatch", workflowStatus: "dispatch_planning", requiredCrewCount: 1, priceClientResponse: "accepted" }, assignments: [] } });
        if (p === "/api/admin/dispatch/availability/search") {
          const startsAt = url.searchParams.get("startsAt"), endsAt = url.searchParams.get("endsAt");
          const localWesternMorning = startsAt === `${now}T15:00:00.000Z` && endsAt === `${now}T20:00:00.000Z`;
          return route.fulfill({ json: [{ id: "window", vehicleId: "truck", startsAt, endsAt, isAvailable: true },
            ...(localWesternMorning ? [{ id: "west-window", vehicleId: "west-truck", startsAt, endsAt, isAvailable: true }] : [])] });
        }
        if (p === "/api/mover/document-personnel") return route.fulfill({ json: people.map(({ id, name, isActive }) => ({ id, name, isActive })) });
        if (p === "/api/mover/document-types") return route.fulfill({ json: [docType] });
        if (p === "/api/mover/documents") return route.fulfill({ json: [{ id: "personal-doc", documentTypeId: docType.id, documentType: docType, crewId: "person", crewName: "Synthetic Driver", scope: "personnel", handlingMode: "private", isCurrent: true, status: "saved", fileName: "synthetic-id.pdf", uploadedAt: start }] });
        if (p.endsWith("/personnel") || p.endsWith("/crews")) return route.fulfill({ json: p.startsWith("/api/admin/") || !switched ? people : [] });
        if (p.endsWith("/personnel-schedules")) return route.fulfill({ json: [{ id: "person", weeklyHours: [] }] });
        if (p.endsWith("/crew-availability")) return route.fulfill({ json: [] });
        if (p.endsWith("/personnel-allocations")) return route.fulfill({ json: [] });
        if (p.endsWith("/fleet")) return route.fulfill({ json: [{ id: "truck", name: "Synthetic Truck", isActive: true }] });
        if (p.endsWith("/effective-availability")) return route.fulfill({ json: { vehicles: [{ vehicle: { id: "truck", name: "Synthetic Truck", isActive: true }, windows: [], reservations: [], intervals: [] }] } });
        if (p.endsWith("/calendar")) return route.fulfill({ json: { personnel: people, personnelAvailability: [], crews: [], schedules: [], exceptions: [], personnelAllocations: [],
          personnelReservations: [{ crewId: "person", assignmentId: "job", startsAt: start, endsAt: end, status: "tentative" }],
          assignments: [{ id: "job", startsAt: start, endsAt: end, status: "proposed", vehicleIds: ["truck"], crewIds: ["person"], personnel: [{ crewId: "person", vehicleId: "truck", source: "regular" }], staffingStatus: "staffed", serviceId: "service" }] } });
        return route.fulfill({ json: [] });
      });
      const base = `http://127.0.0.1:${address.port}`;
      await page.goto(`${base}/mover/dashboard/drivers?lang=${lang}&tab=personal&crewId=person`, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.getByRole("heading", { name: es ? "Personal operativo" : "Operational personnel", exact: true }).waitFor();
      await page.getByText("Synthetic Driver", { exact: true }).first().waitFor();
      assert.ok(await page.getByText("Legacy Team", { exact: true }).count());
      assert.ok(await page.getByText(es ? "Identidad heredada · revisar" : "Legacy identity · review", { exact: true }).isVisible());
      await page.getByLabel(es ? "Nombre completo" : "Full name").fill("Created Person");
      await capturePlatformOptions(page.getByLabel(es ? "Rol operativo" : "Operational role"), `mover-personnel-${lang}`);
      await selectPlatformOption(page.getByLabel(es ? "Rol operativo" : "Operational role"), "helper");
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith("/api/partner/dispatch/crews") && r.request().method() === "POST"),
        page.getByRole("button", { name: es ? "Guardar perfil" : "Save profile", exact: true }).click(),
      ]);
      assert.ok(writes.some(w => w.path.endsWith("/crews") && w.body.name === "Created Person" && w.body.identityKind === "individual" && !("memberUserId" in w.body)));
      await page.getByRole("button", { name: es ? "Disponibilidad" : "Availability", exact: true }).click();
      assert.match(page.url(), /tab=availability/);
      await page.getByRole("button", { name: es ? "Agregar bloque semanal" : "Add weekly block", exact: true }).click();
      await page.getByLabel(es ? "Fin semanal 1" : "Weekly end 1", { exact: true }).fill("12:00");
      await page.getByRole("button", { name: es ? "Agregar bloque semanal" : "Add weekly block", exact: true }).click();
      await page.getByLabel(es ? "Inicio semanal 2" : "Weekly start 2", { exact: true }).fill("13:00");
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith("/personnel/person/schedule") && r.request().method() === "PATCH"),
        page.getByRole("button", { name: es ? "Guardar horario semanal" : "Save weekly hours", exact: true }).click(),
      ]);
      assert.equal(writes.filter(w => w.path.endsWith("/personnel/person/schedule")).at(-1)?.body.weeklyHours.length, 2);
      await selectPlatformOption(page.getByLabel(es ? "Persona" : "Person", { exact: true }), "person");
      await page.getByLabel(es ? "Todo el día · rango inclusivo" : "Whole day · inclusive date range", { exact: true }).check();
      await page.getByLabel(es ? "Marcar como disponible (desactiva para bloqueo/ausencia)" : "Mark available (turn off for leave / unavailable)", { exact: true }).uncheck();
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith("/api/partner/dispatch/crew-availability") && r.request().method() === "POST"),
        page.getByRole("button", { name: es ? "Guardar excepción" : "Save exception", exact: true }).click(),
      ]);
      const exception = writes.filter(w => w.path.endsWith("/crew-availability")).at(-1);
      assert.ok(exception?.body.startsAt.endsWith("T06:00:00.000Z"));
      assert.equal(exception?.body.isAvailable, false);
      assert.equal(Date.parse(exception!.body.endsAt) - Date.parse(exception!.body.startsAt), 86400000);
      await page.getByRole("button", { name: es ? "Asignación a unidades" : "Unit allocations", exact: true }).click();
      assert.match(page.url(), /tab=allocations/);
      await selectPlatformOption(page.getByLabel(es ? "Persona" : "Person", { exact: true }), "person");
      await selectPlatformOption(page.getByLabel(es ? "Unidad" : "Vehicle", { exact: true }), "truck");
      await page.getByLabel(es ? "Motivo" : "Reason", { exact: true }).fill("Rendered allocation");
      await page.getByRole("button", { name: es ? "Previsualizar alcance" : "Preview impact", exact: true }).click();
      await page.getByRole("button", { name: es ? "Confirmar" : "Confirm", exact: true }).waitFor();
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith("/api/partner/dispatch/personnel-allocations") && r.request().method() === "POST"),
        page.getByRole("button", { name: es ? "Confirmar" : "Confirm", exact: true }).click(),
      ]);
      await page.getByRole("button", { name: es ? "Personal" : "People", exact: true }).click();
      switched = true;
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("personnel-company", { detail: { companyId: "company-b", role: "viewer" } })));
      await page.waitForFunction(() => !document.body.textContent?.includes("private-contact"));
      assert.equal(await page.getByText("private-contact", { exact: true }).count(), 0);
      await page.goto(`${base}/mover/dashboard/calendar?mode=agenda&lang=${lang}`, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.locator("article").filter({ hasText: "Synthetic Driver" }).first().waitFor();
      await page.getByRole("button", { name: es ? "Día" : "Day", exact: true }).click();
      await page.getByRole("button", { name: es ? "Semana" : "Week", exact: true }).click();
      assert.ok(await page.getByRole("link", { name: es ? "Abrir persona" : "Open person" }).count());
      await page.goto(`${base}/mover/dashboard/documents?mode=docs&crewId=person&lang=${lang}`, { waitUntil: "domcontentloaded" });
      await page.getByText("synthetic-id.pdf", { exact: true }).waitFor().catch(async e => { throw new Error(`${e.message}\nBODY:${await page.locator("body").innerText()}\nERRORS:${errors.join(";")}`); });
      assert.equal(await page.getByTestId("document-scope-personnel").getAttribute("data-state"), "active");
      await page.getByTestId("document-upload-identity-person").click();
      await page.locator('input[type="file"]').setInputFiles({ name: "renewed-id.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\nsynthetic\n%%EOF") });
      await page.waitForTimeout(100);
      assert.ok(writes.some(w => w.path === "/api/mover/documents" && w.body.crewId === "person"));
      await page.goto(`${base}/admin/dispatch?mode=dispatch&lang=${lang}`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("dispatch-date-input").fill(now);
      // Reachable before selecting any partner, even though its own 08:00
      // availability does not cover the first partner's local morning.
      await page.getByTestId("dispatch-vehicle-west-truck").waitFor();
      await page.getByTestId("dispatch-vehicle-west-truck").click();
      await page.getByRole("button", { name: es ? "Previsualizar plantilla" : "Preview roster", exact: true }).click();
      await page.getByText(es ? "Con personal" : "Staffed", { exact: true }).waitFor();
      const westPreview = writes.filter(w => w.path.endsWith("/personnel/preview")).at(-1);
      assert.equal(westPreview?.body.moverProfileId, "west-company");
      assert.equal(westPreview?.body.startsAt, `${now}T15:00:00.000Z`);
      assert.equal(westPreview?.body.endsAt, `${now}T20:00:00.000Z`);
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith("/api/admin/dispatch/quotes/quote/assignments") && r.request().method() === "POST"),
        page.getByTestId("dispatch-propose-assignment").click(),
      ]);
      const westProposal = writes.filter(w => w.path.endsWith("/quotes/quote/assignments")).at(-1);
      assert.equal(westProposal?.body.startsAt, `${now}T15:00:00.000Z`);
      assert.equal(westProposal?.body.expectedRoster[0].crewId, "west-person");
      assert.equal(westProposal?.body.expectedRoster[0].vehicleId, "west-truck");
      await page.getByTestId("dispatch-vehicle-west-truck").click();
      await page.getByTestId("dispatch-vehicle-truck").click();
      await page.getByRole("button", { name: es ? "Previsualizar plantilla" : "Preview roster", exact: true }).click();
      await page.getByText(es ? "Con personal" : "Staffed", { exact: true }).waitFor();
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith("/api/admin/dispatch/quotes/quote/assignments") && r.request().method() === "POST"),
        page.getByTestId("dispatch-propose-assignment").click(),
      ]);
      assert.ok(writes.some(w => w.path.endsWith("/quotes/quote/assignments") && w.body.expectedRoster[0].crewId === "person" && !("crewIds" in w.body)));
      assert.deepEqual(errors, []);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no horizontal overflow");
      schemaFailure = "same";
      await page.goto(`${base}/mover/dashboard/drivers?lang=${lang}&tab=personal`);
      const technicalAlerts = page.getByRole("alert").filter({ hasText: es ? "problema técnico" : "technical or database" });
      await technicalAlerts.first().waitFor();
      await page.waitForFunction(() => !document.querySelector('[role="status"]'));
      assert.equal(await technicalAlerts.count(), 1, "one cause is shown once");
      schemaFailure = "different";
      await page.reload();
      await page.waitForFunction(() => document.querySelectorAll('[role="alert"]').length === 2);
      assert.equal(await technicalAlerts.count(), 2, "independent failures remain visible");
      schemaFailure = "";
      await page.goto(`${base}/mover/dashboard/my-jobs?mode=operative&lang=${lang}`);
      await page.getByRole("link").filter({ hasText: "USG-000987" }).waitFor();
      assert.equal(await page.getByText("private-service-uuid", { exact: false }).count(), 0);
      await page.getByRole("link").filter({ hasText: "USG-000987" }).click();
      await page.getByRole("heading").filter({ hasText: "USG-000987" }).waitFor();
      assert.equal(await page.getByText("private-service-uuid", { exact: false }).count(), 0);
      await page.close();
    }
  } finally {
    await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true });
  }
});

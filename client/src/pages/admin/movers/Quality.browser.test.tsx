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

test("mover quality requests enforce server write capability, scope isolation and explicit stale-conflict handling", { timeout: 90000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "mover-quality-browser-"));
  const app = express(), server = createServer(app);
  app.use(express.json());
  const { createServer: createVite, transformWithEsbuild } = await import("vite");
  const identityMock = `export function useCurrentIdentity(){return {data:{sessionId:"fixture",user:{id:"operator",effectivePermissions:[]}}}}`;
  const vite = await createVite({ configFile: false, root: path.resolve("client"),
    plugins: [{ name: "quality-auth", enforce: "pre",
      resolveId(source) {
        if (source === "@/hooks/useAuth" || source.endsWith("/hooks/useAuth")) return "\0quality-auth.ts";
        if (source === "react-i18next") return "\0quality-i18n.ts";
      },
      async load(id) {
        if (id === "\0quality-auth.ts") return (await transformWithEsbuild(identityMock, "identity.ts", { loader: "ts" })).code;
        if (id === "\0quality-i18n.ts") return "export function useTranslation(){return {i18n:{language:new URLSearchParams(location.search).get('lang')||'en'}}}";
      },
    }, react(), tailwindcss()],
    css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  let writes = 0;
  let denied = false;
  let conflictOnly = true;
  let incident: any = null;
  const events: any[] = [];
  const quality = (id: string, canWrite: boolean) => ({
    companyId: id, canWrite, incidentsAvailable: true,
    incidents: id === "a" && incident ? [incident] : [], assignees: [{ id: "operator", fullName: "Operations" }],
    resources: { services: [{ id: "service-a" }], vehicles: [{ id: "truck-a", name: "Company truck" }], personnel: [{ id: "driver-a", name: "Company driver" }] },
    indicators: [{ key: "completion", numerator: null, denominator: 3, definition: "Completed source records", coverage: "1 of 3 records were observable" }],
    window: { from: "2026-01-01T00:00:00Z", to: "2026-02-01T00:00:00Z", basis: "Recorded event date" }, activity: [], sources: [],
  });
  app.use(async (req, res, next) => {
    if (req.path.startsWith("/api/")) {
      if (denied) return res.status(403).json({ error: "denied" });
      if (["POST", "PATCH"].includes(req.method)) {
        writes++;
        if (conflictOnly) return res.status(409).json({ error: "stale" });
        const previous = incident;
        const body = req.body;
        if (req.method === "PATCH" && body.expectedVersion !== previous.version) return res.status(409).json({ error: "stale" });
        const version = (previous?.version || 0) + 1;
        const action = !previous ? "created" : body.status === "resolved" ? "resolved" :
          previous.status === "resolved" ? "reopened" : "updated";
        const event = { id: `incident:event-${version}`, source: "incident", sourceId: `event-${version}`,
          action, reason: body.reason, actorId: "operator", recordedAt: new Date().toISOString(), href: `/source/event-${version}` };
        events.unshift(event);
        incident = { ...body, id: "issue-a", companyId: "a", version, status: body.status || "open",
          createdAt: previous?.createdAt || event.recordedAt, updatedAt: event.recordedAt, history: [...events] };
        return res.json({ id: incident.id, version });
      }
      if (req.path.endsWith("/quality")) {
        const id = req.path.includes("/partners/b/") ? "b" : "a";
        return res.json(quality(id, id === "a"));
      }
      if (req.path.endsWith("/activity")) return res.json({ companyId: "a", activity: events,
        sources: [{ source: "incident", available: true }, { source: "legacy_source", available: false }] });
      if (req.path.includes("/activity/incident/")) return res.json(events.find(e => req.path.endsWith(e.sourceId)));
    }
    if (!req.headers.accept?.includes("text/html")) return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module">import React from 'react';import{createRoot}from'react-dom/client';import{QualityBrowserFixture}from'/@fs/${path.resolve("client/src/pages/admin/movers/QualityBrowserFixture.tsx")}';createRoot(document.getElementById('root')).render(React.createElement(QualityBrowserFixture));</script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${(server.address() as any).port}/`);
    await page.getByText("No incidents recorded", { exact: true }).waitFor();
    await page.getByRole("button", { name: "New incident" }).click();
    await page.getByLabel("Title").fill("Access issue");
    await page.getByLabel("Reason / internal-only note").fill("A private operations note.");
    await page.getByRole("button", { name: "Create incident" }).click();
    await page.getByText(/changed since you opened it/).waitFor();
    assert.equal(writes, 1, "409 must not trigger automatic replay");
    await page.evaluate(() => window.setMoverQualityFixture("b", "role-read-only"));
    await page.getByText("No incidents recorded", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "New incident" }).count(), 0, "write controls follow canWrite returned by the API");
    denied = true;
    await page.evaluate(() => window.setMoverQualityFixture("b", "role-denied"));
    await page.getByText("Access to this company’s quality records was denied.").waitFor();
    assert.equal(await page.getByText("No incidents recorded", { exact: true }).count(), 0, "company data is not retained after a denied scope change");
    assert.deepEqual(errors, []);
    await page.close();
    denied = false; conflictOnly = false;
    for (const [lang, width] of [["en", 1280], ["es", 390]] as const) {
      incident = null; events.length = 0;
      const es = lang === "es";
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(10000);
      const pageErrors: string[] = [];
      page.on("pageerror", e => pageErrors.push(e.message));
      await page.goto(`http://127.0.0.1:${(server.address() as any).port}/?lang=${lang}`);
      await page.getByRole("button", { name: es ? "Nuevo incidente" : "New incident" }).click();
      await page.getByLabel(es ? "Título" : "Title", { exact: true }).fill("Follow up on equipment");
      await page.getByLabel(es ? "Razón / nota interna" : "Reason / internal-only note").fill("Original evidence");
      for (const [index, name] of ["Operations", "service-a", "Company truck", "Company driver"].entries()) {
        await page.getByRole("combobox").nth(index).click();
        await page.getByRole("option", { name, exact: true }).click();
      }
      await page.getByRole("button", { name: es ? "Guardar incidente" : "Create incident", exact: true }).click();
      await page.getByText("Follow up on equipment", { exact: true }).waitFor();
      assert.equal(incident.assigneeId, "operator");
      assert.equal(incident.serviceId, "service-a");
      assert.equal(incident.vehicleId, "truck-a");
      assert.equal(incident.personnelId, "driver-a");
      await page.getByRole("button", { name: es ? "Editar" : "Edit", exact: true }).click();
      await page.getByLabel(es ? "Título" : "Title", { exact: true }).fill("Equipment review");
      await page.getByLabel(es ? "Razón / nota interna" : "Reason / internal-only note").fill("Assigned follow-up reviewed");
      await page.getByRole("combobox").nth(0).click();
      await page.getByRole("option", { name: es ? "Sin vínculo" : "No link", exact: true }).click();
      await page.getByRole("button", { name: es ? "Guardar incidente" : "Save changes", exact: true }).click();
      await page.getByText("Equipment review", { exact: true }).waitFor();
      assert.equal(incident.assigneeId, null);
      await page.getByRole("button", { name: es ? "Marcar resuelto" : "Mark resolved" }).click();
      await page.getByLabel(es ? "Razón para resolver · requerida" : "Reason for resolution · required").fill("Reviewed evidence resolves concern");
      await page.getByRole("button", { name: es ? "Confirmar cambio" : "Confirm status change" }).click();
      await page.getByRole("button", { name: es ? "Reabrir incidente" : "Reopen incident" }).waitFor();
      assert.equal(incident.status, "resolved");
      await page.getByRole("button", { name: es ? "Reabrir incidente" : "Reopen incident" }).click();
      await page.getByLabel(es ? "Razón para reabrir · requerida" : "Reason for reopening · required").fill("Additional evidence found");
      await page.getByRole("button", { name: es ? "Confirmar cambio" : "Confirm status change" }).click();
      await page.getByRole("button", { name: es ? "Marcar resuelto" : "Mark resolved" }).waitFor();
      assert.equal(incident.status, "open");
      assert.equal(incident.history.length, 4);
      await page.screenshot({ path: `/tmp/mover-quality-${lang}.jpg`, fullPage: true });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no mobile horizontal overflow");
      await page.evaluate(() => window.setMoverQualityFixture("a", "activity-a", "activity"));
      await page.getByRole("heading", { name: es ? "Actividad" : "Activity", exact: true }).waitFor();
      await page.getByText("Original evidence", { exact: true }).waitFor();
      const link = page.getByRole("link", { name: es ? "Abrir registro de origen" : "Open source record" }).first();
      assert.match((await link.getAttribute("href"))!, /\/activity\/incident\/event-4$/);
      assert.ok((await page.locator("body").innerText()).includes("operator"));
      await link.click();
      assert.ok((await page.locator("body").innerText()).includes("Additional evidence found"));
      assert.deepEqual(pageErrors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    await vite.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

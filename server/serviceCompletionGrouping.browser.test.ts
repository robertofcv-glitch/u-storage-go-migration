import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";

test("both service contexts share one completed destination, preserving legacy filters, preferences and evidence", { timeout: 240_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-completion-grouping-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"),
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom" });
  app.get(["/admin/dashboard/service-overview", "/admin/dashboard/service-stages", "/admin/dashboard/services", "/admin/dashboard/services/:serviceId"], async (req, res) =>
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root" data-persistent-dashboard></div><script type="module" src="/@fs/${path.resolve("server/testSupport/paidHandoffBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const rows = ["service_performed", "closed", "finished", "completed", "post_service", "cancelled"].map((stage, index) => ({
    id: stage, serviceNumber: `USG-00000${index + 1}`, stage, customerName: `Fixture ${stage}`,
    snapshot: { clientNotes: "Retained historical note" }, alerts: ["retained_follow_up"],
  }));
  rows.push(...["on_hold", "exception", "retained_custom_stage", ""].map((stage, index) => ({
    id: `compatibility-${index}`, serviceNumber: `USG-00010${index}`, stage,
    customerName: `Compatibility ${index}`, snapshot: { clientNotes: "Retained historical note", ...(stage ? {} : { stage: "confirmed" }) }, alerts: ["retained_follow_up"],
  })));
  const writes: string[] = [], errors: string[] = [];
  const recoveryBodies: any[] = [];
  await context.addInitScript(() => {
    localStorage.setItem("i18nextLng", "es");
    if (!localStorage.getItem("admin-service-stage-presentation")) localStorage.setItem("admin-service-stage-presentation", JSON.stringify([
      { key: "closed", labelEs: "Cerrado", isFinal: false },
      { key: "service_performed", labelEs: "Cerrado otra vez", isActive: false, isFinal: false },
      { key: "confirmed", labelEs: "Mi confirmado", color: "#123456" },
      { key: "on_hold", labelEs: "En pausa", labelEn: "On hold", isActive: true },
      { key: "exception", labelEs: "Pausa alternativa", isActive: true },
      { key: "unknown", labelEs: "Sin clasificar / histórico", isActive: true },
    ]));
    localStorage.setItem("unrelated-fixture-preference", "retain");
  });
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic" } });
    if (!p.startsWith("/api/")) return url.origin === origin ? route.continue() : route.abort();
    if (req.method() !== "GET") {
      writes.push(p);
      if (p.endsWith("/transition")) recoveryBodies.push(req.postDataJSON());
      return route.fulfill({ status: 409, json: { message: "Recovery blocked by current readiness" } });
    }
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: "synthetic-staff", fullName: "Synthetic staff", email: "staff@example.test", roles: [{ role: "admin" }],
      activePlatformRole: "custom", effectivePermissions: ["*"] } } });
    if (p === "/api/admin/services") return route.fulfill({ json: { services: rows } });
    if (p === "/api/admin/services/numbering-compatibility") return route.fulfill({ json: { historical_unnumbered: 0, installed: true, sequence_installed: true } });
    const row = rows.find(item => p === `/api/admin/services/${item.id}`);
    if (row) return route.fulfill({ json: { service: row, feedback: { status: "suppressed" },
      physicalCompletion: row.stage === "service_performed" ? { actorId: "synthetic-operator", completedAt: "2026-12-01", evidenceReference: "synthetic-evidence", outstandingItems: ["Retained follow-up"], incidents: ["Retained incident"] } : null,
      timeline: [{ id: "historical", action: "Historical CX evidence", notes: "Original closure note", actorName: "Synthetic CX" }] } });
    if (p.endsWith("/partner-workspace")) return route.fulfill({ status: 404, json: { message: "No partner workspace in this fixture" } });
    if (p.endsWith("/dossier")) return route.fulfill({ json: { items: [], unavailable: [], canUpload: false, nextOffset: null } });
    return route.fulfill({ json: [] });
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  try {
    await mkdir("docs/images", { recursive: true });
    for (const workspace of ["admin-operations", "admin-customer-care"]) {
      const base = `${origin}/admin/dashboard/services?lang=es&workspace=${workspace}`;
      await page.goto(`${base}&stage=closed&view=board&search=Fixture&alerts=true`);
      await page.getByTestId("tab-services").getByText("5", { exact: true }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get("stage"), "service_performed");
      assert.equal(new URL(page.url()).searchParams.get("search"), "Fixture");
      const completed = page.locator('section[aria-labelledby="service-column-service_performed"]');
      await completed.getByText("Fixture closed", { exact: true }).waitFor();
      assert.equal(await completed.getByRole("button").count(), 5);
      assert.equal(await page.locator("#service-column-closed").count(), 0);
      await completed.scrollIntoViewIfNeeded();
      if (workspace === "admin-operations") await page.screenshot({ path: "docs/images/service-completion-board.jpg", type: "jpeg", quality: 65 });
      await page.reload();
      await page.getByTestId("tab-services").getByText("5", { exact: true }).waitFor();
      await page.goto(`${base}&stage=finished`);
      await page.getByTestId("tab-services").getByText("5", { exact: true }).waitFor();
      assert.equal(await page.getByRole("row").count(), 6);
      assert.equal(await page.getByRole("cell", { name: "Servicio realizado", exact: true }).count(), 5);
      for (const row of rows.filter(item => !item.id.startsWith("compatibility-"))) {
        await page.goto(`${origin}/admin/dashboard/services/${row.id}?lang=es&workspace=${workspace}`);
        await page.getByTestId("service-stage-heading").getByRole("heading", { name: row.stage === "cancelled" ? "Cancelado" : "Servicio realizado", exact: true }).waitFor();
        assert.equal(await page.getByTestId("service-other-actions").count(), 0);
        await page.getByText("Seguimiento: suppressed", { exact: true }).waitFor();
        if (row.stage === "service_performed") await page.getByText("Pendientes: Retained follow-up", { exact: true }).waitFor();
        await page.getByRole("tab", { name: "Todos los detalles", exact: true }).click();
        await page.getByTestId("service-original-lifecycle").getByText(row.stage, { exact: true }).waitFor();
        await page.getByRole("tab", { name: "Actividad e historial", exact: true }).click();
        await page.getByText("Original closure note", { exact: true }).waitFor();
      }
      await page.goto(`${origin}/admin/dashboard/service-overview?lang=es&workspace=${workspace}`);
      const summary = page.getByRole("button").filter({ hasText: "Servicio realizado" });
      await summary.getByText("5", { exact: true }).waitFor();
      assert.equal(await summary.count(), 1);
      await summary.click();
      await page.getByTestId("tab-services").getByText("5", { exact: true }).waitFor();
    }
    for (const lang of ["es", "en"]) for (const workspace of ["admin-operations", "admin-customer-care"]) {
      const base = `${origin}/admin/dashboard/services?lang=${lang}&workspace=${workspace}&quoteWorkspace=admin-sales`;
      await page.goto(`${base}&view=board&search=Compatibility&alerts=true&assignment=unassigned`);
      const notice = page.getByTestId("service-compatibility-notice");
      await notice.waitFor();
      assert.match(await notice.innerText(), /^4 /);
      assert.equal(await page.locator(".services-kanban-columns button").count(), 0);
      for (const key of ["on_hold", "exception", "unknown", "unclassified"])
        assert.equal(await page.locator(`#service-column-${key}`).count(), 0);
      assert.equal(await page.getByText(lang === "es" ? "En pausa" : "On hold", { exact: true }).count(), 0);
      if (lang === "es" && workspace === "admin-operations")
        await page.screenshot({ path: "docs/images/service-retired-board.jpg", type: "jpeg", quality: 65 });
      await notice.getByRole("link").click();
      await page.getByRole("row").filter({ hasText: "Compatibility 0" }).waitFor();
      assert.equal(await page.getByRole("row").count(), 5);
      for (const [key, value] of Object.entries({ lang, search: "Compatibility", workspace, quoteWorkspace: "admin-sales", alerts: "true", assignment: "unassigned" }))
        assert.equal(new URL(page.url()).searchParams.get(key), value);
      assert.equal(new URL(page.url()).searchParams.get("view"), null);
      assert.equal(new URL(page.url()).searchParams.get("stage"), null);
      if (lang === "es" && workspace === "admin-customer-care")
        await page.screenshot({ path: "docs/images/service-retired-list.jpg", type: "jpeg", quality: 65 });
      for (const key of ["on_hold", "exception", "unknown", "unclassified", "historical"]) {
        await page.goto(`${base}&stage=${key}&view=board&search=Compatibility&alerts=true&assignment=unassigned`);
        await page.getByRole("row").filter({ hasText: "Compatibility 0" }).waitFor();
        assert.equal(new URL(page.url()).searchParams.get("stage"), "all");
        assert.equal(new URL(page.url()).searchParams.get("view"), null);
        assert.equal(new URL(page.url()).searchParams.get("search"), "Compatibility");
        assert.equal(new URL(page.url()).searchParams.get("quoteWorkspace"), "admin-sales");
      }
      await page.getByRole("combobox", { name: lang === "es" ? "Filtrar servicios" : "Filter services", exact: true }).click();
      assert.equal(await page.getByRole("option", { name: /En pausa|On hold|Sin clasificar|Unclassified/ }).count(), 0);
      await page.keyboard.press("Escape");
      for (const row of rows.filter(item => item.id.startsWith("compatibility-"))) {
        await page.goto(`${origin}/admin/dashboard/services/${row.id}?lang=${lang}&workspace=${workspace}`);
        const heading = page.getByTestId("service-stage-heading");
        await heading.getByRole("heading", { name: lang === "es" ? "Sin etapa vigente" : "No current stage", exact: true }).waitFor();
        assert.match(await heading.innerText(), lang === "es" ? /compatibilidad/ : /compatibility/);
        assert.equal(await page.getByRole("button", { name: /Poner en pausa|Put on hold|Reanudar como confirmado|Resume as confirmed/ }).count(), 0);
        if (await page.getByTestId("service-other-actions").count())
          await page.getByTestId("service-other-actions").locator("summary").click();
        assert.equal(await page.getByRole("button", { name: lang === "es" ? "Recuperar servicio" : "Recover service", exact: true }).count(), ["on_hold", "exception"].includes(row.stage) ? 1 : 0);
        if (row.stage === "on_hold" && lang === "es" && workspace === "admin-operations")
          await page.screenshot({ path: "docs/images/service-retired-recovery.jpg", type: "jpeg", quality: 65, fullPage: true });
        await page.getByRole("tab", { name: lang === "es" ? "Todos los detalles" : "All details", exact: true }).click();
        await page.getByTestId("service-original-lifecycle").getByText(row.stage || "—", { exact: true }).waitFor();
      }
      await page.goto(`${origin}/admin/dashboard/service-overview?lang=${lang}&workspace=${workspace}`);
      await page.getByRole("heading", { name: lang === "es" ? "Etapas actuales" : "Current stages" }).waitFor();
      assert.equal(await page.getByRole("button", { name: /En pausa|On hold|Sin clasificar|Unclassified/ }).count(), 0);
      await page.goto(`${origin}/admin/dashboard/service-stages?lang=${lang}&workspace=${workspace}`);
      await page.getByTestId("service-stage-row-service_performed").waitFor();
      for (const key of ["on_hold", "exception", "unknown", "unclassified"])
        assert.equal(await page.getByTestId(`service-stage-row-${key}`).count(), 0);
    }
    await page.goto(`${origin}/admin/dashboard/service-stages?lang=es`);
    await page.getByTestId("service-stage-row-service_performed").getByText("Servicio realizado", { exact: true }).waitFor();
    assert.equal(await page.getByTestId("service-stage-row-closed").count(), 0);
    await page.getByTestId("service-stage-row-service_performed").getByText("Final", { exact: true }).waitFor();
    await page.getByTestId("service-stage-row-service_performed").scrollIntoViewIfNeeded();
    await page.screenshot({ path: "docs/images/service-completion-stages.jpg", type: "jpeg", quality: 65 });
    const preferences = await page.evaluate(() => ({
      stages: JSON.parse(localStorage.getItem("admin-service-stage-presentation") || "[]"),
      other: localStorage.getItem("unrelated-fixture-preference"),
    }));
    assert.equal(preferences.other, "retain");
    assert.ok(!preferences.stages.some((s: any) => s.key === "closed"));
    assert.ok(!preferences.stages.some((s: any) => ["on_hold", "exception", "unknown"].includes(s.key)));
    assert.equal(preferences.stages.find((s: any) => s.key === "confirmed").color, "#123456");
    assert.equal(preferences.stages.find((s: any) => s.key === "confirmed").labelEs, "Mi confirmado");
    assert.deepEqual(writes, [], "grouping, history and saved preferences never write service or RK data");
    await page.goto(`${origin}/admin/dashboard/services/compatibility-0?lang=es&workspace=admin-operations`);
    await page.getByTestId("service-other-actions").locator("summary").click();
    await page.getByRole("button", { name: "Recuperar servicio", exact: true }).click();
    await page.getByText("Recovery blocked by current readiness", { exact: true }).waitFor();
    assert.deepEqual(writes, ["/api/admin/services/compatibility-0/transition"]);
    assert.deepEqual(recoveryBodies, [{ toStage: "confirmed", expectedVersion: 0 }]);
    assert.match(await page.getByTestId("service-stage-heading").innerText(), /on_hold/);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Page errors", errors);
    console.error((await page.locator("body").innerText()).slice(0, 5000));
    throw error;
  } finally {
    await browser.close(); await vite.close(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true });
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer as createVite } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright";
import { PREPARATION_ITEMS } from "@shared/servicePreparation";

test("service execution controls keep retired approvals read-only and enforce factual readiness, evidence and permissions in ES/EN", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-preparation-browser-"));
  const vite = await createVite({ configFile: false, root: path.resolve("client"), cacheDir: path.join(directory, "cache"),
    plugins: [react(), tailwindcss()], css: { postcss: { plugins: [] } },
    optimizeDeps: { entries: [path.resolve("server/testSupport/servicePreparationBrowser.tsx")] },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: false }, appType: "custom" });
  const app = express();
  app.get("/__service-preparation", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/servicePreparationBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  const attempts: any[] = [];
  let detail: any;
  const reset = () => { detail = { stage: "preparing", preparation: { version: 0, ready: false, nextResponsibleTeam: "operations",
    teams: Object.fromEntries(["operations", "cx"].map(team => [team, { items: {}, blockers: [...PREPARATION_ITEMS[team as "operations" | "cx"]].map(i => `preparation:${i}`), approval: null, valid: false }])) } }; };
  await page.route("**/api/**", async route => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: detail });
    const body = req.postDataJSON(); attempts.push(body);
    assert.equal(body.expectedVersion, detail.preparation.version);
    assert.ok(body.key.length > 8);
    assert.ok(["depart", "start", "perform"].includes(body.command), "retired approval commands are never offered");
    assert.equal(detail.preparation.ready, true);
    assert.ok(body.evidenceReference?.trim());
    if (body.command === "depart") detail.stage = "en_route";
    else if (body.command === "start") detail.stage = "in_progress";
    else if (body.command === "perform") {
      detail.stage = "service_performed";
      detail.completion = { actorId: "synthetic-staff", completedAt: "2026-10-25T14:00:00Z", ...body };
    }
    detail.preparation.version++;
    return route.fulfill({ json: { version: detail.preparation.version } });
  });
  try {
    for (const lang of ["es", "en"]) {
      reset();
      await page.setViewportSize(lang === "es" ? { width: 390, height: 844 } : { width: 1280, height: 900 });
      await page.goto(`${origin}/__service-preparation?lang=${lang}`);
      await page.getByTestId("service-preparation").waitFor();
      assert.equal(await page.getByLabel("equipment evidence", { exact: true }).count(), 0);
      assert.equal(await page.getByLabel("customer_contact evidence", { exact: true }).count(), 0);
      assert.equal(await page.getByRole("button").count(), 0, "preparation no longer offers separate team approvals");
      // A completed subsection review does not substitute for factual readiness.
      detail.stage = "ready_for_service";
      detail.preparation.sectionReview = { completed: true };
      detail.preparation.teams.operations.blockers.push("missing_assignment");
      await page.reload();
      await page.getByLabel("execution evidence reference").fill("synthetic-not-ready");
      const depart = page.getByRole("button", { name: lang === "es" ? "Registrar salida real" : "Record actual departure", exact: true });
      assert.equal(await depart.isDisabled(), true);
      // Readiness is a server projection, not a browser approval command.
      detail.preparation.ready = true;
      for (const team of ["operations", "cx"]) detail.preparation.teams[team].blockers = [];
      await page.reload();
      assert.equal(await depart.isDisabled(), true, "physical actions still need an explicit reference");
      for (const command of ["depart", "start", "perform"]) {
        await page.getByLabel("execution evidence reference").fill(`synthetic:${command}`);
        if (command === "perform") await page.getByLabel("completion outstanding items").fill("CX follow-up");
        const name = command === "depart" ? (lang === "es" ? "Registrar salida real" : "Record actual departure") :
          command === "start" ? (lang === "es" ? "Registrar inicio real" : "Record actual start") :
            (lang === "es" ? "Registrar servicio realizado" : "Record physical completion");
        await page.getByRole("button", { name, exact: true }).click();
        await page.getByRole("button", { name, exact: true }).waitFor({ state: "hidden" });
      }
      await page.getByTestId("physical-completion").waitFor();
      assert.match(await page.getByTestId("physical-completion").innerText(), /CX follow-up/);
      assert.ok((await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)), "mobile layout must not overflow");
    }
    for (const role of ["ops", "cx", "finance"]) {
      reset();
      detail.stage = "ready_for_service";
      detail.preparation.ready = true;
      await page.goto(`${origin}/__service-preparation?role=${role}`);
      await page.getByTestId("service-preparation").waitFor();
      assert.equal(await page.getByLabel("execution evidence reference").count(), role === "ops" ? 1 : 0);
      assert.equal(await page.getByRole("button").count(), role === "ops" ? 1 : 0);
    }
    assert.equal(attempts.filter(a => a.command === "perform").length, 2);
    assert.equal(attempts.length, 6, "no obsolete edit/approval commands are emitted");
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Synthetic preparation errors", errors, await page.locator("body").innerText());
    throw error;
  } finally { await browser.close(); await new Promise<void>(resolve => server.close(() => resolve())); await vite.close(); await rm(directory, { recursive: true, force: true }); }
});

test("physical execution follows subsection completion without duplicate approvals and retains ES/EN evidence and permission boundaries", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-preparation-browser-"));
  const vite = await createVite({ configFile: false, root: path.resolve("client"), cacheDir: path.join(directory, "cache"),
    plugins: [react(), tailwindcss()], css: { postcss: { plugins: [] } },
    optimizeDeps: { entries: [path.resolve("server/testSupport/servicePreparationBrowser.tsx")] },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    server: { middlewareMode: true, hmr: false }, appType: "custom" });
  const app = express();
  app.get("/__service-preparation", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/servicePreparationBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  const attempts: any[] = [];
  let detail: any;
  let rejection: { status: number; json: any; stale?: boolean } | undefined;
  const reset = () => { detail = { stage: "ready_for_service", preparation: { version: 0, ready: true, nextResponsibleTeam: "operations",
    sectionReview: { completed: true, missingSections: [], completion: { actorId: "synthetic-cx", at: "2026-10-25T12:00:00Z" } },
    teams: Object.fromEntries(["operations", "cx"].map(team => [team, { items: {}, blockers: [], approval: null, valid: true }])) } }; };
  await page.route("**/api/**", async route => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: detail });
    const body = req.postDataJSON(); attempts.push(body);
    assert.equal(body.expectedVersion, detail.preparation.version);
    assert.ok(body.key.length > 8);
    assert.ok(["depart", "start", "perform"].includes(body.command));
    assert.ok(body.evidenceReference);
    if (rejection) {
      if (rejection.stale) detail.preparation.version++;
      return route.fulfill({ status: rejection.status, json: rejection.json });
    }
    if (body.command === "depart") detail.stage = "en_route";
    else if (body.command === "start") detail.stage = "in_progress";
    else if (body.command === "perform") {
      detail.stage = "service_performed";
      detail.completion = { actorId: "synthetic-staff", completedAt: "2026-10-25T14:00:00Z", ...body };
    }
    detail.preparation.version++;
    return route.fulfill({ json: { version: detail.preparation.version } });
  });
  try {
    for (const lang of ["es", "en"]) {
      reset();
      await page.setViewportSize(lang === "es" ? { width: 390, height: 844 } : { width: 1280, height: 900 });
      await page.goto(`${origin}/__service-preparation?lang=${lang}`);
      await page.getByTestId("service-preparation").waitFor();
      assert.equal(await page.getByTestId("preparation-operations").count(), 0);
      assert.equal(await page.getByTestId("preparation-cx").count(), 0);
      assert.equal(await page.getByLabel("customer_contact evidence", { exact: true }).count(), 0);
      assert.equal(await page.getByLabel("approval execution reference").count(), 0);
      for (const command of ["depart", "start", "perform"]) {
        await page.getByLabel("execution evidence reference", { exact: true }).fill(`synthetic:${command}`);
        if (command === "perform") await page.getByLabel("completion outstanding items").fill("CX follow-up");
        const name = command === "depart" ? (lang === "es" ? "Registrar salida real" : "Record actual departure") :
          command === "start" ? (lang === "es" ? "Registrar inicio real" : "Record actual start") :
            (lang === "es" ? "Registrar servicio realizado" : "Record physical completion");
        await page.getByRole("button", { name, exact: true }).click();
        await page.getByRole("button", { name, exact: true }).waitFor({ state: "hidden" });
      }
      await page.getByTestId("physical-completion").waitFor();
      assert.match(await page.getByTestId("physical-completion").innerText(), /CX follow-up/);
      assert.ok((await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)), "mobile layout must not overflow");
    }
    for (const role of ["ops", "cx", "finance"]) {
      reset(); await page.goto(`${origin}/__service-preparation?role=${role}`);
      await page.getByTestId("service-preparation").waitFor();
      const reference = page.getByLabel("execution evidence reference", { exact: true });
      assert.equal(await reference.count(), role === "ops" ? 1 : 0);
      if (role === "ops") {
        assert.equal(await page.getByRole("button").isDisabled(), true);
        await reference.fill("synthetic-actual-departure");
        assert.equal(await page.getByRole("button").isEnabled(), true);
      } else assert.equal(await page.getByRole("button").count(), 0);
    }
    for (const lang of ["es", "en"]) {
      reset(); detail.stage = "in_progress";
      await page.goto(`${origin}/__service-preparation?lang=${lang}&role=ops`);
      await page.getByLabel("execution evidence reference").fill("Signed evidence");
      await page.getByLabel("completion outstanding items").fill("Pending follow-up");
      await page.getByLabel("completion incidents").fill("Incident to retain");
      const perform = page.getByRole("button", { name: lang === "es" ? "Registrar servicio realizado" : "Record physical completion", exact: true });
      const reference = "c9b611dc-ace9-4f00-892a-64fa07f62200";
      rejection = { status: 500, json: { code: "SERVICE_OPERATION_FAILED", supportReference: reference,
        message: "Technical SQL private-customer@example.test" } };
      const count = attempts.length;
      await perform.click();
      await page.getByRole("alert").waitFor();
      assert.match(await page.getByRole("alert").innerText(), lang === "es" ? /No se pudo confirmar el guardado/ : /save could not be confirmed/);
      assert.doesNotMatch(await page.locator("body").innerText(), /Technical SQL|private-customer/);
      assert.equal(await page.getByLabel(lang === "es" ? "Referencia de soporte" : "Support reference", { exact: true }).inputValue(), reference);
      await page.evaluate(`Object.defineProperty(navigator, "clipboard", { configurable: true,
        value: { writeText: async (value) => { window.copied = value; } } })`);
      await page.getByRole("button", { name: lang === "es" ? "Copiar referencia" : "Copy reference" }).click();
      assert.equal(await page.evaluate(() => (window as any).copied), reference);
      assert.equal(await perform.isDisabled(), true);
      assert.equal(attempts.length, count + 1, "completion is never retried automatically");
      const refresh = page.getByRole("button", { name: lang === "es" ? "Actualizar estado" : "Refresh state" });
      await refresh.click();
      await page.getByRole("alert").waitFor({ state: "hidden" });
      assert.equal(await page.getByLabel("execution evidence reference").inputValue(), "Signed evidence");
      assert.equal(await page.getByLabel("completion outstanding items").inputValue(), "Pending follow-up");
      assert.equal(await page.getByLabel("completion incidents").inputValue(), "Incident to retain");
      // Same payload after an uncertain failure retains its idempotency key.
      await perform.click(); await page.getByRole("alert").waitFor();
      assert.equal(attempts.at(-1).key, attempts[count].key);
      await refresh.click(); await page.getByRole("alert").waitFor({ state: "hidden" });
      rejection = { status: 409, stale: true, json: { code: "SERVICE_VERSION_CHANGED", message: "English technical version" } };
      await perform.click(); await page.getByRole("alert").waitFor();
      assert.match(await page.getByRole("alert").innerText(), lang === "es" ? /El servicio cambió/ : /service changed/);
      assert.equal(await perform.isDisabled(), true);
      await refresh.click(); await page.getByRole("alert").waitFor({ state: "hidden" });
      await page.locator(`[data-revision="${detail.preparation.version}"]`).waitFor();
      assert.equal(await page.getByLabel("completion incidents").inputValue(), "Incident to retain", "a changed server version cannot remount and erase the draft");
      rejection = undefined;
      await perform.click(); await page.getByTestId("physical-completion").waitFor();
      assert.equal(attempts.at(-1).expectedVersion, 1);
      await page.reload(); await page.getByTestId("physical-completion").waitFor();
      assert.match(await page.getByTestId("physical-completion").innerText(), /Pending follow-up/);
      assert.match(await page.getByTestId("physical-completion").innerText(), /Incident to retain/);
    }
    for (const [status, code, message] of [
      [403, "SERVICE_PERMISSION_REQUIRED", /Tu rol activo/],
      [503, "SERVICE_SETUP_REQUIRED", /Falta una protección/],
      [409, "SERVICE_CONFIRMATION_REQUIRED", /confirmación comercial verificada/],
      [409, "SERVICE_NOT_READY", /requisitos de ejecución/],
    ] as const) {
      reset(); detail.stage = "in_progress";
      rejection = { status, json: { code, message: "SQL secret" } };
      await page.goto(`${origin}/__service-preparation?lang=es&role=ops`);
      await page.getByLabel("execution evidence reference").fill("Retained evidence");
      await page.getByRole("button", { name: "Registrar servicio realizado", exact: true }).click();
      await page.getByRole("alert").waitFor();
      assert.match(await page.getByRole("alert").innerText(), message);
      assert.equal(await page.getByLabel("execution evidence reference").inputValue(), "Retained evidence");
    }
    reset(); detail.stage = "in_progress"; detail.preparation.completionBlocker = "SERVICE_CONFIRMATION_REQUIRED";
    await page.goto(`${origin}/__service-preparation?lang=es&role=ops`);
    await page.getByLabel("execution evidence reference").fill("Not eligible");
    assert.equal(await page.getByRole("button", { name: "Registrar servicio realizado", exact: true }).isDisabled(), true);
    assert.match(await page.getByTestId("service-preparation").innerText(), /avance administrativo no acredita/);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Synthetic preparation errors", errors, await page.locator("body").innerText());
    throw error;
  } finally { await browser.close(); await new Promise<void>(resolve => server.close(() => resolve())); await vite.close(); await rm(directory, { recursive: true, force: true }); }
});

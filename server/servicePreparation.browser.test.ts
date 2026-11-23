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
    assert.equal(attempts.filter(a => a.command === "perform").length, 2);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Synthetic preparation errors", errors, await page.locator("body").innerText());
    throw error;
  } finally { await browser.close(); await new Promise<void>(resolve => server.close(() => resolve())); await vite.close(); await rm(directory, { recursive: true, force: true }); }
});

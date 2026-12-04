import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import express from "express";
import { chromium } from "playwright";
import { initialServiceWorkingDetails } from "@shared/serviceWorkingDetails";
import { PLATFORM_CAPABILITIES as C } from "@shared/platformAdmin";

// Real dashboard and service page; synthetic, browser-only transport.
test("service journey compositions retain stage meaning, drafts and reachable controls", { timeout: 240_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "service-design-"));
  const app = express(), server = createServer(app);
  const vite = await (await import("vite")).createServer({
    cacheDir: path.join(directory, "vite"),
    optimizeDeps: { entries: [path.resolve("server/testSupport/paidHandoffBrowser.tsx")] },
    resolve: { alias: [{ find: /^@clerk\/react$/, replacement: path.resolve("server/testSupport/clerkBrowserFixture.tsx") }] },
    server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.get("/admin/dashboard/services/:id", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root" data-persistent-dashboard></div><script type="module" src="/@fs/${path.resolve("server/testSupport/paidHandoffBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.on("dialog", dialog => dialog.accept());
  const errors: string[] = [], writes: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  let stage = "confirmed", fail = false, identity = "operations";
  const service: any = {
    id: "design", serviceNumber: "USG-000814", quoteId: "source", quoteNumber: "COT-000814",
    customer: { fullName: "Cliente de demostración" }, customerName: "Cliente de demostración",
    snapshot: { contact: { name: "Cliente de demostración", email: "fixture@example.test", phone: "5511112222" },
      addresses: { from: "Origen guardado · Ciudad de México", to: "Destino guardado · Ciudad de México" },
      serviceStart: "2026-12-10T16:00:00.000Z", timezone: "America/Mexico_City",
      inventory: [{ id: "box", itemName: "Caja", quantity: 2 }] },
  };
  const working = initialServiceWorkingDetails(service, {});
  const preparation = {
    version: 1, workspaceAvailable: true, ready: true, workingDetails: working,
    nextResponsibleTeam: "operations_execution",
    sectionReview: { completed: false, missingSections: ["contact", "route", "inventory", "appointment", "allocation", "price"] },
    teams: { operations: { blockers: [] }, cx: { blockers: [] } },
  };
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    if (p === "/__fixture/provider-session") return route.fulfill({ json: { isLoaded: true, isSignedIn: true, sessionId: "synthetic" } });
    if (!p.startsWith("/api/")) return url.origin === origin ? route.continue() : route.abort();
    if (p === "/api/impersonate/current") return route.fulfill({ json: { user: { id: identity, fullName: "Personal de demostración", email: "staff@example.test", activePlatformRole: identity,
      roles: [{ role: "admin" }], effectivePermissions: [C.SERVICE_READ, C.SERVICE_OPERATIONS_EXECUTE, C.SERVICE_CX_PREPARE, C.SERVICE_OPERATIONS_PREPARE] } } });
    if (p === "/api/admin/services/design" || p === "/api/admin/services/other") return route.fulfill({ json: {
      service: { ...service, id: p.endsWith("/other") ? "other" : "design", stage }, preparation,
    } });
    if (p.includes("/commands/")) {
      writes.push(p);
      return route.fulfill({ status: 503, json: { message: "No se guardó. Conserva tu borrador y reintenta." } });
    }
    if (p === "/api/ustorage/branches") return route.fulfill({ json: { branches: [] } });
    if (p.endsWith("/partner-workspace")) return route.fulfill({ status: 409, json: { message: "No partner assignment in this fixture" } });
    if (p.endsWith("/dossier")) return route.fulfill({ json: { items: [], unavailable: [], total: 0, hasMore: false, canUpload: false } });
    if (fail) return route.fulfill({ status: 503, json: { message: "No disponible" } });
    return route.fulfill({ json: [] });
  });
  const goto = async (value: string, workspace = "admin-operations", id = "design") => {
    stage = value;
    await page.goto(`${origin}/admin/dashboard/services/${id}?workspace=${workspace}&lang=es`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.getByRole("tab", { name: "Espacio de etapa", exact: true }).waitFor().catch(async error => {
      console.error("Journey fixture", errors, await page.locator("body").innerText()); throw error;
    });
  };
  try {
    await mkdir("generated-artifacts/services-design", { recursive: true });
    for (const value of ["confirmed", "preparing", "en_route", "in_progress", "service_performed", "closed", "on_hold", "cancelled", "retained_custom_stage", "finished"]) {
      await goto(value);
      assert.equal(await page.getByRole("tab").count(), 4);
      assert.match(await page.locator("h1").innerText(), /USG-000814/);
      assert.match(await page.locator("body").innerText(), /COT-000814/);
      if (["en_route", "in_progress"].includes(value)) {
        await page.getByLabel("execution evidence reference", { exact: true }).fill("Borrador de evidencia");
        const button = page.getByTestId("service-preparation").getByRole("button").last();
        await button.click();
        await page.getByRole("alert").filter({ hasText: "Tu evidencia" }).waitFor();
        assert.equal(await page.getByLabel("execution evidence reference", { exact: true }).inputValue(), "Borrador de evidencia");
        await page.getByRole("tab", { name: "Todos los detalles", exact: true }).click();
        await page.getByRole("tab", { name: "Espacio de etapa", exact: true }).click();
        assert.equal(await page.getByLabel("execution evidence reference", { exact: true }).inputValue(), "Borrador de evidencia");
      }
      if (["confirmed", "preparing", "in_progress", "service_performed", "on_hold"].includes(value))
        await page.screenshot({ path: `generated-artifacts/services-design/${value}.jpg`, fullPage: true });
      for (const width of [390, 640]) {
        await page.setViewportSize({ width, height: 844 });
        if (width === 640) await page.evaluate(() => { document.documentElement.style.zoom = "2"; });
        await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${value} fits ${width}`);
        if (["en_route", "in_progress"].includes(value)) {
          const action = page.getByRole("button", { name: value === "in_progress" ? "Registrar servicio realizado" : "Registrar inicio real", exact: true });
          await action.scrollIntoViewIfNeeded();
          const geometry = await action.evaluate(el => ({ scroll: el.scrollHeight, height: el.clientHeight,
            top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom }));
          assert.ok(geometry.scroll <= geometry.height + 2, `execution label is not clipped at ${width}: ${JSON.stringify(geometry)}`);
          assert.ok(geometry.top >= 64 && geometry.bottom <= 845, `execution action is reachable at ${width}`);
        }
        if (width === 390 && value === "in_progress")
          await page.screenshot({ path: "generated-artifacts/services-design/execution-mobile.jpg" });
        await page.evaluate(() => { document.documentElement.style.zoom = ""; });
      }
      await page.setViewportSize({ width: 1440, height: 1050 });
    }
    identity = "cx";
    await goto("en_route", "admin-customer-care");
    assert.equal(await page.getByLabel("execution evidence reference").inputValue(), "");
    await page.getByLabel("execution evidence reference").fill("Solo este servicio");
    await goto("en_route", "admin-customer-care", "other");
    assert.equal(await page.getByLabel("execution evidence reference").inputValue(), "", "drafts never cross service identities");
    assert.equal(writes.length, 2, "inspecting stages and supporting destinations never sends commands");
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Journey fixture failure", errors, await page.locator("body").innerText());
    throw error;
  } finally {
    await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

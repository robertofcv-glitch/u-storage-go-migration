import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";

test("calculation tab shows initial and historical recalculations, paginates, retries and fits mobile", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "calculation-feed-"));
  const app = express(), server = createServer(app);
  const vite = await (await import("vite")).createServer({
    configFile: false, root: process.cwd(), cacheDir: path.join(directory, "vite-cache"),
    plugins: [(await import("@vitejs/plugin-react")).default(), (await import("@tailwindcss/vite")).default()],
    css: { postcss: { plugins: [] } },
    optimizeDeps: { entries: [path.resolve("client/src/pages/admin/AdminActivity.browser.fixture.tsx")] },
    resolve: { alias: {
      "@/components/layout/DashboardLayout": path.resolve("client/src/pages/admin/AdminActivity.browser.shell.tsx"),
      "@/lib/adminSidebar": path.resolve("client/src/pages/admin/AdminActivity.browser.shell.tsx"),
      "@": path.resolve("client/src"), "@shared": path.resolve("shared"),
    } },
    server: { middlewareMode: true, hmr: { server }, fs: { strict: false } }, appType: "custom",
  });
  app.get("/", async (_req, res) => res.type("html").send(await vite.transformIndexHtml("/", `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("client/src/pages/admin/AdminActivity.browser.fixture.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors: string[] = [], mutations: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const recalc = {
    source: "quote", id: "quote:recalc", action: "quote.estimate_recalculated", createdAt: "2026-11-23T12:00:00.000Z",
    quoteId: "quote-id", quoteNumber: "RK-CALC", actorId: "actor", actorName: "Original operator", failed: false,
    estimate: { low: 100, high: 130, currency: "MXN" }, previous: { low: 80, high: 104, currency: "MXN" },
    itemCount: 29, weightKg: 421, volumeM3: 3.51, truck: "Truck A", truckCount: 1, origin: "Saved pickup", destination: "Saved destination",
  };
  let fail = false;
  await page.route("**/api/**", async route => {
    if (route.request().method() !== "GET") mutations.push(route.request().method());
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/calculations")) {
      if (fail) return route.fulfill({ status: 503, json: { message: "Unavailable" } });
      const later = url.searchParams.get("offset") === "50";
      return route.fulfill({ json: later ? {
        logs: [{ ...recalc, id: "quote:failed", failed: true, estimate: null, actorId: null, actorName: null }], nextOffset: null,
      } : { logs: [recalc, { source: "activity", id: "initial", action: "estimate.calculated", createdAt: recalc.createdAt,
        details: { input: { itemCount: 1 }, loadRequirements: { totalVolume: 1, totalWeight: 2 }, result: { recommendedTruck: "Initial truck" } } }], nextOffset: 50 } });
    }
    return route.fulfill({ json: { logs: [] } });
  });
  try {
    await page.goto(`http://127.0.0.1:${address.port}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.getByTestId("tab-calculation-logs").click();
    const card = page.getByTestId("calc-log-quote:recalc");
    await card.locator("summary").click();
    assert.match(await card.innerText(), /RK-CALC.*Recálculo.*Original operator/s);
    assert.match(await card.innerText(), /29.*421 kg.*3[,.]51 m³/s);
    assert.match(await card.innerText(), /80 – 104 MXN/);
    assert.equal(await card.getByRole("link", { name: "Abrir cotización" }).getAttribute("href"), "/admin/dashboard/quotes/quote-id");
    assert.equal(await card.getByRole("button", { name: /vincul/i }).count(), 0, "recalculations cannot be relinked");
    await page.getByTestId("calc-log-initial").waitFor();
    await page.getByRole("button", { name: "Cargar más cálculos" }).click();
    const failed = page.getByTestId("calc-log-quote:failed");
    await failed.waitFor();
    assert.match(await failed.innerText(), /Recálculo fallido.*Autor no registrado.*No se generó/s);
    assert.equal(await page.getByRole("button", { name: "Cargar más cálculos" }).count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await card.evaluate(el => el.scrollWidth <= innerWidth), "expanded recalc card fits mobile");
    fail = true;
    await page.getByRole("button", { name: "Actualizar cálculos" }).click();
    await page.getByRole("alert").waitFor();
    assert.match(await page.getByRole("alert").innerText(), /No se pudieron cargar/);
    fail = false;
    await page.getByRole("button", { name: "Reintentar", exact: true }).click();
    await card.waitFor();
    assert.deepEqual(mutations, [], "browsing never writes or backfills");
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Fixture browser errors:", errors, "Visible text:", (await page.locator("body").innerText()).slice(0, 2000));
    throw error;
  } finally {
    await browser.close(); await vite.close(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

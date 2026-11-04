import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { chromium } from "playwright";
import { eq } from "drizzle-orm";
import { db, pool, closePricingDatabase } from "./db";
import { cities, countries, truckTypes, users, userRoles } from "@shared/schema";
import { storage } from "./storage";
import { requireAdmin, requirePlatformPermission } from "./authMiddleware";
import { saveCityGeneralPricing, saveCityTruckPricing } from "./cityPricingHandlers";

test("rendered city pricing saves, reopens, reloads and retains partial/failed drafts through real APIs", { timeout: 180000 }, async () => {
  const [admin] = await db.insert(users).values({ email: "pricing-browser@example.test" }).returning();
  await db.insert(userRoles).values({ userId: admin.id, role: "super_admin" });
  const [country] = await db.insert(countries).values({ code: "MX", name: "Mexico", nameEs: "México", currency: "MXN" }).returning();
  const [city] = await db.insert(cities).values({ countryId: country.id, name: "Ciudad de México" }).returning();
  const [truck] = await db.select().from(truckTypes).limit(1);
  const directory = await mkdtemp(path.join(tmpdir(), "city-pricing-browser-"));
  const app = express(), server = createServer(app);
  let denyGeneral = false, denyTruck = false, denyReads = false;
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = admin.id; req.session = { activePlatformRole: "super_admin" }; next();
  });
  app.use("/api/admin/cities", requireAdmin, requirePlatformPermission("module:settings"));
  app.get("/api/admin/countries", async (_req, res) => res.json(await storage.getAllCountries()));
  app.get("/api/admin/truck-types", async (_req, res) => res.json(await storage.getTruckTypes()));
  app.get("/api/admin/cities", async (_req, res) => res.json(await storage.getAllCities()));
  app.get("/api/admin/cities/:id/truck-pricing", async (req, res) => {
    if (denyReads) return res.status(503).json({ message: "Fixture read unavailable" });
    res.json(await storage.getCityTruckPricing(req.params.id));
  });
  app.put("/api/admin/cities/:id/pricing", (req, res, next) => {
    if (denyGeneral) return res.status(423).json({ message: "Escritura de precios no disponible." });
    next();
  }, saveCityGeneralPricing);
  app.post("/api/admin/cities/:cityId/truck-pricing", (req, res, next) => {
    if (denyTruck) return res.status(503).json({ message: "Tarifas no disponibles." });
    next();
  }, saveCityTruckPricing);
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ cacheDir: path.join(directory, "vite"), server: { middlewareMode: true, hmr: false }, appType: "custom",
    plugins: [{ name: "pricing-fixture-layout", enforce: "pre", load(id) {
      if (id.endsWith("/components/layout/DashboardLayout.tsx")) return "export function DashboardLayout({children}) { return children; }";
    } }] });
  app.get("/__pricing", async (req, res) => res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/cityPricingBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
  try {
    await page.goto(`http://127.0.0.1:${(server.address() as any).port}/__pricing`);
    const open = async () => {
      await page.getByRole("button", { name: "Precios", exact: true }).click();
      await page.getByRole("button", { name: "Guardar Todo" }).waitFor();
      await page.waitForFunction(() => !(Array.from(document.querySelectorAll("button")).find(e => e.textContent?.includes("Guardar Todo")) as HTMLButtonElement)?.disabled);
    };
    await open();
    const dialog = page.getByRole("dialog"), inputs = dialog.getByRole("spinbutton");
    await inputs.nth(0).fill("917.25");
    await inputs.nth(4).fill("7432.10"); await inputs.nth(5).fill("432.50"); await inputs.nth(6).fill("27.25");
    await page.getByRole("button", { name: "Guardar Todo" }).click();
    await page.getByText("Todos los precios guardados", { exact: true }).first().waitFor();
    assert.equal((await storage.getCity(city.id))!.extraMoverRate, "917.25");
    assert.equal((await storage.getCityTruckPricing(city.id))[0].baseRate, "7432.10");
    await page.getByRole("button", { name: "Cerrar", exact: true }).click();
    await open();
    assert.equal(await inputs.nth(0).inputValue(), "917.25");
    assert.equal(await inputs.nth(4).inputValue(), "7432.10");
    await page.reload(); await open();
    assert.equal(await inputs.nth(0).inputValue(), "917.25");
    denyGeneral = true;
    await inputs.nth(0).fill("918.25");
    await page.getByRole("button", { name: "Guardar Todo" }).click();
    await page.getByText("Escritura de precios no disponible.", { exact: true }).first().waitFor();
    assert.equal(await inputs.nth(0).inputValue(), "918.25");
    assert.equal((await storage.getCity(city.id))!.extraMoverRate, "917.25");
    denyGeneral = false; denyTruck = true;
    await inputs.nth(4).fill("8432.10");
    await page.getByRole("button", { name: "Guardar Todo" }).click();
    await page.getByText(/Guardado parcial: configuración general guardada; 0 de 1/).first().waitFor();
    assert.equal(await inputs.nth(4).inputValue(), "8432.10");
    assert.equal((await storage.getCity(city.id))!.extraMoverRate, "918.25");
    assert.equal((await storage.getCityTruckPricing(city.id))[0].baseRate, "7432.10");
    denyTruck = false;
    await Promise.all([
      page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/truck-pricing") && response.status() === 200),
      page.getByRole("button", { name: "Guardar Todo" }).click(),
    ]);
    assert.equal((await storage.getCityTruckPricing(city.id))[0].baseRate, "8432.10");
    await page.getByRole("button", { name: "Cerrar", exact: true }).click();
    denyReads = true;
    await page.getByRole("button", { name: "Precios", exact: true }).click();
    await page.getByText("No se pudieron cargar los precios", { exact: true }).first().waitFor();
    assert.equal(await page.getByRole("button", { name: "Guardar Todo" }).isDisabled(), true);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closePricingDatabase(); await pool.end();
    await rm(directory, { recursive: true, force: true });
  }
});

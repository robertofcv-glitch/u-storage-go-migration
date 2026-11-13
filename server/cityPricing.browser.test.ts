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
import { cities, countries, cityTruckPricing, truckTypes, users, userRoles } from "@shared/schema";
import { storage } from "./storage";
import { requireAdmin, requirePlatformPermission } from "./authMiddleware";
import { saveCityGeneralPricing, saveCityTruckPricing, saveCityTruckActivation } from "./cityPricingHandlers";

test("rendered city pricing saves, reopens, reloads and retains partial/failed drafts through real APIs", { timeout: 180000 }, async () => {
  const [admin] = await db.insert(users).values({ email: "pricing-browser@example.test" }).returning();
  await db.insert(userRoles).values({ userId: admin.id, role: "super_admin" });
  const [country] = await db.insert(countries).values({ code: "MX", name: "Mexico", nameEs: "México", currency: "MXN" }).returning();
  const [city] = await db.insert(cities).values({ countryId: country.id, name: "Ciudad de México" }).returning();
  const [truck] = await db.select().from(truckTypes).limit(1);
  const directory = await mkdtemp(path.join(tmpdir(), "city-pricing-browser-"));
  const app = express(), server = createServer(app);
  let denyGeneral = false, denyTruck = false, denyReads = false, denyActivation = false;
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
  app.put("/api/admin/cities/:cityId/truck-activation", (_req, res, next) => {
    if (denyActivation) return res.status(503).json({ message: "Fixture save unavailable" });
    next();
  }, saveCityTruckActivation);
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
    await page.getByRole("button", { name: "Cerrar", exact: true }).click();
    denyReads = false;
    const [otherCity] = await db.insert(cities).values({ countryId: country.id, name: "Puebla" }).returning();
    await db.insert(cityTruckPricing).values({ cityId: otherCity.id, truckTypeId: truck.id,
      baseRate: "456", hourlyRate: "30", perKmRate: "7", quotingEnabled: true });
    const [unpriced, blocked] = await db.insert(truckTypes).values([
      { name: "Unpriced", nameEs: "Sin tarifa", capacityTons: "5", capacityKg: 5000, baseRate: "1", hourlyRate: "1", perKmRate: "1" },
      { name: "Blocked", nameEs: "Bloqueado global", capacityTons: "10", capacityKg: 10000, baseRate: "1", hourlyRate: "1", perKmRate: "1", isActive: false },
    ]).returning();
    await db.insert(cityTruckPricing).values({ cityId: city.id, truckTypeId: blocked.id,
      baseRate: "999", hourlyRate: "30", perKmRate: "7", quotingEnabled: false });
    await page.reload();
    const cityMenu = page.getByRole("button", { name: `Tipos de camión para ${city.name}`, exact: true });
    const openMenu = async () => {
      await cityMenu.click();
      await page.getByText("Configuración guardada", { exact: true }).waitFor();
    };
    const checkbox = () => page.getByRole("checkbox", { name: new RegExp(truck.nameEs) });
    await openMenu();
    assert.equal(await checkbox().isChecked(), false, "saving new tariffs does not activate them");
    assert.equal(await page.getByRole("checkbox", { name: /Sin tarifa/ }).isDisabled(), true);
    assert.equal(await page.getByRole("checkbox", { name: /Bloqueado global/ }).isDisabled(), true);
    await page.getByText("Configura precios antes de activar.", { exact: true }).waitFor();
    await checkbox().focus(); await page.keyboard.press("Space");
    await page.getByText("Cambios sin guardar", { exact: true }).waitFor();
    const saveSelection = async () => {
      const response = page.waitForResponse(r => r.request().method() === "PUT" && r.url().endsWith("/truck-activation"));
      await page.getByRole("button", { name: "Guardar selección", exact: true }).click();
      return response;
    };
    assert.equal((await saveSelection()).status(), 200);
    await page.getByText("Configuración guardada", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await openMenu();
    assert.equal(await checkbox().isChecked(), true);
    await page.reload(); await openMenu();
    assert.equal(await checkbox().isChecked(), true);
    assert.equal((await storage.getCityTruckPricing(otherCity.id))[0].quotingEnabled, true);
    denyActivation = true;
    await checkbox().uncheck();
    assert.equal((await saveSelection()).status(), 503);
    await page.getByText(/No se pudo confirmar el guardado/).waitFor();
    assert.equal(await checkbox().isChecked(), false, "failed saves retain the unsaved draft");
    assert.equal((await storage.getCityTruckPricing(city.id)).find(row => row.truckTypeId === truck.id)!.quotingEnabled, true);
    await page.keyboard.press("Escape"); denyActivation = false;
    await openMenu(); assert.equal(await checkbox().isChecked(), true);
    await checkbox().uncheck(); assert.equal((await saveSelection()).status(), 200);
    await page.getByText("Configuración guardada", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    denyReads = true;
    await cityMenu.click();
    await page.getByRole("alert").getByText("No se pudo cargar la configuración guardada.").waitFor();
    assert.equal(await page.getByRole("button", { name: "Guardar selección" }).count(), 0);
    denyReads = false;
    await page.getByRole("button", { name: "Reintentar", exact: true }).click();
    await page.getByText("Configuración guardada", { exact: true }).waitFor();
    assert.equal(await checkbox().isChecked(), false);
    await page.getByRole("button", { name: "Configurar precios", exact: true }).click();
    const priceDialog = page.getByRole("dialog", { name: `Precios - ${city.name}`, exact: true });
    await priceDialog.waitFor();
    await page.waitForFunction(() => !(Array.from(document.querySelectorAll("button")).find(e => e.textContent?.includes("Guardar Todo")) as HTMLButtonElement)?.disabled);
    await priceDialog.getByText("Bloqueado global", { exact: true }).waitFor();
    // Inactive tariffs remain editable, including globally blocked types.
    assert.equal(await priceDialog.getByRole("spinbutton").nth(4).inputValue(), "8432.10");
    await page.getByRole("button", { name: "Cerrar", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await openMenu();
    const bounds = await page.getByRole("dialog", { name: `Configuración de camiones: ${city.name}` }).boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 391);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await page.keyboard.press("Escape");
    assert.equal((await storage.getCityTruckPricing(city.id)).find(row => row.truckTypeId === truck.id)!.quotingEnabled, false);
    assert.equal((await storage.getCityTruckPricing(otherCity.id))[0].baseRate, "456.00");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closePricingDatabase(); await pool.end();
    await rm(directory, { recursive: true, force: true });
  }
});

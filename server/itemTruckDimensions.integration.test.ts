import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { eq } from "drizzle-orm";
import { db, pool, closePricingDatabase } from "./db";
import { users, userRoles, truckTypes, inventoryCategories, quotes, inventoryItems } from "@shared/schema";
import { requireAdmin } from "./authMiddleware";
import { createInventoryCategoryHandler, updateInventoryCategoryHandler, createTruckTypeHandler, updateTruckTypeHandler } from "./catalogDimensionHandlers";
import { ensureItemTruckDimensions, missingItemTruckDimensionColumns, ItemTruckDimensionsUnavailableError } from "./services/itemTruckDimensionsInstall";
import { SUGGESTED_TRUCK_DIMENSIONS } from "@shared/catalogDimensions";
import { buildOversizedItemRequirements, evaluateTruckEligibility } from "@shared/vehicleFit";
import { storage } from "./storage";

const DIMENSION_COLUMNS = {
  inventory_categories: ["est_length_m", "est_width_m", "est_height_m", "must_stay_upright", "dimensions_source"],
  truck_types: ["cargo_length_m", "cargo_width_m", "cargo_height_m", "door_width_m", "door_height_m", "dimensions_source"],
  inventory_items: ["measured_length_m", "measured_width_m", "measured_height_m"],
};

async function dropDimensionColumns() {
  for (const [table, columns] of Object.entries(DIMENSION_COLUMNS))
    await pool.query(`ALTER TABLE ${table} ${columns.map(column => `DROP COLUMN IF EXISTS ${column}`).join(", ")}`);
}

test("startup install adds the columns, fills suggestions once and never overwrites admin values", { timeout: 60000 }, async () => {
  // Rows that exist before the feature (a database predating these columns).
  const [legacyTruck] = await db.insert(truckTypes).values({ name: "0.75 Ton", nameEs: "0.75 Toneladas", capacityTons: "0.75",
    capacityKg: 750, capacityM3: "5", baseRate: "1200", hourlyRate: "300", perKmRate: "8" }).returning();
  const [bigTruck] = await db.insert(truckTypes).values({ name: "1.5 Ton", nameEs: "1.5 Toneladas", capacityTons: "1.5",
    capacityKg: 1500, capacityM3: "12", baseRate: "1800", hourlyRate: "400", perKmRate: "10" }).returning();
  const [customTruck] = await db.insert(truckTypes).values({ name: "Custom van", nameEs: "Camioneta", capacityTons: "1",
    capacityKg: 1000, capacityM3: "8", baseRate: "1", hourlyRate: "1", perKmRate: "1" }).returning();
  await db.insert(inventoryCategories).values([
    { key: "sofas_large", labelEs: "Salas grandes", labelEn: "Large sofas", avgWeightKg: "80" },
    { key: "appliances_large", labelEs: "Electrodomésticos grandes", labelEn: "Large appliances" },
    { key: "storage", labelEs: "Roperos", labelEn: "Storage" },
    { key: "boxes", labelEs: "Cajas", labelEn: "Boxes" },
  ]);
  const [quote] = await db.insert(quotes).values({ fromAddress: "Origen", toAddress: "Destino", homeSize: "medium",
    serviceMode: "general_point_to_point", estimatedCost: "1234", estimatedCostHigh: "2345", workflowStatus: "confirmed" })
    .returning().catch(error => { throw error.cause || error; });
  await db.insert(inventoryItems).values({ quoteId: quote.id, itemName: "Sala seccional", quantity: 1, category: "sofas_large", room: "sala" });
  const quoteBefore = await pool.query("SELECT estimated_cost, estimated_cost_high, workflow_status FROM quotes WHERE id = $1", [quote.id]);
  const truckRatesBefore = await pool.query("SELECT id, base_rate, hourly_rate, per_km_rate, capacity_m3 FROM truck_types ORDER BY id");

  await dropDimensionColumns();
  assert.equal((await missingItemTruckDimensionColumns(pool)).length, 14);

  await ensureItemTruckDimensions();
  assert.deepEqual(await missingItemTruckDimensionColumns(pool), []);
  const trucks = await storage.getTruckTypes();
  const small = trucks.find(truck => truck.id === legacyTruck.id)!;
  assert.equal(small.cargoLengthM, "2.40");
  assert.equal(small.cargoWidthM, "1.60");
  assert.equal(small.cargoHeightM, "1.50");
  assert.equal(small.doorWidthM, null);
  assert.equal(small.dimensionsSource, "suggested");
  const custom = trucks.find(truck => truck.id === customTruck.id)!;
  assert.equal(custom.cargoLengthM, null);
  assert.equal(custom.dimensionsSource, null);
  const categories = await storage.getInventoryCategories();
  const fridge = categories.find(category => category.key === "appliances_large")!;
  assert.equal(fridge.mustStayUpright, true);
  assert.equal(fridge.estHeightM, "1.80");
  assert.equal(fridge.dimensionsSource, "suggested");
  const boxes = categories.find(category => category.key === "boxes")!;
  assert.equal(boxes.estLengthM, null);
  assert.equal(boxes.dimensionsSource, null);
  const [item] = await db.select().from(inventoryItems).where(eq(inventoryItems.quoteId, quote.id));
  assert.equal(item.measuredLengthM, null);

  // The shared fit rule reads the installed data: the sectional rules out the 0.75 Ton.
  const fit = evaluateTruckEligibility(buildOversizedItemRequirements([item], categories), trucks);
  assert.ok(!fit.eligibleTruckIds.includes(legacyTruck.id));
  assert.ok(fit.eligibleTruckIds.includes(bigTruck.id));
  assert.ok(fit.eligibleTruckIds.includes(customTruck.id), "a truck without dimensions has no size limit");

  // Admin API: validation, admin marker, unchanged re-save keeps the suggestion label.
  const [admin, client] = await db.insert(users).values([{ email: "dimensions-admin@example.test" }, { email: "dimensions-client@example.test" }]).returning();
  await db.insert(userRoles).values([{ userId: admin.id, role: "super_admin" }, { userId: client.id, role: "client" }]);
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-denied") ? client.id : admin.id;
    req.session = { activePlatformRole: "super_admin" }; next();
  });
  app.post("/categories", requireAdmin, createInventoryCategoryHandler);
  app.put("/categories/:id", requireAdmin, updateInventoryCategoryHandler);
  app.post("/trucks", requireAdmin, createTruckTypeHandler);
  app.put("/trucks/:id", requireAdmin, updateTruckTypeHandler);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const send = (method: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  try {
    assert.equal((await send("PUT", `/trucks/${small.id}`, { cargoLengthM: "3.1" }, { "x-denied": "1" })).status, 403);
    const invalid = await send("PUT", `/trucks/${small.id}`, { cargoLengthM: "-1", doorWidthM: "abc" });
    assert.equal(invalid.status, 400);
    assert.deepEqual((await invalid.json()).issues.map((issue: any) => issue.field), ["cargoLengthM", "doorWidthM"]);
    const doorTooWide = await send("PUT", `/trucks/${small.id}`, { doorWidthM: "1.70" });
    assert.equal(doorTooWide.status, 400);
    assert.match((await doorTooWide.json()).message, /doorWidthM cannot exceed the cargo width/);
    assert.equal((await send("PUT", `/trucks/${small.id}`, { dimensionsSource: "suggested", name: "0.75 Ton",
      cargoLengthM: "2.40", cargoWidthM: "1.60", cargoHeightM: "1.50", doorWidthM: null, doorHeightM: null })).status, 200);
    assert.equal((await storage.getTruckType(small.id))!.dimensionsSource, "suggested", "unchanged values keep the suggestion label");
    const edited = await send("PUT", `/trucks/${small.id}`, { cargoLengthM: "2.5", doorWidthM: "1.4", doorHeightM: "1.4" });
    assert.equal(edited.status, 200);
    const editedRow = (await storage.getTruckType(small.id))!;
    assert.deepEqual([editedRow.cargoLengthM, editedRow.doorWidthM, editedRow.doorHeightM, editedRow.dimensionsSource], ["2.50", "1.40", "1.40", "admin"]);
    // Deliberately clearing a suggested value marks it admin, so the installer never refills it.
    assert.equal((await send("PUT", `/trucks/${bigTruck.id}`, { cargoHeightM: "" })).status, 200);
    const created = await send("POST", "/trucks", { name: "Fixture created", nameEs: "Creado", capacityTons: "2", capacityKg: 2000,
      baseRate: "1", hourlyRate: "1", perKmRate: "1", cargoLengthM: "3.3", dimensionsSource: "suggested" });
    assert.equal(created.status, 200);
    assert.equal((await created.json()).dimensionsSource, "admin");

    const storage_ = categories.find(category => category.key === "storage")!;
    const badCategory = await send("PUT", `/categories/${storage_.id}`, { estLengthM: "11", mustStayUpright: "yes" });
    assert.equal(badCategory.status, 400);
    assert.equal((await send("PUT", `/categories/${storage_.id}`, { isActive: false })).status, 200);
    assert.equal((await storage.getInventoryCategories()).find(category => category.id === storage_.id)!.dimensionsSource, "suggested");
    assert.equal((await send("PUT", `/categories/${storage_.id}`, { estHeightM: "2.2", mustStayUpright: true })).status, 200);
    const sofa = categories.find(category => category.key === "sofas_large")!;
    assert.equal((await send("PUT", `/categories/${sofa.id}`, { estLengthM: null, estWidthM: null, estHeightM: null })).status, 200);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }

  // Repeat install (next republish): admin values and cleared values survive.
  await ensureItemTruckDimensions();
  const after = await storage.getTruckTypes();
  const smallAfter = after.find(truck => truck.id === legacyTruck.id)!;
  assert.deepEqual([smallAfter.cargoLengthM, smallAfter.doorWidthM, smallAfter.dimensionsSource], ["2.50", "1.40", "admin"]);
  const bigAfter = after.find(truck => truck.id === bigTruck.id)!;
  assert.deepEqual([bigAfter.cargoLengthM, bigAfter.cargoHeightM, bigAfter.dimensionsSource],
    [SUGGESTED_TRUCK_DIMENSIONS["1.5 Ton"].cargoLengthM, null, "admin"]);
  const categoriesAfter = await storage.getInventoryCategories();
  const storageAfter = categoriesAfter.find(category => category.key === "storage")!;
  assert.deepEqual([storageAfter.estLengthM, storageAfter.estHeightM, storageAfter.mustStayUpright, storageAfter.dimensionsSource],
    ["1.20", "2.20", true, "admin"]);
  const sofaAfter = categoriesAfter.find(category => category.key === "sofas_large")!;
  assert.deepEqual([sofaAfter.estLengthM, sofaAfter.dimensionsSource], [null, "admin"]);

  // Quotes, rates and capacities are untouched by install and edits.
  assert.deepEqual((await pool.query("SELECT estimated_cost, estimated_cost_high, workflow_status FROM quotes WHERE id = $1", [quote.id])).rows, quoteBefore.rows);
  const ratesAfter = await pool.query("SELECT id, base_rate, hourly_rate, per_km_rate, capacity_m3 FROM truck_types WHERE id = ANY($1::varchar[]) ORDER BY id",
    [truckRatesBefore.rows.map((row: any) => row.id)]);
  assert.deepEqual(ratesAfter.rows, truckRatesBefore.rows);
});

test("a failed install stops clearly and leaves nothing half-installed", { timeout: 30000 }, async () => {
  await dropDimensionColumns();
  // An incompatible pre-existing column makes the reviewed migration fail.
  await pool.query("ALTER TABLE truck_types ADD COLUMN door_height_m boolean");
  await assert.rejects(() => ensureItemTruckDimensions({ attempts: 1 }));
  // The whole transaction rolled back: no partial columns, so readiness reports exactly what is missing.
  const missing = await missingItemTruckDimensionColumns(pool);
  assert.equal(missing.length, 13);
  assert.ok(missing.includes("truck_types.cargo_length_m"));
  const error = new ItemTruckDimensionsUnavailableError(missing);
  assert.equal(error.code, "ITEM_TRUCK_DIMENSIONS_UNAVAILABLE");
  assert.match(error.message, /not installed \(missing: inventory_categories\.est_length_m/);
});

test.after(async () => { await closePricingDatabase().catch(() => undefined); await pool.end(); });

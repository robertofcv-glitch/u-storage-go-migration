import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { eq } from "drizzle-orm";
import { db, pool, getAccountDatabase, closeAccountDatabase, closePricingDatabase, persistCityPricing } from "./db";
import { activityLogs, cities, cityTruckPricing, countries, truckTypes, users, userRoles, platformRoles, platformRoleModules } from "@shared/schema";
import { requireAdmin, requirePlatformPermission } from "./authMiddleware";
import { updateCityPricing, saveCityGeneralPricing, saveCityTruckPricing, cityPricingFailure } from "./cityPricingHandlers";

test("pricing-only writes persist with attribution while general writes remain read-only", async () => {
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  pool.options.options = "-c default_transaction_read_only=on";
  const setup = getAccountDatabase();
  const [admin, client] = await setup.insert(users).values([
    { email: "pricing-admin@example.test" }, { email: "pricing-client@example.test" },
  ]).returning();
  await setup.insert(userRoles).values([{ userId: admin.id, role: "super_admin" }, { userId: client.id, role: "client" }]);
  const [limited] = await setup.insert(users).values({ email: "pricing-limited@example.test" }).returning();
  const [role] = await setup.insert(platformRoles).values({ slug: "pricing-limited", name: "Pricing limited" }).returning();
  await setup.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:pricing" });
  await setup.insert(userRoles).values({ userId: limited.id, role: role.slug });
  const [country] = await setup.insert(countries).values({ code: "ZZ", name: "Synthetic", nameEs: "Synthetic", currency: "MXN" }).returning();
  const [city] = await setup.insert(cities).values({ name: "Pricing fixture", countryId: country.id }).returning();
  const [truck] = await setup.insert(truckTypes).values({ name: "Fixture", nameEs: "Fixture", capacityTons: "1", capacityKg: 1000,
    baseRate: "100", hourlyRate: "50", perKmRate: "10" }).returning();
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-fixture-client") === "limited" ? limited.id : req.header("x-fixture-client") ? client.id : admin.id;
    req.session = { activePlatformRole: req.header("x-fixture-client") === "limited" ? role.slug : "super_admin" }; next();
  });
  app.use("/api/admin/cities", requireAdmin, requirePlatformPermission("module:settings"));
  app.put("/api/admin/cities/:id", requireAdmin, updateCityPricing);
  app.put("/api/admin/cities/:id/pricing", requireAdmin, saveCityGeneralPricing);
  app.post("/api/admin/cities/:cityId/truck-pricing", requireAdmin, saveCityTruckPricing);
  app.post("/__fixture/other-error", requireAdmin, (_req, res) =>
    cityPricingFailure(res, Object.assign(new Error("Sensitive query details must not escape"), { code: "42P01" }), "/__fixture/other-error"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const request = (url: string, method: string, body: object, denied: boolean | string = false) => fetch(base + url, {
    method, headers: { "content-type": "application/json", ...(denied ? { "x-fixture-client": String(denied) } : {}) },
    body: JSON.stringify(body),
  });
  try {
    const url = `/api/admin/cities/${city.id}`;
    const rejectedCity = await request(url, "PUT", { extraMoverRate: "999.00" });
    assert.equal(rejectedCity.status, 423, await rejectedCity.clone().text());
    assert.equal((await rejectedCity.json()).code, "CONFIGURATION_READ_ONLY");
    const truckBody = { truckTypeId: truck.id, baseRate: "100", hourlyRate: "50", perKmRate: "10" };
    const savedGeneral = await request(`${url}/pricing`, "PUT", { extraMoverRate: "917.25", moverHourlyRate: "321.75", complicatedMoveMultiplier: "1.47", defaultDistanceKm: "23.50" });
    assert.equal(savedGeneral.status, 200, await savedGeneral.clone().text());
    assert.equal((await savedGeneral.json()).extraMoverRate, "917.25");
    const savedTruck = await request(`${url}/truck-pricing`, "POST", truckBody);
    assert.equal(savedTruck.status, 200, await savedTruck.clone().text());
    await Promise.all([1, 2, 3].map(() => request(`${url}/truck-pricing`, "POST", { ...truckBody, baseRate: "7432.10" })));
    assert.equal((await request(url, "PUT", { extraMoverRate: "999.00" }, true)).status, 403);
    assert.equal((await request(`${url}/truck-pricing`, "POST", truckBody, true)).status, 403);
    assert.equal((await request(`${url}/pricing`, "PUT", { extraMoverRate: "1" }, "limited")).status, 403);
    for (const field of ["name", "countryId", "isActive", "timezone", "state", "coverage", "updatedAt"]) {
      assert.equal((await request(`${url}/pricing`, "PUT", { extraMoverRate: "1", [field]: "forbidden" })).status, 400);
    }
    assert.equal((await request(`${url}/truck-pricing`, "POST", { ...truckBody, cityId: "another" })).status, 400);
    for (const value of ["-1", "NaN", "Infinity", "1.001", "100000000", ""]) {
      assert.equal((await request(`${url}/pricing`, "PUT", { extraMoverRate: value })).status, 400);
    }
    assert.equal((await request(`${url}/truck-pricing`, "POST", { ...truckBody, includedMovers: 0 })).status, 400);
    assert.equal((await request("/api/admin/cities/missing/pricing", "PUT", { extraMoverRate: "1" })).status, 404);
    await assert.rejects(persistCityPricing({} as any, city.id, "general", { extraMoverRate: "1" }), { status: 401 });
    await assert.rejects(persistCityPricing({ clerkLocalUserId: limited.id, session: { activePlatformRole: role.slug } } as any,
      city.id, "general", { extraMoverRate: "1" }), { status: 403 });
    assert.equal((await request(url, "PUT", { isActive: "invalid" })).status, 400);
    const other = await request("/__fixture/other-error", "POST", {});
    assert.equal(other.status, 500, "unrelated database failures must not be reclassified as read-only");
    assert.equal((await other.text()).includes("Sensitive query"), false);
    const [after] = await db.select().from(cities).where(eq(cities.id, city.id));
    assert.equal(after.extraMoverRate, "917.25");
    assert.equal(after.name, city.name);
    assert.equal(after.isActive, city.isActive);
    const truckRows = await db.select().from(cityTruckPricing).where(eq(cityTruckPricing.cityId, city.id));
    assert.equal(truckRows.length, 1);
    assert.equal(truckRows[0].baseRate, "7432.10");
    const audit = await db.select().from(activityLogs).where(eq(activityLogs.entityId, city.id));
    assert.equal(audit.length, 5);
    assert.ok(audit.every(row => row.userId === admin.id && row.actorRole === "super_admin"));
    // A writer outage is never reported as success. Both pricing and its audit
    // roll back together, and unrelated database errors retain their own status.
    await setup.execute((await import("drizzle-orm")).sql.raw(`CREATE FUNCTION reject_pricing_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'private fixture details' USING ERRCODE='25006'; END $$;
      CREATE TRIGGER reject_pricing_fixture BEFORE UPDATE ON cities FOR EACH ROW EXECUTE FUNCTION reject_pricing_fixture();`));
    const unavailable = await request(`${url}/pricing`, "PUT", { extraMoverRate: "1" });
    assert.equal(unavailable.status, 423);
    assert.equal((await unavailable.json()).code, "CONFIGURATION_READ_ONLY");
    assert.equal((await db.select().from(cities).where(eq(cities.id, city.id)))[0].extraMoverRate, "917.25");
    await setup.execute((await import("drizzle-orm")).sql.raw("DROP TRIGGER reject_pricing_fixture ON cities"));
    await setup.execute((await import("drizzle-orm")).sql.raw("ALTER TABLE activity_logs RENAME TO fixture_unavailable_audit"));
    assert.equal((await request(`${url}/pricing`, "PUT", { extraMoverRate: "2" })).status, 503,
      "missing policy audit history makes current role verification unavailable, not a legacy fallback");
    assert.equal((await db.select().from(cities).where(eq(cities.id, city.id)))[0].extraMoverRate, "917.25");
    await setup.execute((await import("drizzle-orm")).sql.raw("ALTER TABLE fixture_unavailable_audit RENAME TO activity_logs"));
    await assert.rejects(db.update(cities).set({ name: "Ambient write must fail" }).where(eq(cities.id, city.id)),
      error => (error as any).cause?.code === "25006" || (error as any).code === "25006");
    assert.equal((await pool.query("SHOW transaction_read_only")).rows[0].transaction_read_only, "on");
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await closePricingDatabase(); await closeAccountDatabase(); await pool.end();
  }
});

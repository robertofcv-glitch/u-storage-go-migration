import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { eq } from "drizzle-orm";
import { db, pool, getAccountDatabase, closeAccountDatabase } from "./db";
import { cities, cityTruckPricing, countries, truckTypes, users, userRoles } from "@shared/schema";
import { requireAdmin } from "./authMiddleware";
import { updateCityPricing, saveCityTruckPricing, cityPricingFailure } from "./cityPricingHandlers";

test("city pricing reports deliberate read-only rejections without granting write access or hiding other failures", async () => {
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  pool.options.options = "-c default_transaction_read_only=on";
  const setup = getAccountDatabase();
  const [admin, client] = await setup.insert(users).values([
    { email: "pricing-admin@example.test" }, { email: "pricing-client@example.test" },
  ]).returning();
  await setup.insert(userRoles).values([{ userId: admin.id, role: "super_admin" }, { userId: client.id, role: "client" }]);
  const [country] = await setup.insert(countries).values({ code: "ZZ", name: "Synthetic", nameEs: "Synthetic", currency: "MXN" }).returning();
  const [city] = await setup.insert(cities).values({ name: "Pricing fixture", countryId: country.id }).returning();
  const [truck] = await setup.insert(truckTypes).values({ name: "Fixture", nameEs: "Fixture", capacityTons: "1", capacityKg: 1000,
    baseRate: "100", hourlyRate: "50", perKmRate: "10" }).returning();
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-fixture-client") ? client.id : admin.id;
    req.session = { activePlatformRole: "super_admin" }; next();
  });
  app.put("/api/admin/cities/:id", requireAdmin, updateCityPricing);
  app.post("/api/admin/cities/:cityId/truck-pricing", requireAdmin, saveCityTruckPricing);
  app.post("/__fixture/other-error", requireAdmin, (_req, res) =>
    cityPricingFailure(res, Object.assign(new Error("Sensitive query details must not escape"), { code: "42P01" }), "/__fixture/other-error"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const request = (url: string, method: string, body: object, denied = false) => fetch(base + url, {
    method, headers: { "content-type": "application/json", ...(denied ? { "x-fixture-client": "true" } : {}) },
    body: JSON.stringify(body),
  });
  try {
    const url = `/api/admin/cities/${city.id}`;
    const rejectedCity = await request(url, "PUT", { extraMoverRate: "999.00" });
    assert.equal(rejectedCity.status, 423, await rejectedCity.clone().text());
    assert.equal((await rejectedCity.json()).code, "CONFIGURATION_READ_ONLY");
    const truckBody = { truckTypeId: truck.id, baseRate: "100", hourlyRate: "50", perKmRate: "10" };
    const rejectedTruck = await request(`${url}/truck-pricing`, "POST", truckBody);
    assert.equal(rejectedTruck.status, 423);
    assert.equal((await rejectedTruck.json()).code, "CONFIGURATION_READ_ONLY");
    assert.equal((await request(url, "PUT", { extraMoverRate: "999.00" }, true)).status, 403);
    assert.equal((await request(`${url}/truck-pricing`, "POST", truckBody, true)).status, 403);
    assert.equal((await request(url, "PUT", { isActive: "invalid" })).status, 400);
    const other = await request("/__fixture/other-error", "POST", {});
    assert.equal(other.status, 500, "unrelated database failures must not be reclassified as read-only");
    assert.equal((await other.text()).includes("Sensitive query"), false);
    const [after] = await db.select().from(cities).where(eq(cities.id, city.id));
    assert.equal(after.extraMoverRate, city.extraMoverRate);
    assert.equal((await db.select().from(cityTruckPricing).where(eq(cityTruckPricing.cityId, city.id))).length, 0);
    assert.equal((await pool.query("SHOW transaction_read_only")).rows[0].transaction_read_only, "on");
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await closeAccountDatabase(); await pool.end();
  }
});

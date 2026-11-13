import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { eq, sql } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { db, pool, closePricingDatabase, persistCityPricing } from "./db";
import { cities, cityTruckPricing, countries, truckTypes, users, userRoles, quotes, activityLogs,
  moverProfiles, partnerVehicles, dispatchAssignments, quoteOfferRevisions } from "@shared/schema";
import { requireAdmin, requirePlatformPermission } from "./authMiddleware";
import { saveCityTruckActivation, saveCityTruckPricing } from "./cityPricingHandlers";
import { ensureCityTruckQuoting } from "./services/cityTruckQuotingInstall";
import { storage } from "./storage";

test("ordered legacy install and city activation preserve tariffs, identity and historical evidence", async () => {
  const [admin, client] = await db.insert(users).values([
    { email: "activation-admin@example.test" }, { email: "activation-client@example.test" },
  ]).returning();
  await db.insert(userRoles).values([{ userId: admin.id, role: "super_admin" }, { userId: client.id, role: "client" }]);
  const [country] = await db.insert(countries).values({ code: "MX", name: "Mexico", nameEs: "México", currency: "MXN" }).returning();
  const [cdmx, puebla] = await db.insert(cities).values([
    { name: "Ciudad de México", countryId: country.id }, { name: "Puebla", countryId: country.id },
  ]).returning();
  const [truck, unpriced, newer] = await db.insert(truckTypes).values(
    ["Retained", "Unpriced", "New"].map(name => ({ name, nameEs: name, capacityTons: "1", capacityKg: 1000,
      capacityM3: "10", baseRate: "9999", hourlyRate: "999", perKmRate: "999" })),
  ).returning();
  const [quote] = await db.insert(quotes).values({ fromAddress: "Historical origin", toAddress: "Historical destination",
    homeSize: "medium", serviceMode: "general_point_to_point", estimatedCost: "1234",
    estimatedCostHigh: "2345", workflowStatus: "confirmed" }).returning().catch(error => { throw error.cause || error; });
  const beforeQuote = await storage.getQuote(quote.id);
  const [partner] = await db.insert(moverProfiles).values({ userId: admin.id, companyName: "Synthetic retained Mover" }).returning();
  const [vehicle] = await db.insert(partnerVehicles).values({
    moverProfileId: partner.id, name: "Historical vehicle", truckTypeId: truck.id,
  }).returning();
  const [assignment] = await db.insert(dispatchAssignments).values({
    quoteId: quote.id, moverProfileId: partner.id, status: "accepted",
    startsAt: new Date("2030-01-01T15:00:00Z"), endsAt: new Date("2030-01-01T19:00:00Z"),
  }).returning();
  const [offer] = await db.insert(quoteOfferRevisions).values({
    quoteId: quote.id, version: 1, amount: "2345", snapshot: { truckTypeId: truck.id, estimatedCost: 1234 },
  }).returning();
  // Model a database predating this feature (and Publish's nullable-column bridge).
  await pool.query("ALTER TABLE city_truck_pricing DROP COLUMN quoting_enabled");
  await pool.query(`INSERT INTO city_truck_pricing (city_id, truck_type_id, base_rate, hourly_rate, per_km_rate)
    VALUES ($1,$3,100,20,5),($2,$3,200,30,6)`, [cdmx.id, puebla.id, truck.id]);
  await ensureCityTruckQuoting();
  assert.equal((await storage.getCityTruckPricing(cdmx.id))[0].quotingEnabled, true);
  assert.equal((await storage.getResolvedPricing("CDMX", "MX")).truckPricing[0].baseRate, 100);
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.header("x-denied") ? client.id : admin.id;
    req.session = { activePlatformRole: "super_admin" }; next();
  });
  app.use("/cities", requireAdmin, requirePlatformPermission("module:settings"));
  app.put("/cities/:cityId/truck-activation", saveCityTruckActivation);
  app.post("/cities/:cityId/truck-pricing", saveCityTruckPricing);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const activate = (cityId: string, selections: unknown[], denied = false) => fetch(`${base}/cities/${cityId}/truck-activation`, {
    method: "PUT", headers: { "content-type": "application/json", ...(denied ? { "x-denied": "true" } : {}) },
    body: JSON.stringify({ selections }),
  });
  const selection = (enabled: boolean, id = truck.id) => ({ truckTypeId: id, quotingEnabled: enabled });
  try {
    assert.equal((await activate(cdmx.id, [selection(false)], true)).status, 403);
    await assert.rejects(persistCityPricing({} as any, cdmx.id, "activation", { selections: [] }), { status: 401 });
    assert.equal((await activate("missing", [selection(false)])).status, 404);
    assert.equal((await activate(cdmx.id, [selection(true, unpriced.id)])).status, 409);
    assert.equal((await activate(cdmx.id, [selection(false), selection(true)])).status, 400);
    assert.equal((await activate(cdmx.id, [{ ...selection(false), baseRate: "0" }])).status, 400);
    assert.equal((await activate(cdmx.id, [selection(false)])).status, 200);
    const off = (await storage.getCityTruckPricing(cdmx.id))[0];
    assert.equal(off.baseRate, "100.00");
    assert.equal(off.quotingEnabled, false);
    const auditBefore = await db.select().from(activityLogs).where(eq(activityLogs.entityId, cdmx.id));
    assert.equal((await activate(cdmx.id, [selection(false)])).status, 200);
    assert.deepEqual(await db.select().from(activityLogs).where(eq(activityLogs.entityId, cdmx.id)), auditBefore);
    await ensureCityTruckQuoting(); await pool.query(await readFile("migrations/0083_city_truck_quoting.sql", "utf8"));
    assert.equal((await storage.getCityTruckPricing(cdmx.id))[0].quotingEnabled, false, "reinstallation never re-enables disabled tariffs");
    for (const alias of ["CDMX", "Nezahualcóyotl", "Estado de México", "Unconfigured Mexico location"])
      await assert.rejects(storage.getResolvedPricing(alias, "MX"), { code: "CITY_TRUCKS_UNAVAILABLE" });
    assert.equal((await storage.getResolvedPricing("Puebla", "MX")).truckPricing[0].baseRate, 200);
    const rateSave = await fetch(`${base}/cities/${cdmx.id}/truck-pricing`, { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({
        truckTypeId: truck.id, baseRate: "123", hourlyRate: "20", perKmRate: "5",
      }) });
    assert.equal(rateSave.status, 200);
    assert.equal((await storage.getCityTruckPricing(cdmx.id))[0].quotingEnabled, false);
    await storage.upsertCityTruckPricing({ cityId: cdmx.id, truckTypeId: newer.id, baseRate: "321", hourlyRate: "30", perKmRate: "6", quotingEnabled: true });
    assert.equal((await storage.getCityTruckPricing(cdmx.id)).find(rate => rate.truckTypeId === newer.id)!.quotingEnabled, false,
      "ordinary tariff helpers cannot activate even if caller includes the flag");
    assert.equal((await activate(cdmx.id, [selection(true)])).status, 200);
    assert.equal((await storage.getResolvedPricing("CDMX", "MX")).truckPricing[0].baseRate, 123);
    await db.update(truckTypes).set({ isActive: false }).where(eq(truckTypes.id, truck.id));
    await assert.rejects(storage.getResolvedPricing("CDMX", "MX"), { code: "CITY_TRUCKS_UNAVAILABLE" });
    assert.equal((await activate(cdmx.id, [selection(false)])).status, 200);
    assert.equal((await activate(cdmx.id, [selection(true)])).status, 409);
    await db.update(truckTypes).set({ isActive: true }).where(eq(truckTypes.id, truck.id));
    // A failed audited save rolls back the activation together with its audit.
    await db.execute(sql.raw(`CREATE FUNCTION fail_activation_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture unavailable' USING ERRCODE='25006'; END $$;
      CREATE TRIGGER fail_activation_audit BEFORE INSERT ON activity_logs FOR EACH ROW EXECUTE FUNCTION fail_activation_audit();`));
    assert.equal((await activate(cdmx.id, [selection(true)])).status, 423);
    assert.equal((await storage.getCityTruckPricing(cdmx.id)).find(rate => rate.truckTypeId === truck.id)!.quotingEnabled, false);
    await db.execute(sql.raw("DROP TRIGGER fail_activation_audit ON activity_logs"));
    assert.deepEqual(await storage.getQuote(quote.id), beforeQuote);
    assert.deepEqual((await db.select().from(partnerVehicles).where(eq(partnerVehicles.id, vehicle.id)))[0], vehicle);
    assert.deepEqual((await db.select().from(dispatchAssignments).where(eq(dispatchAssignments.id, assignment.id)))[0], assignment);
    assert.deepEqual((await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.id, offer.id)))[0], offer);
    assert.equal((await storage.getCityTruckPricing(puebla.id))[0].quotingEnabled, true);
    const audit = await db.select().from(activityLogs).where(eq(activityLogs.entityId, cdmx.id));
    assert.ok(audit.every(row => row.userId === admin.id && row.actorRole === "super_admin"));
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await closePricingDatabase(); await pool.end();
  }
});

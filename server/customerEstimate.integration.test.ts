import test, { after } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { db, pool } from "./db";
import { storage } from "./storage";
import { activityLogs } from "@shared/schema";

after(() => pool.end());

test("authorized detail projects only linked historical calculation evidence without mutating quote or attribution", async () => {
  await db.execute(sql`INSERT INTO users(id,full_name,email,phone) VALUES
    ('estimate-customer','Saved Customer','customer@example.test','111'),
    ('estimate-creator','Original Salesperson','creator@example.test','222'),
    ('estimate-owner','Current Followup','owner@example.test','333')`);
  await db.execute(sql`INSERT INTO quotes(id,user_id,created_by_admin_id,follow_up_owner_id,
    contact_name,from_address,to_address,home_size,is_partial,service_mode,quote_origin,
    estimated_cost,estimated_cost_high,estimated_currency,suggested_price)
    VALUES ('estimate-quote','estimate-customer','estimate-creator','estimate-owner',
    'Snapshot Customer','Synthetic pickup','Synthetic destination','studio',false,'general_point_to_point','assisted',
    9999,19999,'MXN',88888)`);
  const payload = { result: { estimatedCost: { low: 100, high: 200, currency: "USD" }, recommendedTruck: "2x Camión Guardado", truckCount: 2 },
    input: { itemCount: 12 }, selectedFleet: ["Saved Truck", "Saved Truck"],
    pricingBreakdown: { synchronizedHours: 3, baseTruckCostDetails: [{ includedMovers: 2 }, { includedMovers: 2 }] },
    loadRequirements: { totalWeight: 400, totalVolume: 10 } };
  await db.insert(activityLogs).values([
    { action: "estimate.calculated", entityType: "calculation", details: { ...payload, linkedQuoteId: "estimate-quote" }, createdAt: new Date("2026-01-01") },
    { action: "estimate.calculated", entityType: "calculation", details: { ...payload, linkedQuoteId: "unrelated", result: { estimatedCost: { low: 666, high: 777, currency: "MXN" } } }, createdAt: new Date("2026-01-02") },
    { action: "offer.sent", entityType: "quote", entityId: "estimate-quote", details: { ...payload, linkedQuoteId: "estimate-quote", result: { estimatedCost: { low: 333, high: 444, currency: "MXN" } } }, createdAt: new Date("2026-01-03") },
  ]);
  const before = await db.execute(sql`SELECT to_jsonb(q) AS snapshot FROM quotes q WHERE id = 'estimate-quote'`);
  const quote = (await storage.getQuoteWithDetails("estimate-quote"))!;
  assert.equal(quote.customerEstimate?.estimatedCost, 100);
  assert.equal(quote.customerEstimate?.estimatedCostHigh, 200);
  assert.equal(quote.customerEstimate?.currency, "USD");
  assert.equal(quote.customerEstimate?.communicationVerified, false);
  assert.equal(quote.customerEstimate?.truckRecommendation.includedMovers, 4);
  assert.equal(quote.customerEstimate?.truckRecommendation.recommendedTruck, "2x Camión Guardado");
  assert.equal(quote.contactName, "Snapshot Customer");
  assert.equal(quote.user?.fullName, "Saved Customer");
  assert.equal(quote.creator?.fullName, "Original Salesperson");
  assert.equal(quote.creator?.phone, "222", "existing authorized creator projection includes contact phone");
  assert.equal(quote.followUpOwner?.fullName, "Current Followup");
  assert.equal(quote.estimatedCost, "9999.00", "read projection does not reprice the quote");
  const afterRead = await db.execute(sql`SELECT to_jsonb(q) AS snapshot FROM quotes q WHERE id = 'estimate-quote'`);
  assert.deepEqual(afterRead.rows, before.rows);

  await db.execute(sql`DELETE FROM activity_logs WHERE details->>'linkedQuoteId' = 'estimate-quote'`);
  assert.equal((await storage.getQuoteWithDetails("estimate-quote"))?.customerEstimate, null, "missing history stays unavailable");
  await db.execute(sql`ALTER TABLE activity_logs RENAME TO temporarily_unavailable_activity_logs`);
  const unavailable = await storage.getQuoteWithDetails("estimate-quote");
  assert.equal(unavailable?.customerEstimateUnavailable, true, "history failure is explicit, not an empty result");
  assert.equal(unavailable?.id, "estimate-quote", "optional history cannot break core quote detail");
  await db.execute(sql`ALTER TABLE temporarily_unavailable_activity_logs RENAME TO activity_logs`);
});

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db, pool } from "../db";
import { quotes, users, inventoryItems } from "@shared/schema";
import { routeCityReview } from "./routeCityReview";
import { saveFinalReview } from "./finalOffers";
import { recalculateReviewedQuoteEstimate } from "./serviceOperations";
import { seedCityTimeFixture } from "../testSupport/cityTimeFixture";
import { seedReviewPricingFixture } from "../testSupport/reviewPricingFixture";

before(async () => {
  await seedCityTimeFixture(pool);
  await seedReviewPricingFixture(pool);
  await pool.query(`INSERT INTO countries(id,code,name,name_es,currency) VALUES ('review-mx','MX','Mexico','México','MXN');
    INSERT INTO cities(id,country_id,name,timezone) VALUES ('review-cdmx','review-mx','Ciudad de México','America/Mexico_City');
    INSERT INTO city_truck_pricing(city_id,truck_type_id,base_rate,hourly_rate,per_km_rate,base_service_hours,quoting_enabled)
    VALUES ('review-cdmx','review-fixture-truck',2100,400,12,3,true)`);
});
after(() => pool.end());
const details = { originAccess: "", destinationAccess: "", agreedHours: "", specialRequirements: "" };

test("historical missing cities are suggestions until normal route confirmation persists authoritative context", async () => {
  const [actor] = await db.insert(users).values({ email: "default-review@example.test", userType: "admin" }).returning();
  const [inserted] = await db.insert(quotes).values({ fromAddress: "Pickup without city", toAddress: "Delivery without city",
    homeSize: "studio", workflowMode: "dispatch", serviceMode: "general_point_to_point" }).returning();
  await db.update(quotes).set({ commercialStage: "under_review", workflowStatus: "under_review" }).where(eq(quotes.id, inserted.id));
  await db.insert(inventoryItems).values({ quoteId: inserted.id, itemName: "Chair", quantity: 2, category: "chairs" });
  const reload = async () => (await db.query.quotes.findFirst({ where: eq(quotes.id, inserted.id) }))!;
  let q = await reload();
  const initial = structuredClone(q.finalReview);
  const suggested = await routeCityReview(db, q);
  assert.equal(suggested.pickup.cityId, "review-cdmx");
  assert.equal(suggested.pickup.source, "default");
  assert.equal(suggested.classification, "unresolved", "two defaults are not address proof");
  assert.deepEqual((await reload()).finalReview, initial, "reads do not save defaults");
  await assert.rejects(recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion,
    actorId: actor.id }), /ciudad de origen/);
  await saveFinalReview(q.id, { expectedReviewVersion: q.quoteReviewVersion, details, validate: [],
    guidedStep: "route", preparationDraft: { originCityId: suggested.pickup.cityId, destinationCityId: suggested.destination.cityId,
      serviceTimezone: "America/Cancun" } }, actor.id);
  q = await reload();
  assert.equal(q.finalReview!.preparationDraft.serviceTimezone, "America/Mexico_City", "configuration, not caller zone, is authoritative");
  assert.equal((await routeCityReview(db, q)).pickup.source, "retained");
  assert.ok(q.finalReview!.checks.route);
  assert.equal(q.finalReview!.checks.pricing, undefined);
  await recalculateReviewedQuoteEstimate({ quoteId: q.id, expectedReviewVersion: q.quoteReviewVersion, actorId: actor.id });
  q = await reload();
  assert.equal(q.finalReview!.calculation.pricingProvenance.originCity.cityId, "review-cdmx");
  assert.equal(q.finalReview!.calculation.inputs.selectedTruck.baseRate, 2100);
  assert.equal(q.finalReview!.preparationDraft.originCityId, "review-cdmx");
});

test("defaults never replace valid, invalid, conflicting or reliably resolved endpoint identities", async () => {
  const quote = { fromAddress: "Pickup", toAddress: "Delivery" };
  const project = (extra = {}) => routeCityReview(db, { ...quote, ...extra });
  const intercity = await project({ fromAddress: "Street, Synthetic origin, México",
    toAddress: "Street, Synthetic destination, México" });
  assert.equal(intercity.classification, "intercity");
  assert.equal(intercity.destination.timezone, "America/Cancun");
  const invalid = await project({ finalReview: { preparationDraft: { originCityId: "retired" } } });
  assert.equal(invalid.pickup.issue, "invalid");
  const conflict = await project({ fromAddress: "Street, Synthetic origin",
    finalReview: { preparationDraft: { originCityId: "review-cdmx" } } });
  assert.equal(conflict.pickup.issue, "conflicting");
  const ambiguous = await project({ fromAddress: "Street, Synthetic origin, Synthetic destination" });
  assert.equal(ambiguous.pickup.issue, "conflicting");
  for (const change of ["is_active=false", "timezone='Invalid/Zone'"]) {
    await pool.query(`UPDATE cities SET ${change} WHERE id='review-cdmx'`);
    try { assert.equal((await project()).pickup.issue, "missing"); }
    finally { await pool.query("UPDATE cities SET is_active=true,timezone='America/Mexico_City' WHERE id='review-cdmx'"); }
  }
  await pool.query(`INSERT INTO cities(id,country_id,name,timezone) VALUES ('review-duplicate','review-mx','Mexico City','America/Mexico_City')`);
  try { assert.equal((await project()).pickup.issue, "missing"); }
  finally { await pool.query("DELETE FROM cities WHERE id='review-duplicate'"); }
  await pool.query("UPDATE cities SET is_active=false WHERE id='city-time-origin'");
  try { assert.equal((await project({ fromAddress: "Street, Synthetic origin" })).pickup.issue, "invalid"); }
  finally { await pool.query("UPDATE cities SET is_active=true WHERE id='city-time-origin'"); }
  await assert.rejects(routeCityReview({ select() { throw new Error("Configuration unavailable"); } }, quote), /unavailable/);
});

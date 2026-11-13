/** Explicit synthetic city pricing, never runtime defaults or production setup. */
export async function seedReviewPricingFixture(pool: { query: (sql: string) => Promise<any> }) {
  await pool.query(`INSERT INTO truck_types
    (id,name,name_es,capacity_tons,capacity_kg,capacity_m3,base_rate,hourly_rate,per_km_rate)
    VALUES ('review-fixture-truck','Synthetic review truck','Camión sintético',3.5,3500,25,1500,300,10)
    ON CONFLICT DO NOTHING`);
  await pool.query(`INSERT INTO city_truck_pricing
    (city_id,truck_type_id,base_rate,hourly_rate,per_km_rate,base_service_hours,quoting_enabled)
    VALUES ('city-time-origin','review-fixture-truck',1500,300,10,3,true)
    ON CONFLICT DO NOTHING`);
}

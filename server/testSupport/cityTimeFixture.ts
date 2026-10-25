/** Synthetic configuration, used only by isolated tests; never production setup. */
export const cityAppointmentFixture = { originCityId: "city-time-origin", destinationCityId: "city-time-destination" };
export async function seedCityTimeFixture(pool: { query: (sql: string) => Promise<any> }) {
  await pool.query(`INSERT INTO countries (id,code,name,name_es,currency,currency_symbol)
    VALUES ('city-time-country','XT','Synthetic country','País sintético','MXN','$') ON CONFLICT DO NOTHING`);
  await pool.query(`INSERT INTO cities (id,country_id,name,timezone)
    VALUES ('city-time-origin','city-time-country','Synthetic origin','America/Mexico_City'),
    ('city-time-destination','city-time-country','Synthetic destination','America/Cancun')
    ON CONFLICT DO NOTHING`);
}

import { readFile } from "node:fs/promises";
import { pool } from "../db";

/** The same narrow additive migration on Publish and isolated preview. No rates,
 * catalog records, quotes or commercial evidence are rewritten. */
export async function ensureCityTruckQuoting() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('city_truck_quoting_install'))");
    await client.query(await readFile("migrations/0083_city_truck_quoting.sql", "utf8"));
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    // No silent fallback to the global catalog if installation is unavailable.
    throw error;
  } finally { client.release(); }
}

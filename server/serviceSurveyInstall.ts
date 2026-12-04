import { readFile } from "node:fs/promises";
import { pool } from "./db";
import { initializeServiceSurvey, surveySchemaReady } from "./services/serviceSurveys";

/** Reviewed, additive, one-feature install. No grants, source writes, history conversion,
 * old-customer outreach, provider changes or replay of the general migration folder. */
export async function ensureServiceSurveys() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('service-survey-schema'))");
    const file = process.env.NODE_ENV === "production" ? "dist/migrations/0101_service_surveys.sql" : "migrations/0101_service_surveys.sql";
    await client.query(await readFile(file, "utf8"));
    await client.query("COMMIT");
  } catch {
    await client.query("ROLLBACK").catch(() => {});
    return false;
  } finally { client.release(); }
  return await surveySchemaReady() && await initializeServiceSurvey();
}

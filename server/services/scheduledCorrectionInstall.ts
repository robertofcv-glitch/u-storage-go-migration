import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pool } from "../db";
import { scheduledCorrectionFingerprintSql, scheduledCorrectionReady } from "./scheduledCorrectionContract";
export { scheduledCorrectionReady } from "./scheduledCorrectionContract";

const migration = process.env.NODE_ENV === "production"
  ? "dist/migrations/0096_scheduled_closure_correction.sql" : "migrations/0096_scheduled_closure_correction.sql";
/** Task-approved one-purpose publish/startup path. Never corrects live data.
 * Existing function bodies are preserved, not replaced by older migrations.
 * Later drift disables correction; it is never automatically overwritten. */
export async function ensureScheduledCorrection(strict = false) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SET LOCAL statement_timeout='120s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('scheduled-correction-install'))");
    const structure = await client.query(`SELECT to_regclass('public.scheduled_closure_corrections') IS NOT NULL
      AND to_regclass('public.scheduled_correction_installation') IS NOT NULL AS ready`);
    if (!structure.rows[0]?.ready) throw new Error("Correction audit tables missing; publish the managed schema first");
    if (await scheduledCorrectionReady(client)) { await client.query("COMMIT"); return true; }
    if ((await client.query("SELECT to_regclass('public.scheduled_correction_installation') AS marker")).rows[0]?.marker &&
      (await client.query("SELECT 1 FROM public.scheduled_correction_installation LIMIT 1")).rowCount)
      throw new Error("Scheduled correction guard drift requires review");
    const source = await readFile(migration, "utf8");
    const prereq = await client.query(`SELECT to_regprocedure('public.guard_quote_commercial_write()') IS NOT NULL
      AND to_regprocedure('public.guard_confirmed_service_link()') IS NOT NULL
      AND to_regprocedure('public.protect_service_confirmation_intent()') IS NOT NULL AS ready`);
    if (!prereq.rows[0]?.ready) throw new Error("Correction guard prerequisites missing");
    await client.query(source);
    await client.query("INSERT INTO public.scheduled_correction_installation VALUES(1,$1,$2)",
      [createHash("sha256").update(source).digest("hex"),
        (await client.query(scheduledCorrectionFingerprintSql)).rows[0]?.hash]);
    if (!await scheduledCorrectionReady(client)) throw new Error("Correction installation verification failed");
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    if (strict) throw error;
    return false;
  } finally { client.release(); }
}

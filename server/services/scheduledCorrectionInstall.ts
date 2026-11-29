import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db";

const migration = process.env.NODE_ENV === "production"
  ? "dist/migrations/0096_scheduled_closure_correction.sql" : "migrations/0096_scheduled_closure_correction.sql";
const fingerprint = async (client: PoolClient) => {
  const result = await client.query(`SELECT md5(string_agg(pg_get_functiondef(p.oid),'' ORDER BY p.oid) ||
    coalesce((SELECT string_agg(pg_get_triggerdef(t.oid),'' ORDER BY t.oid) FROM pg_trigger t
      WHERE NOT t.tgisinternal AND (t.tgrelid=to_regclass('public.scheduled_closure_corrections') OR
      t.tgname='zz_corrected_service_admission' OR position('scheduled_correction_permits' in pg_get_functiondef(t.tgfoid))>0)),'')) AS hash
    FROM pg_proc p WHERE p.oid IN (
      SELECT DISTINCT tgfoid FROM pg_trigger WHERE NOT tgisinternal AND
      (tgrelid=to_regclass('public.scheduled_closure_corrections') OR
       tgname='zz_corrected_service_admission' OR
       position('scheduled_correction_permits' in pg_get_functiondef(tgfoid))>0))
      OR p.oid=to_regprocedure('public.scheduled_correction_permits(text,text,jsonb,jsonb)')`);
  return result.rows[0]?.hash;
};
export async function scheduledCorrectionReady(client: PoolClient) {
  const installed = await client.query(`SELECT to_regclass('public.scheduled_closure_corrections') IS NOT NULL
    AND to_regclass('public.scheduled_correction_installation') IS NOT NULL AS present`);
  if (!installed.rows[0]?.present) return false;
  const marker = (await client.query("SELECT guard_hash FROM public.scheduled_correction_installation WHERE id=1")).rows[0];
  if (!marker || marker.guard_hash !== await fingerprint(client)) return false;
  const disabled = await client.query(`SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgenabled<>'O'
    AND (tgrelid=to_regclass('public.scheduled_closure_corrections') OR
     tgname='zz_corrected_service_admission' OR
     position('scheduled_correction_permits' in pg_get_functiondef(tgfoid))>0) LIMIT 1`);
  return !disabled.rowCount;
}
/** Task-approved one-purpose publish/startup path. Never corrects live data.
 * Existing function bodies are preserved, not replaced by older migrations.
 * Later drift disables correction; it is never automatically overwritten. */
export async function ensureScheduledCorrection(strict = false) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('scheduled-correction-install'))");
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
    await client.query(`CREATE TABLE IF NOT EXISTS public.scheduled_correction_installation(id int PRIMARY KEY CHECK(id=1),
      source_hash text NOT NULL,guard_hash text NOT NULL)`);
    await client.query("INSERT INTO public.scheduled_correction_installation VALUES(1,$1,$2)",
      [createHash("sha256").update(source).digest("hex"), await fingerprint(client)]);
    if (!await scheduledCorrectionReady(client)) throw new Error("Correction installation verification failed");
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    if (strict) throw error;
    return false;
  } finally { client.release(); }
}

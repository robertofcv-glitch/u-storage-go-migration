import { readFile } from "node:fs/promises";
import { pool } from "../db";

/** Feature-local startup install. Never install older commercial/execution guards,
 * backfill identities, enable sourcing or decide real credentials here. */
export async function ensureServiceAllocation() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='5s'");
    await client.query("SET LOCAL statement_timeout='30s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('service_first_allocation_install'))");
    // Cleanup owns cloned immutable bindings and pins their definitions. Do
    // not replay 0084 over them, or let its narrow restored invalidation helper
    // authorize installation of the wider staffing feature on the next start.
    if ((await client.query(`SELECT EXISTS(SELECT 1 FROM pg_proc p
      JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
        AND (starts_with(p.proname,'quote_test_cleanup_')
          OR starts_with(p.proname,'guard_test_cleanup_'))) AS cleanup_owned`)).rows[0]?.cleanup_owned) {
      await client.query("ROLLBACK");
      return false;
    }
    const r = await client.query(`SELECT to_regprocedure('invalidate_service_preparation(character varying,text,text)') IS NOT NULL
      AND to_regclass('public.personnel_events') IS NOT NULL AND to_regclass('public.service_preparations') IS NOT NULL AS ready`);
    if (!r.rows[0]?.ready) { await client.query("ROLLBACK"); return false; }
    const source = await readFile("migrations/0084_service_first_allocation.sql", "utf8");
    // Never overwrite an independently changed installed function.
    for (const match of source.matchAll(/CREATE OR REPLACE FUNCTION (\w+)\(\) RETURNS trigger LANGUAGE plpgsql AS \$\$([\s\S]*?)\$\$;/g)) {
      const installed = (await client.query(`SELECT prosrc FROM pg_proc WHERE oid=to_regprocedure($1)`, [match[1] + "()"])).rows[0];
      if (installed && installed.prosrc.trim() !== match[2].trim()) throw new Error("Allocation guard drift requires review");
    }
    await client.query(source.replace(/^BEGIN;\s*/, "").replace(/COMMIT;\s*$/, ""));
    await client.query("COMMIT");
    return true;
  } catch {
    await client.query("ROLLBACK");
    // New commands independently require schema AND active guards. Unrelated
    // quote/personnel reads must remain available if this optional setup fails.
    return false;
  } finally { client.release(); }
}

import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import { testCleanupReady, testCleanupRoleReady } from "./testCleanup";
import { quoteHistoryRetentionReady } from "./historyRetention";

/**
 * Explicit reviewed installer; intentionally NOT called at startup. A new
 * production installation needs owner approval. Publish cannot copy functions.
 * The caller supplies an approved connection, never a URL from a request.
 */
export async function installProductionTestCleanup(client: PoolClient) {
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout='5s'");
    await client.query("SET LOCAL statement_timeout='120s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('production_test_cleanup_install_v1'))");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('service_first_allocation_install'))");
    if (await testCleanupReady(client)) { await client.query("COMMIT"); return "ready"; }
    // A partial/drifted installation is not an invitation to overwrite guards.
    const existing = await client.query(`SELECT
      EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='public' AND (p.proname LIKE 'quote\\_test\\_cleanup\\_%' ESCAPE '\\'
          OR p.proname LIKE 'guard\\_test\\_cleanup\\_%' ESCAPE '\\'))
      OR EXISTS(SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
          AND NOT t.tgisinternal AND t.tgname LIKE 'test\\_cleanup\\_%' ESCAPE '\\') AS present`);
    if (existing.rows[0].present) throw new Error("Production test cleanup contract drift; approved repair required");
    if (!await quoteHistoryRetentionReady(client)) throw new Error("Install reviewed quote history retention before test cleanup");
    if (!await testCleanupRoleReady(client)) throw new Error("Reviewed current-role authority required before test cleanup");
    await client.query(await readFile("migrations/0090_production_test_cleanup.sql", "utf8"));
    if (!await testCleanupReady(client)) throw new Error("Production test cleanup contract verification failed");
    await client.query("COMMIT");
    return "installed";
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

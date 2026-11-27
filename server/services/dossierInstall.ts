import { readFile } from "node:fs/promises";
import { pool } from "../db";
import type { PoolClient } from "pg";

/** Additive feature-local install; failures must not prevent opening records. */
export async function ensureDossier() {
  let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='5s'");
    await client.query("SET LOCAL statement_timeout='30s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('shared_dossier_install'))");
    const migration = await readFile("migrations/0093_shared_dossier.sql", "utf8");
    await client.query(migration.replace(/^BEGIN;\s*/, "").replace(/COMMIT;\s*$/, ""));
    const binaryMigration = await readFile("migrations/0094_dossier_binary_storage.sql", "utf8");
    await client.query(binaryMigration.replace(/^BEGIN;\s*/, "").replace(/COMMIT;\s*$/, ""));
    await client.query("COMMIT");
    return true;
  } catch {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    return false;
  } finally { client?.release(); }
}

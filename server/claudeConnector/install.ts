import { readFile } from "node:fs/promises";
import { pool, db } from "../db";
import type { PoolClient } from "pg";
export async function connectorSchemaReady() {
  try {
    // Selecting the complete declared shape detects missing columns as well as tables.
    const { claudeClients, claudeGrants, claudeRequests, claudeCredentials, claudeAccessEvents } =
      await import("@shared/claudeConnectorSchema");
    for (const table of [claudeClients, claudeGrants, claudeRequests, claudeCredentials, claudeAccessEvents])
      await db.select().from(table).limit(0);
    return true;
  } catch { return false; }
}
/** Task-approved additive connector metadata. Failure never weakens staff login. */
export async function ensureConnectorSchema() {
  if (await connectorSchemaReady()) return true;
  let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SET LOCAL statement_timeout='10s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('claude-connector-install'))");
    await client.query(await readFile("migrations/0098_claude_connector.sql", "utf8"));
    await client.query("COMMIT");
  } catch { await client?.query("ROLLBACK").catch(() => {}); return false; }
  finally { client?.release(); }
  return connectorSchemaReady();
}

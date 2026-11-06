import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool, type PoolClient } from "pg";
import { logEvent } from "./privateLogging";

/** Reviewed current-role guard chain, in dependency order. */
export const CURRENT_ROLE_GUARD_MIGRATIONS = [
  "migrations/0075_assisted_initial_owner.sql",
  "migrations/0076_current_platform_role_authority.sql",
  "migrations/0077_current_platform_role_guards.sql",
] as const;

/** Durable marker: the owner-approved Vendedor U-Storage capture grant is applied once. */
export const OWNER_CAPTURE_GRANT_ACTION = "platform_role.owner_approved_capture_grant";
export const OWNER_CAPTURE_GRANT_ROLE = "ventas_us";
export const OWNER_CAPTURE_GRANT_PERMISSION = "capability:quotes:assisted";

const LOCK = "current_role_guard_install";
const exists = async (client: PoolClient, signature: string) =>
  (await client.query("SELECT to_regprocedure($1) IS NOT NULL AS present", [signature])).rows[0].present === true;

export async function currentRoleGuardsReady(client: PoolClient) {
  if (!await exists(client, "platform_lock_authority(text,text,text[])")) return false;
  // Without the commercial chain, quote commands do not consult the contract.
  if (!await exists(client, "guard_quote_commercial_write()")) return true;
  if (!await exists(client, "platform_role_guard_contract()")) return false;
  return (await client.query("SELECT platform_role_guard_contract() AS ready")).rows[0].ready === true;
}

async function installGuards(client: PoolClient): Promise<"ready" | "installed"> {
  if (await currentRoleGuardsReady(client)) return "ready";
  const files = await exists(client, "guard_quote_commercial_write()")
    ? CURRENT_ROLE_GUARD_MIGRATIONS
    : [CURRENT_ROLE_GUARD_MIGRATIONS[1]];
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '120s'");
    // The reviewed files stop on any unexpected installed guard body. One
    // transaction: either the complete chain commits or nothing changes.
    for (const file of files) await client.query(await readFile(path.resolve(process.cwd(), file), "utf8"));
    if (!await currentRoleGuardsReady(client)) throw new Error("Installed guard contract did not verify");
    await client.query("COMMIT");
    return "installed";
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/**
 * Owner-approved (2026-11-06): Vendedor U-Storage gets the same creator-only
 * capture as built-in Ventas — create, continue own drafts and submit. Applied
 * exactly once; a later removal in the role editor is never re-added.
 */
async function applyOwnerCaptureGrant(client: PoolClient): Promise<string> {
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout = '5s'");
    // Same lock set and mode as the role editor, so edits serialize with this.
    await client.query(`LOCK TABLE users, user_roles, admin_permissions, platform_roles,
      platform_role_modules, platform_invitations, sessions, activity_logs IN SHARE ROW EXCLUSIVE MODE`);
    const role = (await client.query(`SELECT r.id, r.is_active,
        EXISTS(SELECT 1 FROM activity_logs a WHERE a.entity_id=r.id
          AND a.action IN ('platform_role.retired','platform_role.operations_consolidated')) AS retired,
        EXISTS(SELECT 1 FROM activity_logs a WHERE a.entity_id=r.id AND a.action=$2) AS applied
      FROM platform_roles r WHERE r.slug=$1 FOR UPDATE`, [OWNER_CAPTURE_GRANT_ROLE, OWNER_CAPTURE_GRANT_ACTION])).rows[0];
    let result: string;
    if (!role) result = "role-absent";
    else if (role.applied) result = "already-applied";
    else if (!role.is_active || role.retired) result = "role-inactive";
    else {
      const modules = async () => (await client.query(
        "SELECT coalesce(array_agg(module_key ORDER BY module_key), '{}') AS m FROM platform_role_modules WHERE role_id=$1",
        [role.id])).rows[0].m as string[];
      const before = await modules();
      await client.query(`INSERT INTO platform_role_modules(role_id, module_key) VALUES ($1, $2)
        ON CONFLICT (role_id, module_key) DO NOTHING`, [role.id, OWNER_CAPTURE_GRANT_PERMISSION]);
      await client.query("UPDATE platform_roles SET updated_at=now() WHERE id=$1", [role.id]);
      const after = await modules();
      await client.query(`INSERT INTO activity_logs(user_id, actor_role, action, entity_type, entity_id, details)
        VALUES (NULL, 'system', $1, 'platform_role', $2, $3)`, [OWNER_CAPTURE_GRANT_ACTION, role.id,
        JSON.stringify({ approval: "owner-approved 2026-11-06", added: [OWNER_CAPTURE_GRANT_PERMISSION], before, after })]);
      result = before.includes(OWNER_CAPTURE_GRANT_PERMISSION) ? "already-present" : "granted";
    }
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/**
 * Startup installation so Publish alone brings the live database in line with
 * the released role rules (Publish does not copy functions/triggers). Runs under
 * an advisory lock because autoscale instances can start together. Failures roll
 * back completely, keep quote commands fail-closed and retry on the next start.
 */
export async function ensureCurrentRoleAuthority(connectionString = process.env.DATABASE_URL) {
  const writer = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000 });
  writer.on("error", error => logEvent("platform.role_guard_install", { result: "failed", error }, "warn"));
  const outcome: { guards: string; captureGrant: string } = { guards: "failed", captureGrant: "failed" };
  let client: PoolClient | undefined;
  try {
    client = await writer.connect();
    await client.query("SELECT pg_advisory_lock(hashtext($1))", [LOCK]);
    try {
      for (let attempt = 1; attempt <= 3 && outcome.guards === "failed"; attempt++) {
        try { outcome.guards = await installGuards(client); }
        catch (error) {
          logEvent("platform.role_guard_install", { result: "failed", error }, "warn");
          if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 1_000 * attempt));
        }
      }
      try { outcome.captureGrant = await applyOwnerCaptureGrant(client); }
      catch (error) { logEvent("platform.capture_grant", { result: "failed", error }, "warn"); }
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtext($1))", [LOCK]).catch(() => undefined);
    }
  } catch (error) {
    logEvent("platform.role_guard_install", { result: "failed", error }, "warn");
  } finally {
    client?.release();
    await writer.end().catch(() => undefined);
  }
  logEvent("platform.role_guard_install", { result: outcome.guards }, outcome.guards === "failed" ? "warn" : "info");
  logEvent("platform.capture_grant", { result: outcome.captureGrant }, outcome.captureGrant === "failed" ? "warn" : "info");
  return outcome;
}

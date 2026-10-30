import { Pool, type PoolClient } from "pg";
import { pool as businessPool } from "../db";
import { assertIsolatedTestTarget } from "../testSupport/databaseTarget";
import { InboxError } from "./supportGmailProvider";
import { platformInvitationInboxWriter } from "./platformInvitationPersistence";
import * as supportSchema from "@shared/emailInboxSchema";
import { getTableConfig } from "drizzle-orm/pg-core";

// Before launch, explicitly approved development storage is local and inert.
// After launch, inbox tables live in the managed production database.
// Business queries remain environment-local; development never falls back to
// its own inbox copy. No external database provider is provisioned.
const isolated = !!process.env.ISOLATED_TEST_MANIFEST;
// Runner fixtures deliberately exercise both NODE_ENV values and turn off the
// outbound guard for injected providers. Still verify the immutable local URL,
// runner manifest ownership, role and run-id before allowing the test adapter.
if (isolated) assertIsolatedTestTarget({ ...process.env, NODE_ENV: "test", MIGRATION_MODE: "true" });
let shared: Pool | undefined;
let localWriter: Pool | undefined;
// This pool is private to the inbox repository. Never return it to a business
// write scope or change the ordinary business pool's read-only configuration.
function productionWriter() {
  return localWriter ??= new Pool({ connectionString: process.env.DATABASE_URL,
    max: 5, connectionTimeoutMillis: 10_000, statement_timeout: 15_000,
    ...(isolated ? { idleTimeoutMillis: 100 } : {}) });
}
export function supportStoreError(error: unknown): InboxError {
  if (error instanceof InboxError) return error;
  const code = (error as { code?: string })?.code;
  if (code === "42P01" || code === "42703")
    return new InboxError("SHARED_STORE_SCHEMA_REQUIRED", "Support schema is incomplete. Review the managed schema release; do not reconnect Gmail.", 423);
  if (code === "42501" || code === "25006")
    return new InboxError("SHARED_STORE_PERMISSION_REQUIRED", "Support storage access is restricted. Review the support writer without changing business database protections.", 423);
  return new InboxError("SHARED_STORE_UNAVAILABLE", "Support storage could not be checked. Gmail connectivity is a separate check.", 503);
}
export function sharedStoreBinding(env: Record<string, string | undefined> = process.env) {
  if (env.SUPPORT_INBOX_STORE_MODE === "replit-production-only")
    return env.NODE_ENV === "production" ? "production-local" as const : "production-only-paused" as const;
  if (env.SUPPORT_INBOX_STORE_MODE === "replit-development")
    return env.NODE_ENV === "production" ? "missing" as const : "development-local" as const;
  if (env.SUPPORT_INBOX_STORE_MODE !== "replit-production") return "missing" as const;
  if (env.NODE_ENV === "production") return "production-local" as const;
  return env.SUPPORT_INBOX_DATABASE_URL ? "production-remote" as const : "missing" as const;
}
export const sharedStoreConfigured = () =>
  sharedStoreBinding() !== "production-only-paused" && (isolated || sharedStoreBinding() !== "missing");
export function inboxProviderActivationAllowed() {
  // Even stale enabled mailbox rows cannot activate the prelaunch store.
  if (process.env.SUPPORT_INBOX_STORE_MODE === "replit-development" || sharedStoreBinding() === "production-only-paused") return false;
  return isolated || ["production-local", "production-remote"].includes(sharedStoreBinding());
}
export function assertInboxProviderActivationAllowed() {
  if (sharedStoreBinding() === "production-only-paused")
    throw new InboxError("PRODUCTION_ONLY_PAUSED", "The inbox operates only in production; preview Gmail operations are inactive.", 423);
  if (!inboxProviderActivationAllowed())
    throw new InboxError("PRELAUNCH_PAUSED", "Live inbox intake and sending remain paused until shared production storage is approved.", 423);
}
async function connect(): Promise<PoolClient> {
  const binding = sharedStoreBinding();
  if (binding === "production-only-paused")
    throw new InboxError("PRODUCTION_ONLY_PAUSED", "The inbox is available only in production. Preview does not access mailbox storage.", 423);
  if (isolated && binding !== "production-local") return (platformInvitationInboxWriter() || productionWriter()).connect();
  if (binding === "missing")
    throw new InboxError("SHARED_STORE_REQUIRED", "Approve prelaunch development storage or shared production inbox storage. Email remains paused.", 423);
  // Production uses its managed connection, even if a stale remote secret is
  // present. Development requires an explicitly approved production connection.
  if (binding === "production-remote")
    shared ??= new Pool({ connectionString: process.env.SUPPORT_INBOX_DATABASE_URL,
      max: 5, connectionTimeoutMillis: 10_000, statement_timeout: 15_000 });
  let client: PoolClient;
  try {
    client = await (binding === "production-remote" ? shared! :
      platformInvitationInboxWriter() || (binding === "production-local" ? productionWriter() : businessPool)).connect();
  } catch (error) { throw supportStoreError(error); }
  try {
    // Native production-only storage is selected by the managed DATABASE_URL,
    // not a remote credential. No bootstrap marker write is needed. Retain
    // fail-closed checks for conflicting markers and every shared/remote mode.
    const nativeOnly = process.env.SUPPORT_INBOX_STORE_MODE === "replit-production-only";
    const { rows } = await client.query("SELECT id FROM public.support_store_identity LIMIT 2");
    if ((!nativeOnly && rows.length !== 1) || rows.some(row => row.id !== "ustorage-go-support"))
      throw new InboxError("SHARED_STORE_MISMATCH", "Support datastore identity does not match the approved target.", 423);
    return client;
  } catch (error) { client.release(); throw supportStoreError(error); }
}
/** Metadata/zero-row reads only: no DDL, mail content, activation or trial writes.
 * Privilege metadata is not proof a live write/commit has succeeded. */
export async function inspectSupportStore(open: () => Promise<PoolClient> = connect) {
  if (sharedStoreBinding() === "production-only-paused") return { ready: false, reason: "production_only_paused" };
  if (!sharedStoreConfigured()) return { ready: false, reason: "shared_store_required" };
  let client: PoolClient | undefined;
  try {
    client = await open();
    for (const table of Object.values(supportSchema)) {
      const config = getTableConfig(table);
      const writes = config.name === "support_store_identity" ? [] :
        ["support_private_notes", "support_inbox_audit"].includes(config.name) ? ["INSERT"] :
        config.name === "support_sync_exclusions" ? ["INSERT", "DELETE"] : ["INSERT", "UPDATE"];
      const quoted = (value: string) => `"${value.replaceAll('"', '""')}"`;
      await client.query(`SELECT ${config.columns.map(c => quoted(c.name)).join(",")} FROM public.${quoted(config.name)} LIMIT 0`);
      const { rows: [access] } = await client.query(`SELECT
        has_table_privilege(current_user,$1,'SELECT') AS readable,
        NOT EXISTS (SELECT 1 FROM unnest($2::text[]) AS required(privilege)
          WHERE NOT has_table_privilege(current_user,$1,required.privilege)) AS writable`,
      [`public.${config.name}`, writes]);
      // The identity marker is owner-managed, not a runtime write target.
      if (!access?.readable || (config.name !== "support_store_identity" && !access?.writable))
        throw new InboxError("SHARED_STORE_PERMISSION_REQUIRED", "Support-table privileges require owner review.", 423);
    }
    const { rows: [settings] } = await client.query("SHOW transaction_read_only");
    if (settings.transaction_read_only !== "off")
      throw new InboxError("SHARED_STORE_PERMISSION_REQUIRED", "The selected support connection is read-only.", 423);
    return { ready: true, reason: null };
  } catch (error) {
    return { ready: false, reason: supportStoreError(error).code.toLowerCase() };
  } finally { client?.release(); }
}
export const inboxPool = {
  connect,
  async query(text: string, values?: any[]) {
    const client = await connect();
    try { return await client.query(text, values); } finally { client.release(); }
  },
};
export const sharedMailboxKey = "email:shared";

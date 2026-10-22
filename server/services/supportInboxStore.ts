import { Pool, type PoolClient } from "pg";
import { pool as businessPool } from "../db";
import { assertIsolatedTestTarget } from "../testSupport/databaseTarget";
import { InboxError } from "./supportGmailProvider";
import { platformInvitationInboxWriter } from "./platformInvitationPersistence";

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
export function sharedStoreBinding(env: Record<string, string | undefined> = process.env) {
  if (env.SUPPORT_INBOX_STORE_MODE === "replit-development")
    return env.NODE_ENV === "production" ? "missing" as const : "development-local" as const;
  if (env.SUPPORT_INBOX_STORE_MODE !== "replit-production") return "missing" as const;
  if (env.NODE_ENV === "production") return "production-local" as const;
  return env.SUPPORT_INBOX_DATABASE_URL ? "production-remote" as const : "missing" as const;
}
export const sharedStoreConfigured = () => isolated || sharedStoreBinding() !== "missing";
export function inboxProviderActivationAllowed() {
  // Even stale enabled mailbox rows cannot activate the prelaunch store.
  if (process.env.SUPPORT_INBOX_STORE_MODE === "replit-development") return false;
  return isolated || ["production-local", "production-remote"].includes(sharedStoreBinding());
}
export function assertInboxProviderActivationAllowed() {
  if (!inboxProviderActivationAllowed())
    throw new InboxError("PRELAUNCH_PAUSED", "Live inbox intake and sending remain paused until shared production storage is approved.", 423);
}
async function connect(): Promise<PoolClient> {
  if (isolated) return (platformInvitationInboxWriter() || businessPool).connect();
  const binding = sharedStoreBinding();
  if (binding === "missing")
    throw new InboxError("SHARED_STORE_REQUIRED", "Approve prelaunch development storage or shared production inbox storage. Email remains paused.", 423);
  // Production uses its managed connection, even if a stale remote secret is
  // present. Development requires an explicitly approved production connection.
  if (binding === "production-remote")
    shared ??= new Pool({ connectionString: process.env.SUPPORT_INBOX_DATABASE_URL,
      max: 5, connectionTimeoutMillis: 10_000, statement_timeout: 15_000 });
  const client = await (binding === "production-remote" ? shared! : platformInvitationInboxWriter() || businessPool).connect();
  try {
    const { rows } = await client.query("SELECT id FROM support_store_identity WHERE id=$1", ["ustorage-go-support"]);
    if (rows.length !== 1) throw new InboxError("SHARED_STORE_MISMATCH", "Shared support datastore identity is not approved.", 423);
    return client;
  } catch (error) { client.release(); throw error; }
}
export const inboxPool = {
  connect,
  async query(text: string, values?: any[]) {
    const client = await connect();
    try { return await client.query(text, values); } finally { client.release(); }
  },
};
export const sharedMailboxKey = "email:shared";

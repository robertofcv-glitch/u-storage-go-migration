import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from "@shared/schema";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";
import { quoteAuditContext } from "./quoteAuditContext";

// node:test sets NODE_TEST_CONTEXT in workers, including direct tsx --test runs.
// Never let a test silently inherit the restored application's database.
if (process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === "test" ||
    process.argv.some(arg => /\.test\.[cm]?[jt]sx?$/.test(arg))) {
  assertIsolatedTestTarget(process.env);
}

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // The restored source remains read-only even for incidental public telemetry.
  ...(process.env.FRESH_LAUNCH_MODE !== "true" &&
      process.env.NODE_ENV !== "test" ? { options: "-c default_transaction_read_only=on" } : {}),
  connectionTimeoutMillis: 10_000,
  statement_timeout: 15_000,
  ...(process.env.NODE_ENV === "test" ? { idleTimeoutMillis: 100 } : {}),
});
// Attach request identity to a transaction, not to a pooled session. Never put
// request data/credentials in SQL text or leave identity on a reused connection.
pool.on("connect", client => {
  const query = client.query.bind(client) as any;
  let inTransaction = false;
  (client as any).query = (config: any, ...args: any[]) => {
    const text = typeof config === "string" ? config : config?.text;
    const context = quoteAuditContext.getStore();
    const callback = typeof args.at(-1) === "function" ? args.pop() : null;
    const run = async () => {
      if (/^begin\b/i.test(text || "")) {
        const result = await query(config, ...args);
        inTransaction = true;
        if (context) await query("select set_config('app.quote_actor', $1, true)", [context.actorId || ""]);
        return result;
      }
      if (/^(commit|rollback)\b/i.test(text || "")) {
        try { return await query(config, ...args); } finally { inTransaction = false; }
      }
      if (context && !inTransaction && /^\s*(insert|update|delete)\b/i.test(text || "")) {
        await query("begin");
        try {
          await query("select set_config('app.quote_actor', $1, true)", [context.actorId || ""]);
          const result = await query(config, ...args);
          await query("commit");
          return result;
        } catch (error) {
          await query("rollback");
          throw error;
        }
      }
      return query(config, ...args);
    };
    if (callback) { run().then(result => callback(null, result), error => callback(error)); return; }
    return run();
  };
});
export const db = drizzle({ client: pool, schema });

// In-place Clerk provisioning gets its own narrowly used connection pool.
// The general application pool above remains read-only during migration.
let accountPool: Pool | undefined;
let accountDb: typeof db | undefined;
export function getAccountDatabase(): typeof db {
  if (process.env.CLERK_ACCOUNT_MODE !== "existing-platform") return db;
  if (!accountDb) {
    accountPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 10_000, statement_timeout: 15_000,
      ...(process.env.NODE_ENV === "test" ? { idleTimeoutMillis: 100 } : {}),
    });
    accountDb = drizzle({ client: accountPool, schema });
  }
  return accountDb;
}
export async function closeAccountDatabase() {
  await accountPool?.end();
  accountPool = undefined;
  accountDb = undefined;
}

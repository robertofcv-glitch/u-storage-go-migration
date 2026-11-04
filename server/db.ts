import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from "@shared/schema";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";
import { quoteAuditContext } from "./quoteAuditContext";
import { hasQuoteWriteScope } from "./quotePersistenceContext";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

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

// Every pool in this process must use the same startup-selected target.
const connectionString = process.env.DATABASE_URL;
// Opaque process-local reference for this startup-selected database. It is not
// derived from the URL, credentials, host, database name or business data.
export const databaseTargetReference = randomUUID();
export const pool = new Pool({
  connectionString,
  // The restored source remains read-only even for incidental public telemetry.
  ...(process.env.FRESH_LAUNCH_MODE !== "true" &&
      process.env.NODE_ENV !== "test" ? { options: "-c default_transaction_read_only=on" } : {}),
  connectionTimeoutMillis: 10_000,
  statement_timeout: 15_000,
  ...(process.env.NODE_ENV === "test" ? { idleTimeoutMillis: 100 } : {}),
});
// Attach request identity to a transaction, not to a pooled session. Never put
// request data/credentials in SQL text or leave identity on a reused connection.
function attachQuoteAuditContext(targetPool: Pool) {
targetPool.on("connect", client => {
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
}
attachQuoteAuditContext(pool);
const readOnlyDb = drizzle({ client: pool, schema });
const transactionContext = new AsyncLocalStorage<{ database: typeof readOnlyDb; active: boolean }>();
/** Reuse the current request's transaction in storage helpers, without granting
 * any additional write capability or selecting a different connection pool. */
export function inDatabaseTransaction<T>(work: () => Promise<T>): Promise<T> {
  return db.transaction(tx => {
    const scope = { database: tx as unknown as typeof readOnlyDb, active: true };
    return transactionContext.run(scope, work).finally(() => { scope.active = false; });
  });
}
let quotePool: Pool | undefined;
let quoteDb: typeof readOnlyDb | undefined;
let reviewPool: Pool | undefined;
let reviewDb: typeof readOnlyDb | undefined;
function getQuoteDatabase(): typeof readOnlyDb {
  if (!quoteDb) {
    quotePool = new Pool({
      connectionString, max: 4,
      connectionTimeoutMillis: 10_000, statement_timeout: 15_000,
      ...(process.env.NODE_ENV === "test" ? { idleTimeoutMillis: 100 } : {}),
    });
    attachQuoteAuditContext(quotePool);
    quoteDb = drizzle({ client: quotePool, schema });
  }
  return quoteDb;
}
/** Read-only inspection of the dedicated writer; never enters a write scope. */
export async function inspectQuoteWriterReadiness() {
  const result = await getQuoteDatabase().execute(
    (await import("drizzle-orm")).sql`SELECT current_setting('transaction_read_only')='off' AS writable`);
  return result.rows[0]?.writable === true;
}
/** Inspect the selected writer without entering or granting a request write scope. */
export async function inspectQuoteWriter<T>(inspect: (database: typeof readOnlyDb) => Promise<T>): Promise<T> {
  return inspect(getQuoteDatabase());
}
/** Only authenticated quote lifecycle commands use this transaction. It never
 * grants ambient access to the capture writer or changes the general pool. */
export function inQuoteCommercialTransaction<T>(
  work: (tx: Parameters<Parameters<typeof readOnlyDb.transaction>[0]>[0]) => Promise<T>,
): Promise<T> {
  if (!reviewDb) {
    reviewPool = new Pool({
      connectionString, max: 2,
      connectionTimeoutMillis: 10_000, statement_timeout: 15_000,
      ...(process.env.NODE_ENV === "test" ? { idleTimeoutMillis: 100 } : {}),
    });
    attachQuoteAuditContext(reviewPool);
    reviewDb = drizzle({ client: reviewPool, schema });
  }
  return reviewDb.transaction(work);
}
// Existing services continue to use db; only an approved, active quote request
// can select the dedicated writer. General application writes stay read-only.
export const db: typeof readOnlyDb = new Proxy(readOnlyDb, {
  get(target, property) {
    const transaction = transactionContext.getStore();
    const selected = transaction?.active ? transaction.database : (hasQuoteWriteScope() ? getQuoteDatabase() : target);
    const value = Reflect.get(selected, property);
    return typeof value === "function" ? value.bind(selected) : value;
  },
});
export async function closeQuoteDatabase() {
  await quotePool?.end();
  await reviewPool?.end();
  quotePool = undefined;
  quoteDb = undefined;
  reviewPool = undefined;
  reviewDb = undefined;
}

// In-place Clerk provisioning gets its own narrowly used connection pool.
// The general application pool above remains read-only during migration.
let accountPool: Pool | undefined;
let accountDb: typeof db | undefined;
export function getAccountDatabase(): typeof db {
  if (process.env.CLERK_ACCOUNT_MODE !== "existing-platform") return db;
  if (!accountDb) {
    accountPool = new Pool({
      connectionString,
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

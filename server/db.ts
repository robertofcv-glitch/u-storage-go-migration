import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from "@shared/schema";
import { assertIsolatedTestTarget } from "./testSupport/databaseTarget";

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
export const db = drizzle({ client: pool, schema });

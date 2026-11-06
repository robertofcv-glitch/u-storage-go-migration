import { Pool, neonConfig } from "@neondatabase/serverless";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import ws from "ws";
import { migrationFilesInOrder } from "./migration-order";

neonConfig.webSocketConstructor = ws;

// Never apply custom DDL to staged customer data or managed production. Turning
// outgoing services on (MIGRATION_MODE off) is not approval to run custom DDL.
if (process.env.MIGRATION_MODE === "true" || process.env.NODE_ENV === "production" ||
    process.env.REPLIT_DEPLOYMENT === "1" || process.env.ALLOW_CUSTOM_MIGRATIONS !== "true") {
  throw new Error("Custom migrations are disabled during isolation, in production and without ALLOW_CUSTOM_MIGRATIONS=true. Use the approved development review / Publish flow.");
}

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required to run migrations");
}

const migrationsDirectory = resolve(process.cwd(), "migrations");
const migrationFiles = await migrationFilesInOrder(migrationsDirectory);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

try {
  for (const file of migrationFiles) {
    const sql = await readFile(resolve(migrationsDirectory, file), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("COMMIT");
      console.log(`Applied ${file}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw new Error(`Migration ${file} failed`, { cause: error });
    } finally {
      client.release();
    }
  }
} finally {
  await pool.end();
}
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { logEvent } from "../privateLogging";
import { quoteHistoryRetentionReady } from "./historyRetention";

const MIGRATION = "migrations/0076_retained_quote_references.sql";

/**
 * Owner-approved (2026-11-05): install the retained quote-history safeguard
 * automatically at startup when it is missing, so eligible quote deletion works
 * after Publish without anyone running database commands. Quote history rows
 * are kept; only their foreign key to the live quote is replaced by guards.
 *
 * Runs only when the readiness check fails, under an advisory lock (autoscale
 * instances may start together), with a short lock wait so it never stalls
 * startup behind live traffic. Any failure rolls back completely and leaves
 * quote deletion blocked with its explicit message; it is retried next start.
 */
export async function ensureQuoteHistoryRetention(): Promise<"ready" | "installed" | "failed"> {
  const writer = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 10_000 });
  writer.on("error", error => logEvent("admin.history_retention_install", { result: "failed", error }, "warn"));
  let client;
  try {
    client = await writer.connect();
    if (await quoteHistoryRetentionReady(client)) {
      logEvent("admin.history_retention_install", { result: "ready" });
      return "ready";
    }
    await client.query("SET lock_timeout = '5s'");
    await client.query("SET statement_timeout = '120s'");
    await client.query("SELECT pg_advisory_lock(hashtext('quote_history_retention_install'))");
    try {
      // Another instance may have completed it while this one waited.
      if (await quoteHistoryRetentionReady(client)) {
        logEvent("admin.history_retention_install", { result: "ready" });
        return "ready";
      }
      const migration = await readFile(path.resolve(process.cwd(), MIGRATION), "utf8");
      try {
        await client.query(migration);
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
      const ready = await quoteHistoryRetentionReady(client);
      logEvent("admin.history_retention_install", { result: ready ? "installed" : "not-ready" }, ready ? "info" : "warn");
      return ready ? "installed" : "failed";
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtext('quote_history_retention_install'))").catch(() => undefined);
    }
  } catch (error) {
    logEvent("admin.history_retention_install", { result: "failed", error }, "warn");
    return "failed";
  } finally {
    client?.release();
    await writer.end().catch(() => undefined);
  }
}

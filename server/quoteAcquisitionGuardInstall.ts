import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool, type PoolClient } from "pg";
import { logEvent } from "./privateLogging";
import { QUOTE_ACQUISITION_READY_SQL } from "./services/quoteAcquisitionMetadata";

export const QUOTE_ACQUISITION_GUARD_FILE = "migrations/reviewed/quote_acquisition_guard.sql";
const LOCK_KEY = "quote_acquisition_guard_install";

function guardSourcePath(): string {
  return process.env.NODE_ENV === "production"
    ? path.resolve(process.cwd(), "dist", QUOTE_ACQUISITION_GUARD_FILE)
    : path.resolve(process.cwd(), QUOTE_ACQUISITION_GUARD_FILE);
}

async function isGuardReady(client: PoolClient): Promise<boolean> {
  const result = await client.query(QUOTE_ACQUISITION_READY_SQL);
  return result.rows[0]?.ready === true;
}

/**
 * Owner-approved (2026-12-08): install the reviewed quote acquisition guard
 * automatically at startup when missing, so Publish alone enables detailed
 * first-touch and latest-touch attribution without manual SQL.
 *
 * Uses migrations/reviewed/quote_acquisition_guard.sql verbatim in its single
 * transaction under an advisory lock. If the guard already matches, it is a
 * no-op. If the column is missing or an existing guard/trigger drifted, it
 * rolls back without overwriting and returns "failed" so the app still starts
 * with fail-closed detailed attribution.
 */
export async function ensureQuoteAcquisitionGuard(
  connectionString = process.env.DATABASE_URL,
): Promise<"ready" | "installed" | "failed"> {
  const writer = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000 });
  writer.on("error", error => logEvent("quote.acquisition_guard_install", { result: "failed", error }, "warn"));
  let client: PoolClient | undefined;
  try {
    client = await writer.connect();
    if (await isGuardReady(client)) {
      logEvent("quote.acquisition_guard_install", { result: "ready" });
      return "ready";
    }
    await client.query("SET lock_timeout = '5s'");
    await client.query("SET statement_timeout = '30s'");
    await client.query("SET search_path = public, pg_catalog");
    await client.query("SELECT pg_advisory_lock(hashtext($1))", [LOCK_KEY]);
    try {
      // Another instance may have installed the guard while we waited.
      if (await isGuardReady(client)) {
        logEvent("quote.acquisition_guard_install", { result: "ready" });
        return "ready";
      }
      const sqlSource = await readFile(guardSourcePath(), "utf8");
      try {
        await client.query(sqlSource);
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
      const ready = await isGuardReady(client);
      logEvent(
        "quote.acquisition_guard_install",
        { result: ready ? "installed" : "failed" },
        ready ? "info" : "warn",
      );
      return ready ? "installed" : "failed";
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtext($1))", [LOCK_KEY]).catch(() => undefined);
    }
  } catch (error) {
    logEvent("quote.acquisition_guard_install", { result: "failed", error }, "warn");
    return "failed";
  } finally {
    client?.release();
    await writer.end().catch(() => undefined);
  }
}

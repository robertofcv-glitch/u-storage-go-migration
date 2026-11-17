import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import { pool } from "../db";

export const ITEM_TRUCK_DIMENSIONS_MIGRATION = "migrations/0085_item_truck_dimensions.sql";

const REQUIRED_COLUMNS: Record<string, string[]> = {
  inventory_categories: ["est_length_m", "est_width_m", "est_height_m", "must_stay_upright", "dimensions_source"],
  truck_types: ["cargo_length_m", "cargo_width_m", "cargo_height_m", "door_width_m", "door_height_m", "dimensions_source"],
  inventory_items: ["measured_length_m", "measured_width_m", "measured_height_m"],
};

export class ItemTruckDimensionsUnavailableError extends Error {
  code = "ITEM_TRUCK_DIMENSIONS_UNAVAILABLE";
  constructor(public missing: string[]) {
    super(`Item and truck dimensions are not installed (missing: ${missing.join(", ")})`);
  }
}

/** Lists missing dimension columns; empty when the fit rule's data is installed. */
export async function missingItemTruckDimensionColumns(client: Pick<PoolClient, "query">): Promise<string[]> {
  const { rows } = await client.query(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = ANY($1::text[])`, [Object.keys(REQUIRED_COLUMNS)]);
  const present = new Set(rows.map((row: any) => `${row.table_name}.${row.column_name}`));
  return Object.entries(REQUIRED_COLUMNS).flatMap(([table, columns]) =>
    columns.filter(column => !present.has(`${table}.${column}`)).map(column => `${table}.${column}`));
}

/**
 * Narrow production/preview startup install of the reviewed additive migration:
 * one transaction, advisory lock, short lock timeout, readiness verified before
 * COMMIT. It only adds the nullable columns and fills suggested values where a
 * row was never prepared. No quotes, rates, offers or assignments are touched.
 * Failure throws; there is no silent "no size limit" fallback.
 */
export async function ensureItemTruckDimensions({ attempts = 3, retryDelayMs = 2000 } = {}): Promise<void> {
  const source = await readFile(ITEM_TRUCK_DIMENSIONS_MIGRATION, "utf8");
  for (let attempt = 1; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query("SET LOCAL statement_timeout = '30s'");
      await client.query("SELECT pg_advisory_xact_lock(hashtext('item_truck_dimensions_install'))");
      await client.query(source);
      const missing = await missingItemTruckDimensionColumns(client);
      if (missing.length) throw new ItemTruckDimensionsUnavailableError(missing);
      await client.query("COMMIT");
      return;
    } catch (error: any) {
      await client.query("ROLLBACK").catch(() => undefined);
      // Only a lock wait is retried; every other failure is reported at once.
      if (error?.code === "55P03" && attempt < attempts) {
        await new Promise(resolve => setTimeout(resolve, retryDelayMs));
        continue;
      }
      throw error;
    } finally { client.release(); }
  }
}

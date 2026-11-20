import { getTableColumns, getTableName, sql } from "drizzle-orm";
import { db } from "../db";
import { serviceConfirmations, quotePriceAdjustments, quoteAdjustmentRefunds } from "@shared/schema";
import { cacheUnavailableReadSchemaProbe } from "./readSchemaProbeCache";

// Read capability checks for facts that accompany a service but do not define
// it. A service row stays visible when one of these optional evidence stores is
// not installed; the fact is reported as unavailable, never as empty history.
// Never use these probes to authorize commands, payments or confirmation.
function probe(tables: any[]) {
  const names = tables.map(table => getTableName(table));
  const identifiers = tables.flatMap(table => Object.values(getTableColumns(table))
    .map((column: any) => `${getTableName(table)}.${column.name}`));
  return cacheUnavailableReadSchemaProbe(async () => {
    const result = await db.execute(sql`SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name IN (${sql.join(names.map(name => sql`${name}`), sql`, `)})`);
    const present = new Set(result.rows.map(row => `${row.table_name}.${row.column_name}`));
    return identifiers.every(identifier => present.has(identifier));
  });
}

export const serviceConfirmationReadReady = probe([serviceConfirmations]);
export const serviceAdjustmentReadReady = probe([quotePriceAdjustments, quoteAdjustmentRefunds]);

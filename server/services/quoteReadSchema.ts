import { getTableName, sql } from "drizzle-orm";
import { db } from "../db";
import { commercialEvidenceTables, commercialEvidenceIdentifiers } from "../commercialEvidenceContract";
import { logEvent } from "../privateLogging";

// This is a read capability check, not permission to migrate commercial or
// financial data. The underlying evidence queries select these complete rows.
export async function commercialReadSchemaReady(): Promise<boolean> {
  const tables = commercialEvidenceTables;
  const names = tables.map(table => getTableName(table));
  const result = await db.execute(sql`SELECT table_name, column_name
    FROM information_schema.columns WHERE table_schema='public'
    AND table_name IN (${sql.join(names.map(name => sql`${name}`), sql`, `)})`);
  const present = new Set(result.rows.map(row => `${row.table_name}.${row.column_name}`));
  const missing = commercialEvidenceIdentifiers.filter(identifier => !present.has(identifier));
  // Private logging caps arrays at 40 identifiers. One event per table keeps
  // the full gap inspectable without customer data or truncated dependencies.
  for (const name of names) {
    const identifiers = missing.filter(identifier => identifier.startsWith(`${name}.`));
    if (identifiers.length) logEvent("quote.read_schema", {
      result: "not-ready", stage: "quote-evidence",
      missingCount: missing.length, missingIdentifiers: identifiers,
    }, "warn");
  }
  return !missing.length;
}

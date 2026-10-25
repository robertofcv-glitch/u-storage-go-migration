import { getTableColumns, getTableName, sql } from "drizzle-orm";
import { db } from "../db";
import {
  quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions,
  operationalServices, serviceCollections, quotePaymentReceipts, quoteServiceCompletions, servicePhysicalCompletions,
  quoteCancellations, quoteAdditionalChargeReceipts, quoteFinanceEvents,
} from "@shared/schema";
import { logEvent } from "../privateLogging";

// This is a read capability check, not permission to migrate commercial or
// financial data. The underlying evidence queries select these complete rows.
export async function commercialReadSchemaReady(): Promise<boolean> {
  const tables = [
    quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions,
    operationalServices, serviceCollections, quotePaymentReceipts, quoteServiceCompletions, servicePhysicalCompletions,
    quoteCancellations, quoteAdditionalChargeReceipts, quoteFinanceEvents,
  ];
  const names = tables.map(table => getTableName(table));
  const result = await db.execute(sql`SELECT table_name, column_name
    FROM information_schema.columns WHERE table_schema='public'
    AND table_name IN (${sql.join(names.map(name => sql`${name}`), sql`, `)})`);
  const present = new Set(result.rows.map(row => `${row.table_name}.${row.column_name}`));
  const missing = tables.flatMap(table => Object.values(getTableColumns(table))
    .map(column => `${getTableName(table)}.${column.name}`)
    .filter(identifier => !present.has(identifier)));
  if (missing.length) logEvent("quote.read_schema", {
    result: "not-ready", stage: "quote-evidence",
    missingCount: missing.length, missingIdentifiers: missing,
  }, "warn");
  return !missing.length;
}

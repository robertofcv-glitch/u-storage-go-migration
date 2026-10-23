import { getTableColumns, getTableName, sql } from "drizzle-orm";
import { db } from "./db";
import { logEvent, safeErrorMetadata } from "./privateLogging";
import { quoteReadDependencies, type QuoteReadStage } from "./quoteReadContract";

/** Diagnose only; never substitute an empty result or change capabilities.
 * Metadata failures must not replace the original application failure.
 */
export async function quoteReadStage<T>(stage: QuoteReadStage, work: () => PromiseLike<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const code = safeErrorMetadata(error).code;
    let missingIdentifiers: string[] = [];
    if (code === "42703" || code === "42P01") {
      try {
        const tables = quoteReadDependencies[stage];
        const names = tables.map(table => getTableName(table));
        const result = await db.execute(sql`SELECT table_name, column_name
          FROM information_schema.columns WHERE table_schema='public'
          AND table_name IN (${sql.join(names.map(name => sql`${name}`), sql`, `)})`);
        const present = new Set(result.rows.map(row => `${row.table_name}.${row.column_name}`));
        missingIdentifiers = tables.flatMap(table => Object.values(getTableColumns(table))
          .map(column => `${getTableName(table)}.${column.name}`)
          .filter(identifier => !present.has(identifier)));
      } catch {
        // A failed probe is not proof of absent schema.
      }
    }
    logEvent("quote.read_failed", { stage, error, missingIdentifiers }, "error");
    throw error;
  }
}

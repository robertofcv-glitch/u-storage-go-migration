import { sql } from "drizzle-orm";
import { db } from "../db";
import type { Quote } from "@shared/schema";
import { QuoteSavingUnavailable } from "./quoteProspectReadiness";

type Database = Pick<typeof db, "execute">;

/** Column and immutable-evidence guard are a separately approved rollout. */
export async function quoteAcquisitionReady(database: Database = db): Promise<boolean> {
  const result = await database.execute(sql`SELECT
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
      AND table_name='quotes' AND column_name='acquisition' AND data_type='jsonb')
    AND EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname='quotes'
      AND t.tgname='quote_acquisition_guard' AND t.tgenabled IN ('O','A')
      AND NOT t.tgisinternal) AS ready`);
  return result.rows[0]?.ready === true;
}

export async function readQuoteAcquisition(quote: Quote, database: Database = db): Promise<Quote> {
  // Whole-row JSON lookup can read an optional field without naming an absent
  // SQL column. Do not mislabel an unavailable rollout as recorded-null history.
  const result = await database.execute(sql`SELECT to_jsonb(q)->'acquisition' AS acquisition,
    to_jsonb(q) ? 'acquisition' AS available FROM quotes q WHERE q.id=${quote.id}`);
  if (!result.rows.length) throw new Error("Quote acquisition row unavailable");
  return { ...quote, acquisition: result.rows[0].acquisition as Quote["acquisition"],
    acquisitionAvailable: result.rows[0].available === true && await quoteAcquisitionReady(database) };
}

export async function writeQuoteAcquisition(id: string, acquisition: Quote["acquisition"], database: Database = db) {
  if (acquisition === undefined) return;
  if (!await quoteAcquisitionReady(database)) {
    throw new QuoteSavingUnavailable(["quotes.acquisition"]);
  }
  // Called in the quote transaction, before submission so the existing guard
  // checks the original draft state. The transaction rolls back on any failure.
  await database.execute(sql`UPDATE quotes SET acquisition=${JSON.stringify(acquisition)}::jsonb WHERE id=${id}`);
}

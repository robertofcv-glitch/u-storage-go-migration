import { sql } from "drizzle-orm";
import { db } from "../db";
import type { Quote } from "@shared/schema";

type Database = Pick<typeof db, "execute">;

export const QUOTE_ACQUISITION_READY_SQL = `SELECT
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
      AND table_name='quotes' AND column_name='acquisition' AND data_type='jsonb')
    AND EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
      JOIN pg_language l ON l.oid=p.prolang
      WHERE n.nspname='public' AND c.relname='quotes'
      AND t.tgname='quote_acquisition_guard' AND t.tgenabled IN ('O','A')
      AND t.tgtype=19 AND NOT t.tgisinternal
      AND NOT t.tgdeferrable AND t.tgqual IS NULL AND t.tgnargs=0
      AND t.tgattr::text=(SELECT attnum::text FROM pg_attribute
        WHERE attrelid=c.oid AND attname='acquisition' AND NOT attisdropped)
      AND pn.nspname='public' AND p.proname='guard_quote_acquisition'
      AND l.lanname='plpgsql' AND NOT p.prosecdef
      -- Fingerprint of the reviewed 0068 body (whitespace normalized).
      -- A same-named no-op function must never authorize protected writes.
      AND md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g')))='977857920a09526501a8b16f27fc725c'
      AND NOT t.tgisinternal) AS ready`;

/** Column and immutable-evidence guard are a separately approved rollout. */
export async function quoteAcquisitionReady(database: Database = db): Promise<boolean> {
  const result = await database.execute(sql.raw(QUOTE_ACQUISITION_READY_SQL));
  return result.rows[0]?.ready === true;
}

export async function readQuoteAcquisition(quote: Quote, database: Database = db): Promise<Quote> {
  // Whole-row JSON lookup can read an optional field without naming an absent
  // SQL column. Do not mislabel an unavailable rollout as recorded-null history.
  const result = await database.execute(sql`SELECT to_jsonb(q)->'acquisition' AS acquisition,
    to_jsonb(q) ? 'acquisition' AS available, to_jsonb(q)->'campaign_evidence' AS campaign_evidence
    FROM quotes q WHERE q.id=${quote.id}`);
  if (!result.rows.length) throw new Error("Quote acquisition row unavailable");
  return { ...quote, campaignEvidence: result.rows[0].campaign_evidence as Quote["campaignEvidence"],
    acquisition: result.rows[0].acquisition as Quote["acquisition"],
    acquisitionAvailable: result.rows[0].available === true };
}

export async function writeQuoteAcquisition(id: string, acquisition: Quote["acquisition"], database: Database = db) {
  if (acquisition === undefined) return;
  if (!await quoteAcquisitionReady(database)) {
    throw Object.assign(new Error("Detailed quote origins are unavailable; no changes were saved"),
      { status: 503, code: "QUOTE_ACQUISITION_UNAVAILABLE" });
  }
  // Called in the quote transaction, before submission so the existing guard
  // checks the original draft state. The transaction rolls back on any failure.
  await database.execute(sql`UPDATE quotes SET acquisition=${JSON.stringify(acquisition)}::jsonb WHERE id=${id}`);
}

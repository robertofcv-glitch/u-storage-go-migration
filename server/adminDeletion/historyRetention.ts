import type { PoolClient } from "pg";

export const retainedQuoteHistory = ["quote_activity_log", "quote_status_history"] as const;

/** Per transaction, never cached: partially installed transitions must fail closed. */
export async function quoteHistoryRetentionReady(client: PoolClient) {
  const { rows: [row] } = await client.query(`SELECT
    to_regclass('public.quote_history_references') IS NOT NULL
    AND (SELECT count(*)=4 FROM information_schema.columns WHERE table_schema='public'
      AND table_name='quote_history_references' AND column_name IN ('id','quote_number','quote_created_at','retained_at'))
    AND EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=to_regclass('public.quote_history_references')
      AND c.contype='p' AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='id')]::smallint[])
    -- Pin reviewed bodies, not merely object names. A no-op or partial repair
    -- must not make a cleanup look ready. Hashes are of PostgreSQL prosrc.
    AND (SELECT count(*)=3 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.pronargs=0 AND (
        (p.proname='guard_quote_history_reference' AND md5(p.prosrc)='c0cd68f10dd641c8bed3ef64f0af76fd')
        OR (p.proname='immutable_quote_history_reference' AND md5(p.prosrc)='5484ab6e510d7467472f66e932870629')
        OR (p.proname='quote_history_immutable' AND md5(p.prosrc)='6db95c584da156c6212b25b1f49f4f73')))
    AND NOT EXISTS(SELECT 1 FROM pg_constraint WHERE contype='f'
      AND conrelid IN (to_regclass('public.quote_activity_log'),to_regclass('public.quote_status_history'))
      AND confrelid='public.quotes'::regclass)
    AND (SELECT count(*)=2 FROM pg_constraint c WHERE contype='f' AND convalidated
      AND conrelid IN (to_regclass('public.quote_activity_log'),to_regclass('public.quote_status_history'))
      AND confrelid=to_regclass('public.quote_history_references') AND confdeltype='r'
      AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='quote_id')]::smallint[]
      AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[])
    AND (SELECT count(*)=6 FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND t.tgenabled='O'
      AND t.tgqual IS NULL AND NOT t.tgisinternal AND (
        (t.tgrelid=to_regclass('public.quotes') AND t.tgname='retained_quote_identity' AND t.tgtype=23 AND p.proname='guard_quote_history_reference')
        OR (t.tgrelid=to_regclass('public.quote_history_references') AND t.tgname='retained_quote_identity_immutable' AND t.tgtype=27 AND p.proname='immutable_quote_history_reference')
        OR (t.tgrelid IN (to_regclass('public.quote_activity_log'),to_regclass('public.quote_status_history')) AND (
          (t.tgname='retained_history_live_quote' AND t.tgtype=7 AND p.proname='guard_quote_history_reference')
          OR (t.tgname='immutable_quote_evidence' AND t.tgtype=27 AND p.proname='quote_history_immutable')))))
    AS ready`);
  return row?.ready === true;
}

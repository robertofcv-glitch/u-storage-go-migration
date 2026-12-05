-- Optional rollback for an UNUSED attribution rollout only. Not auto-executed.
-- Once any evidence exists, retain the nullable columns and roll back app code
-- instead: dropping them would destroy attribution and is deliberately refused.
BEGIN;
DO $rollback$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.guard_quote_acquisition()')
      AND (prosecdef OR md5(btrim(regexp_replace(prosrc, '[[:space:]]+', ' ', 'g'))) <>
        '977857920a09526501a8b16f27fc725c')) THEN
    RAISE EXCEPTION 'Acquisition guard drift: rollback refused';
  END IF;
  IF EXISTS (SELECT 1 FROM public.quotes q WHERE
    to_jsonb(q)->'acquisition' IS NOT NULL AND to_jsonb(q)->'acquisition' <> 'null'::jsonb OR
    to_jsonb(q)->'campaign_evidence' IS NOT NULL AND to_jsonb(q)->'campaign_evidence' <> 'null'::jsonb)
    OR EXISTS (SELECT 1 FROM public.marketing_page_views v WHERE
      to_jsonb(v)->'campaign_evidence' IS NOT NULL AND to_jsonb(v)->'campaign_evidence' <> 'null'::jsonb) THEN
    RAISE EXCEPTION 'Attribution evidence exists: retain columns and roll back application code instead';
  END IF;
END $rollback$;
DROP TRIGGER IF EXISTS quote_acquisition_guard ON public.quotes;
DROP FUNCTION IF EXISTS public.guard_quote_acquisition();
ALTER TABLE public.quotes DROP COLUMN IF EXISTS acquisition;
ALTER TABLE public.quotes DROP COLUMN IF EXISTS campaign_evidence;
ALTER TABLE public.marketing_page_views DROP COLUMN IF EXISTS campaign_evidence;
COMMIT;

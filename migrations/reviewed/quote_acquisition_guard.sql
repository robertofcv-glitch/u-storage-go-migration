-- PREPARATION ONLY. Requires separate release approval, not startup or Publish.
-- Publish carries the acquisition column, but not this function/trigger.
-- Run only on a separately approved target after its managed column exists.
-- Unlike the historical fixture migration 0068, never replaces drifted guards.
BEGIN;
DO $install$
DECLARE
  body_hash text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
    AND table_name='quotes' AND column_name='acquisition' AND data_type='jsonb') THEN
    RAISE EXCEPTION 'Managed acquisition column must be reviewed and prepared first';
  END IF;
  SELECT md5(btrim(regexp_replace(prosrc, '[[:space:]]+', ' ', 'g'))) INTO body_hash
    FROM pg_proc WHERE oid=to_regprocedure('public.guard_quote_acquisition()');
  IF body_hash IS NOT NULL AND body_hash <> '977857920a09526501a8b16f27fc725c' THEN
    RAISE EXCEPTION 'Acquisition guard drift: no objects changed';
  END IF;
  IF body_hash IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
    WHERE p.oid=to_regprocedure('public.guard_quote_acquisition()')
      AND l.lanname='plpgsql' AND NOT p.prosecdef AND p.prorettype='trigger'::regtype
  ) THEN
    RAISE EXCEPTION 'Acquisition function properties drifted: no objects changed';
  END IF;
  IF body_hash IS NULL THEN
    EXECUTE $function$
CREATE FUNCTION public.guard_quote_acquisition() RETURNS trigger LANGUAGE plpgsql AS $body$
BEGIN
  IF OLD.acquisition IS DISTINCT FROM NEW.acquisition THEN
    IF OLD.is_partial IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Submitted acquisition evidence is immutable' USING ERRCODE='23514';
    END IF;
    IF OLD.acquisition IS NOT NULL AND OLD.acquisition->'first' IS DISTINCT FROM NEW.acquisition->'first' THEN
      RAISE EXCEPTION 'First acquisition arrival is immutable' USING ERRCODE='23514';
    END IF;
    IF OLD.acquisition->'latest' IS NOT NULL AND (
      NEW.acquisition->'latest' IS NULL OR
      (NEW.acquisition->'latest'->>'capturedAt')::numeric <= (OLD.acquisition->'latest'->>'capturedAt')::numeric
    ) THEN
      RAISE EXCEPTION 'Latest acquisition referral must advance' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $body$;
    $function$;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.quotes'::regclass AND tgname='quote_acquisition_guard') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
      WHERE t.tgrelid='public.quotes'::regclass AND t.tgname='quote_acquisition_guard'
      AND t.tgenabled IN ('O','A') AND t.tgtype=19 AND NOT t.tgisinternal AND NOT t.tgdeferrable
      AND t.tgqual IS NULL AND t.tgnargs=0 AND t.tgattr::text=(SELECT attnum::text
        FROM pg_attribute WHERE attrelid=t.tgrelid AND attname='acquisition' AND NOT attisdropped)
      AND n.nspname='public' AND p.proname='guard_quote_acquisition'
      AND l.lanname='plpgsql' AND NOT p.prosecdef) THEN
      RAISE EXCEPTION 'Acquisition trigger drift: no objects changed';
    END IF;
  ELSE
    CREATE TRIGGER quote_acquisition_guard BEFORE UPDATE OF acquisition ON public.quotes
      FOR EACH ROW EXECUTE FUNCTION public.guard_quote_acquisition();
  END IF;
END $install$;
COMMIT;

-- Additive only. Review/apply through the separately approved schema rollout.
-- No historical evidence is inferred, migrated or backfilled.
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS acquisition jsonb;

CREATE OR REPLACE FUNCTION guard_quote_acquisition() RETURNS trigger LANGUAGE plpgsql AS $$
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
END $$;
DROP TRIGGER IF EXISTS quote_acquisition_guard ON quotes;
CREATE TRIGGER quote_acquisition_guard BEFORE UPDATE OF acquisition ON quotes
FOR EACH ROW EXECUTE FUNCTION guard_quote_acquisition();

-- Reviewed transition; disposable rehearsal / separately approved installation only.
-- Never run at application startup or in a deployment hook.
BEGIN;
LOCK TABLE quotes, quote_activity_log, quote_status_history IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE IF NOT EXISTS quote_history_references (
  id varchar PRIMARY KEY,
  quote_number text,
  quote_created_at timestamp,
  retained_at timestamp NOT NULL DEFAULT now()
);
-- Existing history must resolve to its original live quote. Do not invent
-- identities for orphaned evidence or overwrite a previously reserved identity.
INSERT INTO quote_history_references(id,quote_number,quote_created_at)
  SELECT id,quote_number,created_at FROM quotes ON CONFLICT (id) DO NOTHING;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM quotes q JOIN quote_history_references r USING(id)
    WHERE (q.quote_number,q.created_at) IS DISTINCT FROM (r.quote_number,r.quote_created_at))
  THEN RAISE EXCEPTION 'Retained quote identity mismatch'; END IF;
END $$;
-- Prior eligible deletions may already have soft-reference audit evidence.
-- Reserve those IDs too; absence of an original folio is not permission to
-- reuse an identifier and attach old audit to a new customer request.
INSERT INTO quote_history_references(id)
  SELECT quote_id FROM quote_audit_events
  UNION SELECT quote_id FROM quote_business_actions
  ON CONFLICT (id) DO NOTHING;
DO $$ BEGIN
  IF to_regclass('public.admin_deletion_operations') IS NOT NULL THEN
    INSERT INTO quote_history_references(id)
      SELECT target_id FROM admin_deletion_operations WHERE kind='quotes'
      ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION guard_quote_history_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='quotes' THEN
    IF TG_OP='UPDATE' THEN
      IF NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'Quote identity cannot change'; END IF;
      RETURN NEW;
    END IF;
    -- A conflict means this ID has already been used, including deleted quotes.
    INSERT INTO public.quote_history_references(id,quote_number,quote_created_at)
      VALUES(NEW.id,NEW.quote_number,NEW.created_at);
    RETURN NEW;
  END IF;
  -- The retained FK alone would permit appending to a deleted identity.
  -- Lock the live root so deletion and a new history event serialize.
  PERFORM 1 FROM public.quotes WHERE id=NEW.quote_id FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'History requires a live quote' USING ERRCODE='23503'; END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION immutable_quote_history_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Retained quote identities are immutable'; END $$;
DROP TRIGGER IF EXISTS retained_quote_identity_immutable ON quote_history_references;
CREATE TRIGGER retained_quote_identity_immutable BEFORE UPDATE OR DELETE ON quote_history_references
 FOR EACH ROW EXECUTE FUNCTION immutable_quote_history_reference();
DROP TRIGGER IF EXISTS retained_quote_identity ON quotes;
CREATE TRIGGER retained_quote_identity BEFORE INSERT OR UPDATE OF id ON quotes
 FOR EACH ROW EXECUTE FUNCTION guard_quote_history_reference();
DO $$ DECLARE t text; f record; BEGIN
  FOREACH t IN ARRAY ARRAY['quote_activity_log','quote_status_history'] LOOP
    -- Replace only the reviewed single-column quote_id -> quotes.id edge.
    FOR f IN SELECT c.conname FROM pg_constraint c
      WHERE c.contype='f' AND c.conrelid=to_regclass('public.'||t)
      AND c.confrelid IN ('public.quotes'::regclass,'public.quote_history_references'::regclass)
      AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='quote_id')]::smallint[]
      AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]
    LOOP EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I',t,f.conname); END LOOP;
    IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('public.'||t)
      AND conname=t||'_retained_quote_fk') THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY(quote_id) REFERENCES public.quote_history_references(id) ON DELETE RESTRICT',t,t||'_retained_quote_fk');
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS retained_history_live_quote ON public.%I',t);
    EXECUTE format('CREATE TRIGGER retained_history_live_quote BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION guard_quote_history_reference()',t);
    -- Preserve the existing commercial append-only trigger, not a bypass.
    IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('public.'||t)
      AND tgname='immutable_quote_evidence' AND tgenabled='O'
      AND tgfoid='public.quote_history_immutable()'::regprocedure AND tgtype=27) THEN
      RAISE EXCEPTION 'Commercial immutable history prerequisite missing';
    END IF;
  END LOOP;
END $$;
COMMIT;

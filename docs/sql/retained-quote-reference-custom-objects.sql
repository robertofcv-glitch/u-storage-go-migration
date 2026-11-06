-- CUSTOM-OBJECT PHASE ONLY. No connection discovery or automatic execution.
-- Requires the separately approved additive table-only Publish first.
-- Production execution and identity population require target-specific approval.
-- Publish, not this file, owns the later foreign-key transition.
BEGIN;
LOCK TABLE quotes, quote_activity_log, quote_status_history, quote_history_references IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO quote_history_references(id,quote_number,quote_created_at)
  SELECT id,quote_number,created_at FROM quotes ON CONFLICT (id) DO NOTHING;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM quotes q JOIN quote_history_references r USING(id)
    WHERE (q.quote_number,q.created_at) IS DISTINCT FROM (r.quote_number,r.quote_created_at))
  THEN RAISE EXCEPTION 'Retained quote identity mismatch'; END IF;
END $$;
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
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['quote_activity_log','quote_status_history'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS retained_history_live_quote ON public.%I',t);
    EXECUTE format('CREATE TRIGGER retained_history_live_quote BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION guard_quote_history_reference()',t);
    IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('public.'||t)
      AND tgname='immutable_quote_evidence' AND tgenabled='O'
      AND tgfoid='public.quote_history_immutable()'::regprocedure AND tgtype=27) THEN
      RAISE EXCEPTION 'Commercial immutable history prerequisite missing';
    END IF;
    IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('public.'||t)
      AND tgname='retained_history_live_quote' AND tgenabled='O' AND tgtype=7
      AND tgfoid='public.guard_quote_history_reference()'::regprocedure) THEN
      RAISE EXCEPTION 'Live quote insert integrity missing';
    END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM quotes q WHERE NOT EXISTS(SELECT 1 FROM quote_history_references r WHERE r.id=q.id))
    OR EXISTS(SELECT 1 FROM quote_activity_log h WHERE NOT EXISTS(SELECT 1 FROM quote_history_references r WHERE r.id=h.quote_id))
    OR EXISTS(SELECT 1 FROM quote_status_history h WHERE NOT EXISTS(SELECT 1 FROM quote_history_references r WHERE r.id=h.quote_id))
  THEN RAISE EXCEPTION 'Retained identity coverage missing'; END IF;
END $$;
COMMIT;

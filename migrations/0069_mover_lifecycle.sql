-- REVIEW-ONLY additive rollout. Do not run at startup, push schemas, backfill
-- historical company states, grant permissions or activate any company.
CREATE TABLE IF NOT EXISTS mover_lifecycle_events (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
 mover_profile_id varchar NOT NULL, version integer NOT NULL CHECK(version > 0),
 from_state text NOT NULL, to_state text NOT NULL,
 legacy_from_status text, action text NOT NULL,
 actor_id varchar NOT NULL, reason text NOT NULL CHECK(length(trim(reason)) > 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT mover_lifecycle_target CHECK(to_state IN ('applied','under_review','active','deactivated'))
);
CREATE UNIQUE INDEX IF NOT EXISTS mover_lifecycle_version ON mover_lifecycle_events(mover_profile_id,version);
CREATE TABLE IF NOT EXISTS mover_document_waiver_events (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
 mover_profile_id varchar NOT NULL, document_type_id varchar NOT NULL,
 version integer NOT NULL CHECK(version > 0),
 action text NOT NULL CHECK(action IN ('grant','revoke')),
 actor_id varchar NOT NULL, reason text NOT NULL CHECK(length(trim(reason)) > 0),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mover_document_waiver_version ON mover_document_waiver_events(mover_profile_id,document_type_id,version);
CREATE INDEX IF NOT EXISTS mover_document_waiver_company ON mover_document_waiver_events(mover_profile_id);

CREATE OR REPLACE FUNCTION retain_mover_lifecycle_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Mover lifecycle and waiver evidence is append-only';
END $$;
DROP TRIGGER IF EXISTS mover_lifecycle_retain ON mover_lifecycle_events;
CREATE TRIGGER mover_lifecycle_retain BEFORE UPDATE OR DELETE ON mover_lifecycle_events
 FOR EACH ROW EXECUTE FUNCTION retain_mover_lifecycle_evidence();
DROP TRIGGER IF EXISTS mover_waiver_retain ON mover_document_waiver_events;
CREATE TRIGGER mover_waiver_retain BEFORE UPDATE OR DELETE ON mover_document_waiver_events
 FOR EACH ROW EXECUTE FUNCTION retain_mover_lifecycle_evidence();

CREATE OR REPLACE FUNCTION stamp_mover_lifecycle_command() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM set_config('app.mover_lifecycle_event', NEW.id, true);
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mover_lifecycle_stamp ON mover_lifecycle_events;
CREATE TRIGGER mover_lifecycle_stamp AFTER INSERT ON mover_lifecycle_events
 FOR EACH ROW EXECUTE FUNCTION stamp_mover_lifecycle_command();
CREATE OR REPLACE FUNCTION guard_mover_lifecycle_projection() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event mover_lifecycle_events;
BEGIN
 IF NEW.partner_status IS NOT DISTINCT FROM OLD.partner_status THEN RETURN NEW; END IF;
 SELECT * INTO event FROM mover_lifecycle_events
  WHERE id = current_setting('app.mover_lifecycle_event', true)
    AND mover_profile_id = OLD.id;
 IF event.id IS NULL OR event.legacy_from_status IS DISTINCT FROM OLD.partner_status
   OR NEW.partner_status IS DISTINCT FROM (CASE event.to_state
     WHEN 'applied' THEN 'pending' WHEN 'under_review' THEN 'documents_review'
     WHEN 'active' THEN 'active' WHEN 'deactivated' THEN 'inactive' END)
 THEN RAISE EXCEPTION 'Versioned Mover lifecycle command required'; END IF;
 PERFORM set_config('app.mover_lifecycle_event', '', true);
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mover_lifecycle_projection_guard ON mover_profiles;
CREATE TRIGGER mover_lifecycle_projection_guard BEFORE UPDATE OF partner_status ON mover_profiles
 FOR EACH ROW EXECUTE FUNCTION guard_mover_lifecycle_projection();

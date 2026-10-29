-- REVIEW ONLY. No automatic installation, storage provisioning, historical
-- waiver approval, company activation or outbound delivery.
CREATE TABLE IF NOT EXISTS mover_document_policies (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
 document_type_id varchar NOT NULL,
 version integer NOT NULL CHECK(version > 0),
 waivability text NOT NULL CHECK(waivability IN ('allowed','forbidden','unknown')),
 actor_id varchar NOT NULL, reason text NOT NULL CHECK(length(trim(reason)) > 0),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mover_document_policy_version ON mover_document_policies(document_type_id,version);
ALTER TABLE mover_document_waiver_events ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'company';
ALTER TABLE mover_document_waiver_events ADD COLUMN IF NOT EXISTS target_id varchar NOT NULL DEFAULT 'company';
ALTER TABLE mover_document_waiver_events ADD COLUMN IF NOT EXISTS policy_version integer;
ALTER TABLE mover_document_waiver_events ADD COLUMN IF NOT EXISTS requirement_fingerprint text;
ALTER TABLE mover_document_waiver_events ADD COLUMN IF NOT EXISTS effective_at timestamptz;
ALTER TABLE mover_document_waiver_events ADD COLUMN IF NOT EXISTS expires_at timestamptz;
DROP INDEX IF EXISTS mover_document_waiver_version;
CREATE UNIQUE INDEX mover_document_waiver_version ON mover_document_waiver_events(mover_profile_id,document_type_id,scope,target_id,version);
DROP TRIGGER IF EXISTS mover_document_policy_retain ON mover_document_policies;
CREATE TRIGGER mover_document_policy_retain BEFORE UPDATE OR DELETE ON mover_document_policies
 FOR EACH ROW EXECUTE FUNCTION retain_mover_lifecycle_evidence();
CREATE OR REPLACE FUNCTION guard_mover_waiver_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.scope NOT IN ('company','vehicle','personnel')
    OR (NEW.scope='company') <> (NEW.target_id='company')
    OR (NEW.action='grant' AND (NEW.policy_version IS NULL OR NEW.requirement_fingerprint IS NULL OR NEW.effective_at IS NULL))
    OR (NEW.expires_at IS NOT NULL AND NEW.expires_at <= NEW.effective_at)
 THEN RAISE EXCEPTION 'Explicit waiver policy and target required'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mover_waiver_scope ON mover_document_waiver_events;
CREATE TRIGGER mover_waiver_scope BEFORE INSERT ON mover_document_waiver_events
 FOR EACH ROW EXECUTE FUNCTION guard_mover_waiver_scope();

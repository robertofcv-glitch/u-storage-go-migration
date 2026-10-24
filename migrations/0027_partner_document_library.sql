-- Reviewed additive migration; never auto-run against restored/production data.
BEGIN;
ALTER TABLE document_types ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'company';
ALTER TABLE document_types ADD COLUMN IF NOT EXISTS handling_mode text NOT NULL DEFAULT 'review';
ALTER TABLE document_types ADD COLUMN IF NOT EXISTS requires_expiry boolean NOT NULL DEFAULT false;
ALTER TABLE document_types ADD COLUMN IF NOT EXISTS archived_at timestamp;
ALTER TABLE partner_documents ADD COLUMN IF NOT EXISTS vehicle_id varchar REFERENCES partner_vehicles(id);
ALTER TABLE partner_documents ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'company';
ALTER TABLE partner_documents ADD COLUMN IF NOT EXISTS handling_mode text NOT NULL DEFAULT 'review';
ALTER TABLE partner_documents ADD COLUMN IF NOT EXISTS expires_on text;
ALTER TABLE partner_documents ADD COLUMN IF NOT EXISTS is_current boolean NOT NULL DEFAULT true;
ALTER TABLE partner_documents ADD COLUMN IF NOT EXISTS uploaded_by varchar REFERENCES users(id);
CREATE TABLE IF NOT EXISTS partner_document_events (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id varchar NOT NULL REFERENCES partner_documents(id) ON DELETE CASCADE,
  actor_id varchar REFERENCES users(id),
  action text NOT NULL,
  note text,
  created_at timestamp NOT NULL DEFAULT now()
);
-- Preserve every legacy row, exact review decision, reviewer and timestamp.
-- Only on the first migration: establish the latest row for each legacy target.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'partner_documents_current_target') THEN
    WITH ranked AS (
      SELECT id, row_number() OVER (
        PARTITION BY mover_profile_id, document_type_id, coalesce(vehicle_id, '')
        ORDER BY uploaded_at DESC, id DESC
      ) n FROM partner_documents WHERE is_current
    )
    UPDATE partner_documents SET is_current = false FROM ranked
      WHERE partner_documents.id = ranked.id AND ranked.n > 1;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS partner_documents_current_target
  ON partner_documents(mover_profile_id, document_type_id, coalesce(vehicle_id, '')) WHERE is_current;
CREATE INDEX IF NOT EXISTS partner_document_events_document ON partner_document_events(document_id);
CREATE TABLE IF NOT EXISTS document_type_events (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  document_type_id varchar NOT NULL REFERENCES document_types(id),
  actor_id varchar REFERENCES users(id),
  action text NOT NULL,
  configuration jsonb NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION document_catalogue_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Catalogue history is append-only'; END $$;
DROP TRIGGER IF EXISTS document_catalogue_event_guard ON document_type_events;
CREATE TRIGGER document_catalogue_event_guard BEFORE UPDATE OR DELETE ON document_type_events
  FOR EACH ROW EXECUTE FUNCTION document_catalogue_event_guard();
CREATE OR REPLACE FUNCTION partner_document_target_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.scope NOT IN ('company','vehicle') OR NEW.handling_mode NOT IN ('private','review')
    OR ((NEW.scope = 'vehicle') <> (NEW.vehicle_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'Invalid document target or visibility';
  END IF;
  IF NEW.vehicle_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM partner_vehicles WHERE id = NEW.vehicle_id AND mover_profile_id = NEW.mover_profile_id
  ) THEN RAISE EXCEPTION 'Vehicle does not belong to document company'; END IF;
  IF TG_OP = 'UPDATE' AND (
    NEW.mover_profile_id IS DISTINCT FROM OLD.mover_profile_id OR
    NEW.document_type_id IS DISTINCT FROM OLD.document_type_id OR
    NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id OR
    NEW.scope IS DISTINCT FROM OLD.scope OR NEW.handling_mode IS DISTINCT FROM OLD.handling_mode OR
    NEW.file_data IS DISTINCT FROM OLD.file_data OR NEW.file_name IS DISTINCT FROM OLD.file_name OR
    NEW.file_type IS DISTINCT FROM OLD.file_type OR NEW.file_size IS DISTINCT FROM OLD.file_size OR
    NEW.expires_on IS DISTINCT FROM OLD.expires_on OR NEW.uploaded_at IS DISTINCT FROM OLD.uploaded_at OR
    NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by
  ) THEN RAISE EXCEPTION 'Document versions are immutable'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS partner_document_target_guard ON partner_documents;
CREATE TRIGGER partner_document_target_guard BEFORE INSERT OR UPDATE ON partner_documents
  FOR EACH ROW EXECUTE FUNCTION partner_document_target_guard();
-- Prevent moving an already referenced vehicle between companies.
CREATE OR REPLACE FUNCTION partner_document_vehicle_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.mover_profile_id IS DISTINCT FROM OLD.mover_profile_id AND EXISTS (
    SELECT 1 FROM partner_documents WHERE vehicle_id = OLD.id
  ) THEN RAISE EXCEPTION 'Vehicle has retained document evidence'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS partner_document_vehicle_guard ON partner_vehicles;
CREATE TRIGGER partner_document_vehicle_guard BEFORE UPDATE ON partner_vehicles
  FOR EACH ROW EXECUTE FUNCTION partner_document_vehicle_guard();
CREATE OR REPLACE FUNCTION partner_document_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR EXISTS (
    SELECT 1 FROM partner_documents WHERE id = OLD.document_id AND handling_mode = 'review'
  ) THEN RAISE EXCEPTION 'Review history is append-only'; END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS partner_document_event_guard ON partner_document_events;
CREATE TRIGGER partner_document_event_guard BEFORE UPDATE OR DELETE ON partner_document_events
  FOR EACH ROW EXECUTE FUNCTION partner_document_event_guard();
CREATE OR REPLACE FUNCTION partner_document_retention_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.handling_mode = 'review' THEN RAISE EXCEPTION 'Shared review evidence is retained'; END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS partner_document_retention_guard ON partner_documents;
CREATE TRIGGER partner_document_retention_guard BEFORE DELETE ON partner_documents
  FOR EACH ROW EXECUTE FUNCTION partner_document_retention_guard();
COMMIT;

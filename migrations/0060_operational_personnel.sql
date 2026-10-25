-- Additive, reviewed, retryable. Apply only to an explicitly approved target.
BEGIN;
ALTER TABLE partner_crews ADD COLUMN IF NOT EXISTS identity_kind text NOT NULL DEFAULT 'legacy_team';
ALTER TABLE partner_crews ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE partner_crews ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE partner_crews ADD COLUMN IF NOT EXISTS license_class text;
ALTER TABLE partner_crews ADD COLUMN IF NOT EXISTS license_expires_on text;
ALTER TABLE partner_crews ADD COLUMN IF NOT EXISTS operational_notes text;
ALTER TABLE partner_crews ADD COLUMN IF NOT EXISTS weekly_hours jsonb;
ALTER TABLE crew_availability_windows ADD COLUMN IF NOT EXISTS removed_at timestamp;
ALTER TABLE assignment_crews ADD COLUMN IF NOT EXISTS vehicle_id varchar REFERENCES partner_vehicles(id);
ALTER TABLE assignment_crews ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual';
ALTER TABLE partner_documents ADD COLUMN IF NOT EXISTS crew_id varchar REFERENCES partner_crews(id);
CREATE TABLE IF NOT EXISTS personnel_allocations (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id varchar NOT NULL REFERENCES mover_profiles(id) ON DELETE CASCADE,
 crew_id varchar NOT NULL REFERENCES partner_crews(id),
 vehicle_id varchar NOT NULL REFERENCES partner_vehicles(id),
 kind text NOT NULL CHECK (kind IN ('regular','temporary')),
 starts_at timestamp NOT NULL, ends_at timestamp,
 replaces_crew_id varchar REFERENCES partner_crews(id),
 reason text NOT NULL CHECK(length(trim(reason)) > 0),
 actor_id varchar NOT NULL REFERENCES users(id),
 created_at timestamp NOT NULL DEFAULT now(), removed_at timestamp,
 CHECK(ends_at IS NULL OR starts_at < ends_at),
 CHECK(kind <> 'temporary' OR ends_at IS NOT NULL),
 CHECK(replaces_crew_id IS NULL OR replaces_crew_id <> crew_id)
);
CREATE TABLE IF NOT EXISTS personnel_events (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id varchar NOT NULL REFERENCES mover_profiles(id) ON DELETE CASCADE,
 crew_id varchar REFERENCES partner_crews(id),
 assignment_id varchar REFERENCES dispatch_assignments(id) ON DELETE CASCADE,
 actor_id varchar NOT NULL REFERENCES users(id),
 action text NOT NULL, reason text NOT NULL, evidence jsonb NOT NULL,
 created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS personnel_allocations_person_time ON personnel_allocations(crew_id, starts_at, ends_at);
CREATE OR REPLACE FUNCTION personnel_allocation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('availability-company:' || NEW.company_id, 0));
 IF NEW.kind NOT IN ('regular','temporary') OR NEW.starts_at >= coalesce(NEW.ends_at,'infinity'::timestamp)
 OR (NEW.kind='temporary' AND NEW.ends_at IS NULL) OR NEW.replaces_crew_id=NEW.crew_id OR length(trim(NEW.reason))=0
 THEN RAISE EXCEPTION 'Invalid allocation boundaries, kind or reason'; END IF;
 IF NOT EXISTS(SELECT 1 FROM partner_crews WHERE id=NEW.crew_id AND mover_profile_id=NEW.company_id)
 OR NOT EXISTS(SELECT 1 FROM partner_vehicles WHERE id=NEW.vehicle_id AND mover_profile_id=NEW.company_id)
 OR (NEW.replaces_crew_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM partner_crews WHERE id=NEW.replaces_crew_id AND mover_profile_id=NEW.company_id))
 THEN RAISE EXCEPTION 'Allocation ownership mismatch'; END IF;
 IF TG_OP='UPDATE' AND (NEW.company_id,NEW.crew_id,NEW.vehicle_id,NEW.kind,NEW.starts_at,NEW.ends_at,NEW.replaces_crew_id,NEW.reason,NEW.actor_id,NEW.created_at)
 IS DISTINCT FROM (OLD.company_id,OLD.crew_id,OLD.vehicle_id,OLD.kind,OLD.starts_at,OLD.ends_at,OLD.replaces_crew_id,OLD.reason,OLD.actor_id,OLD.created_at)
 THEN RAISE EXCEPTION 'Allocation evidence is immutable; end and create a new allocation'; END IF;
 IF NEW.removed_at IS NULL AND EXISTS(SELECT 1 FROM personnel_allocations a WHERE a.crew_id=NEW.crew_id
 AND a.kind=NEW.kind AND a.id<>NEW.id AND a.removed_at IS NULL
 AND a.starts_at < coalesce(NEW.ends_at,'infinity'::timestamp) AND coalesce(a.ends_at,'infinity'::timestamp)>NEW.starts_at)
 THEN RAISE EXCEPTION 'Overlapping personnel allocation'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS personnel_allocation_guard ON personnel_allocations;
CREATE TRIGGER personnel_allocation_guard BEFORE INSERT OR UPDATE ON personnel_allocations FOR EACH ROW EXECUTE FUNCTION personnel_allocation_guard();
CREATE OR REPLACE FUNCTION personnel_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Personnel history is append-only'; END $$;
DROP TRIGGER IF EXISTS personnel_history_guard ON personnel_events;
CREATE TRIGGER personnel_history_guard BEFORE UPDATE ON personnel_events FOR EACH ROW EXECUTE FUNCTION personnel_history_guard();
CREATE OR REPLACE FUNCTION personnel_owner_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.mover_profile_id IS DISTINCT FROM OLD.mover_profile_id THEN RAISE EXCEPTION 'Personnel identity cannot move between companies'; END IF;
 IF NEW.identity_kind NOT IN ('individual','legacy_team') THEN RAISE EXCEPTION 'Invalid personnel identity kind'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS personnel_owner_guard ON partner_crews;
CREATE TRIGGER personnel_owner_guard BEFORE UPDATE ON partner_crews FOR EACH ROW EXECUTE FUNCTION personnel_owner_guard();
CREATE OR REPLACE FUNCTION personnel_window_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.starts_at >= NEW.ends_at THEN RAISE EXCEPTION 'Invalid personnel availability interval'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS personnel_window_guard ON crew_availability_windows;
CREATE TRIGGER personnel_window_guard BEFORE INSERT OR UPDATE ON crew_availability_windows FOR EACH ROW EXECUTE FUNCTION personnel_window_guard();
-- Replace the document target guard while preserving all prior immutable fields.
CREATE OR REPLACE FUNCTION partner_document_target_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.scope NOT IN ('company','vehicle','personnel') OR NEW.handling_mode NOT IN ('private','review')
 OR ((NEW.scope='vehicle') <> (NEW.vehicle_id IS NOT NULL))
 OR ((NEW.scope='personnel') <> (NEW.crew_id IS NOT NULL)) THEN RAISE EXCEPTION 'Invalid document target or visibility'; END IF;
 IF NEW.vehicle_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM partner_vehicles WHERE id=NEW.vehicle_id AND mover_profile_id=NEW.mover_profile_id)
 THEN RAISE EXCEPTION 'Vehicle does not belong to document company'; END IF;
 IF NEW.crew_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM partner_crews WHERE id=NEW.crew_id AND mover_profile_id=NEW.mover_profile_id)
 THEN RAISE EXCEPTION 'Personnel does not belong to document company'; END IF;
 IF TG_OP='UPDATE' AND (NEW.mover_profile_id,NEW.document_type_id,NEW.vehicle_id,NEW.crew_id,NEW.scope,NEW.handling_mode,NEW.file_data,NEW.file_name,NEW.file_type,NEW.file_size,NEW.expires_on,NEW.uploaded_at,NEW.uploaded_by)
 IS DISTINCT FROM (OLD.mover_profile_id,OLD.document_type_id,OLD.vehicle_id,OLD.crew_id,OLD.scope,OLD.handling_mode,OLD.file_data,OLD.file_name,OLD.file_type,OLD.file_size,OLD.expires_on,OLD.uploaded_at,OLD.uploaded_by)
 THEN RAISE EXCEPTION 'Document versions are immutable'; END IF;
 RETURN NEW;
END $$;
DROP INDEX IF EXISTS partner_documents_current_target;
CREATE UNIQUE INDEX partner_documents_current_target ON partner_documents(mover_profile_id,document_type_id,coalesce(vehicle_id,''),coalesce(crew_id,'')) WHERE is_current;
COMMIT;

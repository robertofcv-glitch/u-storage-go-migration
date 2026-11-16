BEGIN;
CREATE TABLE IF NOT EXISTS personnel_operational_profiles (
 crew_id varchar PRIMARY KEY REFERENCES partner_crews(id),
 company_id varchar NOT NULL REFERENCES mover_profiles(id),
 capabilities jsonb NOT NULL DEFAULT '[]', habitual_vehicle_id varchar REFERENCES partner_vehicles(id),
 version integer NOT NULL DEFAULT 0, updated_at timestamp NOT NULL DEFAULT now(),
 CHECK (jsonb_typeof(capabilities)='array' AND capabilities <@ '["driver","helper"]'::jsonb)
);
CREATE TABLE IF NOT EXISTS personnel_credential_decisions (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), crew_id varchar NOT NULL REFERENCES partner_crews(id),
 company_id varchar NOT NULL REFERENCES mover_profiles(id), function text NOT NULL CHECK(function IN ('driver','helper')),
 status text NOT NULL CHECK(status IN ('approved','rejected','changes_requested','suspended')),
 reason text NOT NULL CHECK(length(trim(reason))>0), evidence_reference text NOT NULL,
 evidence jsonb NOT NULL, reviewer_id varchar NOT NULL REFERENCES users(id),
 version integer NOT NULL, created_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS personnel_credential_revision ON personnel_credential_decisions(crew_id,version);
CREATE TABLE IF NOT EXISTS service_allocations (
 assignment_id varchar PRIMARY KEY REFERENCES dispatch_assignments(id), company_id varchar NOT NULL REFERENCES mover_profiles(id),
 version integer NOT NULL DEFAULT 0, draft jsonb NOT NULL DEFAULT '[]', confirmed jsonb NOT NULL DEFAULT '[]',
 vehicle_validation jsonb, confirmed_at timestamp, confirmed_by varchar REFERENCES users(id),
 updated_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS service_vehicle_requests (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), assignment_id varchar NOT NULL REFERENCES dispatch_assignments(id),
 company_id varchar NOT NULL REFERENCES mover_profiles(id), vehicle_ids jsonb NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','denied','selected')),
 reason text NOT NULL, actor_id varchar NOT NULL REFERENCES users(id), created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS service_allocation_receipts (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), scope varchar NOT NULL, key varchar NOT NULL,
 fingerprint text NOT NULL, result jsonb NOT NULL, created_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS service_allocation_receipt_key ON service_allocation_receipts(scope,key);
CREATE TABLE IF NOT EXISTS quote_vehicle_selections (
 quote_id varchar PRIMARY KEY, version integer NOT NULL DEFAULT 0, selection jsonb NOT NULL
);
CREATE OR REPLACE FUNCTION service_allocation_scope_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME IN ('personnel_operational_profiles','personnel_credential_decisions') THEN
   IF NOT EXISTS(SELECT 1 FROM partner_crews WHERE id=NEW.crew_id AND mover_profile_id=NEW.company_id AND identity_kind='individual')
   THEN RAISE EXCEPTION 'Individual company identity required'; END IF;
   IF TG_TABLE_NAME='personnel_operational_profiles' THEN
     IF NEW.habitual_vehicle_id IS NOT NULL AND NOT EXISTS
       (SELECT 1 FROM partner_vehicles WHERE id=NEW.habitual_vehicle_id AND mover_profile_id=NEW.company_id AND is_active)
     THEN RAISE EXCEPTION 'Habitual vehicle ownership mismatch'; END IF;
   END IF;
 ELSE
   IF NOT EXISTS(SELECT 1 FROM dispatch_assignments WHERE id=NEW.assignment_id AND mover_profile_id=NEW.company_id)
   THEN RAISE EXCEPTION 'Service company mismatch'; END IF;
 END IF;
 IF TG_OP='UPDATE' AND ((to_jsonb(NEW)->>'company_id') IS DISTINCT FROM (to_jsonb(OLD)->>'company_id')
   OR (to_jsonb(NEW)->>'crew_id') IS DISTINCT FROM (to_jsonb(OLD)->>'crew_id')
   OR (to_jsonb(NEW)->>'assignment_id') IS DISTINCT FROM (to_jsonb(OLD)->>'assignment_id'))
 THEN RAISE EXCEPTION 'Allocation identity is immutable'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS operational_profile_scope ON personnel_operational_profiles;
CREATE TRIGGER operational_profile_scope BEFORE INSERT OR UPDATE ON personnel_operational_profiles FOR EACH ROW EXECUTE FUNCTION service_allocation_scope_guard();
DROP TRIGGER IF EXISTS credential_decision_scope ON personnel_credential_decisions;
CREATE TRIGGER credential_decision_scope BEFORE INSERT ON personnel_credential_decisions FOR EACH ROW EXECUTE FUNCTION service_allocation_scope_guard();
DROP TRIGGER IF EXISTS service_allocation_scope ON service_allocations;
CREATE TRIGGER service_allocation_scope BEFORE INSERT OR UPDATE ON service_allocations FOR EACH ROW EXECUTE FUNCTION service_allocation_scope_guard();
DROP TRIGGER IF EXISTS vehicle_request_scope ON service_vehicle_requests;
CREATE TRIGGER vehicle_request_scope BEFORE INSERT OR UPDATE ON service_vehicle_requests FOR EACH ROW EXECUTE FUNCTION service_allocation_scope_guard();
CREATE OR REPLACE FUNCTION retain_service_allocation_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Service allocation evidence is append-only'; END $$;
DROP TRIGGER IF EXISTS credential_decision_retained ON personnel_credential_decisions;
CREATE TRIGGER credential_decision_retained BEFORE UPDATE OR DELETE ON personnel_credential_decisions FOR EACH ROW EXECUTE FUNCTION retain_service_allocation_evidence();
DROP TRIGGER IF EXISTS allocation_receipt_retained ON service_allocation_receipts;
CREATE TRIGGER allocation_receipt_retained BEFORE UPDATE OR DELETE ON service_allocation_receipts FOR EACH ROW EXECUTE FUNCTION retain_service_allocation_evidence();
-- No global resource-trigger exemption. Approved swaps reconcile only their
-- own otherwise-valid approval after the normal invalidations have fired.
CREATE OR REPLACE FUNCTION invalidate_personnel_credentials() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cid varchar; sid varchar;
BEGIN
 cid := NEW.crew_id;
 FOR sid IN SELECT s.id FROM operational_services s JOIN assignment_crews c ON c.assignment_id=s.assignment_id
   WHERE c.crew_id=cid AND s.completed_at IS NULL AND s.cancelled_at IS NULL
 LOOP PERFORM invalidate_service_preparation(sid,'operations','Personnel capability or credential evidence changed'); END LOOP;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS credential_decision_changed ON personnel_credential_decisions;
CREATE TRIGGER credential_decision_changed AFTER INSERT ON personnel_credential_decisions FOR EACH ROW EXECUTE FUNCTION invalidate_personnel_credentials();
DROP TRIGGER IF EXISTS operational_capabilities_changed ON personnel_operational_profiles;
CREATE TRIGGER operational_capabilities_changed AFTER UPDATE ON personnel_operational_profiles FOR EACH ROW
 WHEN (NOT (NEW.capabilities @> OLD.capabilities AND OLD.capabilities @> NEW.capabilities)) EXECUTE FUNCTION invalidate_personnel_credentials();
CREATE OR REPLACE FUNCTION invalidate_shared_credential_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sid varchar;
BEGIN
 IF TG_TABLE_NAME='partner_documents' THEN
  IF NEW.handling_mode <> 'review' OR NEW.scope <> 'personnel' THEN RETURN NEW; END IF;
  FOR sid IN SELECT s.id FROM operational_services s JOIN assignment_crews c ON c.assignment_id=s.assignment_id
    WHERE c.crew_id=NEW.crew_id AND s.completed_at IS NULL AND s.cancelled_at IS NULL
  LOOP PERFORM invalidate_service_preparation(sid,'operations','Personnel document evidence changed'); END LOOP;
 ELSE
  IF NEW.scope <> 'personnel' AND (TG_OP='INSERT' OR OLD.scope <> 'personnel') THEN RETURN NEW; END IF;
  IF TG_OP='INSERT' THEN
    IF NOT NEW.is_required OR NEW.handling_mode <> 'review' OR NOT NEW.is_active THEN RETURN NEW; END IF;
  ELSE
    IF NOT (NEW.is_required AND NEW.handling_mode='review' AND NEW.is_active)
      AND NOT (OLD.is_required AND OLD.handling_mode='review' AND OLD.is_active) THEN RETURN NEW; END IF;
  END IF;
  FOR sid IN SELECT s.id FROM operational_services s JOIN assignment_crews c ON c.assignment_id=s.assignment_id
    WHERE s.completed_at IS NULL AND s.cancelled_at IS NULL
  LOOP PERFORM invalidate_service_preparation(sid,'operations','Personnel document requirements changed'); END LOOP;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS personnel_document_eligibility_changed ON partner_documents;
CREATE TRIGGER personnel_document_eligibility_changed AFTER INSERT OR UPDATE ON partner_documents FOR EACH ROW EXECUTE FUNCTION invalidate_shared_credential_evidence();
DROP TRIGGER IF EXISTS personnel_document_requirements_changed ON document_types;
CREATE TRIGGER personnel_document_requirements_changed AFTER INSERT OR UPDATE ON document_types FOR EACH ROW EXECUTE FUNCTION invalidate_shared_credential_evidence();
-- Categorical roles are historical labels, not operational functions.
DROP TRIGGER IF EXISTS service_personnel_eligibility_changed ON partner_crews;
CREATE TRIGGER service_personnel_eligibility_changed AFTER UPDATE ON partner_crews FOR EACH ROW
 EXECUTE FUNCTION invalidate_changed_service_evidence('operations','is_active','identity_kind','mover_profile_id','license_class','license_expires_on');
COMMIT;

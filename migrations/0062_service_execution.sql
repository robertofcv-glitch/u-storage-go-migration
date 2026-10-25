-- Additive only: no historical approval, adoption, completion or role grants.
CREATE TABLE IF NOT EXISTS service_preparations (
  service_id varchar PRIMARY KEY REFERENCES operational_services(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 0,
  evidence jsonb NOT NULL DEFAULT '{}',
  approvals jsonb NOT NULL DEFAULT '{}',
  departed_at timestamp
);
CREATE TABLE IF NOT EXISTS service_execution_receipts (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id varchar NOT NULL REFERENCES operational_services(id) ON DELETE CASCADE,
  key text NOT NULL, fingerprint text NOT NULL, result jsonb NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_service_execution_key ON service_execution_receipts(service_id,key);
CREATE TABLE IF NOT EXISTS service_physical_completions (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id varchar NOT NULL UNIQUE REFERENCES operational_services(id) ON DELETE RESTRICT,
  quote_id varchar NOT NULL UNIQUE REFERENCES quotes(id) ON DELETE RESTRICT,
  completed_at timestamp NOT NULL, actor_id varchar NOT NULL REFERENCES users(id),
  evidence_reference text NOT NULL, outstanding_items jsonb NOT NULL, incidents jsonb NOT NULL
);
CREATE OR REPLACE FUNCTION protect_service_physical_completion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Physical completion evidence is immutable; use separately approved reconciliation';
END $$;
DROP TRIGGER IF EXISTS service_physical_completion_immutable ON service_physical_completions;
CREATE TRIGGER service_physical_completion_immutable BEFORE UPDATE OR DELETE ON service_physical_completions
  FOR EACH ROW EXECUTE FUNCTION protect_service_physical_completion();
CREATE OR REPLACE FUNCTION protect_performed_service() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.stage IN ('finished','completed','post_service','service_performed','closed','cancelled')
     AND NEW.stage IS DISTINCT FROM OLD.stage THEN
    RAISE EXCEPTION 'Terminal service cannot be reopened through stage controls';
  END IF;
  IF EXISTS (SELECT 1 FROM service_physical_completions c WHERE c.service_id=OLD.id
    AND (NEW.quote_id IS DISTINCT FROM c.quote_id OR NEW.finished_at IS DISTINCT FROM c.completed_at
      OR NEW.completed_at IS DISTINCT FROM c.completed_at)) THEN
    RAISE EXCEPTION 'Performed service identity and timestamps are immutable';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS service_performed_guard ON operational_services;
CREATE TRIGGER service_performed_guard BEFORE UPDATE ON operational_services
  FOR EACH ROW EXECUTE FUNCTION protect_performed_service();

-- Invalidation is durable even if a changed fact is later changed back. No
-- resource edit or schedule timer can create an approval.
CREATE OR REPLACE FUNCTION invalidate_service_preparation(sid varchar, team text, reason text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE teams text[]; t text;
BEGIN
  teams := CASE WHEN team='both' THEN ARRAY['operations','cx'] ELSE ARRAY[team] END;
  UPDATE service_preparations SET version=version+1 WHERE service_id=sid;
  FOREACH t IN ARRAY teams LOOP
    UPDATE service_preparations SET approvals=jsonb_set(approvals, ARRAY[t],
      (approvals->t) || jsonb_build_object('invalidatedAt', clock_timestamp(), 'invalidationReason', reason))
      WHERE service_id=sid AND approvals ? t;
  END LOOP;
  IF FOUND THEN
    INSERT INTO service_timeline_events(service_id,type,note,metadata)
      VALUES(sid,'service.approval_invalidated',reason,jsonb_build_object('affectedTeam',team));
  END IF;
END $$;
CREATE OR REPLACE FUNCTION invalidate_changed_service_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE oldj jsonb; newj jsonb; rowj jsonb; sid varchar; affected text := TG_ARGV[0]; changed boolean := false;
BEGIN
  oldj := CASE WHEN TG_OP='INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
  newj := CASE WHEN TG_OP='DELETE' THEN '{}'::jsonb ELSE to_jsonb(NEW) END;
  rowj := CASE WHEN TG_OP='DELETE' THEN oldj ELSE newj END;
  IF TG_OP='UPDATE' THEN
    FOR i IN 1..TG_NARGS-1 LOOP
      IF oldj->TG_ARGV[i] IS DISTINCT FROM newj->TG_ARGV[i] THEN changed:=true; END IF;
    END LOOP;
    IF NOT changed THEN RETURN NEW; END IF;
  END IF;
  FOR sid IN
    SELECT s.id FROM operational_services s
      LEFT JOIN dispatch_assignments a ON a.id=s.assignment_id
    WHERE
      (TG_TABLE_NAME='quotes' AND s.quote_id=rowj->>'id') OR
      (TG_TABLE_NAME='operational_services' AND s.id=rowj->>'id') OR
      (TG_TABLE_NAME='dispatch_assignments' AND s.assignment_id=rowj->>'id') OR
      (TG_TABLE_NAME IN ('assignment_vehicles','assignment_crews','assignment_reservations','crew_assignment_reservations') AND s.assignment_id IN (oldj->>'assignment_id',newj->>'assignment_id')) OR
      (TG_TABLE_NAME='mover_profiles' AND a.mover_profile_id=rowj->>'id') OR
      (TG_TABLE_NAME='companies' AND a.mover_profile_id IN (oldj->>'mover_profile_id',newj->>'mover_profile_id')) OR
      (TG_TABLE_NAME='partner_vehicles' AND EXISTS(SELECT 1 FROM assignment_vehicles v WHERE v.assignment_id=a.id AND v.vehicle_id=rowj->>'id')) OR
      (TG_TABLE_NAME='partner_crews' AND EXISTS(SELECT 1 FROM assignment_crews p WHERE p.assignment_id=a.id AND p.crew_id=rowj->>'id')) OR
      (TG_TABLE_NAME='truck_types' AND EXISTS(SELECT 1 FROM assignment_vehicles v JOIN partner_vehicles pv ON pv.id=v.vehicle_id WHERE v.assignment_id=a.id AND pv.truck_type_id=rowj->>'id'))
  LOOP
    PERFORM invalidate_service_preparation(sid,affected,'Relevant evidence changed: '||TG_TABLE_NAME);
  END LOOP;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS service_quote_scope_changed ON quotes;
CREATE TRIGGER service_quote_scope_changed AFTER UPDATE ON quotes FOR EACH ROW EXECUTE FUNCTION invalidate_changed_service_evidence('both',
  'from_address','to_address','move_date','required_vehicle_weight_kg','required_vehicle_volume_m3','required_crew_count',
  'quote_services','quote_add_ons','quote_review_version','from_place_id','to_place_id','from_branch_id','to_branch_id');
DROP TRIGGER IF EXISTS service_quote_contact_changed ON quotes;
CREATE TRIGGER service_quote_contact_changed AFTER UPDATE ON quotes FOR EACH ROW EXECUTE FUNCTION invalidate_changed_service_evidence('cx','contact_name','contact_email','contact_phone');
CREATE OR REPLACE FUNCTION invalidate_service_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE oldscope jsonb; newscope jsonb;
BEGIN
  SELECT jsonb_object_agg(key,value) INTO oldscope FROM jsonb_each(OLD.snapshot)
    WHERE key IN ('addresses','capacity','services','addOns','inventory','details','storage','clientNotes','serviceStart','timezone');
  SELECT jsonb_object_agg(key,value) INTO newscope FROM jsonb_each(NEW.snapshot)
    WHERE key IN ('addresses','capacity','services','addOns','inventory','details','storage','clientNotes','serviceStart','timezone');
  IF oldscope IS DISTINCT FROM newscope THEN
    PERFORM invalidate_service_preparation(NEW.id,'both','Service schedule, scope or access changed');
  ELSIF OLD.snapshot->'contact' IS DISTINCT FROM NEW.snapshot->'contact' THEN
    PERFORM invalidate_service_preparation(NEW.id,'cx','Service customer contact changed');
  END IF;
  IF OLD.assignment_id IS DISTINCT FROM NEW.assignment_id THEN
    PERFORM invalidate_service_preparation(NEW.id,'operations','Service resource assignment changed');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS service_snapshot_changed ON operational_services;
CREATE TRIGGER service_snapshot_changed AFTER UPDATE ON operational_services FOR EACH ROW EXECUTE FUNCTION invalidate_service_snapshot();
DROP TRIGGER IF EXISTS service_assignment_changed ON dispatch_assignments;
CREATE TRIGGER service_assignment_changed AFTER UPDATE ON dispatch_assignments FOR EACH ROW EXECUTE FUNCTION invalidate_changed_service_evidence('operations','status','starts_at','ends_at','mover_profile_id');
DROP TRIGGER IF EXISTS service_vehicle_links_changed ON assignment_vehicles;
CREATE TRIGGER service_vehicle_links_changed AFTER INSERT OR UPDATE OR DELETE ON assignment_vehicles FOR EACH ROW EXECUTE FUNCTION invalidate_changed_service_evidence('operations','assignment_id','vehicle_id');
DROP TRIGGER IF EXISTS service_personnel_links_changed ON assignment_crews;
CREATE TRIGGER service_personnel_links_changed AFTER INSERT OR UPDATE OR DELETE ON assignment_crews FOR EACH ROW EXECUTE FUNCTION invalidate_changed_service_evidence('operations','assignment_id','crew_id','vehicle_id','source');
DROP TRIGGER IF EXISTS service_vehicle_reservation_changed ON assignment_reservations;
CREATE TRIGGER service_vehicle_reservation_changed AFTER INSERT OR UPDATE OR DELETE ON assignment_reservations FOR EACH ROW EXECUTE FUNCTION invalidate_changed_service_evidence('operations','status','starts_at','ends_at','released_at','vehicle_id','assignment_id');
DROP TRIGGER IF EXISTS service_personnel_reservation_changed ON crew_assignment_reservations;
CREATE TRIGGER service_personnel_reservation_changed AFTER INSERT OR UPDATE OR DELETE ON crew_assignment_reservations FOR EACH ROW EXECUTE FUNCTION invalidate_changed_service_evidence('operations','status','starts_at','ends_at','released_at','crew_id','assignment_id');
DROP TRIGGER IF EXISTS service_vehicle_eligibility_changed ON partner_vehicles;
CREATE TRIGGER service_vehicle_eligibility_changed AFTER UPDATE ON partner_vehicles FOR EACH ROW EXECUTE FUNCTION invalidate_changed_service_evidence('operations','is_active','truck_type_id','mover_profile_id','availability_pattern','legacy_capacity_needs_review');
DROP TRIGGER IF EXISTS service_personnel_eligibility_changed ON partner_crews;
CREATE TRIGGER service_personnel_eligibility_changed AFTER UPDATE ON partner_crews FOR EACH ROW EXECUTE FUNCTION invalidate_changed_service_evidence('operations','is_active','identity_kind','mover_profile_id','role');
DROP TRIGGER IF EXISTS service_partner_eligibility_changed ON mover_profiles;
CREATE TRIGGER service_partner_eligibility_changed AFTER UPDATE ON mover_profiles FOR EACH ROW EXECUTE FUNCTION invalidate_changed_service_evidence('operations','partner_status','onboarding_complete');
DROP TRIGGER IF EXISTS service_capacity_changed ON truck_types;
CREATE TRIGGER service_capacity_changed AFTER UPDATE ON truck_types FOR EACH ROW EXECUTE FUNCTION invalidate_changed_service_evidence('operations','capacity_kg','capacity_m3');
DROP TRIGGER IF EXISTS service_company_eligibility_changed ON companies;
CREATE TRIGGER service_company_eligibility_changed AFTER UPDATE ON companies FOR EACH ROW EXECUTE FUNCTION invalidate_changed_service_evidence('operations','is_active','classification','mover_profile_id');

-- Calendar changes are scoped to assigned resources and intersecting windows.
-- Cosmetic labels and disjoint calendar entries do not revoke approvals.
CREATE OR REPLACE FUNCTION invalidate_service_calendar() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE oldj jsonb; newj jsonb; j jsonb; sid varchar; relevant boolean := false; k text;
BEGIN
  oldj:=CASE WHEN TG_OP='INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
  newj:=CASE WHEN TG_OP='DELETE' THEN '{}'::jsonb ELSE to_jsonb(NEW) END;
  IF TG_OP='UPDATE' THEN
    FOREACH k IN ARRAY ARRAY['starts_at','ends_at','is_available','removed_at','vehicle_id','crew_id','mover_profile_id','kind','timezone'] LOOP
      IF oldj->k IS DISTINCT FROM newj->k THEN relevant:=true; END IF;
    END LOOP;
    IF NOT relevant THEN RETURN NEW; END IF;
  END IF;
  FOR j IN SELECT v FROM (VALUES (oldj),(newj)) x(v) WHERE v ? 'starts_at' LOOP
    FOR sid IN SELECT s.id FROM operational_services s JOIN dispatch_assignments a ON a.id=s.assignment_id
      WHERE a.starts_at < (j->>'ends_at')::timestamp AND a.ends_at > (j->>'starts_at')::timestamp AND (
        (TG_TABLE_NAME='vehicle_availability_windows' AND EXISTS(SELECT 1 FROM assignment_vehicles v WHERE v.assignment_id=a.id AND v.vehicle_id=j->>'vehicle_id')) OR
        (TG_TABLE_NAME='crew_availability_windows' AND EXISTS(SELECT 1 FROM assignment_crews p WHERE p.assignment_id=a.id AND p.crew_id=j->>'crew_id')) OR
        (TG_TABLE_NAME='partner_calendar_exceptions' AND a.mover_profile_id=j->>'mover_profile_id'))
    LOOP PERFORM invalidate_service_preparation(sid,'operations','Assigned resource calendar changed'); END LOOP;
  END LOOP;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS service_vehicle_calendar_changed ON vehicle_availability_windows;
CREATE TRIGGER service_vehicle_calendar_changed AFTER INSERT OR UPDATE OR DELETE ON vehicle_availability_windows FOR EACH ROW EXECUTE FUNCTION invalidate_service_calendar();
DROP TRIGGER IF EXISTS service_personnel_calendar_changed ON crew_availability_windows;
CREATE TRIGGER service_personnel_calendar_changed AFTER INSERT OR UPDATE OR DELETE ON crew_availability_windows FOR EACH ROW EXECUTE FUNCTION invalidate_service_calendar();
DROP TRIGGER IF EXISTS service_company_calendar_changed ON partner_calendar_exceptions;
CREATE TRIGGER service_company_calendar_changed AFTER INSERT OR UPDATE OR DELETE ON partner_calendar_exceptions FOR EACH ROW EXECUTE FUNCTION invalidate_service_calendar();

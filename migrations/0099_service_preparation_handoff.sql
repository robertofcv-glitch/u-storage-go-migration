-- Reviewed explicit installer only; NOT included in the previously approved
-- startup installer. JSON protocol is additive; no service adoption/backfill.
CREATE OR REPLACE FUNCTION invalidate_service_preparation(sid varchar, team text, reason text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE w jsonb; f jsonb; sections text[]; cxsections text[]; at text; t text;
BEGIN
  -- service_handoff_protocol_2
  SELECT working_details INTO w FROM service_preparations WHERE service_id=sid FOR UPDATE;
  f := w->'preparationWorkflow';
  IF f->>'protocol' = '2' AND NOT EXISTS (
    SELECT 1 FROM service_preparations WHERE service_id=sid AND departed_at IS NOT NULL
  ) THEN
    at := clock_timestamp()::text;
    cxsections := CASE WHEN team IN ('cx','contact') THEN ARRAY['contact']
      WHEN team='route' THEN ARRAY['route','allocation','price']
      WHEN team='inventory' THEN ARRAY['inventory','allocation','price']
      WHEN team='both' THEN ARRAY['route','inventory','allocation','price'] ELSE ARRAY[]::text[] END;
    sections := CASE WHEN team='operations' THEN ARRAY['allocation']
      WHEN team IN ('cx','contact') THEN ARRAY['contact']
      WHEN team='route' THEN ARRAY['route','allocation','handoff']
      WHEN team='inventory' THEN ARRAY['inventory','allocation','handoff']
      ELSE ARRAY['route','inventory','appointment','allocation','handoff'] END;
    f := jsonb_set(f,'{history}',COALESCE(f->'history','[]') || jsonb_build_array(jsonb_build_object(
      'action','source_invalidated','cycle',f->'cycle','at',at,'data',jsonb_build_object(
      'reason',reason,'sections',sections,'submission',f->'submission','reviews',f->'reviews','approval',f->'approval'))));
    f := jsonb_set(f,'{reviews}',COALESCE(f->'reviews','{}') - sections);
    IF f ? 'approval' THEN f := jsonb_set(f,'{approval,invalidatedAt}',to_jsonb(at)); END IF;
    IF cardinality(cxsections)>0 THEN
      IF f ? 'submission' THEN f := jsonb_set(f,'{submission,invalidatedAt}',to_jsonb(at)); END IF;
      w := jsonb_set(w,'{reviews}',COALESCE(w->'reviews','{}') - cxsections);
      IF w ? 'preparationCompletion' THEN w := jsonb_set(w,'{preparationCompletion,invalidatedAt}',to_jsonb(at)); END IF;
    END IF;
    w := jsonb_set(w,'{preparationWorkflow}',f);
    UPDATE service_preparations SET working_details=w,version=version+1 WHERE service_id=sid;
    UPDATE operational_services SET stage=CASE WHEN cardinality(cxsections)>0 OR f->'submission' IS NULL
      OR f->'submission'->>'invalidatedAt' IS NOT NULL THEN 'preparing' ELSE 'operations_preparing' END
      WHERE id=sid AND stage IN ('preparing','operations_preparing','ready_for_service');
    INSERT INTO service_timeline_events(service_id,type,note,metadata)
      VALUES(sid,'service.preparation_invalidated',reason,jsonb_build_object('sections',sections));
    RETURN;
  END IF;
  -- Legacy and departed evidence retain the previous policy, never adoption.
  UPDATE service_preparations SET version=version+1 WHERE service_id=sid;
  FOREACH t IN ARRAY CASE WHEN team='both' THEN ARRAY['operations','cx'] ELSE ARRAY[team] END LOOP
    UPDATE service_preparations SET approvals=jsonb_set(approvals,ARRAY[t],(approvals->t) ||
      jsonb_build_object('invalidatedAt',clock_timestamp(),'invalidationReason',reason))
      WHERE service_id=sid AND approvals ? t;
  END LOOP;
  IF FOUND THEN
    INSERT INTO service_timeline_events(service_id,type,note,metadata)
      VALUES(sid,'service.approval_invalidated',reason,jsonb_build_object('affectedTeam',team));
  END IF;
END $$;

-- Preserve existing source locks/triggers but identify the sections actually
-- changed by mutable quotation data. A quote's requested date never supersedes
-- the service's authoritative working appointment.
CREATE OR REPLACE FUNCTION invalidate_changed_service_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE oldj jsonb; newj jsonb; rowj jsonb; sid varchar; affected text := TG_ARGV[0]; changed boolean := false; flow jsonb;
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
    SELECT s.id FROM operational_services s LEFT JOIN dispatch_assignments a ON a.id=s.assignment_id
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
    SELECT working_details->'preparationWorkflow' INTO flow FROM service_preparations WHERE service_id=sid;
    IF TG_TABLE_NAME='quotes' AND flow->>'protocol'='2' THEN
      IF affected='cx' THEN PERFORM invalidate_service_preparation(sid,'contact','Service customer contact changed');
      ELSE
        IF (oldj - ARRAY['from_address','to_address','from_place_id','to_place_id','from_branch_id','to_branch_id'])
          IS DISTINCT FROM (newj - ARRAY['from_address','to_address','from_place_id','to_place_id','from_branch_id','to_branch_id']) THEN
          -- Inspect only scope fields, not financial notes or updated_at.
          IF EXISTS (SELECT 1 FROM unnest(ARRAY['required_vehicle_weight_kg','required_vehicle_volume_m3','required_crew_count',
            'quote_services','quote_add_ons','quote_review_version']) k WHERE oldj->k IS DISTINCT FROM newj->k) THEN
            PERFORM invalidate_service_preparation(sid,'inventory','Service inventory or requirements changed');
          END IF;
        END IF;
        IF EXISTS (SELECT 1 FROM unnest(ARRAY['from_address','to_address','from_place_id','to_place_id','from_branch_id','to_branch_id']) k
          WHERE oldj->k IS DISTINCT FROM newj->k) THEN
          PERFORM invalidate_service_preparation(sid,'route','Service route or access changed');
        END IF;
      END IF;
    ELSE PERFORM invalidate_service_preparation(sid,affected,'Relevant evidence changed: '||TG_TABLE_NAME);
    END IF;
  END LOOP;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION guard_commercial_physical_completion() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s operational_services; p service_preparations; w jsonb; f jsonb; subsection_ready boolean;
BEGIN
 -- service_handoff_protocol_2
 SELECT * INTO s FROM operational_services WHERE id=NEW.service_id AND quote_id=NEW.quote_id;
 SELECT * INTO p FROM service_preparations WHERE service_id=NEW.service_id;
 w := to_jsonb(p)->'working_details';
 f := w->'preparationWorkflow';
 subsection_ready := COALESCE(
   w->'reviews' ?& ARRAY['contact','route','inventory','appointment','allocation','price']
   AND length(w->'preparationCompletion'->>'fingerprint')=64
   AND nullif(w->'preparationCompletion'->>'actorId','') IS NOT NULL
   AND nullif(w->'preparationCompletion'->>'at','') IS NOT NULL
   AND w->'preparationCompletion'->>'invalidatedAt' IS NULL, false);
 IF f IS NOT NULL THEN
   subsection_ready := subsection_ready AND COALESCE(
     f->>'protocol'='2' AND nullif(f->'submission'->>'actorId','') IS NOT NULL
     AND f->'submission'->>'invalidatedAt' IS NULL
     AND f->'submission'->>'fingerprint'=w->'preparationCompletion'->>'fingerprint'
     AND nullif(f->'approval'->>'actorId','') IS NOT NULL
     AND nullif(f->'approval'->>'at','') IS NOT NULL
     AND length(f->'approval'->>'fingerprint')=64
     AND f->'approval'->>'invalidatedAt' IS NULL
     AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['contact','route','inventory','appointment','allocation','handoff']) k
       WHERE COALESCE(f->'reviews'->k->>'status','')<>'confirmed'
         OR nullif(f->'reviews'->k->>'actorId','') IS NULL
         OR nullif(f->'reviews'->k->>'at','') IS NULL
         OR COALESCE(length(f->'reviews'->k->>'fingerprint'),0)<>64), false);
 END IF;
 IF s.id IS NULL OR s.stage<>'in_progress' OR s.started_at IS NULL OR p.departed_at IS NULL
   OR NOT (subsection_ready OR (f IS NULL AND
     w->'preparationCompletion' IS NULL
     AND p.approvals ? 'operations' AND p.approvals ? 'cx'
     AND p.approvals->'operations'->>'invalidatedAt' IS NULL
     AND p.approvals->'cx'->>'invalidatedAt' IS NULL))
   OR nullif(current_setting('app.service_completion_id',true),'') IS DISTINCT FROM NEW.service_id
   OR nullif(current_setting('app.quote_actor',true),'') IS DISTINCT FROM NEW.actor_id
   OR NOT commercial_outcome_actor_allowed(NEW.actor_id)
   OR length(trim(NEW.evidence_reference))=0
 THEN RAISE EXCEPTION 'Use the readiness-guarded physical completion command'; END IF;
 RETURN NEW;
END $$;

-- Replace duplicate team-approval prerequisites with the explicitly completed
-- subsection review. Preserve already-departed legacy evidence and every
-- identity, execution-order, actor, immutability and completion-evidence guard.
-- No backfill, approval fabrication, role grant or provider activation.
CREATE OR REPLACE FUNCTION guard_commercial_physical_completion() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s operational_services; p service_preparations; w jsonb; subsection_ready boolean;
BEGIN
 SELECT * INTO s FROM operational_services WHERE id=NEW.service_id AND quote_id=NEW.quote_id;
 SELECT * INTO p FROM service_preparations WHERE service_id=NEW.service_id;
 w := to_jsonb(p)->'working_details';
 subsection_ready := COALESCE(
   w->'reviews' ?& ARRAY['contact','route','inventory','appointment','allocation','price']
   AND length(w->'preparationCompletion'->>'fingerprint')=64
   AND nullif(w->'preparationCompletion'->>'actorId','') IS NOT NULL
   AND nullif(w->'preparationCompletion'->>'at','') IS NOT NULL
   AND w->'preparationCompletion'->>'invalidatedAt' IS NULL, false);
 IF s.id IS NULL OR s.stage<>'in_progress' OR s.started_at IS NULL OR p.departed_at IS NULL
   OR NOT (subsection_ready OR (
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

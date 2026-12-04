-- Physical completion records what happened, independently of missing legacy
-- commercial confirmation. No payment, acceptance or historical approval writes.
CREATE OR REPLACE FUNCTION guard_commercial_physical_completion() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s operational_services;
BEGIN
 -- service_physical_progression_1
 SELECT * INTO s FROM operational_services WHERE id=NEW.service_id AND quote_id=NEW.quote_id;
 IF s.id IS NULL OR s.stage<>'in_progress'
   OR nullif(current_setting('app.service_completion_id',true),'') IS DISTINCT FROM NEW.service_id
   OR nullif(current_setting('app.quote_actor',true),'') IS DISTINCT FROM NEW.actor_id
   OR NOT commercial_outcome_actor_allowed(NEW.actor_id)
   OR length(trim(NEW.evidence_reference))=0
   OR EXISTS(SELECT 1 FROM quote_cancellations WHERE quote_id=NEW.quote_id)
 THEN RAISE EXCEPTION 'Use the authorized physical completion command'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION guard_service_outcome() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.quote_id IS DISTINCT FROM OLD.quote_id THEN
   RAISE EXCEPTION 'Operational service quote identity is immutable';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('quote:'||NEW.quote_id,0));
 IF TG_OP='UPDATE' AND OLD.stage IN ('finished','completed','post_service','service_performed','closed','cancelled') AND
    (NEW.stage IS DISTINCT FROM OLD.stage OR NEW.finished_at IS DISTINCT FROM OLD.finished_at
      OR NEW.completed_at IS DISTINCT FROM OLD.completed_at OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at) THEN
   RAISE EXCEPTION 'Terminal service outcome is immutable; financial events do not change performance';
 END IF;
 IF NEW.stage IN ('finished','completed','service_performed','closed') AND (TG_OP='INSERT' OR OLD.stage IS DISTINCT FROM NEW.stage) THEN
   IF NEW.stage<>'service_performed' OR nullif(current_setting('app.service_completion_id',true),'') IS DISTINCT FROM NEW.id
     OR NOT commercial_outcome_actor_allowed(nullif(current_setting('app.quote_actor',true),''))
     OR NOT EXISTS(SELECT 1 FROM service_physical_completions p WHERE p.service_id=NEW.id AND p.quote_id=NEW.quote_id
       AND p.actor_id=nullif(current_setting('app.quote_actor',true),'')
       AND p.completed_at=NEW.completed_at AND p.completed_at=NEW.finished_at)
   THEN RAISE EXCEPTION 'Use authorized linked service completion command'; END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION check_service_completion_handoff() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.stage IN ('finished','completed','service_performed') AND
    (TG_OP='INSERT' OR OLD.stage IS DISTINCT FROM NEW.stage OR
     NEW.finished_at IS DISTINCT FROM OLD.finished_at OR NEW.completed_at IS DISTINCT FROM OLD.completed_at)
    AND NOT EXISTS(
      SELECT 1 FROM service_physical_completions p
      WHERE p.service_id=NEW.id AND p.quote_id=NEW.quote_id
        AND p.completed_at=NEW.completed_at AND p.completed_at=NEW.finished_at
    ) THEN RAISE EXCEPTION 'Incomplete physical service handoff requires review'; END IF;
 RETURN NULL;
END $$;

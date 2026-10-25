-- Additive only. Requires 0062_service_execution.sql. No reconciliation or activation.
CREATE TABLE IF NOT EXISTS quote_service_completions (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
 quote_id varchar NOT NULL UNIQUE REFERENCES quotes(id),
 service_id varchar NOT NULL UNIQUE REFERENCES operational_services(id),
 actor_id varchar NOT NULL REFERENCES users(id),
 completed_at timestamp NOT NULL DEFAULT now(),
 evidence_reference text NOT NULL CHECK (length(trim(evidence_reference)) > 0)
);
-- ORM-created isolated schemas also need these references.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='quote_service_completions'::regclass AND contype='f') THEN
   ALTER TABLE quote_service_completions ADD FOREIGN KEY (quote_id) REFERENCES quotes(id),
     ADD FOREIGN KEY (service_id) REFERENCES operational_services(id), ADD FOREIGN KEY (actor_id) REFERENCES users(id);
 END IF;
END $$;

CREATE OR REPLACE FUNCTION commercial_outcome_actor_allowed(actor varchar) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS (
   SELECT 1 FROM users u WHERE u.id=actor AND u.is_active=true
   AND EXISTS(SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id AND ur.is_active AND ur.role='admin')
   AND (
     (current_setting('app.service_execution_role',true)='super_admin' AND EXISTS(
       SELECT 1 FROM admin_permissions p WHERE p.user_id=u.id AND p.is_super_admin=true))
     OR EXISTS(
       SELECT 1 FROM user_roles ur JOIN platform_roles r ON r.slug=ur.role AND r.is_active
       JOIN platform_role_modules m ON m.role_id=r.id
       WHERE ur.user_id=u.id AND ur.is_active
         AND ur.role=current_setting('app.service_execution_role',true)
         AND m.module_key='capability:services:operations_execute'
     )
   )
 )
$$;

CREATE OR REPLACE FUNCTION guard_commercial_completion() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE q quotes; s operational_services; p service_physical_completions;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Successful completion evidence is immutable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('quote:'||NEW.quote_id,0));
 SELECT * INTO q FROM quotes WHERE id=NEW.quote_id;
 SELECT * INTO s FROM operational_services WHERE id=NEW.service_id AND quote_id=NEW.quote_id;
 SELECT * INTO p FROM service_physical_completions WHERE service_id=NEW.service_id AND quote_id=NEW.quote_id;
 IF q.commercial_stage IS DISTINCT FROM 'confirmed' OR q.commercial_confirmed_at IS NULL OR s.id IS NULL
   OR s.stage<>'service_performed' OR s.finished_at IS NULL OR s.completed_at IS NULL OR p.id IS NULL
   OR p.actor_id IS DISTINCT FROM NEW.actor_id OR p.evidence_reference IS DISTINCT FROM NEW.evidence_reference
   OR p.completed_at IS DISTINCT FROM s.completed_at OR p.completed_at IS DISTINCT FROM s.finished_at
   OR NEW.actor_id IS DISTINCT FROM nullif(current_setting('app.quote_actor',true),'')
   OR NOT commercial_outcome_actor_allowed(NEW.actor_id)
   OR nullif(current_setting('app.service_completion_id',true),'') IS DISTINCT FROM s.id
   OR EXISTS(SELECT 1 FROM quote_cancellations WHERE quote_id=q.id)
   OR length(trim(NEW.evidence_reference))=0
 THEN RAISE EXCEPTION 'Successful completion requires authorized command and linked confirmed service'; END IF;
 NEW.completed_at:=p.completed_at;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS commercial_completion_guard ON quote_service_completions;
CREATE TRIGGER commercial_completion_guard BEFORE INSERT OR UPDATE OR DELETE ON quote_service_completions
 FOR EACH ROW EXECUTE FUNCTION guard_commercial_completion();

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
     OR NOT EXISTS(SELECT 1 FROM quotes WHERE id=NEW.quote_id AND commercial_stage='confirmed' AND commercial_confirmed_at IS NOT NULL)
   THEN RAISE EXCEPTION 'Use authorized linked service completion command'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS service_outcome_guard ON operational_services;
CREATE TRIGGER service_outcome_guard BEFORE INSERT OR UPDATE ON operational_services
 FOR EACH ROW EXECUTE FUNCTION guard_service_outcome();

-- Preserve the reviewed payment/provenance gates.
DO $$ DECLARE body text; BEGIN
 body:=pg_get_functiondef('guard_quote_commercial_write()'::regprocedure);
 body:=replace(body, '''sent'',''confirmed'',''cancelled'',''lost''', '''sent'',''confirmed'',''completed'',''cancelled'',''lost''');
 body:=replace(body, 'ELSIF old_stage = ''confirmed'' AND target <> ''confirmed'' THEN',
   'ELSIF old_stage = ''confirmed'' AND target NOT IN (''confirmed'',''completed'') THEN');
 IF position('IF NEW.workflow_status = ''completed'' THEN target := ''completed'';' in body)=0 THEN
   body:=replace(body, 'IF NEW.workflow_status IN (''closed_won'', ''confirmed'') THEN',
     'IF NEW.workflow_status = ''completed'' THEN target := ''completed'';
      ELSIF NEW.workflow_status IN (''closed_won'', ''confirmed'') THEN');
 END IF;
 EXECUTE body;
END $$;

CREATE OR REPLACE FUNCTION guard_quote_successful_outcome() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target text;
BEGIN
 target:=NEW.commercial_stage;
 IF NEW.workflow_status IS DISTINCT FROM OLD.workflow_status THEN
   IF NEW.workflow_status='completed' THEN target:='completed';
   ELSIF NEW.workflow_status='cancelled' THEN target:='cancelled';
   ELSIF NEW.workflow_status IN ('lost','closed_lost') THEN target:='lost'; END IF;
 END IF;
 IF OLD.commercial_stage='completed' AND (target IS DISTINCT FROM 'completed' OR NEW.workflow_status IS DISTINCT FROM OLD.workflow_status) THEN
   RAISE EXCEPTION 'Completed service cannot be relabelled; use financial events for corrections';
 END IF;
 IF target='completed' AND OLD.commercial_stage IS DISTINCT FROM 'completed' THEN
   IF OLD.commercial_stage IS DISTINCT FROM 'confirmed' OR OLD.commercial_confirmed_at IS NULL OR NOT EXISTS(
     SELECT 1 FROM quote_service_completions c JOIN operational_services s ON s.id=c.service_id AND s.quote_id=c.quote_id
     WHERE c.quote_id=NEW.id AND s.stage='service_performed' AND c.actor_id=nullif(current_setting('app.quote_actor',true),'')
       AND commercial_outcome_actor_allowed(c.actor_id)
   ) THEN RAISE EXCEPTION 'Linked successful service completion evidence required'; END IF;
 END IF;
 IF target='cancelled' AND OLD.commercial_stage IS DISTINCT FROM 'cancelled' AND (
   OLD.commercial_stage IS DISTINCT FROM 'confirmed' OR OLD.commercial_confirmed_at IS NULL OR
   NOT EXISTS(SELECT 1 FROM operational_services WHERE quote_id=NEW.id) OR
   EXISTS(SELECT 1 FROM quote_service_completions WHERE quote_id=NEW.id)
 ) THEN RAISE EXCEPTION 'Cancellation requires previously confirmed linked service'; END IF;
 IF target='lost' AND OLD.commercial_stage IS DISTINCT FROM 'lost' AND
   (OLD.commercial_confirmed_at IS NOT NULL OR EXISTS(SELECT 1 FROM operational_services WHERE quote_id=NEW.id))
 THEN RAISE EXCEPTION 'Confirmed service cannot be Lost'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS aa_quote_successful_outcome ON quotes;
CREATE TRIGGER aa_quote_successful_outcome BEFORE UPDATE ON quotes FOR EACH ROW EXECUTE FUNCTION guard_quote_successful_outcome();

CREATE OR REPLACE FUNCTION check_service_completion_handoff() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.stage IN ('finished','completed','service_performed') AND
    (TG_OP='INSERT' OR OLD.stage IS DISTINCT FROM NEW.stage OR
     NEW.finished_at IS DISTINCT FROM OLD.finished_at OR NEW.completed_at IS DISTINCT FROM OLD.completed_at)
    AND NOT EXISTS(
   SELECT 1 FROM quote_service_completions c JOIN quotes q ON q.id=c.quote_id
   WHERE c.service_id=NEW.id AND c.quote_id=NEW.quote_id AND q.commercial_stage='completed'
 ) THEN RAISE EXCEPTION 'Incomplete successful service handoff requires review'; END IF;
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS service_completion_handoff ON operational_services;
CREATE CONSTRAINT TRIGGER service_completion_handoff AFTER INSERT OR UPDATE ON operational_services
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_service_completion_handoff();

CREATE OR REPLACE FUNCTION guard_commercial_physical_completion() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s operational_services; p service_preparations;
BEGIN
 SELECT * INTO s FROM operational_services WHERE id=NEW.service_id AND quote_id=NEW.quote_id;
 SELECT * INTO p FROM service_preparations WHERE service_id=NEW.service_id;
 IF s.id IS NULL OR s.stage<>'in_progress' OR s.started_at IS NULL OR p.departed_at IS NULL
   OR NOT (p.approvals ? 'operations' AND p.approvals ? 'cx')
   OR p.approvals->'operations'->>'invalidatedAt' IS NOT NULL OR p.approvals->'cx'->>'invalidatedAt' IS NOT NULL
   OR nullif(current_setting('app.service_completion_id',true),'') IS DISTINCT FROM NEW.service_id
   OR nullif(current_setting('app.quote_actor',true),'') IS DISTINCT FROM NEW.actor_id
   OR NOT commercial_outcome_actor_allowed(NEW.actor_id)
   OR length(trim(NEW.evidence_reference))=0
 THEN RAISE EXCEPTION 'Use the readiness-guarded physical completion command'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS commercial_physical_completion_guard ON service_physical_completions;
CREATE TRIGGER commercial_physical_completion_guard BEFORE INSERT ON service_physical_completions
 FOR EACH ROW EXECUTE FUNCTION guard_commercial_physical_completion();

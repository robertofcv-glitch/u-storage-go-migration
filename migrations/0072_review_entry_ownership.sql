-- Reviewed transition-only policy. No backfill and no live execution.
-- Requires 0064. Retain all other commercial, outcome and immutable-evidence guards.
-- Optional evidence is deliberately absent from this core initialization helper.
CREATE OR REPLACE FUNCTION quote_unresolved_initialization_allowed(q quotes)
RETURNS boolean LANGUAGE sql VOLATILE AS $$
 SELECT coalesce(current_setting('app.quote_initialize_unresolved',true),'')=q.id
   AND q.is_partial IS NOT TRUE AND q.commercial_confirmed_at IS NULL
   AND (q.commercial_stage IS NULL OR q.commercial_stage NOT IN
     ('draft','submitted_new','under_review','sent','confirmed','completed','cancelled','lost'))
   AND EXISTS (
     SELECT 1 FROM users u JOIN admin_permissions p ON p.user_id=u.id
     WHERE u.id=nullif(current_setting('app.quote_actor',true),'') AND u.is_active
       AND ((p.is_super_admin AND EXISTS(SELECT 1 FROM user_roles ur
         WHERE ur.user_id=u.id AND ur.role='admin' AND ur.is_active))
       OR (p.can_manage_quotes AND EXISTS (
         SELECT 1 FROM user_roles ur JOIN platform_roles r ON r.slug=ur.role AND r.is_active
           JOIN platform_role_modules m ON m.role_id=r.id
         WHERE ur.user_id=u.id AND ur.is_active AND m.module_key IN ('module:quotes','*'))))
   )
$$;

-- SQL-function inlining can resolve optional tables in a compound IF before
-- evaluating its target-stage condition. Use nested procedural branches, not
-- boolean short-circuit or CASE. Each evidence check retains its original rule.
DO $$ DECLARE body text; anchor text; replacement text; BEGIN
 body:=pg_get_functiondef('guard_quote_commercial_write()'::regprocedure);
 IF position('-- review_entry_evidence_branches' in body)>0 THEN RETURN; END IF;
 anchor:='IF target = ''sent'' AND NOT quote_has_current_send(NEW) THEN';
 IF position(anchor in body)=0 THEN RAISE EXCEPTION 'Commercial send guard differs; review before installing'; END IF;
 body:=replace(body,anchor,'-- review_entry_evidence_branches
    IF target = ''sent'' THEN IF NOT quote_has_current_send(NEW) THEN');
 body:=replace(body,'RAISE EXCEPTION ''Current-version successful customer delivery evidence is required'';
    END IF;', 'RAISE EXCEPTION ''Current-version successful customer delivery evidence is required'';
    END IF; END IF;');
 anchor:='IF target = ''confirmed'' AND NOT quote_has_full_payment(NEW) THEN';
 IF position(anchor in body)=0 THEN RAISE EXCEPTION 'Commercial payment guard differs; review before installing'; END IF;
 body:=replace(body,anchor,'IF target = ''confirmed'' THEN IF NOT quote_has_full_payment(NEW) THEN');
 body:=replace(body,'RAISE EXCEPTION ''Verified payment must cover 100 percent of the final total in the quoted currency'';
    END IF;', 'RAISE EXCEPTION ''Verified payment must cover 100 percent of the final total in the quoted currency'';
    END IF; END IF;');
 body:=replace(body,'RAISE EXCEPTION ''Confirmed requires verified payment covering 100 percent in the quoted currency'';
  END IF;', 'RAISE EXCEPTION ''Confirmed requires verified payment covering 100 percent in the quoted currency'';
  END IF; END IF;');
 anchor:='IF target = ''lost'' AND quote_has_funds(NEW.id) THEN RAISE EXCEPTION ''Funds require finance review; quote cannot be Lost''; END IF;';
 IF position(anchor in body)=0 THEN RAISE EXCEPTION 'Commercial loss guard differs; review before installing'; END IF;
 body:=replace(body,anchor,'IF target = ''lost'' THEN IF quote_has_funds(NEW.id) THEN RAISE EXCEPTION ''Funds require finance review; quote cannot be Lost''; END IF; END IF;');
 anchor:='IF (old_stage = ''confirmed'' OR quote_has_funds(NEW.id)) AND target = ''cancelled'' THEN';
 IF position(anchor in body)=0 THEN RAISE EXCEPTION 'Commercial cancellation guard differs; review before installing'; END IF;
 body:=replace(body,anchor,'IF target = ''cancelled'' THEN IF (old_stage = ''confirmed'' OR quote_has_funds(NEW.id)) THEN');
 body:=replace(body,'RAISE EXCEPTION ''Paid cancellation requires an approved policy-aware cancellation action'';
      END IF;', 'RAISE EXCEPTION ''Paid cancellation requires an approved policy-aware cancellation action'';
      END IF; END IF;');
 EXECUTE body;
END $$;

-- SQL subqueries in an IF condition are resolved before boolean short-circuit.
-- These two core-only transitions have no outcome validation to perform. Other
-- updates still execute the original completion/cancellation/service checks.
DO $$ DECLARE body text; anchor text; replacement text; BEGIN
 IF to_regprocedure('guard_quote_successful_outcome()') IS NULL THEN RETURN; END IF;
 body:=pg_get_functiondef('guard_quote_successful_outcome()'::regprocedure);
 anchor:='target:=NEW.commercial_stage;';
 replacement:='-- review_entry_core_only
 IF OLD.is_partial IS NOT TRUE AND (
   (OLD.commercial_stage = ''submitted_new'' AND NEW.commercial_stage = ''under_review'' AND NEW.workflow_status = ''under_review'')
   OR (NEW.commercial_stage = ''submitted_new'' AND NEW.workflow_status IS NOT DISTINCT FROM OLD.workflow_status
     AND quote_unresolved_initialization_allowed(OLD))
 ) THEN RETURN NEW; END IF;
 target:=NEW.commercial_stage;';
 IF position('-- review_entry_core_only' in body)=0 THEN
   IF position(anchor in body)=0 THEN RAISE EXCEPTION 'Commercial outcome guard differs; review before installing'; END IF;
   EXECUTE replace(body,anchor,replacement);
 END IF;
END $$;

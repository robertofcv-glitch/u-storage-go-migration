-- No backfill. Install only after 0063; retain its completed/terminal guards.
-- This exception is used solely by the version-checked claim_review command.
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
   AND NOT quote_has_funds(q.id)
   AND NOT EXISTS(SELECT 1 FROM operational_services WHERE quote_id=q.id)
   AND NOT EXISTS(SELECT 1 FROM quote_customer_decisions WHERE quote_id=q.id AND decision IN ('offer_sent','offer_resent'))
   AND NOT EXISTS(SELECT 1 FROM quote_offer_revisions WHERE quote_id=q.id AND snapshot IS NOT NULL)
   AND NOT EXISTS(SELECT 1 FROM quote_payment_receipts WHERE quote_id=q.id)
   AND NOT EXISTS(SELECT 1 FROM quote_additional_charge_receipts WHERE quote_id=q.id)
   AND NOT EXISTS(SELECT 1 FROM quote_finance_events WHERE quote_id=q.id
     AND type IN ('toku.refunded','toku.chargeback','toku.chargeback_reversed'))
   AND NOT EXISTS(SELECT 1 FROM quote_service_completions WHERE quote_id=q.id)
   AND NOT EXISTS(SELECT 1 FROM quote_cancellations WHERE quote_id=q.id)
$$;

DO $$ DECLARE body text; anchor text; replacement text; BEGIN
 body:=pg_get_functiondef('guard_quote_commercial_write()'::regprocedure);
 anchor:='IF target IN (''draft'',''submitted_new'') AND NOT (OLD.is_partial AND NOT NEW.is_partial AND target = ''submitted_new'') THEN';
 replacement:='IF target IN (''draft'',''submitted_new'') AND NOT (
   coalesce(OLD.is_partial AND NOT NEW.is_partial AND target = ''submitted_new'',false) OR
   (target = ''submitted_new'' AND quote_unresolved_initialization_allowed(OLD))
 ) THEN';
 IF position('quote_unresolved_initialization_allowed(OLD)' in body)=0 THEN
   IF position(anchor in body)=0 THEN RAISE EXCEPTION 'Commercial guard prerequisite differs; review migration before installing'; END IF;
   EXECUTE replace(body,anchor,replacement);
 END IF;
END $$;

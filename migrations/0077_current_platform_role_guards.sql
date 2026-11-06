-- Reviewed authorization-only adaptations. No business evidence, assignments,
-- payments, launch controls or historical records are changed. Install only
-- after the approved commercial guard chain, including the assisted-owner repair.
CREATE OR REPLACE FUNCTION quote_unresolved_initialization_allowed(q quotes)
RETURNS boolean LANGUAGE sql VOLATILE AS $$
 SELECT coalesce(current_setting('app.quote_initialize_unresolved',true),'')=q.id
   AND q.is_partial IS NOT TRUE AND q.commercial_confirmed_at IS NULL
   AND (q.commercial_stage IS NULL OR q.commercial_stage NOT IN
     ('draft','submitted_new','under_review','sent','confirmed','completed','cancelled','lost'))
   AND platform_actor_has_permission(nullif(current_setting('app.quote_actor',true),''),'module:quotes')
   AND platform_actor_has_permission(nullif(current_setting('app.quote_actor',true),''),'action:quotes:manage')
$$;

CREATE OR REPLACE FUNCTION assisted_initial_owner_allowed(q quotes)
RETURNS boolean LANGUAGE sql VOLATILE AS $$
 SELECT coalesce(
   q.is_partial IS TRUE AND q.quote_origin='assisted'
   AND q.follow_up_owner_id=q.acting_employee_id
   AND q.follow_up_owner_id=q.created_by_admin_id
   AND q.follow_up_owner_id=nullif(current_setting('app.quote_actor',true),'')
   AND q.follow_up_owner_id=nullif(current_setting('app.assisted_initial_owner',true),'')
   AND platform_actor_has_permission(q.follow_up_owner_id,'module:quotes')
   AND platform_actor_has_permission(q.follow_up_owner_id,'capability:quotes:assisted')
   AND nullif(current_setting('app.assisted_initial_role',true),'') IS NOT NULL
   AND EXISTS(SELECT 1 FROM user_roles ur JOIN platform_roles r ON r.slug=ur.role
     WHERE ur.user_id=q.follow_up_owner_id AND ur.is_active=true AND r.is_active=true
       AND r.slug=nullif(current_setting('app.assisted_initial_role',true),'')
       AND (r.slug=nullif(current_setting('app.platform_role',true),'')
         OR nullif(current_setting('app.platform_role',true),'') IS NULL)), false)
$$;

CREATE OR REPLACE FUNCTION commercial_outcome_actor_allowed(actor varchar)
RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$
DECLARE permissions text[];
BEGIN
 permissions:=platform_role_permissions(actor,nullif(current_setting('app.service_execution_role',true),''));
 RETURN '*'=ANY(permissions) OR 'capability:services:operations_execute'=ANY(permissions);
END $$;

DO $migration$
DECLARE body text; before_body text; name text; permission text; old_owner text;
BEGIN
  IF to_regprocedure('platform_lock_authority(text,text,text[])') IS NULL THEN
    RAISE EXCEPTION 'Install the reviewed current-role authority contract first';
  END IF;
  old_owner:=$predicate$EXISTS (
      SELECT 1 FROM users u JOIN admin_permissions p ON p.user_id = u.id
      WHERE u.id = NEW.follow_up_owner_id AND u.is_active = true AND
      ((p.is_super_admin = true AND EXISTS(SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id AND ur.role='admin' AND ur.is_active=true))
       OR (p.can_manage_quotes = true AND EXISTS (
        SELECT 1 FROM user_roles ur JOIN platform_roles r ON r.slug=ur.role AND r.is_active=true
          JOIN platform_role_modules m ON m.role_id=r.id
        WHERE ur.user_id=u.id AND ur.is_active=true AND m.module_key IN ('module:quotes','*')
      )))
    )$predicate$;
  IF to_regprocedure('guard_quote_commercial_write()') IS NOT NULL THEN
    body:=pg_get_functiondef('guard_quote_commercial_write()'::regprocedure);
    IF position('platform_quote_owner_eligible' in body)=0 THEN
      IF position('-- assisted_initial_owner_only' in body)=0 OR position(old_owner in body)=0 THEN
        RAISE EXCEPTION 'Commercial guard prerequisite differs; review before installing';
      END IF;
      EXECUTE replace(body,old_owner,'platform_quote_owner_eligible(NEW.follow_up_owner_id)');
    END IF;
  END IF;
  FOREACH name IN ARRAY ARRAY['guard_quote_receipt','guard_quote_refund','guard_quote_closure_action'] LOOP
    IF to_regprocedure(name||'()') IS NULL THEN CONTINUE; END IF;
    body:=pg_get_functiondef(to_regprocedure(name||'()'));
    before_body:=body;
    permission:=CASE name WHEN 'guard_quote_receipt' THEN 'capability:quotes:finance'
      WHEN 'guard_quote_closure_action' THEN 'capability:quotes:supervise' ELSE '*' END;
    -- Only the known, bounded root predicate is replaced. All ownership,
    -- immutable evidence, provider webhook and financial checks stay intact.
    body:=regexp_replace(body,
      $pattern$EXISTS\s*\(\s*SELECT 1 FROM users u JOIN admin_permissions p ON p.user_id\s*=\s*u.id\s+JOIN user_roles ur ON ur.user_id\s*=\s*u.id\s+WHERE u.id\s*=\s*actor AND u.is_active\s*=\s*true AND p.is_super_admin\s*=\s*true AND ur.role\s*=\s*'admin' AND ur.is_active\s*=\s*true\s*\)$pattern$,
      'platform_actor_has_permission(actor,'||quote_literal(permission)||')','gi');
    IF position('admin_permissions' in body)>0 THEN
      RAISE EXCEPTION 'Unrecognized legacy predicate in %; review before installing',name;
    END IF;
    IF body<>before_body THEN EXECUTE body; END IF;
  END LOOP;
  IF to_regprocedure('guard_additional_charge()') IS NOT NULL THEN
    body:=pg_get_functiondef('guard_additional_charge()'::regprocedure);
    before_body:=body;
    body:=replace(body,$predicate$EXISTS(
       SELECT 1 FROM users u WHERE u.id=actor AND u.is_active=true AND (
         EXISTS(SELECT 1 FROM admin_permissions p JOIN user_roles ur ON ur.user_id=p.user_id
           WHERE p.user_id=u.id AND p.is_super_admin=true AND ur.role='admin' AND ur.is_active=true)
         OR EXISTS(SELECT 1 FROM user_roles ur JOIN platform_roles pr ON pr.slug=ur.role
           JOIN platform_role_modules m ON m.role_id=pr.id WHERE ur.user_id=u.id AND ur.is_active=true
           AND pr.is_active=true AND m.module_key='capability:quotes:finance')))$predicate$,
      'platform_actor_has_permission(actor,''capability:quotes:finance'')');
    IF position('admin_permissions' in body)>0 THEN
      RAISE EXCEPTION 'Additional-charge guard prerequisite differs; review before installing';
    END IF;
    IF body<>before_body THEN EXECUTE body; END IF;
  END IF;
END $migration$;

-- Cap-only intake staff may mutate only their own authenticated creations.
-- Customer-owner authority and trusted maintenance without a staff actor retain
-- their independent domain paths. This does not grant any stage/finance power.
CREATE OR REPLACE FUNCTION platform_assisted_capture_allowed(q quotes)
RETURNS boolean LANGUAGE plpgsql VOLATILE AS $capture$
DECLARE actor text:=nullif(current_setting('app.quote_actor',true),'');
BEGIN
  IF actor IS NULL OR q.user_id=actor THEN RETURN true; END IF;
  PERFORM platform_lock_authority(actor,nullif(current_setting('app.platform_role',true),''),ARRAY[]::text[]);
  RETURN coalesce(platform_actor_has_permission(actor,'action:quotes:manage') OR
    (q.is_partial IS TRUE AND q.quote_origin='assisted' AND q.created_by_admin_id=actor
      AND platform_actor_has_permission(actor,'module:quotes')
      AND platform_actor_has_permission(actor,'capability:quotes:assisted')),false);
END $capture$;

CREATE OR REPLACE FUNCTION guard_assisted_capture_scope()
RETURNS trigger LANGUAGE plpgsql AS $capture$
DECLARE q quotes; ids text[]:='{}'; target text;
BEGIN
  IF TG_TABLE_NAME='quotes' THEN
    IF TG_OP<>'INSERT' AND OLD.is_partial IS DISTINCT FROM false AND NOT platform_assisted_capture_allowed(OLD) THEN
      RAISE EXCEPTION 'Capture is limited to the authenticated creator; current quote management required' USING ERRCODE='42501';
    END IF;
    IF TG_OP<>'DELETE' AND NEW.is_partial IS DISTINCT FROM false AND NOT platform_assisted_capture_allowed(NEW) THEN
      RAISE EXCEPTION 'Capture is limited to the authenticated creator; current quote management required' USING ERRCODE='42501';
    END IF;
  ELSE
    IF TG_OP<>'INSERT' THEN ids:=array_append(ids,to_jsonb(OLD)->>'quote_id'); END IF;
    IF TG_OP<>'DELETE' THEN ids:=array_append(ids,to_jsonb(NEW)->>'quote_id'); END IF;
    FOR target IN SELECT DISTINCT id FROM unnest(ids) AS candidates(id) WHERE id IS NOT NULL ORDER BY id LOOP
      SELECT * INTO q FROM quotes WHERE id=target FOR UPDATE;
      IF FOUND AND q.is_partial IS DISTINCT FROM false AND NOT platform_assisted_capture_allowed(q) THEN
        RAISE EXCEPTION 'Capture is limited to the authenticated creator; current quote management required' USING ERRCODE='42501';
      END IF;
    END LOOP;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $capture$;

DO $capture$
DECLARE name text;
BEGIN
  FOR name IN SELECT c.table_name FROM information_schema.columns c
    WHERE c.table_schema='public' AND c.column_name='quote_id'
      AND c.table_name IN ('quote_inventory_items','quote_inventory','inventory_items','quote_services','quote_addons','quote_add_ons','quote_follow_ups')
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS guard_assisted_creator_scope ON %I',name);
    EXECUTE format('CREATE TRIGGER guard_assisted_creator_scope BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION guard_assisted_capture_scope()',name);
  END LOOP;
  DROP TRIGGER IF EXISTS guard_assisted_creator_scope ON quotes;
  CREATE TRIGGER guard_assisted_creator_scope BEFORE INSERT OR UPDATE OR DELETE ON quotes
    FOR EACH ROW EXECUTE FUNCTION guard_assisted_capture_scope();
END $capture$;

-- Inspect installed bodies, not only a version marker. Replaying an old guard
-- migration must make readiness fail rather than reinstate legacy authority.
CREATE OR REPLACE FUNCTION platform_role_guard_contract()
RETURNS boolean LANGUAGE plpgsql STABLE AS $contract$
DECLARE signature text; routine regprocedure; body text;
BEGIN
  FOREACH signature IN ARRAY ARRAY['guard_quote_commercial_write()','guard_quote_receipt()',
    'guard_quote_refund()','guard_quote_closure_action()','guard_additional_charge()',
    'quote_unresolved_initialization_allowed(quotes)','assisted_initial_owner_allowed(quotes)']
  LOOP
    routine:=to_regprocedure(signature);
    IF routine IS NULL THEN
      IF signature IN ('guard_quote_commercial_write()','quote_unresolved_initialization_allowed(quotes)',
        'assisted_initial_owner_allowed(quotes)') THEN RETURN false; END IF;
      CONTINUE;
    END IF;
    body:=pg_get_functiondef(routine);
    IF signature='guard_quote_commercial_write()' AND position('assisted_initial_owner_allowed' in body)=0 THEN RETURN false; END IF;
    IF body ~* 'admin_permissions|is_super_admin|can_manage_quotes' THEN RETURN false; END IF;
    IF signature='assisted_initial_owner_allowed(quotes)' AND position('capability:quotes:assisted' in body)=0 THEN RETURN false; END IF;
  END LOOP;
  RETURN EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='quotes'::regclass
    AND tgname='guard_assisted_creator_scope' AND tgenabled='O' AND NOT tgisinternal);
END $contract$;

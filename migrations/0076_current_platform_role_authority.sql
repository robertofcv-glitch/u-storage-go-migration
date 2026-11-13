-- Role-authority contract only. No grants, backfill, startup installation or
-- production execution. Approve the target and reconciliation diff separately.
CREATE OR REPLACE FUNCTION platform_known_permission_keys()
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
 SELECT ARRAY[
 'policy:split:quotes:v1','section:sales:overview','section:sales:assisted','section:sales:quotes','section:sales:stages',
 'module:dashboard','module:analytics','module:quotes','module:ratings','module:activity',
 'module:communications','module:communications_content','module:communications_inbox','module:communication_settings',
 'module:whatsapp','module:ai_agent','module:inventory','module:pricing','module:ustorage','module:payments',
 'module:database','module:marketing','module:users','module:settings','module:companies','module:role_management',
 'capability:services:read','capability:services:operations_prepare','capability:services:operations_execute',
 'capability:services:cx_prepare','capability:services:cx_close','capability:movers:lifecycle_manage',
 'capability:quotes:finance','capability:quotes:supervise','capability:quotes:assisted',
 'action:dashboard:manage','action:analytics:manage','action:quotes:manage','action:ratings:manage','action:activity:manage',
 'action:communications:manage','action:communications_content:manage','action:communications_inbox:manage',
 'action:communication_settings:manage','action:whatsapp:manage','action:ai_agent:manage','action:inventory:manage',
 'action:pricing:manage','action:ustorage:manage','action:payments:manage','action:database:manage','action:marketing:manage',
 'action:users:manage','action:settings:manage','action:companies:manage','action:staff:manage'
 ]::text[]
$$;
CREATE OR REPLACE FUNCTION platform_role_permissions(uid text, selected text)
RETURNS text[] LANGUAGE plpgsql VOLATILE AS $$
DECLARE choices text[]; selected_role_id text; chosen text; permissions text[];
  command_snapshot boolean := current_setting('transaction_read_only')='off';
BEGIN
  IF command_snapshot THEN
    LOCK TABLE users, user_roles, admin_permissions, platform_roles,
      platform_role_modules, platform_invitations, sessions, activity_logs IN ROW EXCLUSIVE MODE;
    PERFORM 1 FROM users WHERE id=uid AND is_active=true FOR SHARE;
  ELSE
    PERFORM 1 FROM users WHERE id=uid AND is_active=true;
  END IF;
  IF NOT FOUND THEN RETURN ARRAY[]::text[]; END IF;
  IF command_snapshot THEN
    PERFORM 1 FROM user_roles WHERE user_id=uid FOR SHARE;
  -- Lock the definition, not just its replaceable module rows. Every policy
  -- edit/retirement updates this retained identity and must wait for commands.
  PERFORM r.id FROM platform_roles r JOIN user_roles ur ON ur.role=r.slug
    WHERE ur.user_id=uid AND ur.is_active=true FOR SHARE OF r;
  END IF;
  SELECT array_agg(r.slug ORDER BY r.slug) INTO choices
    FROM platform_roles r JOIN user_roles ur ON ur.role=r.slug
    WHERE ur.user_id=uid AND ur.is_active=true AND r.is_active=true
      AND r.slug NOT IN ('admin','client','mover')
      AND NOT EXISTS(SELECT 1 FROM activity_logs a WHERE a.entity_id=r.id
        AND a.action IN ('platform_role.retired','platform_role.operations_consolidated'));
  chosen:=nullif(selected,'');
  IF chosen IS NULL AND cardinality(choices)=1 AND
      (SELECT count(DISTINCT role) FROM user_roles WHERE user_id=uid AND role NOT IN ('admin','client','mover'))=1
    THEN chosen:=choices[1]; END IF;
  IF chosen IS NULL OR NOT coalesce(chosen=ANY(choices),false) THEN RETURN ARRAY[]::text[]; END IF;
  SELECT id INTO selected_role_id FROM platform_roles WHERE slug=chosen;
  IF command_snapshot THEN
    PERFORM 1 FROM platform_role_modules m WHERE m.role_id=selected_role_id FOR SHARE;
  END IF;
  SELECT coalesce(array_agg(module_key ORDER BY module_key),ARRAY[]::text[]) INTO permissions
    FROM platform_role_modules m WHERE m.role_id=selected_role_id;
  IF chosen='super_admin' THEN
    -- Existing explicit wildcard remains authoritative even when redundant
    -- module rows are retained. This does not infer wildcard from a role name.
    IF '*'=ANY(permissions) THEN RETURN ARRAY['*']::text[]; END IF;
    RETURN ARRAY[]::text[];
  END IF;
  IF EXISTS(SELECT 1 FROM unnest(permissions) p WHERE NOT p=ANY(platform_known_permission_keys()))
    OR 'action:staff:manage'=ANY(permissions)
    THEN RETURN ARRAY[]::text[]; END IF;
  IF '*'=ANY(permissions) OR ('module:role_management'=ANY(permissions) AND chosen<>'legacy_admin')
    THEN RETURN ARRAY[]::text[]; END IF;
  RETURN permissions;
END $$;

CREATE OR REPLACE FUNCTION platform_lock_authority(uid text, selected text, required text[])
RETURNS text[] LANGUAGE plpgsql VOLATILE AS $$
DECLARE permissions text[]; item text; needed_module text; guards_ready boolean;
BEGIN
  permissions:=platform_role_permissions(uid,selected);
  PERFORM set_config('app.platform_role',coalesce(selected,''),true);
  IF 'module:quotes'=ANY(required) AND to_regprocedure('guard_quote_commercial_write()') IS NOT NULL THEN
    IF to_regprocedure('platform_role_guard_contract()') IS NULL THEN
      RAISE EXCEPTION 'Current role guard installation is required; no quote command was authorized' USING ERRCODE='55000';
    END IF;
    EXECUTE 'SELECT platform_role_guard_contract()' INTO guards_ready;
    IF guards_ready IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Installed quote guards do not match current role authority' USING ERRCODE='55000';
    END IF;
  END IF;
  IF '*'=ANY(permissions) THEN RETURN permissions; END IF;
  IF cardinality(permissions)=0 THEN RAISE EXCEPTION 'Current platform role required' USING ERRCODE='42501'; END IF;
  FOREACH item IN ARRAY required LOOP
    IF item='*' OR item='action:staff:manage' OR NOT item=ANY(permissions)
      THEN RAISE EXCEPTION 'Current role does not grant the required action' USING ERRCODE='42501'; END IF;
    IF item LIKE 'action:%:manage' OR item='capability:quotes:assisted' THEN
      needed_module:='module:'||split_part(item,':',2);
      IF NOT needed_module=ANY(permissions)
        THEN RAISE EXCEPTION 'Current role does not grant the required module' USING ERRCODE='42501'; END IF;
    END IF;
  END LOOP;
  PERFORM set_config('app.platform_role',coalesce(selected,''),true);
  RETURN permissions;
END $$;

CREATE OR REPLACE FUNCTION platform_actor_has_permission(uid text, permission text)
RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$
DECLARE permissions text[];
BEGIN
  permissions:=platform_role_permissions(uid,nullif(current_setting('app.platform_role',true),''));
  RETURN '*'=ANY(permissions) OR (permission<>'*' AND permission=ANY(permissions)
    AND (permission NOT LIKE 'action:%:manage' OR
      ('module:'||split_part(permission,':',2))=ANY(permissions))
    AND (permission<>'capability:quotes:assisted' OR 'module:quotes'=ANY(permissions))
    AND (permission NOT IN ('capability:quotes:finance','capability:quotes:supervise')
      OR ('module:quotes'=ANY(permissions) AND 'action:quotes:manage'=ANY(permissions))));
END $$;

-- Eligibility is not a union or an actor grant: BOTH grants must belong to ONE
-- active assignment. The assignee need not currently have a browser open.
CREATE OR REPLACE FUNCTION platform_quote_owner_eligible(uid text)
RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$
DECLARE role record; permissions text[];
BEGIN
  FOR role IN SELECT r.slug FROM user_roles ur JOIN platform_roles r ON r.slug=ur.role
    WHERE ur.user_id=uid AND ur.is_active=true AND r.is_active=true ORDER BY r.slug LOOP
    permissions:=platform_role_permissions(uid,role.slug);
    IF '*'=ANY(permissions) OR ('module:quotes'=ANY(permissions) AND 'action:quotes:manage'=ANY(permissions))
      THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END $$;

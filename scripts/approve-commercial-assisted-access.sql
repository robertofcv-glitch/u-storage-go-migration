-- OPERATOR-ONLY DATA CORRECTION, NOT A MIGRATION OR STARTUP HOOK.
-- Read docs/assisted-sales-access-recovery.md and obtain approval of the actual
-- before/after policy and affected accounts first. Replace these four values.
-- Execute this entire file in ONE production database connection.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
SET LOCAL repair.actor_id = 'REPLACE_WITH_CONFIRMED_SUPERADMIN_USER_ID';
SET LOCAL repair.target_user_id = 'REPLACE_WITH_CONFIRMED_AFFECTED_USER_ID';
SET LOCAL repair.role_id = 'REPLACE_WITH_REVIEWED_COMMERCIAL_ROLE_ID';
SET LOCAL repair.approval = 'REPLACE_WITH_APPROVAL_REFERENCE';

DO $repair$
DECLARE
  actor text := current_setting('repair.actor_id');
  target text := current_setting('repair.target_user_id');
  role_id_reviewed text := current_setting('repair.role_id');
  approval text := current_setting('repair.approval');
  expected text[] := ARRAY[
    'module:analytics', 'module:communications', 'module:dashboard',
    'module:marketing', 'module:pricing', 'module:quotes', 'module:ratings'
  ];
  actual text[];
  cohort text[];
  added_id text;
BEGIN
  IF actor LIKE 'REPLACE%' OR target LIKE 'REPLACE%' OR role_id_reviewed LIKE 'REPLACE%'
    OR approval LIKE 'REPLACE%' OR length(approval) < 8 THEN
    RAISE EXCEPTION 'Explicit reviewed target, actor, role and approval are required';
  END IF;
  -- Short-lived serialization prevents assignment/policy changes between the
  -- reviewed assertions and write. Timeout rather than wait on a busy system.
  LOCK TABLE users, user_roles, admin_permissions, platform_roles,
    platform_role_modules IN SHARE ROW EXCLUSIVE MODE;
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = actor AND is_active = true)
    OR NOT (
      EXISTS (
        SELECT 1 FROM user_roles r JOIN admin_permissions a ON a.user_id = r.user_id
        WHERE r.user_id = actor AND r.role = 'admin' AND r.is_active = true AND a.is_super_admin = true
      ) OR EXISTS (
        SELECT 1 FROM user_roles r JOIN platform_roles p ON p.slug = r.role
        WHERE r.user_id = actor AND r.role = 'super_admin' AND r.is_active = true
          AND p.is_active = true
          AND (SELECT array_agg(module_key ORDER BY module_key)
               FROM platform_role_modules WHERE role_id = p.id) = ARRAY['*']
      )
    ) THEN RAISE EXCEPTION 'Actor must be a currently authorized superadmin'; END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = target AND is_active = true)
    OR NOT EXISTS (
      SELECT 1 FROM platform_roles WHERE id = role_id_reviewed AND slug = 'commercial'
        AND is_active = true AND is_system = true
    ) THEN RAISE EXCEPTION 'Reviewed active account/role no longer matches'; END IF;

  SELECT array_agg(module_key ORDER BY module_key) INTO actual
    FROM platform_role_modules WHERE role_id = role_id_reviewed;
  SELECT array_agg(user_id ORDER BY user_id) INTO cohort
    FROM user_roles WHERE role = 'commercial';
  -- Include inactive assignments in the cohort check: future reactivation is
  -- also affected by a shared policy. This reviewed production cohort has one.
  IF actual IS DISTINCT FROM expected OR cohort IS DISTINCT FROM ARRAY[target]
    OR NOT EXISTS (SELECT 1 FROM user_roles
      WHERE user_id = target AND role = 'commercial' AND is_active = true) THEN
    RAISE EXCEPTION 'Policy or affected accounts changed; obtain a fresh reviewed diff';
  END IF;

  INSERT INTO platform_role_modules(role_id, module_key)
    VALUES (role_id_reviewed, 'capability:quotes:assisted') RETURNING id INTO added_id;
  INSERT INTO activity_logs(user_id, actor_role, action, entity_type, entity_id, details)
    VALUES (actor, 'admin', 'platform_role.assisted_access_granted', 'platform_role', role_id_reviewed,
      jsonb_build_object('slug', 'commercial', 'before', expected,
        'after', ARRAY['capability:quotes:assisted'] || expected,
        'affectedUserIds', cohort, 'addedModuleId', added_id, 'approval', approval));
END
$repair$;
COMMIT;

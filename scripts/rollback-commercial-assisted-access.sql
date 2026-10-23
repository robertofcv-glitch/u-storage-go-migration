-- OPERATOR ONLY. Separately approve rollback; execute this entire file once.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
SET LOCAL repair.actor_id = 'REPLACE_WITH_CONFIRMED_SUPERADMIN_USER_ID';
SET LOCAL repair.grant_audit_id = 'REPLACE_WITH_VERIFIED_GRANT_AUDIT_ID';
SET LOCAL repair.approval = 'REPLACE_WITH_ROLLBACK_APPROVAL_REFERENCE';

DO $rollback$
DECLARE
  actor text := current_setting('repair.actor_id');
  approval text := current_setting('repair.approval');
  grant_record record;
  actual jsonb;
  cohort jsonb;
  removed integer;
BEGIN
  IF actor LIKE 'REPLACE%' OR approval LIKE 'REPLACE%' OR length(approval) < 8 THEN
    RAISE EXCEPTION 'Explicit rollback actor and approval are required';
  END IF;
  LOCK TABLE users, user_roles, admin_permissions, platform_roles,
    platform_role_modules IN SHARE ROW EXCLUSIVE MODE;
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = actor AND is_active = true)
    OR NOT (
      EXISTS (SELECT 1 FROM user_roles r JOIN admin_permissions a ON a.user_id = r.user_id
        WHERE r.user_id = actor AND r.role = 'admin' AND r.is_active = true AND a.is_super_admin = true)
      OR EXISTS (SELECT 1 FROM user_roles r JOIN platform_roles p ON p.slug = r.role
        WHERE r.user_id = actor AND r.role = 'super_admin' AND r.is_active = true AND p.is_active = true
          AND (SELECT array_agg(module_key ORDER BY module_key) FROM platform_role_modules
               WHERE role_id = p.id) = ARRAY['*'])
    ) THEN RAISE EXCEPTION 'Actor must be a currently authorized superadmin'; END IF;
  SELECT * INTO grant_record FROM activity_logs
    WHERE id = current_setting('repair.grant_audit_id')
      AND action = 'platform_role.assisted_access_granted'
      AND entity_type = 'platform_role' AND details->>'slug' = 'commercial';
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM platform_roles WHERE id = grant_record.entity_id
    AND slug = 'commercial' AND is_active = true AND is_system = true) THEN
    RAISE EXCEPTION 'Verified active Commercial grant audit required';
  END IF;
  SELECT jsonb_agg(module_key ORDER BY module_key) INTO actual FROM platform_role_modules
    WHERE role_id = grant_record.entity_id;
  SELECT jsonb_agg(user_id ORDER BY user_id) INTO cohort FROM user_roles WHERE role = 'commercial';
  IF actual IS DISTINCT FROM grant_record.details->'after'
    OR cohort IS DISTINCT FROM grant_record.details->'affectedUserIds' THEN
    RAISE EXCEPTION 'Policy or cohort changed; review a fresh rollback diff';
  END IF;
  DELETE FROM platform_role_modules WHERE id = grant_record.details->>'addedModuleId'
    AND role_id = grant_record.entity_id AND module_key = 'capability:quotes:assisted';
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF removed <> 1 THEN RAISE EXCEPTION 'The exact granted capability row must still exist'; END IF;
  INSERT INTO activity_logs(user_id, actor_role, action, entity_type, entity_id, details)
    VALUES(actor, 'admin', 'platform_role.assisted_access_rolled_back', 'platform_role', grant_record.entity_id,
      jsonb_build_object('slug', 'commercial', 'grantAuditId', grant_record.id,
        'before', actual, 'after', grant_record.details->'before',
        'affectedUserIds', cohort, 'approval', approval));
END
$rollback$;
COMMIT;

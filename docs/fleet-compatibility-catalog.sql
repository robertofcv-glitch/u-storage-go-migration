-- Read-only inventory; run independently on each authorized target.
-- No row payloads, credentials, contacts, SQL exception strings or mutations.
WITH targets AS (
  SELECT unnest(ARRAY[
    'partner_vehicles','partner_crews','crew_availability_windows',
    'vehicle_availability_windows','vehicle_schedule_events',
    'partner_company_memberships','personnel_allocations','personnel_events',
    'assignment_crews','assignment_vehicles','assignment_reservations',
    'crew_assignment_reservations','partner_calendar_exceptions',
    'partner_operating_schedules','dispatch_assignments','operational_services',
    'mover_profiles','users','auth_identities','truck_types','partner_documents',
    'document_types','partner_document_events','document_type_events',
    'companies','company_memberships'
  ]) AS name
)
SELECT json_build_object(
  'tables', (SELECT json_agg(json_build_object('name',name,'present',
    to_regclass('public.' || name) IS NOT NULL)) FROM targets),
  'columns', (SELECT json_agg(row_to_json(c)) FROM (
    SELECT table_name,column_name,data_type,is_nullable,column_default
    FROM information_schema.columns WHERE table_schema='public'
      AND table_name IN (SELECT name FROM targets)
    ORDER BY table_name,ordinal_position)c),
  'indexes', (SELECT json_agg(row_to_json(i)) FROM (
    SELECT tablename,indexname,indexdef FROM pg_indexes
    WHERE schemaname='public' AND tablename IN (SELECT name FROM targets)
    ORDER BY tablename,indexname)i),
  'constraints', (SELECT json_agg(row_to_json(k)) FROM (
    SELECT c.relname AS table_name,k.conname,k.contype,k.convalidated,
      pg_get_constraintdef(k.oid) AS definition
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
      AND c.relname IN (SELECT name FROM targets) ORDER BY c.relname,k.conname)k),
  'triggers', (SELECT json_agg(row_to_json(t)) FROM (
    SELECT c.relname AS table_name,t.tgname,t.tgenabled,
      pg_get_triggerdef(t.oid) AS definition,p.proname,
      pg_get_functiondef(p.oid) AS function_definition
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE n.nspname='public' AND NOT t.tgisinternal
      AND c.relname IN (SELECT name FROM targets) ORDER BY c.relname,t.tgname)t),
  'functions', (SELECT json_agg(row_to_json(f)) FROM (
    SELECT p.proname,pg_get_function_identity_arguments(p.oid) AS arguments,
      pg_get_functiondef(p.oid) AS definition FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname IN (
      'personnel_allocation_guard','personnel_history_guard','personnel_owner_guard',
      'personnel_window_guard','partner_document_target_guard',
      'partner_document_vehicle_guard','partner_document_event_guard',
      'partner_document_retention_guard','document_catalogue_event_guard',
      'guard_partner_personnel_identity','guard_partner_membership_identity')
    ORDER BY p.proname)f)
) AS fleet_catalog;

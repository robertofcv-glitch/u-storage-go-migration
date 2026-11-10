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
    'companies','company_memberships','partner_participation',
    'sourcing_launch','sourcing_commitments','sourcing_commands','sourcing_rounds',
    'quote_invitations','quote_bids','quote_offer_revisions','quote_customer_decisions',
    'quote_payment_receipts','quote_finance_events','quote_final_offer_states',
    'service_collections','service_collection_events','service_timeline_events',
    'service_checklist_items','partner_service_evidence','service_confirmations',
    'service_preparations','service_execution_receipts','service_physical_completions'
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
      'guard_partner_personnel_identity','guard_partner_membership_identity',
      'guard_sourcing_round','guard_round_bid','guard_sourcing_packet','guard_sourcing_command',
      'guard_sourcing_quote','allocate_operational_service_number',
      'invalidate_service_preparation','invalidate_changed_service_evidence',
      'invalidate_service_calendar','invalidate_service_snapshot','protect_performed_service',
      'platform_lock_authority')
    ORDER BY p.proname)f),
  'sequences', (SELECT json_agg(row_to_json(s)) FROM (
    SELECT schemaname,sequencename,data_type,start_value,min_value,max_value,increment_by,cycle,cache_size
    FROM pg_sequences WHERE schemaname='public' AND sequencename='operational_service_number_seq'
    ORDER BY sequencename)s)
) AS fleet_catalog;

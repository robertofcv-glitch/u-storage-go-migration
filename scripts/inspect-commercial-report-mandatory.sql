-- Read-only catalog inspection for the deployed report's mandatory projection.
-- Run only in the database actually selected by that app. No business data.
WITH required(table_name, columns) AS (
  VALUES
    ('quotes', ARRAY['id','is_partial','commercial_stage','quote_origin',
      'created_by_admin_id','owner_at_confirmation_id','commercial_confirmed_at',
      'price_proposal_version','user_id']),
    ('users', ARRAY['id','full_name','first_name','last_name']),
    ('quote_activity_log', ARRAY['id','quote_id','action_type','actor_id',
      'actor_type','created_at','metadata']),
    ('quote_status_history', ARRAY['id','quote_id','to_status','actor_id',
      'actor_type','created_at']),
    ('quote_audit_events', ARRAY['id','quote_id','event_type','actor_id',
      'actor_type','created_at','revision','changes'])
), required_columns AS (
  SELECT table_name, unnest(columns) AS column_name FROM required
)
SELECT r.table_name || '.' || r.column_name AS dependency,
  c.oid IS NOT NULL AS table_exists,
  a.attname IS NOT NULL AS column_exists,
  CASE WHEN a.attname IS NOT NULL
    THEN has_column_privilege(c.oid, a.attnum, 'SELECT')
    ELSE false END AS readable
FROM required_columns r
LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'public'
LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid
  AND c.relname = r.table_name AND c.relkind IN ('r','p','v','m','f')
LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
  AND a.attname = r.column_name AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY r.table_name, r.column_name;

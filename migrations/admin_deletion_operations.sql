-- Additive DEVELOPMENT schema migration. Publish applies the production diff.
-- No records are deleted and no provider or general write access is enabled.
CREATE TABLE IF NOT EXISTS public.admin_deletion_operations (
  id text PRIMARY KEY,
  kind text NOT NULL,
  target_id text NOT NULL,
  actor_id text NOT NULL,
  state text NOT NULL,
  reason text NOT NULL,
  details jsonb NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS admin_deletion_target
  ON public.admin_deletion_operations(kind, target_id);

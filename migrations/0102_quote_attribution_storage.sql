-- Additive development/fixture migration. Managed production columns are carried
-- by Publish's reviewed schema diff from shared/managedSchema.ts, never startup.
-- Nullable, no default, no UPDATE: all historical evidence remains untouched.
BEGIN;
ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS acquisition jsonb;
ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS campaign_evidence jsonb;
ALTER TABLE public.marketing_page_views ADD COLUMN IF NOT EXISTS campaign_evidence jsonb;
COMMIT;

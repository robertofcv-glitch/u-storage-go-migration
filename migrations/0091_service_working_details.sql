-- Owner-approved preparation workspace. Additive; no backfill, grants or outbound.
ALTER TABLE public.service_preparations ADD COLUMN IF NOT EXISTS working_details jsonb;

-- Owner-approved quote-builder compatibility only. No commercial transitions,
-- historical classification, deletion, outbound activation or payment changes.
DO $repair$
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  PERFORM set_config('statement_timeout', '15s', true);
  PERFORM pg_advisory_xact_lock(hashtext('approved-quote-saving-repair'));
  IF to_regclass('public.quotes') IS NULL OR to_regclass('public.users') IS NULL THEN
    RAISE EXCEPTION 'Required quote-saving base schema is missing';
  END IF;
  ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS commercial_stage text;
  ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS commercial_version integer NOT NULL DEFAULT 0;
  ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS owner_at_send_id varchar REFERENCES public.users(id);
  ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS owner_at_confirmation_id varchar REFERENCES public.users(id);
  ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS commercial_sent_at timestamp;
  ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS commercial_confirmed_at timestamp;
  ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS commercial_closed_reason text;
  ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS final_review jsonb;
  CREATE TABLE IF NOT EXISTS public.guest_quote_submissions (
    quote_id varchar PRIMARY KEY REFERENCES public.quotes(id) ON DELETE CASCADE,
    contact_email text NOT NULL,
    submitted_at timestamp NOT NULL DEFAULT now(),
    claimed_at timestamp
  );
  CREATE TABLE IF NOT EXISTS public.quote_access_rate_limits (
    key varchar(64) PRIMARY KEY,
    window_started_at timestamp NOT NULL,
    last_attempt_at timestamp NOT NULL,
    attempts integer NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_quote_access_rate_window
    ON public.quote_access_rate_limits(window_started_at);
END
$repair$;

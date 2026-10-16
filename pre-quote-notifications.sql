-- New pre-quote receipts only. No historical backfill or service activation.
DO $repair$
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  PERFORM set_config('statement_timeout', '15s', true);
  PERFORM pg_advisory_xact_lock(hashtext('pre-quote-notification-schema'));
  CREATE TABLE IF NOT EXISTS public.pre_quote_notifications (
    id text PRIMARY KEY,
    quote_id varchar NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
    channel text NOT NULL,
    state text NOT NULL,
    payload jsonb NOT NULL,
    support_message_id text,
    created_at timestamp NOT NULL DEFAULT now(),
    expires_at timestamp NOT NULL,
    updated_at timestamp NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX IF NOT EXISTS pre_quote_notification_identity
    ON public.pre_quote_notifications(quote_id, channel);
  CREATE INDEX IF NOT EXISTS pre_quote_notification_pending
    ON public.pre_quote_notifications(state, created_at);
END
$repair$;

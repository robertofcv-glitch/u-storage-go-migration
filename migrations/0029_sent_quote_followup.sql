-- Additive only; production installation follows the existing approved rollout.
ALTER TABLE quote_payment_receipts ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'bank_transfer';
CREATE TABLE IF NOT EXISTS quote_reminder_intents (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id varchar NOT NULL, offer_revision_id varchar NOT NULL,
  key text NOT NULL, fingerprint text NOT NULL, actor_id varchar NOT NULL,
  channel text NOT NULL, status text NOT NULL DEFAULT 'queued',
  provider_id text, safe_error text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS quote_reminder_key ON quote_reminder_intents(quote_id,key);
CREATE INDEX IF NOT EXISTS quote_reminder_quote ON quote_reminder_intents(quote_id);

CREATE OR REPLACE FUNCTION quote_receipt_source_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.source IS DISTINCT FROM OLD.source
    THEN RAISE EXCEPTION 'Receipt source is immutable'; END IF;
  IF NEW.source='toku_declaration' AND (NEW.status='verified' OR NEW.verified_at IS NOT NULL OR NEW.verified_by IS NOT NULL)
    THEN RAISE EXCEPTION 'Toku declaration cannot be verified by a human override'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS quote_receipt_source_guard ON quote_payment_receipts;
CREATE TRIGGER quote_receipt_source_guard BEFORE INSERT OR UPDATE ON quote_payment_receipts
FOR EACH ROW EXECUTE FUNCTION quote_receipt_source_guard();

-- Additive invitation email delivery evidence. Review/publish, never startup DDL.
-- Does not enable general email, mailbox reads, CRM, workers or historical queues.
CREATE TABLE IF NOT EXISTS delivery_operations (
  key text PRIMARY KEY,
  provider text NOT NULL,
  payload_hash text NOT NULL,
  state text NOT NULL DEFAULT 'pending',
  claim_token text,
  lease_until timestamptz,
  provider_id text,
  attempts integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- PROPOSAL ONLY. Not a migration/startup script. Do not execute against source,
-- staged customer data or production without an explicitly approved schema diff.
-- STOP if any preflight count is nonzero: never delete duplicate history.
SELECT count(*) AS duplicate_unified_sids FROM (
  SELECT twilio_message_sid FROM messages WHERE twilio_message_sid IS NOT NULL
  GROUP BY twilio_message_sid HAVING count(*) > 1
) duplicates;
SELECT count(*) AS duplicate_legacy_sids FROM (
  SELECT twilio_sid FROM whatsapp_messages WHERE twilio_sid IS NOT NULL
  GROUP BY twilio_sid HAVING count(*) > 1
) duplicates;

-- Review the exact current catalog first. Stop on an existing object with a
-- different definition; IF NOT EXISTS is deliberately not used to hide drift.
-- The five original findings need no data edits: code now matches authenticated
-- historical schema. These are additive durability requirements only.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
CREATE TABLE delivery_operations (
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
CREATE TABLE crm_release_approvals (
  outbox_id text PRIMARY KEY,
  approved_by text NOT NULL,
  evidence_reference text NOT NULL,
  approved_payload jsonb NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  revoked boolean NOT NULL DEFAULT false
);
CREATE TABLE whatsapp_status_receipts (
  sid text PRIMARY KEY,
  status text NOT NULL,
  error_code text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE worker_runs (
  id text PRIMARY KEY,
  name text NOT NULL,
  state text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX uq_messages_twilio_sid ON messages(twilio_message_sid)
  WHERE twilio_message_sid IS NOT NULL;
CREATE UNIQUE INDEX uq_wa_messages_twilio_sid ON whatsapp_messages(twilio_sid)
  WHERE twilio_sid IS NOT NULL;
COMMIT;

-- Rollback strategy: keep additive tables/indexes and roll back compatible app
-- code with all delivery disabled. Before any activation, empty newly created
-- objects can be removed only via a separately reviewed reverse diff. After an
-- operation or callback exists, never drop these reconciliation records.

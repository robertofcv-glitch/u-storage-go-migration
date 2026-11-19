-- Additive only. Do not run at startup or against production under this task.
BEGIN;
ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'twilio',
  ADD COLUMN IF NOT EXISTS meta_app_id text,
  ADD COLUMN IF NOT EXISTS meta_waba_id text,
  ADD COLUMN IF NOT EXISTS meta_phone_id text,
  ADD COLUMN IF NOT EXISTS meta_graph_version text,
  ADD COLUMN IF NOT EXISTS meta_outbound_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE whatsapp_messages
  ADD COLUMN IF NOT EXISTS meta_phone_id text,
  ADD COLUMN IF NOT EXISTS meta_message_id text,
  ADD COLUMN IF NOT EXISTS provider_timestamp timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_messages_meta_identity
  ON whatsapp_messages(meta_phone_id, meta_message_id)
  WHERE meta_phone_id IS NOT NULL AND meta_message_id IS NOT NULL;
COMMIT;

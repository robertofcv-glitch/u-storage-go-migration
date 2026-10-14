-- Additional SUPPORT store only. Review/apply to its approved target, never
-- via production startup DDL or against restored customer/source databases.
CREATE TABLE IF NOT EXISTS support_store_identity(id text PRIMARY KEY);
INSERT INTO support_store_identity(id) VALUES('ustorage-go-support') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS support_staff(
  id text PRIMARY KEY,name text NOT NULL,environment text NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),active boolean NOT NULL DEFAULT true
);
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS link_environment text;
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS classified_environment text;
ALTER TABLE support_email_messages ADD COLUMN IF NOT EXISTS source_environment text NOT NULL DEFAULT 'unclassified';
ALTER TABLE support_email_messages ADD COLUMN IF NOT EXISTS dispatch_environment text;
ALTER TABLE support_email_messages ADD COLUMN IF NOT EXISTS environment_inherited boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS support_message_source_environment ON support_email_messages(source_environment,ticket_id);
-- No copied historical mail or inferred origin backfill. Existing unknown
-- messages remain explicitly unclassified; old namespace records are NOT merged.

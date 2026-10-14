-- Review in development / Publish; never execute production startup DDL.
-- All mailbox services are default-deny. No history, credentials or queue replay.
CREATE TABLE IF NOT EXISTS support_mailboxes (
  id text PRIMARY KEY, address text NOT NULL, sender_name text NOT NULL,
  connection_id text NOT NULL, environment text NOT NULL, generation integer NOT NULL DEFAULT 1,
  read_enabled boolean NOT NULL DEFAULT false, send_enabled boolean NOT NULL DEFAULT false,
  cutoff timestamptz NOT NULL, label_id text, history_id text, page_token text,
  bootstrap_history_id text, last_synced_at timestamptz, sync_error text, retry_at timestamptz,
  transactional_policy text NOT NULL DEFAULT 'pause', activation_recipient text,
  activated_by text, verified_at timestamptz, round_trip_evidence text,
  approved_by text NOT NULL, approval_digest text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS support_switch_previews (
  id text PRIMARY KEY, digest text NOT NULL, payload jsonb NOT NULL, actor_id text NOT NULL,
  expires_at timestamptz NOT NULL, used_at timestamptz
);
CREATE TABLE IF NOT EXISTS support_tickets (
  id text PRIMARY KEY DEFAULT gen_random_uuid(), channel text NOT NULL DEFAULT 'email',
  mailbox_id text NOT NULL REFERENCES support_mailboxes(id), provider_thread_id text,
  subject text NOT NULL, participants jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'open', assigned_to text, human_takeover boolean NOT NULL DEFAULT false,
  quote_id text, contact_id text, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS support_ticket_mailbox_thread ON support_tickets(mailbox_id,provider_thread_id);
CREATE INDEX IF NOT EXISTS support_ticket_status_updated ON support_tickets(mailbox_id,status,updated_at);
CREATE TABLE IF NOT EXISTS support_email_messages (
  id text PRIMARY KEY DEFAULT gen_random_uuid(), mailbox_id text NOT NULL REFERENCES support_mailboxes(id),
  generation integer NOT NULL, ticket_id text NOT NULL REFERENCES support_tickets(id),
  provider_id text, rfc_message_id text NOT NULL, parent_rfc_id text, "references" jsonb NOT NULL DEFAULT '[]',
  intent_key text, payload_hash text, origin text NOT NULL, direction text NOT NULL,
  from_address text NOT NULL, sender_name text, to_addresses jsonb NOT NULL,
  cc_addresses jsonb NOT NULL DEFAULT '[]', reply_to_addresses jsonb NOT NULL DEFAULT '[]',
  subject text NOT NULL, body text NOT NULL, attachments jsonb NOT NULL DEFAULT '[]',
  state text NOT NULL DEFAULT 'pending', actor_id text, template_key text, automation_policy text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS support_message_provider ON support_email_messages(mailbox_id,provider_id);
CREATE UNIQUE INDEX IF NOT EXISTS support_message_intent ON support_email_messages(mailbox_id,intent_key);
CREATE INDEX IF NOT EXISTS support_message_rfc ON support_email_messages(mailbox_id,rfc_message_id);
CREATE INDEX IF NOT EXISTS support_message_timeline ON support_email_messages(ticket_id,created_at);
CREATE TABLE IF NOT EXISTS support_private_notes (
  id text PRIMARY KEY DEFAULT gen_random_uuid(), ticket_id text NOT NULL REFERENCES support_tickets(id),
  actor_id text NOT NULL, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS support_inbox_audit (
  id text PRIMARY KEY DEFAULT gen_random_uuid(), actor_id text NOT NULL, action text NOT NULL,
  entity_id text, metadata jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS support_sync_exclusions (
  mailbox_id text NOT NULL, generation integer NOT NULL, provider_id text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS support_sync_exclusion_identity ON support_sync_exclusions(mailbox_id,generation,provider_id);

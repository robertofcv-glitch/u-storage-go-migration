-- Additive, separately approved release prerequisite. Never run at startup.
CREATE TABLE IF NOT EXISTS platform_invitations (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  email text NOT NULL,
  role_slug text NOT NULL,
  role_fingerprint text NOT NULL,
  issuer_id varchar REFERENCES users(id),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','accepted','revoked')),
  delivery_status text NOT NULL DEFAULT 'not_sent'
    CHECK (delivery_status IN ('not_sent','blocked','queued','provider_accepted','failed','uncertain')),
  token_hash text,
  version integer NOT NULL DEFAULT 1,
  expires_at timestamp,
  accepted_at timestamp,
  accepted_user_id varchar REFERENCES users(id),
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_invitations_pending_email
  ON platform_invitations(email) WHERE status IN ('draft','pending');

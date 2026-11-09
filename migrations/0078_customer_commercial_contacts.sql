-- Additive only; apply through the separately reviewed schema rollout.
-- No historical backfill and no changes to account/authentication identities.
CREATE TABLE IF NOT EXISTS customer_commercial_contacts (
  user_id varchar PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  contact_name text NOT NULL,
  contact_email text NOT NULL,
  contact_phone text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamp NOT NULL DEFAULT now(),
  updated_by varchar NOT NULL
);

-- Additive only. Absence means setup-needed, never implicit activation.
CREATE TABLE IF NOT EXISTS partner_participation (
  mover_profile_id varchar PRIMARY KEY REFERENCES mover_profiles(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  direct_allocation boolean NOT NULL DEFAULT false,
  bidding boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  reviewed_by varchar NOT NULL REFERENCES users(id),
  reviewed_at timestamp NOT NULL DEFAULT now()
);

-- Reviewed additive prerequisite only. No historical backfill or account linking.
-- Apply only with separate target-specific release approval, never at startup.
CREATE TABLE IF NOT EXISTS quote_client_intakes (
  quote_id text PRIMARY KEY REFERENCES quotes(id) ON DELETE CASCADE,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS client_prospects (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  state text NOT NULL,
  source text NOT NULL,
  email text,
  phone text,
  created_at timestamp NOT NULL DEFAULT now(),
  claimed_at timestamp
);
CREATE INDEX IF NOT EXISTS client_prospects_email ON client_prospects(email);
CREATE INDEX IF NOT EXISTS client_prospects_phone ON client_prospects(phone);
CREATE TABLE IF NOT EXISTS quote_prospects (
  quote_id text PRIMARY KEY REFERENCES quotes(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id),
  state text NOT NULL,
  email text,
  phone text,
  created_at timestamp NOT NULL DEFAULT now()
);
-- A normalized real email is unique among claimable intakes only. Historical
-- case collisions and review shells are retained, never repaired here.
CREATE UNIQUE INDEX IF NOT EXISTS client_prospects_claimable_email
  ON client_prospects(email) WHERE state = 'unclaimed' AND email IS NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='client_prospects_lifecycle') THEN
    ALTER TABLE client_prospects ADD CONSTRAINT client_prospects_lifecycle CHECK (
      source = 'quote_intake_v1' AND state IN ('unclaimed','claimed','review')
      AND (email IS NOT NULL OR phone IS NOT NULL)
      AND (email IS NULL OR email = lower(trim(email)))
      AND ((state = 'claimed') = (claimed_at IS NOT NULL))
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='quote_prospects_state') THEN
    ALTER TABLE quote_prospects ADD CONSTRAINT quote_prospects_state CHECK (state IN ('associated','review'));
  END IF;
END $$;

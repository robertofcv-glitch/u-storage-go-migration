-- Additive, independently disabled launch. No account creation, historical
-- backfill, timeout policy, reservation, email or production activation.
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS sourcing_required boolean NOT NULL DEFAULT false;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS sourcing_version integer NOT NULL DEFAULT 0;
ALTER TABLE dispatch_assignments ADD COLUMN IF NOT EXISTS sourcing_commitment_id varchar;

CREATE TABLE IF NOT EXISTS sourcing_launch (
 id text PRIMARY KEY, direct_enabled boolean NOT NULL DEFAULT false,
 reviewed_by varchar, evidence_reference text
);
CREATE TABLE IF NOT EXISTS sourcing_commitments (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), quote_id varchar NOT NULL,
 mover_profile_id varchar NOT NULL, method text NOT NULL DEFAULT 'direct',
 version integer NOT NULL, current boolean NOT NULL DEFAULT true,
 status text NOT NULL DEFAULT 'pending', review_version integer NOT NULL,
 job_hash text NOT NULL, packet jsonb NOT NULL, terms text NOT NULL,
 compensation text NOT NULL, currency text NOT NULL,
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 timezone text NOT NULL, valid_until timestamptz NOT NULL,
 validity_evidence text NOT NULL, selected_by varchar NOT NULL, reason text NOT NULL,
 responded_by varchar, membership_id varchar, response_note text,
 responded_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sourcing_one_current ON sourcing_commitments(quote_id) WHERE current;
CREATE UNIQUE INDEX IF NOT EXISTS sourcing_quote_version ON sourcing_commitments(quote_id,version);
CREATE INDEX IF NOT EXISTS sourcing_partner ON sourcing_commitments(mover_profile_id,current);
CREATE UNIQUE INDEX IF NOT EXISTS sourcing_one_active_assignment ON dispatch_assignments(quote_id)
 WHERE sourcing_commitment_id IS NOT NULL AND status IN ('proposed','accepted');
CREATE TABLE IF NOT EXISTS sourcing_commands (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), quote_id varchar NOT NULL,
 key text NOT NULL, payload_hash text NOT NULL, actor_id varchar NOT NULL,
 company_id varchar, membership_id varchar, kind text NOT NULL, result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sourcing_command_key ON sourcing_commands(quote_id,key);

CREATE OR REPLACE FUNCTION guard_sourcing_packet() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Sourcing history is retained'; END IF;
 IF (to_jsonb(NEW) - ARRAY['current','status','responded_by','membership_id','response_note','responded_at'])
    IS DISTINCT FROM
    (to_jsonb(OLD) - ARRAY['current','status','responded_by','membership_id','response_note','responded_at'])
 THEN RAISE EXCEPTION 'Sourcing proposal packet and terms are immutable'; END IF;
 IF OLD.status <> 'pending' AND
   (to_jsonb(NEW) - 'current') IS DISTINCT FROM (to_jsonb(OLD) - 'current')
 THEN RAISE EXCEPTION 'Sourcing response evidence is immutable'; END IF;
 IF NOT OLD.current AND NEW.current THEN RAISE EXCEPTION 'Retired sourcing cannot become current again'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sourcing_packet_guard ON sourcing_commitments;
CREATE TRIGGER sourcing_packet_guard BEFORE UPDATE OR DELETE ON sourcing_commitments
 FOR EACH ROW EXECUTE FUNCTION guard_sourcing_packet();
CREATE OR REPLACE FUNCTION guard_sourcing_command() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Sourcing command evidence is append-only'; END $$;
DROP TRIGGER IF EXISTS sourcing_command_guard ON sourcing_commands;
CREATE TRIGGER sourcing_command_guard BEFORE UPDATE OR DELETE ON sourcing_commands
 FOR EACH ROW EXECUTE FUNCTION guard_sourcing_command();
CREATE OR REPLACE FUNCTION guard_sourcing_quote() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.sourcing_required AND NOT NEW.sourcing_required THEN RAISE EXCEPTION 'Sourcing cohort cannot be removed'; END IF;
 IF (NEW.sourcing_version,NEW.sourcing_required) IS DISTINCT FROM (OLD.sourcing_version,OLD.sourcing_required)
 AND (coalesce(current_setting('app.quote_reason',true),'') NOT LIKE 'sourcing.%'
   OR NEW.sourcing_version <> OLD.sourcing_version+1)
 THEN RAISE EXCEPTION 'Use versioned sourcing commands'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sourcing_quote_guard ON quotes;
CREATE TRIGGER sourcing_quote_guard BEFORE UPDATE ON quotes FOR EACH ROW EXECUTE FUNCTION guard_sourcing_quote();

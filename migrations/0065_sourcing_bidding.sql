-- Additive and independently disabled. No activation or historical remapping.
ALTER TABLE sourcing_launch ADD COLUMN IF NOT EXISTS bidding_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE sourcing_commitments ADD COLUMN IF NOT EXISTS round_id varchar;
ALTER TABLE sourcing_commitments ADD COLUMN IF NOT EXISTS bid_id varchar;
ALTER TABLE quote_invitations ADD COLUMN IF NOT EXISTS round_id varchar;
ALTER TABLE quote_invitations ADD COLUMN IF NOT EXISTS delivery_evidence jsonb;
ALTER TABLE quote_bids ADD COLUMN IF NOT EXISTS round_id varchar;
ALTER TABLE quote_bids ADD COLUMN IF NOT EXISTS bid_terms jsonb;
CREATE TABLE IF NOT EXISTS sourcing_rounds (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), quote_id varchar NOT NULL,
 current boolean NOT NULL DEFAULT true, status text NOT NULL DEFAULT 'open',
 review_version integer NOT NULL, job_hash text NOT NULL, packet jsonb NOT NULL,
 deadline timestamptz NOT NULL, timezone text NOT NULL, opened_by varchar NOT NULL,
 opened_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz,
 selected_bid_id varchar, selected_by varchar, selected_at timestamptz, fallback_reason text
);
CREATE UNIQUE INDEX IF NOT EXISTS sourcing_round_current ON sourcing_rounds(quote_id) WHERE current;
CREATE UNIQUE INDEX IF NOT EXISTS sourcing_round_invitee ON quote_invitations(round_id,mover_profile_id) WHERE round_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS sourcing_round_bid ON quote_bids(round_id,mover_profile_id) WHERE round_id IS NOT NULL;
CREATE OR REPLACE FUNCTION guard_sourcing_round() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Round history is retained'; END IF;
 IF (to_jsonb(NEW)-ARRAY['current','status','closed_at','selected_bid_id','selected_by','selected_at','fallback_reason'])
 IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['current','status','closed_at','selected_bid_id','selected_by','selected_at','fallback_reason'])
 THEN RAISE EXCEPTION 'Round packet is immutable'; END IF;
 IF NOT OLD.current AND NEW.current THEN RAISE EXCEPTION 'Retired round cannot reopen'; END IF;
 IF OLD.selected_bid_id IS NOT NULL AND
 (NEW.selected_bid_id,NEW.selected_by,NEW.selected_at) IS DISTINCT FROM (OLD.selected_bid_id,OLD.selected_by,OLD.selected_at)
 THEN RAISE EXCEPTION 'Winner evidence is immutable'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sourcing_round_guard ON sourcing_rounds;
CREATE TRIGGER sourcing_round_guard BEFORE UPDATE OR DELETE ON sourcing_rounds FOR EACH ROW EXECUTE FUNCTION guard_sourcing_round();

-- Defense in depth for legacy adapters/database-browser writes. Every new bid
-- mutation takes the same quote lock and checks real wall time after waiting.
CREATE OR REPLACE FUNCTION guard_round_bid() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r sourcing_rounds; i quote_invitations;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Bid history is retained'; END IF;
 IF NEW.round_id IS NULL THEN RAISE EXCEPTION 'Historical bidding is read-only'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('quote:'||NEW.quote_id,0));
 SELECT * INTO r FROM sourcing_rounds WHERE id=NEW.round_id;
 SELECT * INTO i FROM quote_invitations WHERE id=NEW.invitation_id;
 IF r.id IS NULL OR NOT r.current OR r.status<>'open' OR r.deadline<=clock_timestamp()
 OR r.quote_id<>NEW.quote_id OR i.round_id IS DISTINCT FROM r.id
 OR i.mover_profile_id<>NEW.mover_profile_id OR i.status='withdrawn'
 OR coalesce(current_setting('app.quote_reason',true),'')<>'sourcing.bid_response'
 THEN RAISE EXCEPTION 'Use an authorized open-round response before deadline'; END IF;
 IF TG_OP='UPDATE' AND (NEW.round_id,NEW.quote_id,NEW.invitation_id,NEW.mover_profile_id)
 IS DISTINCT FROM (OLD.round_id,OLD.quote_id,OLD.invitation_id,OLD.mover_profile_id)
 THEN RAISE EXCEPTION 'Bid identity is immutable'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sourcing_bid_guard ON quote_bids;
CREATE TRIGGER sourcing_bid_guard BEFORE INSERT OR UPDATE OR DELETE ON quote_bids FOR EACH ROW EXECUTE FUNCTION guard_round_bid();

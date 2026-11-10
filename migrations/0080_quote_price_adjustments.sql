-- Paid-agreement price adjustments (additive; no backfill). Original offers,
-- receipts and bookings are never rewritten by these tables.
CREATE TABLE IF NOT EXISTS quote_price_adjustments (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id varchar NOT NULL, base_offer_revision_id varchar NOT NULL,
  key text NOT NULL, fingerprint text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','proposed','awaiting_settlement','settled','declined','cancelled')),
  review_version integer NOT NULL DEFAULT 0, version integer NOT NULL DEFAULT 1,
  terms jsonb NOT NULL DEFAULT '{}'::jsonb, prepared_document jsonb,
  delivery_state text NOT NULL DEFAULT 'not_sent', provider_id text,
  reason text NOT NULL, changes text NOT NULL, currency text NOT NULL,
  original_total numeric(12,2) NOT NULL, agreed_total numeric(12,2) NOT NULL, revised_total numeric(12,2) NOT NULL CHECK (revised_total > 0),
  difference numeric(12,2) NOT NULL, kind text NOT NULL CHECK (kind IN ('increase','decrease','none')),
  amount_due numeric(12,2) NOT NULL DEFAULT 0, preview jsonb NOT NULL DEFAULT '{}'::jsonb,
  charge_id varchar, sent_channel text, sent_evidence text, sent_at timestamptz, sent_by varchar,
  resolved_at timestamptz, resolved_by varchar, resolution text,
  actor_id varchar NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
-- Additive parity for development schemas prepared before versioned documents.
-- No offer, receipt or financial backfill.
ALTER TABLE quote_price_adjustments ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE quote_price_adjustments ADD COLUMN IF NOT EXISTS terms jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE quote_price_adjustments ADD COLUMN IF NOT EXISTS prepared_document jsonb;
ALTER TABLE quote_price_adjustments ADD COLUMN IF NOT EXISTS delivery_state text NOT NULL DEFAULT 'not_sent';
ALTER TABLE quote_price_adjustments ADD COLUMN IF NOT EXISTS provider_id text;
CREATE UNIQUE INDEX IF NOT EXISTS quote_adjustment_key ON quote_price_adjustments(quote_id,key);
CREATE INDEX IF NOT EXISTS quote_adjustment_quote ON quote_price_adjustments(quote_id);
CREATE UNIQUE INDEX IF NOT EXISTS quote_adjustment_one_open ON quote_price_adjustments(quote_id) WHERE status IN ('draft','proposed','awaiting_settlement');
CREATE TABLE IF NOT EXISTS quote_adjustment_refunds (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id varchar NOT NULL, adjustment_id varchar NOT NULL, key text NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0), currency text NOT NULL,
  status text NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','approved_pending_execution','processing','succeeded','failed','declined')),
  reference text, evidence_reference text, reason text,
  actor_id varchar NOT NULL, decided_by varchar, decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS quote_adjustment_refund_key ON quote_adjustment_refunds(quote_id,key);
CREATE INDEX IF NOT EXISTS quote_adjustment_refund_adj ON quote_adjustment_refunds(adjustment_id);

-- Append-only financial identities and prepared customer-facing evidence.
-- Uses the existing current-role contract, never legacy admin flags.
CREATE OR REPLACE FUNCTION guard_quote_price_adjustment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actor text; parent record;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Price-adjustment evidence cannot be deleted'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('quote:' || NEW.quote_id,0));
  actor:=nullif(current_setting('app.quote_actor',true),'');
  IF actor IS NULL OR NOT platform_actor_has_permission(actor,'action:quotes:manage')
    THEN RAISE EXCEPTION 'Active quote management authority required'; END IF;
  IF TG_TABLE_NAME='quote_price_adjustments' THEN
    SELECT * INTO parent FROM quote_offer_revisions WHERE id=NEW.base_offer_revision_id;
    IF parent.id IS NULL OR parent.quote_id<>NEW.quote_id OR parent.currency<>NEW.currency
      THEN RAISE EXCEPTION 'Adjustment must retain original quote, offer and currency'; END IF;
    IF TG_OP='UPDATE' THEN
      IF (NEW.id,NEW.quote_id,NEW.base_offer_revision_id,NEW.key,NEW.fingerprint,NEW.original_total,NEW.currency,NEW.actor_id,NEW.created_at)
        IS DISTINCT FROM (OLD.id,OLD.quote_id,OLD.base_offer_revision_id,OLD.key,OLD.fingerprint,OLD.original_total,OLD.currency,OLD.actor_id,OLD.created_at)
        THEN RAISE EXCEPTION 'Adjustment identity and original agreement are immutable'; END IF;
      IF OLD.status<>'draft' AND (NEW.reason,NEW.changes,NEW.terms,NEW.version,NEW.revised_total,NEW.difference,NEW.agreed_total,NEW.prepared_document)
        IS DISTINCT FROM (OLD.reason,OLD.changes,OLD.terms,OLD.version,OLD.revised_total,OLD.difference,OLD.agreed_total,OLD.prepared_document)
        THEN RAISE EXCEPTION 'Prepared adjustment terms are immutable'; END IF;
      IF OLD.sent_at IS NOT NULL AND (NEW.sent_at,NEW.sent_by,NEW.sent_channel,NEW.sent_evidence)
        IS DISTINCT FROM (OLD.sent_at,OLD.sent_by,OLD.sent_channel,OLD.sent_evidence)
        THEN RAISE EXCEPTION 'Sent adjustment evidence is immutable'; END IF;
      IF OLD.status IN ('settled','declined','cancelled') AND NEW IS DISTINCT FROM OLD
        THEN RAISE EXCEPTION 'Resolved adjustment evidence is immutable'; END IF;
    END IF;
  ELSE
    SELECT * INTO parent FROM quote_price_adjustments WHERE id=NEW.adjustment_id;
    IF parent.id IS NULL OR parent.quote_id<>NEW.quote_id OR parent.currency<>NEW.currency OR parent.kind<>'decrease'
      THEN RAISE EXCEPTION 'Refund must retain its price-adjustment provenance'; END IF;
    IF TG_OP='UPDATE' AND (NEW.id,NEW.quote_id,NEW.adjustment_id,NEW.key,NEW.amount,NEW.currency,NEW.actor_id,NEW.created_at)
      IS DISTINCT FROM (OLD.id,OLD.quote_id,OLD.adjustment_id,OLD.key,OLD.amount,OLD.currency,OLD.actor_id,OLD.created_at)
      THEN RAISE EXCEPTION 'Refund proposal amount and identity are immutable'; END IF;
    IF TG_OP='UPDATE' AND OLD.status='succeeded' AND NEW IS DISTINCT FROM OLD
      THEN RAISE EXCEPTION 'Executed refund evidence is immutable'; END IF;
    IF NEW.status IN ('approved_pending_execution','processing','succeeded','failed') AND
      NOT platform_actor_has_permission(actor,'*')
      THEN RAISE EXCEPTION 'Super-admin approval and execution authority required'; END IF;
    IF NEW.status IN ('processing','succeeded','failed') AND
      (NEW.reference IS NULL OR btrim(NEW.reference)='' OR NEW.evidence_reference IS NULL OR btrim(NEW.evidence_reference)='')
      THEN RAISE EXCEPTION 'Actual refund execution evidence required'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER guard_quote_price_adjustment BEFORE INSERT OR UPDATE OR DELETE ON quote_price_adjustments
  FOR EACH ROW EXECUTE FUNCTION guard_quote_price_adjustment();
CREATE OR REPLACE TRIGGER guard_quote_adjustment_refund BEFORE INSERT OR UPDATE OR DELETE ON quote_adjustment_refunds
  FOR EACH ROW EXECUTE FUNCTION guard_quote_price_adjustment();

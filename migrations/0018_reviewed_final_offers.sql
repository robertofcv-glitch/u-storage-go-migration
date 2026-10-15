ALTER TABLE quotes ADD COLUMN IF NOT EXISTS final_review jsonb;
ALTER TABLE quote_offer_revisions ADD COLUMN IF NOT EXISTS snapshot jsonb;
ALTER TABLE quote_offer_revisions ADD COLUMN IF NOT EXISTS payment_request jsonb;
ALTER TABLE quote_offer_revisions ADD COLUMN IF NOT EXISTS prepared_at timestamp;
CREATE TABLE IF NOT EXISTS quote_final_offer_states (
  offer_revision_id varchar PRIMARY KEY REFERENCES quote_offer_revisions(id),
  quote_id varchar NOT NULL REFERENCES quotes(id),
  accepted_at timestamp, superseded_at timestamp, deactivation_evidence text,
  delivery_state text NOT NULL DEFAULT 'prepared', delivery_language text, send_key text NOT NULL UNIQUE,
  provider_evidence jsonb, pdf_es text NOT NULL, pdf_en text NOT NULL,
  updated_at timestamp NOT NULL DEFAULT now()
);
ALTER TABLE quote_final_offer_states ADD COLUMN IF NOT EXISTS delivery_language text;
-- Snapshot content and stored PDFs must never drift after preparation.
CREATE OR REPLACE FUNCTION guard_final_offer_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Final offer evidence cannot be deleted'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM quote_offer_revisions o WHERE o.id=NEW.offer_revision_id
       AND o.quote_id=NEW.quote_id AND o.snapshot IS NOT NULL AND o.payment_request IS NOT NULL) THEN
      RAISE EXCEPTION 'Final offer control must belong to its immutable snapshot';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.offer_revision_id IS DISTINCT FROM NEW.offer_revision_id OR OLD.quote_id IS DISTINCT FROM NEW.quote_id
    OR OLD.send_key IS DISTINCT FROM NEW.send_key OR OLD.pdf_es IS DISTINCT FROM NEW.pdf_es OR OLD.pdf_en IS DISTINCT FROM NEW.pdf_en
    OR (OLD.accepted_at IS NOT NULL AND OLD.accepted_at IS DISTINCT FROM NEW.accepted_at)
    OR (OLD.superseded_at IS NOT NULL AND OLD.superseded_at IS DISTINCT FROM NEW.superseded_at)
    OR (OLD.provider_evidence IS NOT NULL AND OLD.provider_evidence IS DISTINCT FROM NEW.provider_evidence) THEN
    RAISE EXCEPTION 'Final offer identity, PDF and accepted evidence are immutable';
  END IF;
  IF OLD.delivery_language IS NOT NULL AND OLD.delivery_language IS DISTINCT FROM NEW.delivery_language THEN
    RAISE EXCEPTION 'Dispatch language is pinned to the original send intent';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS final_offer_state_guard ON quote_final_offer_states;
CREATE TRIGGER final_offer_state_guard BEFORE INSERT OR UPDATE OR DELETE ON quote_final_offer_states
FOR EACH ROW EXECUTE FUNCTION guard_final_offer_state();

CREATE OR REPLACE FUNCTION quote_has_current_send(q quotes) RETURNS boolean LANGUAGE sql VOLATILE AS $$
  SELECT EXISTS (
    SELECT 1 FROM quote_offer_revisions o JOIN quote_customer_decisions d ON d.offer_revision_id=o.id
    LEFT JOIN quote_final_offer_states s ON s.offer_revision_id=o.id
    WHERE o.quote_id=q.id AND d.quote_id=q.id AND o.version=q.price_proposal_version
      AND o.amount=q.price_proposal_amount AND o.currency=q.price_proposal_currency
      AND d.decision IN ('offer_sent','offer_resent')
      AND (o.snapshot IS NULL OR (s.accepted_at IS NOT NULL AND s.superseded_at IS NULL
        AND s.provider_evidence->>'offerRevisionId'=o.id
        AND s.provider_evidence->>'recipient'=o.snapshot->'quote'->>'contactEmail'))
  )
$$;

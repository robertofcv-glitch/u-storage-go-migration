ALTER TABLE quote_final_offer_states ADD COLUMN IF NOT EXISTS payment_binding jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS final_offer_bound_link_unique
  ON quote_final_offer_states ((payment_binding->>'linkId')) WHERE payment_binding IS NOT NULL;
CREATE OR REPLACE FUNCTION guard_final_offer_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.payment_binding IS NOT NULL AND OLD.payment_binding IS DISTINCT FROM NEW.payment_binding THEN
    RAISE EXCEPTION 'Payment binding and outgoing artifacts are immutable';
  END IF;
  IF OLD.payment_binding IS NULL AND NEW.payment_binding IS NOT NULL THEN
    IF OLD.delivery_state <> 'prepared' OR OLD.accepted_at IS NOT NULL OR OLD.superseded_at IS NOT NULL
      OR OLD.deactivation_evidence IS NOT NULL OR OLD.delivery_language IS NOT NULL THEN
      RAISE EXCEPTION 'Payment binding requires an unsent current preparation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS final_offer_binding_guard ON quote_final_offer_states;
CREATE TRIGGER final_offer_binding_guard BEFORE UPDATE ON quote_final_offer_states
FOR EACH ROW EXECUTE FUNCTION guard_final_offer_binding();

-- Additive only. No historical services, reservations or payments are rewritten.
CREATE TABLE IF NOT EXISTS service_confirmations (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id varchar NOT NULL UNIQUE REFERENCES operational_services(id) ON DELETE RESTRICT,
  quote_id varchar NOT NULL UNIQUE REFERENCES quotes(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'suppressed',
  payload jsonb NOT NULL,
  reservation jsonb NOT NULL,
  provider_id text,
  safe_error text,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION protect_paid_service_terms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.snapshot ? 'commercialTerms' AND
     (NEW.snapshot->'commercialTerms') IS DISTINCT FROM (OLD.snapshot->'commercialTerms') THEN
    RAISE EXCEPTION 'Agreed commercial service terms are immutable';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS paid_service_terms_immutable ON operational_services;
CREATE TRIGGER paid_service_terms_immutable BEFORE UPDATE ON operational_services
  FOR EACH ROW EXECUTE FUNCTION protect_paid_service_terms();

CREATE OR REPLACE FUNCTION protect_service_confirmation_intent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Service confirmation history must be retained'; END IF;
  IF NEW.service_id IS DISTINCT FROM OLD.service_id OR NEW.quote_id IS DISTINCT FROM OLD.quote_id OR
     NEW.payload IS DISTINCT FROM OLD.payload OR NEW.reservation IS DISTINCT FROM OLD.reservation OR
     NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Service confirmation intent is immutable';
  END IF;
  IF OLD.status IN ('suppressed','review','provider_accepted') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Service confirmation requires reviewed provider evidence, not replay';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS service_confirmation_immutable ON service_confirmations;
CREATE TRIGGER service_confirmation_immutable BEFORE UPDATE OR DELETE ON service_confirmations
  FOR EACH ROW EXECUTE FUNCTION protect_service_confirmation_intent();

-- Additive installation only. No historical assignment, deletion or sequence reset.
ALTER TABLE operational_services ADD COLUMN IF NOT EXISTS service_number text;
CREATE UNIQUE INDEX IF NOT EXISTS operational_services_service_number_unique
  ON operational_services(service_number);
CREATE SEQUENCE IF NOT EXISTS operational_service_number_seq AS bigint START WITH 1 NO CYCLE;
-- Installation is serialized with inserts; preserve a previously advanced sequence
-- and import-compatible existing numbers. This is alignment, never allocation.
LOCK TABLE operational_services IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE existing bigint; position bigint; called boolean;
BEGIN
  SELECT max(substring(service_number from 5)::bigint) INTO existing
    FROM operational_services WHERE service_number ~ '^USG-[0-9]{6,}$';
  SELECT last_value, is_called INTO position, called FROM operational_service_number_seq;
  IF existing IS NOT NULL AND (existing > position OR (existing = position AND NOT called)) THEN
    PERFORM setval('operational_service_number_seq', existing, true);
  END IF;
END $$;
CREATE OR REPLACE FUNCTION allocate_operational_service_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE allocated text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.service_number IS DISTINCT FROM OLD.service_number THEN
      RAISE EXCEPTION 'Service number is immutable; historical assignment requires separate approval';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.quote_id IS DISTINCT FROM OLD.quote_id THEN
      RAISE EXCEPTION 'Move identity and originating quote are immutable';
    END IF;
    IF OLD.snapshot ? 'commercialTerms' AND
      NEW.snapshot->'commercialTerms' IS DISTINCT FROM OLD.snapshot->'commercialTerms' THEN
      RAISE EXCEPTION 'Original accepted commercial terms are immutable';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.service_number IS NOT NULL THEN
    RAISE EXCEPTION 'Service number must be allocated by the database';
  END IF;
  allocated := nextval('public.operational_service_number_seq')::text;
  NEW.service_number := 'USG-' || lpad(allocated, greatest(6, length(allocated)), '0');
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION allocate_operational_service_number() FROM PUBLIC;
-- SECURITY DEFINER permits the application INSERT role to use the sequence
-- without UPDATE/setval privileges. Install as the trusted schema owner.
DROP TRIGGER IF EXISTS operational_service_number_guard ON operational_services;
CREATE TRIGGER operational_service_number_guard BEFORE INSERT OR UPDATE
  ON operational_services FOR EACH ROW EXECUTE FUNCTION allocate_operational_service_number();

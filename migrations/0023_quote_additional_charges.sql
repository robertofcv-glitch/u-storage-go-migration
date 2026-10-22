-- Additive only; standard release migration. No provider activation/backfill.
CREATE TABLE IF NOT EXISTS quote_additional_charges (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), quote_id varchar NOT NULL, customer_id varchar,
 offer_revision_id varchar NOT NULL, amount numeric(12,2) NOT NULL CHECK(amount>0),
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), concept text NOT NULL,
 payment_instructions text NOT NULL, expires_at timestamptz NOT NULL, token text NOT NULL UNIQUE,
 hosted_url text, link_created_at timestamptz, sent_at timestamptz,
 actor_id varchar NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quote_additional_charge_quote ON quote_additional_charges(quote_id);
CREATE TABLE IF NOT EXISTS quote_additional_charge_receipts (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), quote_id varchar NOT NULL, charge_id varchar NOT NULL,
 amount numeric(12,2) NOT NULL CHECK(amount>0), currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
 reference text NOT NULL, evidence_reference text NOT NULL, effective_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'awaiting_validation', actor_id varchar NOT NULL, verified_by varchar,
 verified_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS quote_additional_receipt_reference ON quote_additional_charge_receipts(reference);
CREATE INDEX IF NOT EXISTS quote_additional_receipt_quote ON quote_additional_charge_receipts(quote_id);

CREATE OR REPLACE FUNCTION guard_additional_charge() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent record; actor text; paid numeric;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Additional financial evidence cannot be deleted'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('quote:' || NEW.quote_id,0));
 actor:=nullif(current_setting('app.quote_actor',true),'');
 IF TG_TABLE_NAME='quote_additional_charges' THEN
   SELECT * INTO parent FROM quote_offer_revisions WHERE id=NEW.offer_revision_id;
   IF parent.id IS NULL OR parent.quote_id<>NEW.quote_id OR parent.currency<>NEW.currency
      THEN RAISE EXCEPTION 'Charge must match its original quote offer and currency'; END IF;
   IF TG_OP='UPDATE' AND
     (to_jsonb(NEW)-ARRAY['hosted_url','link_created_at','sent_at']) IS DISTINCT FROM
     (to_jsonb(OLD)-ARRAY['hosted_url','link_created_at','sent_at'])
      THEN RAISE EXCEPTION 'Additional charge terms are immutable'; END IF;
   IF TG_OP='UPDATE' AND ((OLD.link_created_at IS NOT NULL AND
      (NEW.link_created_at IS DISTINCT FROM OLD.link_created_at OR NEW.hosted_url IS DISTINCT FROM OLD.hosted_url))
      OR (OLD.sent_at IS NOT NULL AND NEW.sent_at IS DISTINCT FROM OLD.sent_at))
      THEN RAISE EXCEPTION 'Recorded link and sending evidence are immutable'; END IF;
 ELSE
   SELECT * INTO parent FROM quote_additional_charges WHERE id=NEW.charge_id;
   IF parent.id IS NULL OR parent.quote_id<>NEW.quote_id OR parent.currency<>NEW.currency
      THEN RAISE EXCEPTION 'Receipt must match charge ownership and currency'; END IF;
   IF TG_OP='UPDATE' AND (to_jsonb(NEW)-ARRAY['status','verified_by','verified_at']) IS DISTINCT FROM
      (to_jsonb(OLD)-ARRAY['status','verified_by','verified_at'])
      THEN RAISE EXCEPTION 'Additional receipt evidence is immutable'; END IF;
   IF TG_OP='UPDATE' AND OLD.status='verified' AND NEW IS DISTINCT FROM OLD
      THEN RAISE EXCEPTION 'Verified additional receipt is immutable'; END IF;
   IF NEW.status='verified' AND (NEW.verified_by IS NULL OR NEW.verified_at IS NULL)
      THEN RAISE EXCEPTION 'Verification authority and date required'; END IF;
   IF NEW.status='verified' AND (TG_OP='INSERT' OR OLD.status<>'verified') THEN
     IF NEW.verified_by IS DISTINCT FROM actor OR NOT EXISTS(
       SELECT 1 FROM users u WHERE u.id=actor AND u.is_active=true AND (
         EXISTS(SELECT 1 FROM admin_permissions p JOIN user_roles ur ON ur.user_id=p.user_id
           WHERE p.user_id=u.id AND p.is_super_admin=true AND ur.role='admin' AND ur.is_active=true)
         OR EXISTS(SELECT 1 FROM user_roles ur JOIN platform_roles pr ON pr.slug=ur.role
           JOIN platform_role_modules m ON m.role_id=pr.id WHERE ur.user_id=u.id AND ur.is_active=true
           AND pr.is_active=true AND m.module_key='capability:quotes:finance')))
       THEN RAISE EXCEPTION 'Active finance verification authority required'; END IF;
     SELECT coalesce(sum(amount),0) INTO paid FROM quote_additional_charge_receipts
       WHERE charge_id=NEW.charge_id AND id<>NEW.id AND status='verified';
     IF paid+NEW.amount>parent.amount THEN RAISE EXCEPTION 'Additional payment exceeds remaining balance'; END IF;
   END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_additional_charge ON quote_additional_charges;
CREATE TRIGGER guard_additional_charge BEFORE INSERT OR UPDATE OR DELETE ON quote_additional_charges
 FOR EACH ROW EXECUTE FUNCTION guard_additional_charge();

-- Additional funds are uncertainty, never payment toward the original offer.
CREATE OR REPLACE FUNCTION quote_has_funds(qid varchar) RETURNS boolean LANGUAGE sql VOLATILE AS $$
 SELECT EXISTS(SELECT 1 FROM quote_payment_receipts WHERE quote_id=qid)
 OR EXISTS(SELECT 1 FROM quote_additional_charge_receipts WHERE quote_id=qid)
 OR EXISTS(SELECT 1 FROM operational_services s JOIN service_collections c ON c.service_id=s.id
  WHERE s.quote_id=qid AND (c.verified_at IS NOT NULL OR c.status IN ('verified','awaiting_validation','refunded','waived','deferred')))
$$;
DROP TRIGGER IF EXISTS guard_additional_charge_receipt ON quote_additional_charge_receipts;
CREATE TRIGGER guard_additional_charge_receipt BEFORE INSERT OR UPDATE OR DELETE ON quote_additional_charge_receipts
 FOR EACH ROW EXECUTE FUNCTION guard_additional_charge();

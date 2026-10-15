-- Additive only. No classification/backfill and no startup/production cutover.
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS commercial_stage text;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS commercial_version integer NOT NULL DEFAULT 0;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS owner_at_send_id varchar REFERENCES users(id);
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS owner_at_confirmation_id varchar REFERENCES users(id);
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS commercial_sent_at timestamp;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS commercial_confirmed_at timestamp;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS commercial_closed_reason text;
ALTER TABLE service_collections ADD COLUMN IF NOT EXISTS offer_revision_id varchar REFERENCES quote_offer_revisions(id);
ALTER TABLE quote_customer_decisions ADD COLUMN IF NOT EXISTS delivery_key text;
CREATE UNIQUE INDEX IF NOT EXISTS quote_delivery_action_unique ON quote_customer_decisions(quote_id, delivery_key) WHERE delivery_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS quote_audit_events (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(), quote_id varchar NOT NULL,
  event_type text NOT NULL, actor_id varchar, actor_type text NOT NULL,
  owner_id varchar, entity_id varchar, revision integer, reason_code text,
  changes jsonb NOT NULL DEFAULT '{}', created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quote_audit_quote_time ON quote_audit_events(quote_id, created_at);
CREATE TABLE IF NOT EXISTS quote_business_actions (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(), quote_id varchar NOT NULL,
  key text NOT NULL, fingerprint text NOT NULL, result jsonb NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS quote_action_idempotency ON quote_business_actions(quote_id, key);
CREATE TABLE IF NOT EXISTS quote_cancellation_authorizations (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(), quote_id varchar NOT NULL,
  expected_version integer NOT NULL, policy_version text NOT NULL,
  approved_by varchar NOT NULL, approved_at timestamp NOT NULL,
  refund_obligation jsonb NOT NULL, reason_code text NOT NULL
);
CREATE INDEX IF NOT EXISTS quote_cancellation_authorizations_quote ON quote_cancellation_authorizations(quote_id);

CREATE OR REPLACE FUNCTION quote_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Quote audit and action history is append-only'; END $$;
DROP TRIGGER IF EXISTS immutable_quote_audit ON quote_audit_events;
CREATE TRIGGER immutable_quote_audit BEFORE UPDATE OR DELETE ON quote_audit_events
  FOR EACH ROW EXECUTE FUNCTION quote_history_immutable();
DROP TRIGGER IF EXISTS immutable_quote_actions ON quote_business_actions;
CREATE TRIGGER immutable_quote_actions BEFORE UPDATE OR DELETE ON quote_business_actions
  FOR EACH ROW EXECUTE FUNCTION quote_history_immutable();
DROP TRIGGER IF EXISTS immutable_quote_cancellation_authorizations ON quote_cancellation_authorizations;
CREATE TRIGGER immutable_quote_cancellation_authorizations BEFORE UPDATE OR DELETE ON quote_cancellation_authorizations
  FOR EACH ROW EXECUTE FUNCTION quote_history_immutable();
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['quote_offer_revisions','quote_customer_decisions','quote_status_history','quote_activity_log','service_collection_events'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS immutable_quote_evidence ON %I',t);
    EXECUTE format('CREATE TRIGGER immutable_quote_evidence BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION quote_history_immutable()',t);
  END LOOP;
END $$;

-- VOLATILE deliberately refreshes evidence after a concurrent row-lock wait.
CREATE OR REPLACE FUNCTION quote_has_full_payment(q quotes) RETURNS boolean LANGUAGE sql VOLATILE AS $$
  SELECT EXISTS (
    SELECT 1 FROM operational_services s JOIN service_collections c ON c.service_id = s.id
      JOIN quote_offer_revisions o ON o.id = c.offer_revision_id AND o.quote_id = q.id AND o.version = q.price_proposal_version
    WHERE s.quote_id = q.id AND c.status = 'verified' AND c.verified_at IS NOT NULL
      AND coalesce(q.price_proposal_amount, q.final_price) > 0
      AND c.amount >= coalesce(q.price_proposal_amount, q.final_price)
      AND c.currency = coalesce(q.price_proposal_currency, q.estimated_currency)
  )
$$;
CREATE OR REPLACE FUNCTION quote_has_current_send(q quotes) RETURNS boolean LANGUAGE sql VOLATILE AS $$
  SELECT EXISTS (
    SELECT 1 FROM quote_offer_revisions o JOIN quote_customer_decisions d ON d.offer_revision_id = o.id
    WHERE o.quote_id = q.id AND d.quote_id = q.id AND o.version = q.price_proposal_version
      AND o.amount = q.price_proposal_amount AND o.currency = q.price_proposal_currency
      AND d.decision IN ('offer_sent', 'offer_resent')
  )
$$;
CREATE OR REPLACE FUNCTION quote_has_funds(qid varchar) RETURNS boolean LANGUAGE sql VOLATILE AS $$
  SELECT EXISTS (
    SELECT 1 FROM operational_services s JOIN service_collections c ON c.service_id = s.id
    WHERE s.quote_id = qid AND (c.verified_at IS NOT NULL OR
      c.status IN ('verified', 'awaiting_validation', 'refunded', 'waived', 'deferred'))
  )
$$;

CREATE OR REPLACE FUNCTION guard_quote_commercial_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target text; old_stage text; actor text;
BEGIN
  actor := nullif(current_setting('app.quote_actor', true), '');
  IF (TG_OP = 'INSERT' OR OLD.follow_up_owner_id IS DISTINCT FROM NEW.follow_up_owner_id) AND NEW.follow_up_owner_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM users u JOIN admin_permissions p ON p.user_id = u.id
      WHERE u.id = NEW.follow_up_owner_id AND u.is_active = true AND
      ((p.is_super_admin = true AND EXISTS(SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id AND ur.role='admin' AND ur.is_active=true))
       OR (p.can_manage_quotes = true AND EXISTS (
        SELECT 1 FROM user_roles ur JOIN platform_roles r ON r.slug=ur.role AND r.is_active=true
          JOIN platform_role_modules m ON m.role_id=r.id
        WHERE ur.user_id=u.id AND ur.is_active=true AND m.module_key IN ('module:quotes','*')
      )))
    ) THEN RAISE EXCEPTION 'Owner must be an active eligible quote administrator'; END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- Historical rows are never backfilled; only newly created rows get state.
    NEW.commercial_stage := CASE WHEN NEW.is_partial THEN 'draft' ELSE 'submitted_new' END;
    RETURN NEW;
  END IF;
  old_stage := OLD.commercial_stage;
  IF OLD.created_by_admin_id IS DISTINCT FROM NEW.created_by_admin_id OR
     OLD.acting_employee_id IS DISTINCT FROM NEW.acting_employee_id OR OLD.quote_origin IS DISTINCT FROM NEW.quote_origin THEN
    RAISE EXCEPTION 'Quote creator provenance is immutable';
  END IF;
  IF OLD.commercial_sent_at IS NOT NULL AND (OLD.owner_at_send_id IS DISTINCT FROM NEW.owner_at_send_id OR OLD.commercial_sent_at IS DISTINCT FROM NEW.commercial_sent_at) THEN
    RAISE EXCEPTION 'Owner at first send is immutable';
  END IF;
  IF OLD.commercial_confirmed_at IS NOT NULL AND (OLD.owner_at_confirmation_id IS DISTINCT FROM NEW.owner_at_confirmation_id OR OLD.commercial_confirmed_at IS DISTINCT FROM NEW.commercial_confirmed_at) THEN
    RAISE EXCEPTION 'Owner at confirmation is immutable';
  END IF;
  IF (OLD.commercial_confirmed_at IS NOT NULL OR OLD.commercial_stage = 'confirmed') AND
    (OLD.price_proposal_version IS DISTINCT FROM NEW.price_proposal_version OR
     OLD.price_proposal_amount IS DISTINCT FROM NEW.price_proposal_amount OR
     OLD.price_proposal_currency IS DISTINCT FROM NEW.price_proposal_currency OR
     OLD.final_price IS DISTINCT FROM NEW.final_price OR
     OLD.estimated_currency IS DISTINCT FROM NEW.estimated_currency) THEN
    RAISE EXCEPTION 'Confirmed financial evidence is immutable; use an approved finance correction workflow';
  END IF;
  IF OLD.is_partial AND NOT NEW.is_partial THEN
    NEW.commercial_stage := 'submitted_new';
  ELSIF NOT OLD.is_partial AND NEW.is_partial THEN
    RAISE EXCEPTION 'Submitted quotes cannot become drafts';
  END IF;
  target := NEW.commercial_stage;
  -- Legacy writers cannot bypass the same evidence gates.
  IF OLD.workflow_status IS DISTINCT FROM NEW.workflow_status THEN
    IF NEW.workflow_status IN ('closed_won', 'confirmed') THEN target := 'confirmed';
    ELSIF NEW.workflow_status IN ('sent', 'awaiting_decision', 'accepted_pending_booking_payment') THEN target := 'sent';
    ELSIF NEW.workflow_status IN ('lost', 'closed_lost') THEN target := 'lost';
    ELSIF NEW.workflow_status = 'cancelled' THEN target := 'cancelled';
    ELSIF NEW.workflow_status IN ('under_review', 'triage', 'reviewing') THEN target := 'under_review';
    END IF;
  END IF;
  IF target IS DISTINCT FROM old_stage THEN
    IF NEW.is_partial AND target <> 'draft' THEN RAISE EXCEPTION 'Submit the draft first'; END IF;
    IF target IS NULL OR target NOT IN ('draft','submitted_new','under_review','sent','confirmed','cancelled','lost') THEN
      RAISE EXCEPTION 'Unsupported commercial stage';
    END IF;
    IF target IN ('draft','submitted_new') AND NOT (OLD.is_partial AND NOT NEW.is_partial AND target = 'submitted_new') THEN
      RAISE EXCEPTION 'Submission state cannot be rewritten';
    END IF;
    IF target = 'sent' AND NOT quote_has_current_send(NEW) THEN
      RAISE EXCEPTION 'Current-version successful customer delivery evidence is required';
    END IF;
    IF target = 'confirmed' AND NOT quote_has_full_payment(NEW) THEN
      RAISE EXCEPTION 'Verified payment must cover 100 percent of the final total in the quoted currency';
    END IF;
    IF target = 'lost' AND quote_has_funds(NEW.id) THEN RAISE EXCEPTION 'Funds require finance review; quote cannot be Lost'; END IF;
    IF target IN ('lost','cancelled') AND coalesce(NEW.commercial_closed_reason, nullif(current_setting('app.quote_reason', true), '')) IS NULL THEN
      RAISE EXCEPTION 'A closure reason is required';
    END IF;
    IF (old_stage = 'confirmed' OR quote_has_funds(NEW.id)) AND target = 'cancelled' THEN
      IF NOT EXISTS (SELECT 1 FROM quote_cancellation_authorizations a
        WHERE a.id = nullif(current_setting('app.quote_cancellation_authorization', true), '')
          AND a.quote_id = OLD.id AND a.expected_version = OLD.commercial_version AND a.approved_by = actor
          AND a.approved_at <= now() AND a.policy_version <> '' AND a.reason_code <> ''
          AND a.refund_obligation->>'status' IN ('pending_super_admin_review','approved_pending_execution','no_refund_due')) THEN
        RAISE EXCEPTION 'Paid cancellation requires an approved policy-aware cancellation action';
      END IF;
    ELSIF old_stage = 'confirmed' AND target <> 'confirmed' THEN
      RAISE EXCEPTION 'Paid obligations cannot be erased by stage edits';
    END IF;
    IF old_stage IN ('lost','cancelled','sent') AND target = 'under_review' THEN
      IF quote_has_funds(NEW.id) OR NEW.price_proposal_version <= OLD.price_proposal_version OR
         NEW.price_proposal_amount IS NOT NULL OR actor IS NULL OR nullif(current_setting('app.quote_reason', true), '') IS NULL THEN
        RAISE EXCEPTION 'Controlled reopening must invalidate unpaid offers and preserve obligations';
      END IF;
    ELSIF old_stage IN ('lost','cancelled') THEN
      RAISE EXCEPTION 'Use controlled reopening';
    END IF;
    NEW.commercial_stage := target;
  IF target = 'confirmed' AND NOT quote_has_full_payment(NEW) THEN
    RAISE EXCEPTION 'Confirmed requires verified payment covering 100 percent in the quoted currency';
  END IF;
    IF target = 'sent' AND OLD.commercial_sent_at IS NULL THEN
      NEW.owner_at_send_id := NEW.follow_up_owner_id; NEW.commercial_sent_at := now();
    END IF;
    IF target = 'confirmed' AND OLD.commercial_confirmed_at IS NULL THEN
      NEW.owner_at_confirmation_id := NEW.follow_up_owner_id; NEW.commercial_confirmed_at := now();
    END IF;
  END IF;
  IF old_stage IN ('sent','confirmed') AND NEW.commercial_stage = old_stage AND (
    OLD.price_proposal_amount IS DISTINCT FROM NEW.price_proposal_amount OR
    OLD.price_proposal_currency IS DISTINCT FROM NEW.price_proposal_currency OR
    OLD.from_address IS DISTINCT FROM NEW.from_address OR OLD.to_address IS DISTINCT FROM NEW.to_address OR
    OLD.move_date IS DISTINCT FROM NEW.move_date OR OLD.home_size IS DISTINCT FROM NEW.home_size
  ) THEN RAISE EXCEPTION 'Reopen unpaid offers before changing commercial terms; paid terms require a change order'; END IF;
  NEW.commercial_version := OLD.commercial_version + 1;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION guard_quote_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.commercial_stage IN ('confirmed','cancelled') OR quote_has_funds(OLD.id) THEN
    RAISE EXCEPTION 'Paid or cancelled quote history and obligations cannot be deleted';
  END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS guard_quote_delete ON quotes;
CREATE TRIGGER guard_quote_delete BEFORE DELETE ON quotes FOR EACH ROW EXECUTE FUNCTION guard_quote_delete();
DROP TRIGGER IF EXISTS guard_quote_commercial ON quotes;
CREATE TRIGGER guard_quote_commercial BEFORE INSERT OR UPDATE ON quotes
  FOR EACH ROW EXECUTE FUNCTION guard_quote_commercial_write();

CREATE OR REPLACE FUNCTION guard_confirmed_collection_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE q quotes;
BEGIN
  -- Serialize evidence edits with confirmation, including direct/legacy writes.
  SELECT parent.* INTO q FROM quotes parent JOIN operational_services s ON s.quote_id=parent.id
    WHERE s.id=OLD.service_id FOR UPDATE OF parent;
  IF q.commercial_confirmed_at IS NOT NULL OR q.commercial_stage='confirmed' THEN
    IF TG_OP='DELETE' THEN
      RAISE EXCEPTION 'Confirmed payment evidence is immutable; use an approved finance correction workflow';
    END IF;
    IF (to_jsonb(OLD) - ARRAY['notes','actor_id','updated_at']) IS DISTINCT FROM
       (to_jsonb(NEW) - ARRAY['notes','actor_id','updated_at']) THEN
      RAISE EXCEPTION 'Confirmed payment evidence is immutable; use an approved finance correction workflow';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_confirmed_collection_evidence ON service_collections;
CREATE TRIGGER guard_confirmed_collection_evidence BEFORE UPDATE OR DELETE ON service_collections
  FOR EACH ROW EXECUTE FUNCTION guard_confirmed_collection_evidence();

CREATE OR REPLACE FUNCTION guard_confirmed_service_link() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE q quotes;
BEGIN
  IF TG_OP='UPDATE' AND NEW.quote_id IS NOT DISTINCT FROM OLD.quote_id THEN RETURN NEW; END IF;
  SELECT * INTO q FROM quotes WHERE id=OLD.quote_id FOR UPDATE;
  IF q.commercial_confirmed_at IS NOT NULL OR q.commercial_stage='confirmed' THEN
    RAISE EXCEPTION 'Confirmed payment service linkage is immutable; use an approved finance correction workflow';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  SELECT * INTO q FROM quotes WHERE id=NEW.quote_id FOR UPDATE;
  IF q.commercial_confirmed_at IS NOT NULL OR q.commercial_stage='confirmed' THEN
    RAISE EXCEPTION 'Confirmed payment service linkage is immutable; use an approved finance correction workflow';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_confirmed_service_link ON operational_services;
CREATE TRIGGER guard_confirmed_service_link BEFORE UPDATE OF quote_id OR DELETE ON operational_services
  FOR EACH ROW EXECUTE FUNCTION guard_confirmed_service_link();

CREATE OR REPLACE FUNCTION audit_quote_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE qid varchar; q quotes; before_row jsonb; after_row jsonb; delta jsonb := '{}'; k text;
  actor text; kind text;
BEGIN
  IF TG_TABLE_NAME = 'quotes' THEN
    qid := coalesce(NEW.id, OLD.id);
  ELSIF TG_TABLE_NAME = 'service_collections' THEN
    SELECT quote_id INTO qid FROM operational_services WHERE id = coalesce(NEW.service_id, OLD.service_id);
  ELSE qid := coalesce(NEW.quote_id, OLD.quote_id);
  END IF;
  IF qid IS NULL THEN RETURN coalesce(NEW, OLD); END IF;
  SELECT * INTO q FROM quotes WHERE id = qid;
  before_row := CASE WHEN TG_OP = 'INSERT' THEN '{}' ELSE to_jsonb(OLD) END;
  after_row := CASE WHEN TG_OP = 'DELETE' THEN '{}' ELSE to_jsonb(NEW) END;
  -- Whitelist values safe for internal audit. Other changed fields record only
  -- that a change happened; never persist contacts, notes, secrets or links.
  FOR k IN SELECT key FROM jsonb_each(before_row || after_row) LOOP
    IF before_row->k IS DISTINCT FROM after_row->k AND k NOT IN ('updated_at','created_at','commercial_version') THEN
      IF k IN ('commercial_stage','workflow_status','is_partial','follow_up_owner_id',
        'owner_at_send_id','owner_at_confirmation_id','price_proposal_version','quote_review_version',
        'amount','currency','status','decision','version','action_type') THEN
        delta := delta || jsonb_build_object(k, jsonb_build_object('before', before_row->k, 'after', after_row->k));
      ELSE delta := delta || jsonb_build_object(k, jsonb_build_object('changed', true)); END IF;
    END IF;
  END LOOP;
  IF delta = '{}' THEN RETURN coalesce(NEW, OLD); END IF;
  actor := coalesce(nullif(current_setting('app.quote_actor', true), ''),
    after_row->>'actor_id', after_row->>'sent_by',
    CASE WHEN TG_OP = 'INSERT' THEN after_row->>'created_by_admin_id' END);
  kind := TG_TABLE_NAME || '.' || lower(TG_OP);
  INSERT INTO quote_audit_events(quote_id,event_type,actor_id,actor_type,owner_id,entity_id,revision,reason_code,changes)
    VALUES(qid,kind,actor,CASE WHEN actor IS NULL THEN 'system' ELSE 'user' END,q.follow_up_owner_id,
      coalesce(after_row->>'id',before_row->>'id'),q.commercial_version,
      CASE WHEN nullif(current_setting('app.quote_reason', true), '') IS NOT NULL THEN 'operator_reason_recorded' ELSE lower(TG_OP) END,delta);
  RETURN coalesce(NEW, OLD);
END $$;
CREATE OR REPLACE FUNCTION guard_quote_scope_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE q quotes;
BEGIN
  SELECT * INTO q FROM quotes WHERE id = coalesce(NEW.quote_id, OLD.quote_id) FOR UPDATE;
  IF q.commercial_stage IN ('sent','confirmed') THEN
    RAISE EXCEPTION 'Commercial scope is locked; reopen unpaid offers or use a paid change order';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['inventory_items','quote_services','quote_add_ons'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS quote_scope_guard ON %I',t);
    EXECUTE format('CREATE TRIGGER quote_scope_guard BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION guard_quote_scope_write()',t);
  END LOOP;
END $$;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['quotes','inventory_items','quote_services','quote_add_ons',
    'quote_activity_log','quote_status_history','quote_offer_revisions','quote_customer_decisions','service_collections'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS quote_durable_audit ON %I',t);
    EXECUTE format('CREATE TRIGGER quote_durable_audit AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION audit_quote_mutation()',t);
  END LOOP;
END $$;

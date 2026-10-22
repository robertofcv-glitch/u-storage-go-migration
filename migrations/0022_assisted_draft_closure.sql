-- Narrow, additive, manually approved rollout. No commercial migrations/backfill.
CREATE TABLE IF NOT EXISTS assisted_draft_closures (
  quote_id varchar PRIMARY KEY REFERENCES quotes(id),
  discarded_at timestamptz NOT NULL DEFAULT now(),
  discarded_by varchar NOT NULL REFERENCES users(id)
);

CREATE OR REPLACE FUNCTION guard_assisted_closure() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE q quotes; t text; found_commitment boolean;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Assisted draft closure history is immutable' USING ERRCODE='23514';
  END IF;
  SELECT * INTO q FROM quotes WHERE id=NEW.quote_id FOR UPDATE;
  IF q.id IS NULL OR q.quote_origin <> 'assisted' OR q.is_partial IS DISTINCT FROM true
    OR q.commercial_stage IS NOT NULL AND q.commercial_stage <> 'draft'
    OR q.status IS DISTINCT FROM 'pending' OR q.workflow_status IS DISTINCT FROM 'intake'
    OR q.bidding_status IS DISTINCT FROM 'pending' OR q.assigned_mover_profile_id IS NOT NULL
    OR q.selected_bid_id IS NOT NULL OR q.partner_finalized_at IS NOT NULL
    OR q.partner_selected_at IS NOT NULL OR q.bidding_opens_at IS NOT NULL OR q.bidding_closes_at IS NOT NULL
    OR q.client_confirmed_at IS NOT NULL OR q.price_proposed_at IS NOT NULL
    OR q.price_proposal_amount IS NOT NULL OR q.final_price IS NOT NULL
    OR q.price_proposal_version > 0 OR q.owner_at_send_id IS NOT NULL OR q.owner_at_confirmation_id IS NOT NULL
    OR q.commercial_sent_at IS NOT NULL OR q.commercial_confirmed_at IS NOT NULL
    OR q.storage_reservation_status IN ('handed_off','confirmed')
    OR q.storage_reservation_ref_hash IS NOT NULL OR q.storage_exchange_id IS NOT NULL
    OR q.storage_redemption_ref IS NOT NULL THEN
    RAISE EXCEPTION 'Draft is not eligible for discard' USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT 1 FROM quote_activity_log WHERE quote_id=q.id
    AND action_type IN ('quote_submitted','assisted_draft_finalized')) THEN
    RAISE EXCEPTION 'Draft has submission history' USING ERRCODE='23514';
  END IF;
  -- Existing evidence/commitments make this action ineligible, including legacy
  -- payment records. Optional tables are checked only if actually installed.
  FOREACH t IN ARRAY ARRAY['operational_services','quote_bids','quote_invitations',
    'quote_offer_revisions','quote_final_offer_states','quote_customer_decisions','guest_quote_submissions',
    'payments','quote_payment_receipts','quote_finance_events','quote_offer_payment_windows',
    'quote_cancellations','quote_refunds','toku_links'] LOOP
    IF to_regclass(t) IS NOT NULL AND EXISTS (
      SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=t AND column_name='quote_id'
    ) THEN
      EXECUTE format('SELECT EXISTS(SELECT 1 FROM %I WHERE quote_id=$1)', t) INTO found_commitment USING q.id;
      IF found_commitment THEN RAISE EXCEPTION 'Draft has commitments' USING ERRCODE='23514'; END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS assisted_closure_guard ON assisted_draft_closures;
CREATE TRIGGER assisted_closure_guard BEFORE INSERT OR UPDATE OR DELETE ON assisted_draft_closures
  FOR EACH ROW EXECUTE FUNCTION guard_assisted_closure();

CREATE OR REPLACE FUNCTION audit_assisted_closure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO quote_activity_log(quote_id,action_type,actor_type,actor_id,description,metadata)
  VALUES(NEW.quote_id,'assisted_draft_discarded','admin',NEW.discarded_by,
    'Assisted draft discarded; history retained','{"retained":true}'::jsonb);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS assisted_closure_audit ON assisted_draft_closures;
CREATE TRIGGER assisted_closure_audit AFTER INSERT ON assisted_draft_closures
  FOR EACH ROW EXECUTE FUNCTION audit_assisted_closure();

CREATE OR REPLACE FUNCTION guard_closed_assisted_quote() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM assisted_draft_closures WHERE quote_id=OLD.id) THEN
    RAISE EXCEPTION 'ASSISTED_DRAFT_DISCARDED: history retained; return to Quotes' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS assisted_closed_quote_guard ON quotes;
CREATE TRIGGER assisted_closed_quote_guard BEFORE UPDATE ON quotes
  FOR EACH ROW EXECUTE FUNCTION guard_closed_assisted_quote();

CREATE OR REPLACE FUNCTION guard_closed_assisted_child() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids varchar[]; qid varchar;
BEGIN
  ids := CASE WHEN TG_OP='INSERT' THEN ARRAY[NEW.quote_id]
    WHEN TG_OP='DELETE' THEN ARRAY[OLD.quote_id] ELSE ARRAY[OLD.quote_id,NEW.quote_id] END;
  -- Stable lock order also protects a child being moved between quotes.
  FOR qid IN SELECT DISTINCT unnest(ids) ORDER BY 1 LOOP
    PERFORM 1 FROM quotes WHERE id=qid FOR UPDATE;
    IF EXISTS(SELECT 1 FROM assisted_draft_closures WHERE quote_id=qid) THEN
      RAISE EXCEPTION 'ASSISTED_DRAFT_DISCARDED: history retained; return to Quotes' USING ERRCODE='23514';
    END IF;
  END LOOP;
  RETURN coalesce(NEW,OLD);
END $$;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['inventory_items','quote_services','quote_add_ons',
    'quote_intake_attachments','quote_documents','quote_calculations','crm_outbox','pre_quote_notifications','quote_followup_attempts',
    'operational_services','quote_bids','quote_invitations','quote_offer_revisions','quote_final_offer_states',
    'quote_customer_decisions','guest_quote_submissions','payments',
    'quote_payment_receipts','quote_finance_events','quote_offer_payment_windows',
    'quote_cancellations','quote_refunds','toku_links'] LOOP
    IF to_regclass(t) IS NOT NULL AND EXISTS (
      SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=t AND column_name='quote_id'
    ) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS assisted_closed_child_guard ON %I',t);
      EXECUTE format('CREATE TRIGGER assisted_closed_child_guard BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION guard_closed_assisted_child()',t);
    END IF;
  END LOOP;
END $$;
-- The closure event and previous history remain retained even on installations
-- that have not approved the separate commercial audit migration.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['quote_activity_log','quote_status_history'] LOOP
    IF to_regclass(t) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS assisted_closed_history_guard ON %I',t);
      EXECUTE format('CREATE TRIGGER assisted_closed_history_guard BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION guard_closed_assisted_child()',t);
    END IF;
  END LOOP;
END $$;

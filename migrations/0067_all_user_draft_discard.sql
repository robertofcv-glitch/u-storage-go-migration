-- Separately approved, narrow extension of 0022 + 0026. No data changes.
-- One closure implementation and audit contract for all draft origins.
-- Application authority is superadmin-only for non-assisted drafts.
CREATE OR REPLACE FUNCTION guard_all_draft_closure() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE q quotes; t text; found_commitment boolean;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Draft closure history is immutable' USING ERRCODE='23514';
  END IF;
  SELECT * INTO q FROM quotes WHERE id=NEW.quote_id FOR UPDATE;
  IF q.id IS NULL OR q.is_partial IS DISTINCT FROM true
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
  FOREACH t IN ARRAY ARRAY['operational_services','quote_bids','quote_invitations',
    'quote_offer_revisions','quote_final_offer_states','quote_customer_decisions','guest_quote_submissions',
    'payments','quote_payment_receipts','quote_finance_events','quote_offer_payment_windows',
    'quote_cancellations','quote_refunds','toku_links'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL AND EXISTS (
      SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=t AND column_name='quote_id'
    ) THEN
      EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE quote_id=$1)', t) INTO found_commitment USING q.id;
      IF found_commitment THEN RAISE EXCEPTION 'Draft has commitments' USING ERRCODE='23514'; END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS assisted_closure_guard ON assisted_draft_closures;
CREATE TRIGGER assisted_closure_guard BEFORE INSERT OR UPDATE OR DELETE ON assisted_draft_closures
  FOR EACH ROW EXECUTE FUNCTION guard_all_draft_closure();

-- Preserve intake/prospect association history too, without deleting shared
-- profiles or granting those associations commercial ownership.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['quote_prospects','quote_client_intakes'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS assisted_closed_child_guard ON public.%I',t);
      EXECUTE format('CREATE TRIGGER assisted_closed_child_guard BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION guard_closed_assisted_child()',t);
    END IF;
  END LOOP;
END $$;

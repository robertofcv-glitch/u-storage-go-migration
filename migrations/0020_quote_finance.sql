-- Additive only. Install after commercial foundation and final-offer guards.
-- No legacy payment is inferred or imported into this ledger.
CREATE TABLE IF NOT EXISTS quote_payment_receipts (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), quote_id varchar NOT NULL, offer_revision_id varchar NOT NULL,
 key text NOT NULL, fingerprint text NOT NULL, amount numeric(12,2) NOT NULL CHECK(amount>0),
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), reference text NOT NULL, evidence_reference text NOT NULL,
 effective_at timestamptz NOT NULL, transaction_fee numeric(12,2) NOT NULL CHECK(transaction_fee>=0 AND transaction_fee<=amount),
 fee_evidence text NOT NULL, status text NOT NULL DEFAULT 'awaiting_validation', exception text,
 actor_id varchar NOT NULL, verified_by varchar, verified_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS quote_receipt_key ON quote_payment_receipts(quote_id,key);
CREATE INDEX IF NOT EXISTS quote_receipt_quote ON quote_payment_receipts(quote_id);
CREATE TABLE IF NOT EXISTS quote_finance_events (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), quote_id varchar NOT NULL, entity_id varchar, type text NOT NULL,
 actor_id varchar, reason text NOT NULL, evidence_reference text, data jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quote_finance_event_quote ON quote_finance_events(quote_id);
CREATE TABLE IF NOT EXISTS quote_offer_payment_windows (
 offer_revision_id varchar PRIMARY KEY, quote_id varchar NOT NULL, sent_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL, timezone text NOT NULL, service_start timestamptz NOT NULL,
 policy jsonb NOT NULL, expired_at timestamptz, deactivation_status text NOT NULL DEFAULT 'application_only',
 CHECK(sent_at<expires_at AND expires_at<service_start)
);
CREATE INDEX IF NOT EXISTS quote_payment_window_expiry ON quote_offer_payment_windows(expires_at);
CREATE TABLE IF NOT EXISTS quote_followup_attempts (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), quote_id varchar NOT NULL, offer_revision_id varchar NOT NULL,
 key text NOT NULL, channel text NOT NULL, outcome text NOT NULL, evidence_reference text NOT NULL,
 actor_id varchar NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS quote_followup_key ON quote_followup_attempts(quote_id,key);
CREATE UNIQUE INDEX IF NOT EXISTS quote_followup_distinct_evidence ON quote_followup_attempts(offer_revision_id,evidence_reference);
CREATE TABLE IF NOT EXISTS quote_cancellations (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), quote_id varchar NOT NULL UNIQUE, status text NOT NULL,
 reason_code text NOT NULL, reason text NOT NULL, initiator text NOT NULL, requested_by varchar NOT NULL,
 evidence_reference text NOT NULL, requested_at timestamptz NOT NULL DEFAULT now(), policy jsonb NOT NULL,
 calculation jsonb NOT NULL, approved_by varchar, approved_at timestamptz,
 refund_status text NOT NULL, refund_amount numeric(12,2) NOT NULL CHECK(refund_amount>=0)
);
CREATE INDEX IF NOT EXISTS quote_cancellation_status ON quote_cancellations(status);
CREATE TABLE IF NOT EXISTS quote_refunds (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), quote_id varchar NOT NULL, cancellation_id varchar NOT NULL,
 key text NOT NULL, amount numeric(12,2) NOT NULL CHECK(amount>0), status text NOT NULL,
 reference text, evidence_reference text, actor_id varchar NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS quote_refund_key ON quote_refunds(quote_id,key);

-- Snapshot offers use the quote ledger. Historical service-ledger evidence stays
-- readable under its original rule, never silently relabelled or converted.
CREATE OR REPLACE FUNCTION quote_has_full_payment(q quotes) RETURNS boolean LANGUAGE sql VOLATILE AS $$
 SELECT EXISTS (
  SELECT 1 FROM quote_offer_revisions o
  WHERE o.quote_id=q.id AND o.version=q.price_proposal_version
    AND o.amount=q.price_proposal_amount AND o.currency=q.price_proposal_currency AND o.amount>0
    AND CASE WHEN o.snapshot IS NOT NULL THEN
      EXISTS(SELECT 1 FROM quote_customer_decisions d WHERE d.quote_id=q.id AND d.offer_revision_id=o.id AND d.decision='accepted' AND d.actor_id=q.user_id)
      AND (SELECT coalesce(sum(r.amount),0) FROM quote_payment_receipts r WHERE r.quote_id=q.id AND r.offer_revision_id=o.id
        AND r.currency=o.currency AND r.status='verified' AND r.verified_at IS NOT NULL)=o.amount
      AND NOT EXISTS(SELECT 1 FROM quote_payment_receipts r WHERE r.quote_id=q.id AND r.status NOT IN ('verified','duplicate_replay'))
    ELSE EXISTS(
      SELECT 1 FROM operational_services s JOIN service_collections c ON c.service_id=s.id
      WHERE s.quote_id=q.id AND c.offer_revision_id=o.id AND c.status='verified' AND c.verified_at IS NOT NULL
        AND c.amount>=o.amount AND c.currency=o.currency)
    END
 )
$$;
CREATE OR REPLACE FUNCTION quote_has_funds(qid varchar) RETURNS boolean LANGUAGE sql VOLATILE AS $$
 SELECT EXISTS(SELECT 1 FROM quote_payment_receipts WHERE quote_id=qid)
 OR EXISTS(SELECT 1 FROM operational_services s JOIN service_collections c ON c.service_id=s.id
  WHERE s.quote_id=qid AND (c.verified_at IS NOT NULL OR c.status IN ('verified','awaiting_validation','refunded','waived','deferred')))
$$;
CREATE OR REPLACE FUNCTION quote_finance_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Financial history is immutable; append an approved financial action'; END $$;
DROP TRIGGER IF EXISTS finance_event_immutable ON quote_finance_events;
CREATE TRIGGER finance_event_immutable BEFORE UPDATE OR DELETE ON quote_finance_events FOR EACH ROW EXECUTE FUNCTION quote_finance_immutable();
DROP TRIGGER IF EXISTS followup_immutable ON quote_followup_attempts;
CREATE TRIGGER followup_immutable BEFORE UPDATE OR DELETE ON quote_followup_attempts FOR EACH ROW EXECUTE FUNCTION quote_finance_immutable();

CREATE OR REPLACE FUNCTION guard_quote_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE q quotes; o quote_offer_revisions; w quote_offer_payment_windows; actor text;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Receipt evidence cannot be deleted'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('quote:'||NEW.quote_id,0));
 SELECT * INTO q FROM quotes WHERE id=NEW.quote_id FOR UPDATE;
 SELECT * INTO o FROM quote_offer_revisions WHERE id=NEW.offer_revision_id AND quote_id=NEW.quote_id;
 IF q.id IS NULL OR o.id IS NULL THEN RAISE EXCEPTION 'Receipt must belong to quote and revision'; END IF;
 IF TG_OP='UPDATE' AND
   (to_jsonb(OLD)-ARRAY['status','exception','verified_at','verified_by']) IS DISTINCT FROM
   (to_jsonb(NEW)-ARRAY['status','exception','verified_at','verified_by']) THEN
   RAISE EXCEPTION 'Receipt identity and settlement evidence are immutable';
 END IF;
 IF TG_OP='UPDATE' AND OLD.status='verified' AND to_jsonb(OLD) IS DISTINCT FROM to_jsonb(NEW) THEN
   RAISE EXCEPTION 'Verified receipt is immutable, including after cancellation';
 END IF;
 IF NEW.status='verified' AND (TG_OP='INSERT' OR OLD.status<>'verified') THEN
   actor:=nullif(current_setting('app.quote_actor',true),'');
   IF actor IS NULL OR NEW.verified_by IS DISTINCT FROM actor OR NEW.verified_at IS NULL
     OR NOT EXISTS(SELECT 1 FROM users u JOIN admin_permissions p ON p.user_id=u.id
       JOIN user_roles ur ON ur.user_id=u.id WHERE u.id=actor AND u.is_active=true AND p.is_super_admin=true AND ur.role='admin' AND ur.is_active=true)
     THEN RAISE EXCEPTION 'Finance verification requires separate active authority'; END IF;
   SELECT * INTO w FROM quote_offer_payment_windows WHERE offer_revision_id=o.id;
   IF q.commercial_stage<>'sent' OR q.price_proposal_version<>o.version OR NEW.currency<>o.currency OR w.offer_revision_id IS NULL
     OR NEW.effective_at<w.sent_at OR NEW.effective_at>=w.expires_at OR clock_timestamp()>=w.expires_at
     OR NEW.effective_at>clock_timestamp() OR EXISTS(SELECT 1 FROM quote_cancellations WHERE quote_id=q.id)
     OR EXISTS(SELECT 1 FROM quote_final_offer_states s WHERE s.offer_revision_id=o.id AND s.superseded_at IS NOT NULL)
     THEN RAISE EXCEPTION 'Receipt needs reconciliation; not eligible for verification'; END IF;
   IF EXISTS(SELECT 1 FROM quote_payment_receipts r WHERE r.quote_id=q.id AND r.reference=NEW.reference AND r.id<>NEW.id)
     OR NEW.amount+(SELECT coalesce(sum(amount),0) FROM quote_payment_receipts WHERE quote_id=q.id AND offer_revision_id=o.id
       AND currency=o.currency AND status='verified' AND id<>NEW.id)>o.amount
     THEN RAISE EXCEPTION 'Duplicate or excess funds require reconciliation'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS quote_receipt_guard ON quote_payment_receipts;
CREATE TRIGGER quote_receipt_guard BEFORE INSERT OR UPDATE OR DELETE ON quote_payment_receipts FOR EACH ROW EXECUTE FUNCTION guard_quote_receipt();

CREATE OR REPLACE FUNCTION guard_quote_payment_window() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Payment timing history is immutable'; END IF;
 IF TG_OP='UPDATE' AND (to_jsonb(OLD)-ARRAY['expired_at','deactivation_status']) IS DISTINCT FROM
   (to_jsonb(NEW)-ARRAY['expired_at','deactivation_status']) THEN
   RAISE EXCEPTION 'Extensions require newly disclosed reviewed terms, never overwrite a sent deadline';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS quote_payment_window_guard ON quote_offer_payment_windows;
CREATE TRIGGER quote_payment_window_guard BEFORE UPDATE OR DELETE ON quote_offer_payment_windows FOR EACH ROW EXECUTE FUNCTION guard_quote_payment_window();

CREATE OR REPLACE FUNCTION guard_quote_refund() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c quote_cancellations; reserved numeric; actor text;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Refund history is immutable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('quote:'||NEW.quote_id,0));
 actor:=nullif(current_setting('app.quote_actor',true),'');
 IF NOT EXISTS(SELECT 1 FROM users u JOIN admin_permissions p ON p.user_id=u.id JOIN user_roles ur ON ur.user_id=u.id
   WHERE u.id=actor AND u.is_active=true AND p.is_super_admin=true AND ur.role='admin' AND ur.is_active=true)
   THEN RAISE EXCEPTION 'Every refund requires active super-admin authority'; END IF;
 SELECT * INTO c FROM quote_cancellations WHERE id=NEW.cancellation_id AND quote_id=NEW.quote_id;
 IF c.id IS NULL OR c.status<>'cancelled' OR c.approved_by IS NULL THEN RAISE EXCEPTION 'Approved cancellation required'; END IF;
 SELECT coalesce(sum(amount),0) INTO reserved FROM quote_refunds WHERE cancellation_id=c.id AND id<>NEW.id AND status<>'failed';
 IF NEW.status<>'failed' AND reserved+NEW.amount>c.refund_amount THEN RAISE EXCEPTION 'Refund exceeds approved remaining receipts'; END IF;
 IF NEW.status NOT IN ('approved_pending_execution','processing','succeeded','failed') THEN RAISE EXCEPTION 'Invalid refund status'; END IF;
 IF TG_OP='UPDATE' AND (
   (to_jsonb(OLD)-ARRAY['status','reference','evidence_reference']) IS DISTINCT FROM (to_jsonb(NEW)-ARRAY['status','reference','evidence_reference'])
   OR OLD.status IN ('failed','succeeded') OR (NEW.status='succeeded' AND OLD.status<>'processing')) THEN
   RAISE EXCEPTION 'Invalid refund mutation'; END IF;
 IF NEW.status IN ('processing','succeeded','failed') AND
   (nullif(NEW.reference,'') IS NULL OR nullif(NEW.evidence_reference,'') IS NULL) THEN RAISE EXCEPTION 'Actual external outcome evidence required'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS quote_refund_guard ON quote_refunds;
CREATE TRIGGER quote_refund_guard BEFORE INSERT OR UPDATE OR DELETE ON quote_refunds FOR EACH ROW EXECUTE FUNCTION guard_quote_refund();

-- Raw/legacy stage writers must use the same structured closure boundary.
CREATE OR REPLACE FUNCTION guard_quote_closure_action() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target text; actor text; cid text; w quote_offer_payment_windows;
BEGIN
 target:=NEW.commercial_stage;
 IF NEW.workflow_status IS DISTINCT FROM OLD.workflow_status THEN
   IF NEW.workflow_status IN ('closed_lost','lost') THEN target:='lost';
   ELSIF NEW.workflow_status='cancelled' THEN target:='cancelled'; END IF;
 END IF;
 IF target IS NOT DISTINCT FROM OLD.commercial_stage OR target NOT IN ('lost','cancelled') THEN RETURN NEW; END IF;
 actor:=nullif(current_setting('app.quote_actor',true),'');
 IF target='lost' THEN
   IF NEW.commercial_closed_reason IS DISTINCT FROM nullif(current_setting('app.quote_loss_command',true),'')
     OR NEW.commercial_closed_reason NOT IN ('price_declined','competitor_selected','date_unavailable','scope_unserviceable',
       'customer_no_longer_needs','customer_postponed','no_response_after_followup','expired_offer_closed','other')
     THEN RAISE EXCEPTION 'Structured Lost command required'; END IF;
   IF actor IS NULL THEN
     SELECT w1.* INTO w FROM quote_offer_payment_windows w1 JOIN quote_offer_revisions o ON o.id=w1.offer_revision_id
       WHERE w1.quote_id=NEW.id AND o.version=NEW.price_proposal_version;
     IF NEW.commercial_closed_reason<>'expired_offer_closed' OR w.offer_revision_id IS NULL
       OR clock_timestamp()<w.expires_at+interval '24 hours'
       OR (SELECT count(*) FROM quote_followup_attempts WHERE offer_revision_id=w.offer_revision_id AND created_at>=w.expires_at)<2
       THEN RAISE EXCEPTION 'Automatic loss requires expiry plus 24 hours and two evidenced followups'; END IF;
   END IF;
 ELSE
   cid:=nullif(current_setting('app.quote_cancellation_id',true),'');
   IF NOT EXISTS(SELECT 1 FROM quote_cancellations c WHERE c.id=cid AND c.quote_id=NEW.id
     AND c.reason_code=NEW.commercial_closed_reason AND c.policy->>'version'='approved-commercial-v1')
     THEN RAISE EXCEPTION 'Policy-snapshotted cancellation required'; END IF;
 END IF;
 IF actor IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM users u JOIN admin_permissions p ON p.user_id=u.id JOIN user_roles ur ON ur.user_id=u.id
   WHERE u.id=actor AND u.is_active=true AND p.is_super_admin=true AND ur.role='admin' AND ur.is_active=true)
   THEN RAISE EXCEPTION 'Closure requires separate supervisor authority'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_quote_closure_action ON quotes;
CREATE TRIGGER guard_quote_closure_action BEFORE UPDATE ON quotes FOR EACH ROW EXECUTE FUNCTION guard_quote_closure_action();

CREATE OR REPLACE FUNCTION guard_quote_cancellation_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Cancellation obligations cannot be deleted'; END IF;
 IF (to_jsonb(OLD)-ARRAY['status','approved_by','approved_at','refund_status']) IS DISTINCT FROM
    (to_jsonb(NEW)-ARRAY['status','approved_by','approved_at','refund_status']) THEN
    RAISE EXCEPTION 'Cancellation request time, policy, calculation and refund entitlement are immutable';
 END IF;
 IF OLD.approved_at IS NOT NULL AND (NEW.approved_at IS DISTINCT FROM OLD.approved_at OR NEW.approved_by IS DISTINCT FROM OLD.approved_by) THEN
    RAISE EXCEPTION 'Cancellation approval is immutable';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS quote_cancellation_snapshot_guard ON quote_cancellations;
CREATE TRIGGER quote_cancellation_snapshot_guard BEFORE UPDATE OR DELETE ON quote_cancellations FOR EACH ROW EXECUTE FUNCTION guard_quote_cancellation_snapshot();

-- Additive, reviewed Toku schema. No Stripe DDL or copied provider history.
CREATE TABLE IF NOT EXISTS toku_links (
 id text PRIMARY KEY DEFAULT gen_random_uuid(), key text NOT NULL UNIQUE, payload_hash text NOT NULL,
 token_hash text NOT NULL UNIQUE, token text NOT NULL, customer_name text NOT NULL,
 customer_email text NOT NULL, customer_phone text NOT NULL, concept text NOT NULL,
 amount numeric(12,2) NOT NULL CHECK(amount>0), currency text NOT NULL DEFAULT 'MXN' CHECK(currency='MXN'),
 quote_id text, offer_revision_id text, creator_id text NOT NULL, account_id text,
 status text NOT NULL DEFAULT 'simulation_pending', dry_run boolean NOT NULL,
 methods jsonb NOT NULL, delivery text NOT NULL, delivery_status text NOT NULL DEFAULT 'suppressed',
 wants_factura boolean NOT NULL, publico_general boolean NOT NULL, fiscal jsonb NOT NULL,
 provider_session_id text UNIQUE, provider_url text, provider_invoice_id text UNIQUE,
 provider_customer_id text, provider_state text, expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((quote_id IS NULL)=(offer_revision_id IS NULL)),
 CHECK(NOT dry_run OR (provider_session_id IS NULL AND provider_url IS NULL AND provider_invoice_id IS NULL AND status NOT IN ('paid','open')))
);
CREATE TABLE IF NOT EXISTS toku_operations (
 id text PRIMARY KEY DEFAULT gen_random_uuid(), key text NOT NULL UNIQUE, link_id text, refund_id text,
 kind text NOT NULL, payload jsonb NOT NULL, payload_hash text NOT NULL, state text NOT NULL,
 dry_run boolean NOT NULL, actor_id text NOT NULL, approved_by text, approval_evidence text,
 approved_hash text, approved_at timestamptz, attempts integer NOT NULL DEFAULT 0,
 next_attempt_at timestamptz, lease_until timestamptz, provider_id text, safe_error text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(NOT dry_run OR (provider_id IS NULL AND approved_by IS NULL AND approved_hash IS NULL))
);
CREATE TABLE IF NOT EXISTS toku_events (
 id text PRIMARY KEY DEFAULT gen_random_uuid(), event_id text NOT NULL UNIQUE, event_type text NOT NULL,
 event_time timestamptz, received_at timestamptz NOT NULL DEFAULT now(), signature_time timestamptz NOT NULL,
 payload_hash text NOT NULL, raw_body text NOT NULL, state text NOT NULL, attempts integer NOT NULL DEFAULT 0,
 next_attempt_at timestamptz, safe_error text, processed_at timestamptz
);
CREATE TABLE IF NOT EXISTS toku_transactions (
 id text PRIMARY KEY DEFAULT gen_random_uuid(), provider_id text NOT NULL UNIQUE, link_id text NOT NULL,
 event_id text NOT NULL, invoice_id text, customer_id text NOT NULL, account_id text NOT NULL,
 amount numeric(12,2) NOT NULL CHECK(amount>0), currency text NOT NULL CHECK(currency='MXN'), method text NOT NULL,
 status text NOT NULL, failure_reason text, dry_run boolean NOT NULL DEFAULT false,
 effective_at timestamptz NOT NULL, reconciliation text, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE toku_transactions ADD COLUMN IF NOT EXISTS original_provider_id text;
CREATE INDEX IF NOT EXISTS toku_transaction_original ON toku_transactions(original_provider_id);
CREATE TABLE IF NOT EXISTS toku_refunds (
 id text PRIMARY KEY DEFAULT gen_random_uuid(), key text NOT NULL UNIQUE, transaction_id text NOT NULL,
 link_id text NOT NULL, amount numeric(12,2) NOT NULL CHECK(amount>0), currency text NOT NULL CHECK(currency='MXN'),
 reason text NOT NULL, actor_id text NOT NULL, policy_approval_id text, status text NOT NULL,
 dry_run boolean NOT NULL, provider_id text UNIQUE, completed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), CHECK(NOT dry_run OR (provider_id IS NULL AND completed_at IS NULL))
);
CREATE TABLE IF NOT EXISTS toku_billing_documents (
 id text PRIMARY KEY DEFAULT gen_random_uuid(), provider_id text NOT NULL UNIQUE, link_id text NOT NULL,
 transaction_id text, invoice_id text, customer_id text, type text NOT NULL, status text NOT NULL,
 folio text, sat_uuid text, pdf_url text, xml_url text, provider_external_id text,
 fiscal_snapshot jsonb NOT NULL, event_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS toku_reconciliation (
 id text PRIMARY KEY DEFAULT gen_random_uuid(), key text NOT NULL UNIQUE, resource text NOT NULL,
 provider_id text, state text NOT NULL, detail text NOT NULL, checkpoint jsonb,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS toku_link_dates ON toku_links(created_at);
CREATE INDEX IF NOT EXISTS toku_link_quote ON toku_links(quote_id,offer_revision_id);
CREATE INDEX IF NOT EXISTS toku_operation_worker ON toku_operations(state,next_attempt_at);
CREATE INDEX IF NOT EXISTS toku_event_worker ON toku_events(state,next_attempt_at);
CREATE INDEX IF NOT EXISTS toku_transaction_analytics ON toku_transactions(dry_run,effective_at,status);
CREATE INDEX IF NOT EXISTS toku_transaction_link ON toku_transactions(link_id);
CREATE INDEX IF NOT EXISTS toku_refund_transaction ON toku_refunds(transaction_id);
CREATE INDEX IF NOT EXISTS toku_refund_dates ON toku_refunds(completed_at);
CREATE INDEX IF NOT EXISTS toku_document_link ON toku_billing_documents(link_id);
CREATE INDEX IF NOT EXISTS toku_reconciliation_state ON toku_reconciliation(state);

-- Published ORM schema creation does not include these evidence guards. Install
-- explicitly under the approved migration process, including isolated tests.
CREATE OR REPLACE FUNCTION toku_evidence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior jsonb; following jsonb; immutable text[];
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Toku evidence deletion requires a separately reviewed retention operation'; END IF;
 prior:=to_jsonb(OLD); following:=to_jsonb(NEW);
 IF TG_TABLE_NAME='toku_links' AND prior->>'status'='paid' AND following->>'status'<>'paid'
 THEN RAISE EXCEPTION 'Verified paid link evidence cannot be weakened'; END IF;
 IF TG_TABLE_NAME='toku_links' AND prior->>'status' IN ('partial','completed') AND following->>'status'='expired'
 THEN RAISE EXCEPTION 'Settled or completed link cannot be administratively expired'; END IF;
 IF TG_TABLE_NAME='toku_links' AND
   (to_jsonb(OLD) - ARRAY['status','delivery_status','provider_session_id','provider_url','provider_invoice_id','provider_customer_id','provider_state'])
   IS DISTINCT FROM
   (to_jsonb(NEW) - ARRAY['status','delivery_status','provider_session_id','provider_url','provider_invoice_id','provider_customer_id','provider_state'])
 THEN RAISE EXCEPTION 'Immutable Toku link intent'; END IF;
 IF TG_TABLE_NAME='toku_links' AND prior->>'provider_session_id' IS NOT NULL AND
   ROW(prior->'provider_session_id',prior->'provider_invoice_id',prior->'provider_customer_id') IS DISTINCT FROM
   ROW(following->'provider_session_id',following->'provider_invoice_id',following->'provider_customer_id')
 THEN RAISE EXCEPTION 'Immutable Toku provider binding'; END IF;
 immutable:=CASE TG_TABLE_NAME
   WHEN 'toku_operations' THEN ARRAY['key','link_id','refund_id','kind','payload','payload_hash','dry_run','actor_id']
   WHEN 'toku_events' THEN ARRAY['event_id','event_type','payload_hash','raw_body','signature_time','received_at']
   WHEN 'toku_transactions' THEN ARRAY['provider_id','original_provider_id','link_id','amount','currency','customer_id','account_id','dry_run']
   WHEN 'toku_refunds' THEN ARRAY['key','transaction_id','link_id','amount','currency','dry_run','actor_id','policy_approval_id']
   ELSE ARRAY[]::text[] END;
 IF EXISTS(SELECT 1 FROM unnest(immutable) k WHERE prior->k IS DISTINCT FROM following->k)
 THEN RAISE EXCEPTION 'Immutable Toku financial evidence'; END IF;
 IF TG_TABLE_NAME='toku_transactions' AND prior->>'status' IN ('succeeded','refunded','chargeback','chargeback_reversed')
   AND prior->'status' IS DISTINCT FROM following->'status' THEN RAISE EXCEPTION 'Settled Toku evidence cannot be weakened'; END IF;
 IF TG_TABLE_NAME='toku_billing_documents' AND OLD IS DISTINCT FROM NEW
 THEN RAISE EXCEPTION 'Immutable Toku billing snapshot'; END IF;
 RETURN NEW;
END $$;

-- Extend (not remove) the existing finance contract. A Toku receipt can only
-- originate from a persisted authenticated event AND its matching verified
-- transaction. Human verification paths cannot promote Toku reconciliation.
CREATE OR REPLACE FUNCTION guard_quote_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE q quotes; o quote_offer_revisions; w quote_offer_payment_windows; actor text; toku_event text; is_toku boolean;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Receipt evidence cannot be deleted'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('quote:'||NEW.quote_id,0));
 SELECT * INTO q FROM quotes WHERE id=NEW.quote_id FOR UPDATE;
 SELECT * INTO o FROM quote_offer_revisions WHERE id=NEW.offer_revision_id AND quote_id=NEW.quote_id;
 IF q.id IS NULL OR o.id IS NULL THEN RAISE EXCEPTION 'Receipt must belong to quote and revision'; END IF;
 is_toku:=NEW.key LIKE 'toku:%' OR NEW.reference LIKE 'toku:%';
 IF is_toku THEN
   toku_event:=nullif(current_setting('app.toku_verified_event',true),'');
   IF toku_event IS NULL OR NOT EXISTS (
     SELECT 1 FROM toku_events e JOIN toku_transactions t ON t.event_id=e.event_id
       JOIN toku_links l ON l.id=t.link_id
     WHERE e.event_id=toku_event AND e.state='pending' AND t.status='succeeded' AND NOT t.dry_run AND NOT l.dry_run
       AND NEW.key='toku:'||t.provider_id AND NEW.reference=NEW.key
       AND l.quote_id=NEW.quote_id AND l.offer_revision_id=NEW.offer_revision_id
       AND NEW.amount=t.amount AND NEW.currency=t.currency
       AND NEW.evidence_reference='toku_event:'||e.event_id)
   THEN RAISE EXCEPTION 'Toku receipts require authenticated webhook processing'; END IF;
 END IF;
 IF TG_OP='UPDATE' AND (to_jsonb(OLD)-ARRAY['status','exception','verified_at','verified_by']) IS DISTINCT FROM
   (to_jsonb(NEW)-ARRAY['status','exception','verified_at','verified_by']) THEN RAISE EXCEPTION 'Receipt identity and settlement evidence are immutable'; END IF;
 IF TG_OP='UPDATE' AND OLD.status='verified' AND to_jsonb(OLD) IS DISTINCT FROM to_jsonb(NEW)
 THEN RAISE EXCEPTION 'Verified receipt is immutable, including after cancellation'; END IF;
 IF NEW.status='verified' AND (TG_OP='INSERT' OR OLD.status<>'verified') THEN
   actor:=nullif(current_setting('app.quote_actor',true),'');
   IF NOT is_toku AND (actor IS NULL OR NEW.verified_by IS DISTINCT FROM actor OR NEW.verified_at IS NULL
     OR NOT EXISTS(SELECT 1 FROM users u JOIN admin_permissions p ON p.user_id=u.id JOIN user_roles ur ON ur.user_id=u.id
       WHERE u.id=actor AND u.is_active=true AND p.is_super_admin=true AND ur.role='admin' AND ur.is_active=true))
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

CREATE OR REPLACE FUNCTION guard_quote_refund() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c quote_cancellations; reserved numeric; actor text; tr toku_refunds; event_key text;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Refund history is immutable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('quote:'||NEW.quote_id,0));
 actor:=nullif(current_setting('app.quote_actor',true),'');
 IF NEW.key LIKE 'toku:%' THEN
   SELECT r.* INTO tr FROM toku_refunds r JOIN toku_links l ON l.id=r.link_id
     WHERE NEW.key='toku:'||r.id AND NOT r.dry_run AND l.quote_id=NEW.quote_id
       AND r.policy_approval_id=NEW.cancellation_id AND r.amount=NEW.amount;
   event_key:=nullif(current_setting('app.toku_verified_event',true),'');
   IF tr.id IS NULL OR NOT (
     (nullif(current_setting('app.toku_refund_intent',true),'')=tr.id AND NEW.status<>'succeeded')
     OR (EXISTS(SELECT 1 FROM toku_events e JOIN toku_transactions t ON t.event_id=e.event_id
       WHERE e.event_id=event_key AND e.state='pending' AND t.provider_id=tr.provider_id AND t.status='refunded')
       AND NEW.reference=tr.provider_id AND NEW.evidence_reference='toku_event:'||event_key))
   THEN RAISE EXCEPTION 'Toku refund outcome requires its durable intent or verified webhook'; END IF;
 ELSE
   IF NOT EXISTS(SELECT 1 FROM users u JOIN admin_permissions p ON p.user_id=u.id JOIN user_roles ur ON ur.user_id=u.id
     WHERE u.id=actor AND u.is_active=true AND p.is_super_admin=true AND ur.role='admin' AND ur.is_active=true)
   THEN RAISE EXCEPTION 'Every refund requires active super-admin authority'; END IF;
 END IF;
 SELECT * INTO c FROM quote_cancellations WHERE id=NEW.cancellation_id AND quote_id=NEW.quote_id;
 IF c.id IS NULL OR c.status<>'cancelled' OR c.approved_by IS NULL THEN RAISE EXCEPTION 'Approved cancellation required'; END IF;
 SELECT coalesce(sum(amount),0) INTO reserved FROM quote_refunds WHERE cancellation_id=c.id AND id<>NEW.id AND status<>'failed';
 IF NEW.status<>'failed' AND reserved+NEW.amount>c.refund_amount THEN RAISE EXCEPTION 'Refund exceeds approved remaining receipts'; END IF;
 IF NEW.status NOT IN ('approved_pending_execution','processing','succeeded','failed') THEN RAISE EXCEPTION 'Invalid refund status'; END IF;
 IF TG_OP='UPDATE' AND (
   (to_jsonb(OLD)-ARRAY['status','reference','evidence_reference']) IS DISTINCT FROM (to_jsonb(NEW)-ARRAY['status','reference','evidence_reference'])
   OR OLD.status IN ('failed','succeeded') OR (NEW.status='succeeded' AND OLD.status<>'processing'))
 THEN RAISE EXCEPTION 'Invalid refund mutation'; END IF;
 IF NEW.status IN ('processing','succeeded','failed') AND (nullif(NEW.reference,'') IS NULL OR nullif(NEW.evidence_reference,'') IS NULL)
 THEN RAISE EXCEPTION 'Actual external outcome evidence required'; END IF;
 RETURN NEW;
END $$;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['toku_links','toku_operations','toku_events','toku_transactions','toku_refunds','toku_billing_documents'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS toku_evidence_guard ON %I',t);
  EXECUTE format('CREATE TRIGGER toku_evidence_guard BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION toku_evidence_guard()',t);
 END LOOP;
END $$;

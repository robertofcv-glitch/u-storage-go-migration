-- Development preparation only, after 0086. Production installation needs
-- separate approval. No receipt backfill, authority changes or startup DDL.
DO $migration$
DECLARE body text;
  timing text := 'NEW.effective_at>=w.sent_at
       AND NEW.effective_at<w.expires_at AND clock_timestamp()<w.expires_at';
BEGIN
 IF to_regprocedure('quote_historical_payment_terms(quotes,quote_offer_revisions)') IS NULL THEN
   RAISE EXCEPTION 'Historical settlement prerequisite is missing; nothing installed';
 END IF;
 EXECUTE $definition$
 CREATE OR REPLACE FUNCTION quote_manual_payment_attested(q quotes, o quote_offer_revisions, r quote_payment_receipts)
 RETURNS boolean LANGUAGE sql VOLATILE AS $attestation$
 SELECT coalesce(
   q.is_partial IS NOT TRUE AND q.commercial_stage='sent'
   AND o.quote_id=q.id AND o.version=q.price_proposal_version
   AND r.quote_id=q.id AND r.offer_revision_id=o.id
   AND r.amount=o.amount AND r.currency=o.currency
   AND r.source IN ('bank_transfer','external_other')
   AND r.key !~* '^toku[:_]' AND r.reference !~* '^toku[:_]'
   AND r.effective_at<=clock_timestamp()
   AND EXISTS(SELECT 1 FROM quote_finance_events e
     WHERE e.quote_id=q.id AND e.type='payment.manual_attestation'
       AND e.actor_id=nullif(current_setting('app.quote_actor',true),'')
       AND (r.verified_by IS NULL OR r.verified_by=e.actor_id)
       AND e.data->>'receiptId'=r.id
       AND e.data->>'offerRevisionId'=o.id
       AND (e.data->>'amount')::numeric=r.amount
       AND e.data->>'currency'=r.currency
       AND (e.data->>'effectiveAt')::timestamptz=r.effective_at
       AND e.data->>'historicalDateAcknowledged'='true'
       AND nullif(e.data->>'requestFingerprint','') IS NOT NULL)
   ,false)
 $attestation$ $definition$;

 body:=pg_get_functiondef('guard_quote_receipt()'::regprocedure);
 IF position('quote_manual_payment_attested' in body)=0 THEN
   IF position('quote_historical_payment_terms' in body)=0 OR position(timing in body)=0 THEN
     RAISE EXCEPTION 'Unrecognized receipt timing guard; nothing installed';
   END IF;
   EXECUTE replace(body,timing,'(('||timing||') OR quote_manual_payment_attested(q,o,NEW))');
 END IF;
END $migration$;

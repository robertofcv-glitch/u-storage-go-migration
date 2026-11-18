-- Install only on an explicitly prepared target, after the quote finance and
-- current-role guards. No data backfill or production startup DDL.
DO $migration$
DECLARE body text;
        timing text := 'q.commercial_stage<>''sent'' OR q.price_proposal_version<>o.version OR NEW.currency<>o.currency OR w.offer_revision_id IS NULL
     OR NEW.effective_at<w.sent_at OR NEW.effective_at>=w.expires_at OR clock_timestamp()>=w.expires_at';
        acknowledgment text := 'EXISTS(SELECT 1 FROM quote_customer_decisions d WHERE d.quote_id=q.id AND d.offer_revision_id=o.id AND d.decision=''accepted'' AND d.actor_id=q.user_id)';
BEGIN
 EXECUTE $definition$
 CREATE OR REPLACE FUNCTION quote_historical_payment_terms(q quotes, o quote_offer_revisions)
 RETURNS boolean LANGUAGE sql VOLATILE AS $terms$
 SELECT coalesce(
   q.is_partial IS NOT TRUE AND coalesce(q.commercial_stage,'') IN ('','submitted_new','under_review')
   AND (q.commercial_stage IS NOT NULL OR coalesce(q.workflow_status,'') !~ 'sent|awaiting_decision|accepted_pending|confirmed|completed|closed|cancelled|lost|paid')
   AND q.commercial_confirmed_at IS NULL
   AND (q.final_review #>> '{administrativeProgression,kind}')='advanced_without_sending'
   AND (q.final_review #>> '{administrativeProgression,emailSent}')='false'
   AND EXISTS (SELECT 1 FROM quote_activity_log a WHERE a.quote_id=q.id
      AND a.action_type='quote.administrative_progression'
      AND a.actor_id=(q.final_review #>> '{administrativeProgression,actorId}')
      AND a.metadata->>'recordedAt'=(q.final_review #>> '{administrativeProgression,recordedAt}')
      AND a.metadata->>'kind'='advanced_without_sending')
   AND o.quote_id=q.id AND o.version=q.price_proposal_version
   AND o.amount=q.price_proposal_amount AND o.amount>0 AND o.currency=q.price_proposal_currency
   AND o.prepared_at IS NOT NULL AND o.snapshot IS NOT NULL AND o.terms IS NOT NULL
   AND o.snapshot->>'agreedServiceStart' ~ '^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$'
   AND EXISTS (SELECT 1 FROM pg_timezone_names WHERE name=o.snapshot->>'serviceTimezone')
   AND EXISTS (SELECT 1 FROM quote_final_offer_states s WHERE s.offer_revision_id=o.id
     AND s.quote_id=q.id AND s.delivery_state='prepared' AND s.accepted_at IS NULL
     AND s.superseded_at IS NULL AND s.provider_evidence IS NULL)
   AND NOT EXISTS (SELECT 1 FROM quote_customer_decisions d WHERE d.quote_id=q.id
     AND d.decision IN ('offer_sent','offer_resent'))
   AND NOT EXISTS (SELECT 1 FROM quote_offer_payment_windows w WHERE w.quote_id=q.id)
   AND NOT EXISTS (SELECT 1 FROM operational_services s WHERE s.quote_id=q.id)
   AND NOT EXISTS (SELECT 1 FROM quote_cancellations c WHERE c.quote_id=q.id)
   AND NOT EXISTS (SELECT 1 FROM quote_service_completions c WHERE c.quote_id=q.id)
   ,false)
 $terms$ $definition$;

 body:=pg_get_functiondef('guard_quote_receipt()'::regprocedure);
 IF position('quote_historical_payment_terms' in body)=0 THEN
   IF position(timing in body)=0 THEN
     RAISE EXCEPTION 'Unrecognized quote receipt timing guard; nothing installed';
   END IF;
   EXECUTE replace(body,timing,$guard$
     ((q.commercial_stage='sent' AND q.price_proposal_version=o.version AND NEW.currency=o.currency
       AND w.offer_revision_id IS NOT NULL AND NEW.effective_at>=w.sent_at
       AND NEW.effective_at<w.expires_at AND clock_timestamp()<w.expires_at) IS NOT TRUE
       AND NOT (quote_historical_payment_terms(q,o) AND NEW.currency=o.currency
         AND NEW.source IN ('bank_transfer','external_other')
         AND NEW.key !~* '^toku[:_]' AND NEW.reference !~* '^toku[:_]'
         AND EXISTS (SELECT 1 FROM quote_finance_events e WHERE e.quote_id=q.id AND e.entity_id=NEW.id
           AND e.type='receipt.verified' AND e.actor_id=actor AND e.data->>'offerRevisionId'=o.id
           AND nullif(btrim(e.data->>'historicalTermsEvidence'),'') IS NOT NULL
           AND e.data->>'progressionRecordedAt'=q.final_review #>> '{administrativeProgression,recordedAt}')))
   $guard$);
 END IF;

 body:=pg_get_functiondef('quote_has_full_payment(quotes)'::regprocedure);
 IF position('payment.commercial_acceptance' in body)=0 THEN
   IF position(acknowledgment in body)=0 THEN
     RAISE EXCEPTION 'Unrecognized full-payment guard; nothing installed';
   END IF;
   EXECUTE replace(body,acknowledgment,'('||acknowledgment||$acceptance$
     OR (EXISTS(SELECT 1 FROM quote_finance_events e WHERE e.quote_id=q.id AND e.entity_id=o.id
       AND e.type='payment.commercial_acceptance' AND e.actor_id IS NOT NULL)
       AND NOT EXISTS(SELECT 1 FROM quote_payment_receipts r WHERE r.quote_id=q.id AND r.offer_revision_id=o.id
         AND r.currency=o.currency AND r.status='verified' AND
         (r.verified_by IS NULL OR r.source NOT IN ('bank_transfer','external_other') OR r.key ~* '^toku[:_]' OR r.reference ~* '^toku[:_]'))))
   $acceptance$);
 END IF;
END $migration$;

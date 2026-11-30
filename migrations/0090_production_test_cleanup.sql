-- REVIEWED INSTALL ONLY. No startup activation or production execution approval.
-- Run this entire file in ONE transaction after the commercial/finance/Toku
-- prerequisites. No data is deleted by installation.
CREATE OR REPLACE FUNCTION public.quote_test_cleanup_relations()
RETURNS TABLE(tab text, pk text, col text, parent text, effect text)
LANGUAGE sql IMMUTABLE AS $$
 VALUES
 ('service_preparations','service_id','service_id','operational_services','delete'),
 ('service_allocation_receipts','id','scope','dispatch_assignments','delete'),
 ('service_vehicle_requests','id','assignment_id','dispatch_assignments','delete'),
 ('service_allocations','assignment_id','assignment_id','dispatch_assignments','delete'),
 ('assignment_reservations','id','assignment_id','dispatch_assignments','release'),
 ('crew_assignment_reservations','id','assignment_id','dispatch_assignments','release'),
 ('assignment_crews','id','assignment_id','dispatch_assignments','delete'),
 ('assignment_vehicles','id','assignment_id','dispatch_assignments','delete'),
 ('service_collection_events','id','collection_id','service_collections','delete'),
 ('service_collections','id','service_id','operational_services','delete'),
 ('service_confirmations','id','quote_id','quotes','delete'),
 ('service_checklist_items','id','service_id','operational_services','delete'),
 ('service_timeline_events','id','service_id','operational_services','delete'),
 ('operational_services','id','quote_id','quotes','delete'),
 ('dispatch_assignments','id','quote_id','quotes','delete'),
 ('quote_final_offer_states','offer_revision_id','quote_id','quotes','delete'),
 ('quote_offer_payment_windows','offer_revision_id','quote_id','quotes','delete'),
 ('quote_customer_decisions','id','quote_id','quotes','delete'),
 ('quote_payment_receipts','id','quote_id','quotes','delete'),
 ('quote_followup_attempts','id','quote_id','quotes','delete'),
 ('quote_reminder_intents','id','quote_id','quotes','delete'),
 ('quote_bids','id','quote_id','quotes','delete'),
 ('quote_invitations','id','quote_id','quotes','delete'),
 ('sourcing_commitments','id','quote_id','quotes','delete'),
 ('sourcing_rounds','id','quote_id','quotes','delete'),
 ('sourcing_commands','id','quote_id','quotes','retain'),
 ('quote_offer_revisions','id','quote_id','quotes','delete'),
 ('quote_finance_events','id','quote_id','quotes','delete'),
 ('inventory_items','id','quote_id','quotes','delete'),
 ('quote_services','id','quote_id','quotes','delete'),
 ('quote_add_ons','id','quote_id','quotes','delete'),
 ('quote_vehicle_selections','quote_id','quote_id','quotes','delete'),
 ('quote_intake_attachments','id','quote_id','quotes','delete'),
 ('quote_client_intakes','quote_id','quote_id','quotes','delete'),
 ('quote_prospects','quote_id','quote_id','quotes','delete'),
 ('guest_quote_submissions','quote_id','quote_id','quotes','delete'),
 ('pre_quote_notifications','id','quote_id','quotes','delete'),
 ('quote_calculations','id','quote_id','quotes','delete'),
 ('quote_documents','id','quote_id','quotes','delete'),
 ('crm_outbox','id','quote_id','quotes','delete'),
 ('conversations','id','quote_id','quotes','unlink'),
 ('whatsapp_conversations','id','linked_quote_id','quotes','unlink'),
 ('support_tickets','id','quote_id','quotes','retain'),
 ('support_email_messages','id','ticket_id','support_tickets','retain'),
 ('email_logs','id','metadata','quote_metadata','retain'),
 ('delivery_operations','key','key','delivery_correlations','retain'),
 ('quote_activity_log','id','quote_id','quotes','retain'),
 ('quote_status_history','id','quote_id','quotes','retain'),
 ('quote_audit_events','id','quote_id','quotes','retain'),
 ('quote_business_actions','id','quote_id','quotes','retain'),
 ('toku_operations','id','link_id','toku_links','retain'),
 ('toku_transactions','id','link_id','toku_links','retain'),
 ('toku_refunds','id','link_id','toku_links','retain'),
 ('toku_billing_documents','id','link_id','toku_links','retain'),
 ('toku_links','id','quote_id','quotes','retain'),
 ('dossier_binary_objects','source_id','quote_id','quotes','retain'),('quotes','id','id','','delete')
 ,('dossier_entries','id','quote_id','quotes','retain')
 ,('service_evidence_files','id','quote_id','quotes','delete')
$$;

CREATE OR REPLACE FUNCTION public.quote_test_cleanup_scope(t text)
RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE r record;
BEGIN
 SELECT * INTO r FROM public.quote_test_cleanup_relations() WHERE tab=t;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unreviewed cleanup relationship'; END IF;
 IF t='quotes' THEN RETURN 'id=$1'; END IF;
 IF t='email_logs' THEN RETURN 'metadata->>''quoteId''=$1 OR metadata->>''quote_id''=$1'; END IF;
 IF t='delivery_operations' THEN RETURN
   'key IN (SELECT m.intent_key FROM public.support_email_messages m JOIN public.support_tickets t ON t.id=m.ticket_id WHERE t.quote_id=$1)
    OR key IN (SELECT o.key FROM public.toku_operations o JOIN public.toku_links l ON l.id=o.link_id WHERE l.quote_id=$1)
    OR (provider=''salesforce'' AND position('':''||$1||'':'' in key)>0)'; END IF;
 IF r.parent='quotes' THEN RETURN format('%I=$1',r.col); END IF;
 IF t='service_allocation_receipts' THEN
   RETURN 'scope IN (SELECT ''allocation:''||id FROM public.dispatch_assignments WHERE quote_id=$1)';
 END IF;
 RETURN format('%I IN (SELECT id FROM public.%I WHERE %s)',r.col,r.parent,public.quote_test_cleanup_scope(r.parent));
END $$;

CREATE OR REPLACE FUNCTION public.quote_test_cleanup_lock() RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
 -- Rare superadmin destructive operation: include soft-reference and provider
 -- evidence tables as well as FKs. Short caller lock timeout prevents waiting
 -- behind active traffic. These are locks, never cascading data changes.
 FOR r IN SELECT c.oid::regclass AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname
 LOOP EXECUTE format('LOCK TABLE %s IN SHARE ROW EXCLUSIVE MODE',r.name); END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.quote_test_cleanup_report(qid text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r record; e record; n bigint; rows jsonb:='[]'; blocks jsonb:='[]';
  vals jsonb; checksum text; scope text; child_scope text; parent_scope text; allowed boolean;
  q jsonb; field text;
BEGIN
 SELECT to_jsonb(t) INTO q FROM public.quotes t WHERE id=qid;
 IF q IS NULL THEN RAISE EXCEPTION 'Cleanup target missing'; END IF;
 -- Every store used below is a required prerequisite. A missing table/column
 -- is unavailable evidence, not an empty financial ledger.
 FOR r IN SELECT * FROM public.quote_test_cleanup_relations() LOOP
   IF to_regclass('public.'||r.tab) IS NULL THEN
     IF r.tab NOT IN ('quote_calculations','support_tickets') THEN
       blocks:=blocks||jsonb_build_object('code','TEST_CLEANUP_SCHEMA_MISSING','table',r.tab);
     END IF;
     CONTINUE;
   END IF;
   scope:=public.quote_test_cleanup_scope(r.tab);
   EXECUTE format('SELECT count(*),coalesce(jsonb_agg(to_jsonb(t)->>%L ORDER BY to_jsonb(t)->>%L),''[]''),md5(coalesce(string_agg(to_jsonb(t)::text,''|'' ORDER BY to_jsonb(t)::text),'''')) FROM public.%I t WHERE %s',
     r.pk,r.pk,r.tab,scope) INTO n,vals,checksum USING qid;
   rows:=rows||jsonb_build_object('tab',r.tab,'pk',r.pk,'col',r.col,'effect',r.effect,'count',n,'keys',vals,'checksum',checksum,'scope',scope);
 END LOOP;
 IF jsonb_array_length(blocks)>0 THEN RETURN jsonb_build_object('rows',rows,'blockers',blocks,'classification','unavailable'); END IF;

 -- Reject new soft ownership/reference shapes, including non-FK stores.
 -- Existing independently retained audit/provider stores are not disposable.
 FOR r IN SELECT c.table_name,c.column_name FROM information_schema.columns c
   JOIN information_schema.tables t USING(table_schema,table_name)
   WHERE c.table_schema='public' AND t.table_type='BASE TABLE'
     AND (c.column_name IN ('quote_id','service_id','assignment_id','collection_id','offer_revision_id')
       OR c.column_name LIKE '%\_quote_id' ESCAPE '\')
 LOOP
   parent_scope:=CASE r.column_name
     WHEN 'quote_id' THEN '=$1'
     WHEN 'service_id' THEN ' IN (SELECT id FROM operational_services WHERE quote_id=$1)'
     WHEN 'assignment_id' THEN ' IN (SELECT id FROM dispatch_assignments WHERE quote_id=$1)'
     WHEN 'collection_id' THEN ' IN (SELECT id FROM service_collections WHERE service_id IN (SELECT id FROM operational_services WHERE quote_id=$1))'
     WHEN 'offer_revision_id' THEN ' IN (SELECT id FROM quote_offer_revisions WHERE quote_id=$1)'
     ELSE '=$1' END;
   EXECUTE format('SELECT count(*) FROM public.%I WHERE %I%s',r.table_name,r.column_name,parent_scope) INTO n USING qid;
   IF n=0 THEN CONTINUE; END IF;
   allowed:=EXISTS(SELECT 1 FROM public.quote_test_cleanup_relations() p WHERE p.tab=r.table_name AND (
     p.col=r.column_name OR
     (r.column_name='offer_revision_id' AND p.tab IN ('quote_payment_receipts','quote_offer_payment_windows','quote_final_offer_states','quote_customer_decisions','quote_followup_attempts','quote_reminder_intents','service_collections','toku_links'))
     OR (r.column_name='service_id' AND p.tab='service_confirmations')
     OR (r.column_name='assignment_id' AND p.tab='operational_services')));
   IF NOT allowed THEN blocks:=blocks||jsonb_build_object('code','UNREVIEWED_TEST_REFERENCE','table',r.table_name,'detail',r.column_name,'count',n);
   ELSE
     -- An approved secondary edge must still refer to this same quote.
     EXECUTE format('SELECT count(*) FROM public.%I WHERE %I%s AND NOT (%s)',r.table_name,r.column_name,parent_scope,
       public.quote_test_cleanup_scope(r.table_name)) INTO n USING qid;
     IF n>0 THEN blocks:=blocks||jsonb_build_object('code','TEST_OWNERSHIP_CONFLICT','table',r.table_name,'count',n); END IF;
   END IF;
 END LOOP;
 -- Reviewed soft internal references use the same exclusive-ownership rule.
 FOR e IN SELECT * FROM (VALUES
   ('quote_bids','round_id','sourcing_rounds'),('quote_invitations','round_id','sourcing_rounds'),
   ('sourcing_commitments','round_id','sourcing_rounds'),('sourcing_commitments','bid_id','quote_bids'),
   ('sourcing_rounds','selected_bid_id','quote_bids'),('dispatch_assignments','sourcing_commitment_id','sourcing_commitments')
 ) s(child,col,parent) LOOP
   IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=e.child AND column_name=e.col) THEN CONTINUE; END IF;
   EXECUTE format('SELECT count(*) FROM public.%I WHERE %s AND %I IS NOT NULL AND %I NOT IN (SELECT id FROM public.%I WHERE %s)',
     e.child,public.quote_test_cleanup_scope(e.child),e.col,e.col,e.parent,public.quote_test_cleanup_scope(e.parent)) INTO n USING qid;
   IF n>0 THEN blocks:=blocks||jsonb_build_object('code','TEST_OWNERSHIP_CONFLICT','table',e.child,'detail',e.col,'count',n); END IF;
   EXECUTE format('SELECT count(*) FROM public.%I WHERE NOT (%s) AND %I IN (SELECT id FROM public.%I WHERE %s)',
     e.child,public.quote_test_cleanup_scope(e.child),e.col,e.parent,public.quote_test_cleanup_scope(e.parent)) INTO n USING qid;
   IF n>0 THEN blocks:=blocks||jsonb_build_object('code','TEST_OWNERSHIP_CONFLICT','table',e.child,'detail',e.col,'count',n); END IF;
 END LOOP;
 -- Any populated incoming FK must be the precise reviewed edge, not merely
 -- another column on an otherwise approved child table.
 FOR e IN SELECT cn.nspname ns,c.relname child,ca.attname col,p.relname parent,pa.attname parentcol,
   cardinality(f.conkey) keys
   FROM pg_constraint f JOIN pg_class c ON c.oid=f.conrelid JOIN pg_namespace cn ON cn.oid=c.relnamespace
   JOIN pg_class p ON p.oid=f.confrelid JOIN pg_namespace pn ON pn.oid=p.relnamespace
   JOIN pg_attribute ca ON ca.attrelid=c.oid AND ca.attnum=f.conkey[1]
   JOIN pg_attribute pa ON pa.attrelid=p.oid AND pa.attnum=f.confkey[1]
   WHERE f.contype='f' AND pn.nspname='public'
     AND p.relname IN (SELECT tab FROM public.quote_test_cleanup_relations() WHERE effect IN ('delete','release'))
 LOOP
   child_scope:=format('%I IN (SELECT %I FROM public.%I WHERE %s)',e.col,e.parentcol,e.parent,public.quote_test_cleanup_scope(e.parent));
   EXECUTE format('SELECT count(*) FROM %I.%I WHERE %s',e.ns,e.child,child_scope) INTO n USING qid;
   IF n=0 THEN CONTINUE; END IF;
   allowed:=e.ns='public' AND e.keys=1 AND (
     EXISTS(SELECT 1 FROM public.quote_test_cleanup_relations() p WHERE p.tab=e.child AND p.parent=e.parent AND p.col=e.col AND e.parentcol='id' AND p.effect<>'retain')
     OR (e.parent='quote_offer_revisions' AND e.parentcol='id' AND e.col='offer_revision_id'
       AND e.child IN ('quote_payment_receipts','quote_final_offer_states','quote_offer_payment_windows','quote_customer_decisions','quote_followup_attempts','quote_reminder_intents','service_collections'))
     OR (e.child='operational_services' AND e.col='assignment_id' AND e.parent='dispatch_assignments' AND e.parentcol='id')
     OR (e.child='service_confirmations' AND e.col='service_id' AND e.parent='operational_services' AND e.parentcol='id')
     OR (e.child='quote_bids' AND e.col='invitation_id' AND e.parent='quote_invitations' AND e.parentcol='id')
     OR (e.child='quotes' AND e.col='selected_bid_id' AND e.parent='quote_bids' AND e.parentcol='id'));
   IF allowed THEN
     EXECUTE format('SELECT count(*) FROM public.%I WHERE %s AND NOT (%s)',e.child,child_scope,public.quote_test_cleanup_scope(e.child)) INTO n USING qid;
     IF n>0 THEN blocks:=blocks||jsonb_build_object('code','TEST_OWNERSHIP_CONFLICT','table',e.child,'detail',e.col,'count',n); END IF;
   ELSE blocks:=blocks||jsonb_build_object('code','UNREVIEWED_TEST_REFERENCE','table',e.child,'detail',e.col,'count',n); END IF;
 END LOOP;
 -- Check outgoing internal ownership too. A child may claim quote A while
 -- naming quote B's revision, service, invitation or assignment.
 FOR e IN SELECT c.relname child,ca.attname col,p.relname parent,pa.attname parentcol
   FROM pg_constraint f JOIN pg_class c ON c.oid=f.conrelid JOIN pg_namespace cn ON cn.oid=c.relnamespace
   JOIN pg_class p ON p.oid=f.confrelid JOIN pg_namespace pn ON pn.oid=p.relnamespace
   JOIN pg_attribute ca ON ca.attrelid=c.oid AND ca.attnum=f.conkey[1]
   JOIN pg_attribute pa ON pa.attrelid=p.oid AND pa.attnum=f.confkey[1]
   WHERE f.contype='f' AND cn.nspname='public' AND pn.nspname='public'
     AND c.relname IN (SELECT tab FROM public.quote_test_cleanup_relations() WHERE effect IN ('delete','release'))
     AND p.relname IN (SELECT tab FROM public.quote_test_cleanup_relations() WHERE effect IN ('delete','release'))
 LOOP
   EXECUTE format('SELECT count(*) FROM public.%I WHERE %s AND %I IS NOT NULL AND %I NOT IN (SELECT %I FROM public.%I WHERE %s)',
     e.child,public.quote_test_cleanup_scope(e.child),e.col,e.col,e.parentcol,e.parent,public.quote_test_cleanup_scope(e.parent)) INTO n USING qid;
   IF n>0 THEN blocks:=blocks||jsonb_build_object('code','TEST_OWNERSHIP_CONFLICT','table',e.child,'detail',e.col,'count',n); END IF;
 END LOOP;

 -- Exact generated manual receipt provenance, not just a source/status label.
 SELECT count(*) INTO n FROM public.quote_payment_receipts p WHERE p.quote_id=qid AND (
   p.source='external_other' AND p.status='verified' AND p.exception IS NULL
   AND p.reference='manual-payment:'||qid||':'||p.offer_revision_id
   AND p.evidence_reference='admin-attestation:'||qid||':'||p.key
   AND p.transaction_fee=0 AND p.fee_evidence='' AND p.verified_by=p.actor_id AND p.verified_at IS NOT NULL
   AND EXISTS(SELECT 1 FROM public.quote_finance_events f WHERE f.quote_id=qid
     AND f.type='payment.manual_attestation' AND f.entity_id=p.key AND f.actor_id=p.actor_id
     AND f.evidence_reference=p.evidence_reference
     AND f.data->>'receiptId'=p.id AND f.data->>'requestFingerprint'=p.fingerprint
     AND f.data->>'offerRevisionId'=p.offer_revision_id AND f.data->>'currency'=p.currency
     AND (f.data->>'amount')::numeric=p.amount AND f.data->>'supportingEvidenceProvided'='false')
   AND EXISTS(SELECT 1 FROM public.quote_finance_events f WHERE f.quote_id=qid AND f.type='receipt.recorded'
     AND f.entity_id=p.id AND f.reason='manual_payment_attestation' AND f.actor_id=p.actor_id)
   AND EXISTS(SELECT 1 FROM public.quote_finance_events f WHERE f.quote_id=qid AND f.type='receipt.verified'
     AND f.entity_id=p.id AND f.reason='Explicit administrator payment confirmation'
     AND f.evidence_reference=p.evidence_reference AND f.actor_id=p.actor_id)) IS NOT TRUE;
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','REAL_OR_UNCERTAIN_PAYMENT','table','quote_payment_receipts','count',n); END IF;
 SELECT count(*) INTO n FROM public.quote_finance_events f WHERE f.quote_id=qid AND (
   f.type NOT IN ('receipt.recorded','receipt.verified','payment.manual_attestation','payment.commercial_acceptance','payment.confirmed','booking.confirmation_commanded','offer.expired','followup.recorded','quote.lost')
   OR (f.type IN ('receipt.recorded','receipt.verified','payment.manual_attestation','payment.commercial_acceptance','payment.confirmed','booking.confirmation_commanded')
     AND NOT EXISTS(SELECT 1 FROM public.quote_payment_receipts p WHERE p.quote_id=qid
       AND p.reference='manual-payment:'||qid||':'||p.offer_revision_id
       AND p.evidence_reference='admin-attestation:'||qid||':'||p.key))
   OR (f.type IN ('receipt.recorded','receipt.verified') AND NOT EXISTS(
     SELECT 1 FROM public.quote_payment_receipts p WHERE p.quote_id=qid AND p.id=f.entity_id
       AND f.evidence_reference=p.evidence_reference AND f.actor_id=p.actor_id))
   OR (f.type='payment.manual_attestation' AND NOT EXISTS(
     SELECT 1 FROM public.quote_payment_receipts p WHERE p.quote_id=qid AND p.key=f.entity_id AND p.id=f.data->>'receiptId'
       AND f.evidence_reference=p.evidence_reference AND f.actor_id=p.actor_id))
   OR (f.type='payment.commercial_acceptance' AND NOT EXISTS(
     SELECT 1 FROM public.quote_payment_receipts p WHERE p.quote_id=qid AND p.offer_revision_id=f.entity_id
       AND f.data->>'receiptId'=p.id AND f.evidence_reference=p.evidence_reference))
   OR (f.type='payment.confirmed' AND NOT EXISTS(
     SELECT 1 FROM public.operational_services s WHERE s.quote_id=qid AND s.id=f.entity_id)));
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','UNREVIEWED_FINANCE_EVIDENCE','table','quote_finance_events','count',n); END IF;

 -- Provider bindings through either quote OR revision are relevant. Retain
 -- correlations even for unused/simulated links. Any actual transaction,
 -- refund, CFDI or unresolved financial outcome is a hard stop.
 FOR r IN SELECT l.* FROM public.toku_links l WHERE l.quote_id=qid OR l.offer_revision_id IN (SELECT id FROM public.quote_offer_revisions WHERE quote_id=qid) LOOP
   IF r.quote_id IS DISTINCT FROM qid THEN blocks:=blocks||jsonb_build_object('code','TEST_OWNERSHIP_CONFLICT','table','toku_links'); END IF;
   FOR e IN SELECT * FROM public.toku_transactions WHERE link_id=r.id LOOP
     blocks:=blocks||jsonb_build_object('code','TOKU_TRANSACTION_BLOCKS_DELETION','table','toku_transactions','detail',e.provider_id||' · '||e.status);
   END LOOP;
   IF EXISTS(SELECT 1 FROM public.toku_refunds WHERE link_id=r.id)
     OR EXISTS(SELECT 1 FROM public.toku_billing_documents WHERE link_id=r.id)
     OR r.provider_session_id IS NOT NULL OR r.provider_invoice_id IS NOT NULL OR r.provider_url IS NOT NULL
     OR r.status NOT IN ('simulation_pending','approval_required','expired','failed')
   THEN blocks:=blocks||jsonb_build_object('code','PROVIDER_OUTCOME_REQUIRES_REVIEW','table','toku_links'); END IF;
   IF EXISTS(SELECT 1 FROM public.toku_operations o WHERE (o.link_id=r.id OR o.payload->>'linkId'=r.id
       OR position(to_jsonb(r.id)::text IN o.payload::text)>0)
     AND (o.attempts<>0 OR o.lease_until IS NOT NULL OR o.provider_id IS NOT NULL OR o.approved_by IS NOT NULL
       OR o.state NOT IN ('simulation_pending','simulation','approval_required','held','blocked','failed')))
   THEN blocks:=blocks||jsonb_build_object('code','PROVIDER_OUTCOME_REQUIRES_REVIEW','table','toku_operations'); END IF;
   IF EXISTS(SELECT 1 FROM public.toku_reconciliation c WHERE c.checkpoint->>'linkId'=r.id
     OR c.checkpoint->>'quoteId'=qid OR (r.provider_session_id IS NOT NULL AND c.checkpoint->>'sessionId'=r.provider_session_id))
   THEN blocks:=blocks||jsonb_build_object('code','PROVIDER_OUTCOME_REQUIRES_REVIEW','table','toku_reconciliation'); END IF;
 END LOOP;
 -- Pending events/recovery may not yet have a resolved link. Do not infer
 -- no money from absence of receipts; unresolved global provider work blocks.
 SELECT count(*) INTO n FROM public.toku_events provider_event WHERE state NOT IN ('processed','ignored')
   OR (event_type IN ('transaction.success','transaction.failed','transaction.refund','chargeback.status_update')
     AND NOT EXISTS(SELECT 1 FROM public.toku_transactions t WHERE t.event_id=provider_event.event_id));
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','PENDING_PROVIDER_EVIDENCE','table','toku_events','count',n); END IF;
 SELECT count(*) INTO n FROM public.toku_reconciliation recovery_evidence WHERE state NOT IN ('resolved','verified','ignored','recovered')
   OR (resource='transaction_recovery' AND NOT EXISTS(SELECT 1 FROM public.toku_transactions t
     WHERE t.provider_id=recovery_evidence.provider_id AND t.event_id=recovery_evidence.key));
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','PENDING_PROVIDER_EVIDENCE','table','toku_reconciliation','count',n); END IF;
 -- Opaque non-Toku collection/payment bindings are not disposable.
 SELECT count(*) INTO n FROM public.quote_offer_revisions WHERE quote_id=qid
   AND NOT public.quote_test_cleanup_local_request(payment_request);
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','EXTERNAL_PAYMENT_BINDING','table','quote_offer_revisions','count',n); END IF;
 SELECT count(*) INTO n FROM public.quote_final_offer_states WHERE quote_id=qid
   AND coalesce(payment_binding,'{}') NOT IN ('{}'::jsonb,'null'::jsonb);
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','EXTERNAL_PAYMENT_BINDING','table','quote_final_offer_states','count',n); END IF;
 FOREACH field IN ARRAY ARRAY['stripe_payment_intent_id','stripe_checkout_session_id','payment_intent_id','payment_reference','invoice_id','invoice_url'] LOOP
   IF nullif(q->>field,'') IS NOT NULL THEN blocks:=blocks||jsonb_build_object('code','EXTERNAL_PAYMENT_BINDING','table','quotes','detail',field); END IF;
 END LOOP;
 SELECT count(*) INTO n FROM public.operational_services WHERE quote_id=qid AND
   (started_at IS NOT NULL OR finished_at IS NOT NULL OR completed_at IS NOT NULL
     OR stage NOT IN ('confirmed','scheduled','assigned','preparation','ready','pending'));
 IF n>0 OR q->>'commercial_stage' IN ('completed','cancelled') THEN
   blocks:=blocks||jsonb_build_object('code','PERFORMED_OR_CANCELLED_SERVICE','table','operational_services'); END IF;
 SELECT count(*) INTO n FROM public.service_preparations WHERE service_id IN (SELECT id FROM public.operational_services WHERE quote_id=qid)
   AND (departed_at IS NOT NULL OR approvals<>'{}');
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','REAL_SERVICE_EVIDENCE','table','service_preparations','count',n); END IF;
 SELECT count(*) INTO n FROM public.service_checklist_items WHERE service_id IN (SELECT id FROM public.operational_services WHERE quote_id=qid) AND completed;
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','REAL_SERVICE_EVIDENCE','table','service_checklist_items','count',n); END IF;
 SELECT count(*) INTO n FROM public.service_timeline_events WHERE service_id IN (SELECT id FROM public.operational_services WHERE quote_id=qid)
   AND type NOT IN ('service.booking_created','service.paid_handoff','service.approval_invalidated',
     'allocation.draft','allocation.request_vehicle','allocation.deny_vehicle','allocation.validate_vehicles','allocation.confirm','service.roster_revalidated');
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','REAL_SERVICE_EVIDENCE','table','service_timeline_events','count',n); END IF;
 SELECT count(*) INTO n FROM public.service_collections c WHERE service_id IN (SELECT id FROM public.operational_services WHERE quote_id=qid)
   AND (method='manual' AND provider IS NULL AND external_reference IS NULL AND refunded_at IS NULL
     AND ((status='pending' AND verified_at IS NULL AND evidence_reference IS NULL)
       OR (status='verified' AND evidence_reference='quote_payment_receipts:'||qid
         AND EXISTS(SELECT 1 FROM public.quote_payment_receipts p WHERE p.quote_id=qid AND p.status='verified'
           AND p.amount=c.amount AND p.currency=c.currency AND p.offer_revision_id=c.offer_revision_id)))) IS NOT TRUE;
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','REAL_OR_UNCERTAIN_PAYMENT','table','service_collections','count',n); END IF;
 SELECT count(*) INTO n FROM public.service_collection_events WHERE collection_id IN (SELECT id FROM public.service_collections
   WHERE service_id IN (SELECT id FROM public.operational_services WHERE quote_id=qid));
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','UNREVIEWED_FINANCE_EVIDENCE','table','service_collection_events','count',n); END IF;
 SELECT count(*) INTO n FROM public.service_confirmations WHERE quote_id=qid
   AND (status<>'suppressed' OR attempts<>0 OR provider_id IS NOT NULL);
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','DELIVERY_REQUIRES_REVIEW','table','service_confirmations','count',n); END IF;
 SELECT count(*) INTO n FROM public.quote_final_offer_states WHERE quote_id=qid AND delivery_state NOT IN ('prepared','accepted','sent','failed','not_sent');
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','DELIVERY_REQUIRES_REVIEW','table','quote_final_offer_states','count',n); END IF;
 SELECT count(*) INTO n FROM public.quote_reminder_intents WHERE quote_id=qid AND (status NOT IN ('suppressed','failed','sent') OR provider_id IS NOT NULL);
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','DELIVERY_REQUIRES_REVIEW','table','quote_reminder_intents','count',n); END IF;
 SELECT count(*) INTO n FROM public.pre_quote_notifications WHERE quote_id=qid AND state IN ('sending','review','ambiguous');
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','DELIVERY_REQUIRES_REVIEW','table','pre_quote_notifications','count',n); END IF;
 SELECT count(*) INTO n FROM public.crm_outbox t WHERE quote_id=qid AND (status NOT IN ('pending','held','dry_run','sent','failed','retired')
   OR (status IN ('pending','dry_run') AND (attempts>0 OR EXISTS(SELECT 1 FROM public.crm_release_approvals a WHERE a.outbox_id=t.id AND NOT a.revoked))));
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','DELIVERY_REQUIRES_REVIEW','table','crm_outbox','count',n); END IF;
 SELECT count(*) INTO n FROM public.support_email_messages m JOIN public.support_tickets t ON t.id=m.ticket_id
   WHERE t.quote_id=qid AND m.direction='outbound' AND m.state NOT IN ('accepted','cancelled','failed');
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','DELIVERY_REQUIRES_REVIEW','table','support_email_messages','count',n); END IF;
 EXECUTE 'SELECT count(*) FROM public.delivery_operations WHERE ('||public.quote_test_cleanup_scope('delivery_operations')||
   ') AND NOT (state=''accepted'' OR state=''retired_test_cleanup'' OR (state=''pending'' AND attempts=0 AND lease_until IS NULL AND provider_id IS NULL))' INTO n USING qid;
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','DELIVERY_REQUIRES_REVIEW','table','delivery_operations','count',n); END IF;
 SELECT count(*) INTO n FROM public.email_logs
   WHERE (metadata->>'quoteId'=qid OR metadata->>'quote_id'=qid) AND status NOT IN ('sent','delivered','failed','bounced','read','suppressed');
 IF n>0 THEN blocks:=blocks||jsonb_build_object('code','DELIVERY_REQUIRES_REVIEW','table','email_logs','count',n); END IF;
 RETURN jsonb_build_object('rows',rows,'blockers',blocks,'classification',
   CASE WHEN jsonb_array_length(blocks)>0 THEN 'blocked_or_uncertain'
     WHEN EXISTS(SELECT 1 FROM public.quote_payment_receipts WHERE quote_id=qid) THEN 'generated_manual_attestation_only' ELSE 'no_recorded_money' END);
EXCEPTION WHEN undefined_table OR undefined_column THEN
 RETURN jsonb_build_object('rows','[]'::jsonb,'blockers',
   jsonb_build_array(jsonb_build_object('code','TEST_CLEANUP_SCHEMA_MISSING')),'classification','unavailable');
END $$;

CREATE OR REPLACE FUNCTION public.quote_test_cleanup_authorize(op text,qid text,actor text,reason text,phrase text,digest text,attestation jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE report jsonb; folio text;
BEGIN
 IF NOT public.quote_test_cleanup_ready() THEN RAISE EXCEPTION 'Test cleanup safeguards not ready'; END IF;
 PERFORM public.quote_test_cleanup_lock();
 IF current_setting('app.quote_actor',true) IS DISTINCT FROM actor
   OR current_setting('app.platform_role',true) IS DISTINCT FROM 'super_admin'
   OR NOT EXISTS(SELECT 1 FROM public.users u JOIN public.user_roles ur ON ur.user_id=u.id
     JOIN public.platform_roles r ON r.slug=ur.role JOIN public.platform_role_modules m ON m.role_id=r.id
     WHERE u.id=actor AND u.is_active AND ur.is_active AND ur.role='super_admin'
       AND r.is_active AND m.module_key='*')
 THEN RAISE EXCEPTION 'Superadmin required'; END IF;
 IF attestation IS DISTINCT FROM '{"testNoRealMoney":true,"productionAcknowledged":true}'::jsonb
   OR length(trim(reason)) NOT BETWEEN 3 AND 240 OR digest IS NULL OR length(digest)<>64
 THEN RAISE EXCEPTION 'Explicit production test attestation and reason required'; END IF;
 SELECT coalesce(quote_number,id) INTO folio FROM public.quotes WHERE id=qid FOR UPDATE;
 IF phrase IS DISTINCT FROM 'ELIMINAR PRUEBA '||folio||' '||qid THEN RAISE EXCEPTION 'Exact target confirmation required'; END IF;
 report:=public.quote_test_cleanup_report(qid);
 IF jsonb_array_length(report->'blockers')<>0 THEN RAISE EXCEPTION 'Financial or ownership evidence blocks test cleanup'; END IF;
 PERFORM set_config('app.test_cleanup_authorizing',op,true);
 INSERT INTO public.admin_deletion_operations(id,kind,target_id,actor_id,state,reason,details)
 VALUES(op,'quotes',qid,actor,'completed',trim(reason),jsonb_build_object(
   'mode','production_test','attestation',attestation,'originalQuoteReference',folio,
   'classification',report->'classification','evidenceDigest',digest,'manifest',report->'rows',
   'confirmation',phrase,'contextTx',txid_current()::text));
 PERFORM set_config('app.test_cleanup_operation',op,true);
 -- Retire only reviewed, never-claimed local intents; retain all provider IDs
 -- and historical delivery evidence. Claimed/ambiguous work blocked above.
 EXECUTE 'UPDATE public.delivery_operations SET state=''retired_test_cleanup'',updated_at=now() WHERE ('||
   public.quote_test_cleanup_scope('delivery_operations')||') AND state=''pending'' AND attempts=0 AND lease_until IS NULL AND provider_id IS NULL' USING qid;
END $$;

CREATE OR REPLACE FUNCTION public.quote_test_cleanup_permits(tab text,oldrow jsonb,action text,newrow jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE op public.admin_deletion_operations; r jsonb; pk text;
BEGIN
 SELECT * INTO op FROM public.admin_deletion_operations
   WHERE id=nullif(current_setting('app.test_cleanup_operation',true),'')
     AND kind='quotes' AND state='completed' AND details->>'mode'='production_test'
     AND details->>'contextTx'=txid_current()::text
     AND actor_id=current_setting('app.quote_actor',true)
     AND details->'attestation'='{"testNoRealMoney":true,"productionAcknowledged":true}'::jsonb;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT value INTO r FROM jsonb_array_elements(op.details->'manifest') WHERE value->>'tab'=tab AND value->>'effect' IN ('delete','release');
 IF r IS NULL OR NOT ((r->'keys') ? (oldrow->>(r->>'pk'))) THEN RETURN false; END IF;
 IF action='DELETE' THEN RETURN true; END IF;
 -- Only this internal circular link may be cleared. No stage reset or
 -- commercial update acquires authority from the cleanup operation.
 RETURN action='UPDATE' AND tab='quotes' AND oldrow->>'id'=op.target_id
   AND (oldrow-'selected_bid_id')=(newrow-'selected_bid_id') AND newrow->>'selected_bid_id' IS NULL;
END $$;

CREATE OR REPLACE FUNCTION public.guard_test_cleanup_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE report jsonb; folio text;
BEGIN
 IF TG_OP<>'INSERT' AND OLD.details->>'mode'='production_test' THEN
   RAISE EXCEPTION 'Production test cleanup audit is permanent';
 END IF;
 IF TG_OP<>'DELETE' AND NEW.details->>'mode'='production_test' THEN
   IF TG_OP<>'INSERT' OR NEW.id IS DISTINCT FROM current_setting('app.test_cleanup_authorizing',true)
     OR NEW.details->>'contextTx' IS DISTINCT FROM txid_current()::text
   THEN RAISE EXCEPTION 'Test cleanup audit requires authorized operation'; END IF;
   -- A forged operation row or session setting alone is not deletion authority.
   -- Reclassify under the same locks independently of the HTTP caller.
   IF NEW.kind<>'quotes' OR NEW.state<>'completed' OR NEW.actor_id IS DISTINCT FROM current_setting('app.quote_actor',true)
     OR current_setting('app.platform_role',true) IS DISTINCT FROM 'super_admin'
     OR length(trim(NEW.reason)) NOT BETWEEN 3 AND 240
     OR NEW.details->'attestation' IS DISTINCT FROM '{"testNoRealMoney":true,"productionAcknowledged":true}'::jsonb
     OR NOT EXISTS(SELECT 1 FROM public.users u JOIN public.user_roles ur ON ur.user_id=u.id
       JOIN public.platform_roles p ON p.slug=ur.role JOIN public.platform_role_modules m ON m.role_id=p.id
       WHERE u.id=NEW.actor_id AND u.is_active AND ur.is_active AND ur.role='super_admin' AND p.is_active AND m.module_key='*')
   THEN RAISE EXCEPTION 'Test cleanup audit requires exact superadmin attestation'; END IF;
   PERFORM public.quote_test_cleanup_lock();
   report:=public.quote_test_cleanup_report(NEW.target_id);
   SELECT coalesce(quote_number,id) INTO folio FROM public.quotes WHERE id=NEW.target_id;
   IF jsonb_array_length(report->'blockers')<>0
     OR NEW.details->'manifest' IS DISTINCT FROM report->'rows'
     OR NEW.details->'classification' IS DISTINCT FROM report->'classification'
     OR NEW.details->>'confirmation' IS DISTINCT FROM 'ELIMINAR PRUEBA '||folio||' '||NEW.target_id
   THEN RAISE EXCEPTION 'Independent evidence rejects cleanup authorization'; END IF;
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER test_cleanup_audit_guard BEFORE INSERT OR UPDATE OR DELETE ON public.admin_deletion_operations
 FOR EACH ROW EXECUTE FUNCTION public.guard_test_cleanup_audit();

CREATE OR REPLACE FUNCTION public.guard_test_cleanup_delivery_work() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE retired boolean;
BEGIN
 SELECT EXISTS(SELECT 1 FROM public.admin_deletion_operations a
   WHERE a.kind='quotes' AND a.state='completed' AND a.details->>'mode'='production_test'
     AND (EXISTS(SELECT 1 FROM jsonb_array_elements(a.details->'manifest') p
       WHERE p->>'tab'='delivery_operations' AND p->'keys' ? NEW.key)
       OR EXISTS(SELECT 1 FROM public.support_email_messages m JOIN public.support_tickets t ON t.id=m.ticket_id
         WHERE m.intent_key=NEW.key AND t.quote_id=a.target_id)
       OR (NEW.provider='salesforce' AND position(':'||a.target_id||':' in NEW.key)>0)
       OR EXISTS(SELECT 1 FROM public.toku_operations o JOIN public.toku_links l ON l.id=o.link_id
         WHERE o.key=NEW.key AND l.quote_id=a.target_id))) INTO retired;
 IF retired AND NEW.state IN ('pending','sending') THEN
   RAISE EXCEPTION 'Removed test opportunity: delivery requires review';
 END IF;
 IF retired AND NEW.state='accepted' AND (TG_OP='INSERT' OR OLD.state IS DISTINCT FROM 'accepted') THEN
   NEW.state:='review'; -- preserve late provider ID without resuming delivery
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER test_cleanup_delivery_work BEFORE INSERT OR UPDATE ON public.delivery_operations
 FOR EACH ROW EXECUTE FUNCTION public.guard_test_cleanup_delivery_work();

-- Guard soft references, too: delayed finance, dispatch and delivery writers
-- must not recreate state after commit. Retained provider history is separate.
CREATE OR REPLACE FUNCTION public.guard_test_cleanup_live_reference() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE rowj jsonb:=to_jsonb(NEW); qid text; p record;
BEGIN
 SELECT * INTO p FROM public.quote_test_cleanup_relations() WHERE tab=TG_TABLE_NAME;
 IF p.parent='quotes' THEN qid:=rowj->>p.col;
 ELSIF p.parent='operational_services' THEN SELECT quote_id INTO qid FROM public.operational_services WHERE id=rowj->>p.col;
 ELSIF p.parent='dispatch_assignments' THEN SELECT quote_id INTO qid FROM public.dispatch_assignments
   WHERE id=CASE WHEN p.col='scope' THEN substr(rowj->>'scope',12) ELSE rowj->>p.col END;
 ELSIF p.parent='service_collections' THEN SELECT s.quote_id INTO qid FROM public.service_collections c JOIN public.operational_services s ON s.id=c.service_id WHERE c.id=rowj->>p.col;
 END IF;
 IF qid IS NULL OR NOT EXISTS(SELECT 1 FROM public.quotes WHERE id=qid) THEN
   RAISE EXCEPTION 'Cleanup reference requires a live opportunity' USING ERRCODE='23503';
 END IF;
 IF EXISTS(SELECT 1 FROM public.admin_deletion_operations o
   WHERE o.id=current_setting('app.test_cleanup_operation',true) AND o.target_id=qid
     AND o.details->>'mode'='production_test' AND o.details->>'contextTx'=txid_current()::text) THEN
   RAISE EXCEPTION 'Test cleanup evidence is sealed during deletion';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.guard_test_cleanup_delete_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF nullif(current_setting('app.test_cleanup_operation',true),'') IS NOT NULL
   AND NOT public.quote_test_cleanup_permits(TG_TABLE_NAME,to_jsonb(OLD),'DELETE',NULL) THEN
   RAISE EXCEPTION 'Deletion is outside the exact authorized test manifest';
 END IF;
 RETURN OLD;
END $$;

CREATE OR REPLACE FUNCTION public.guard_test_cleanup_provider_work() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE qid text;
BEGIN
 IF TG_TABLE_NAME='toku_links' THEN qid:=NEW.quote_id;
 ELSE
   SELECT quote_id INTO qid FROM public.toku_links WHERE id=NEW.link_id;
   -- Only admission/approval/dispatch is prohibited. Review and provider
   -- evidence updates remain available for late outcomes.
   IF NEW.state NOT IN ('pending','sending','approval_required') THEN RETURN NEW; END IF;
 END IF;
 IF qid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.quotes WHERE id=qid) THEN
   RAISE EXCEPTION 'Retired opportunity requires provider review';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER test_cleanup_provider_admission BEFORE INSERT ON public.toku_links
 FOR EACH ROW EXECUTE FUNCTION public.guard_test_cleanup_provider_work();
CREATE TRIGGER test_cleanup_provider_admission BEFORE INSERT OR UPDATE ON public.toku_operations
 FOR EACH ROW EXECUTE FUNCTION public.guard_test_cleanup_provider_work();

-- Pin and preserve the original ordinary guard bodies. The installer refuses
-- absent, already patched, or unreviewed bodies; the hash allowlist below is
-- populated from representative old/current disposable installations.
DO $install$
DECLARE name text; body text; t record;
BEGIN
 FOREACH name IN ARRAY ARRAY['guard_quote_delete','guard_quote_scope_write',
   'guard_confirmed_service_link','guard_confirmed_collection_evidence','guard_final_offer_state',
   'quote_finance_immutable','guard_quote_receipt','guard_sourcing_packet',
   'guard_quote_payment_window','protect_service_confirmation_intent','guard_round_bid','guard_sourcing_round'] LOOP
   IF to_regprocedure('public.'||name||'()') IS NULL THEN RAISE EXCEPTION 'Missing cleanup guard prerequisite: %',name; END IF;
   body:=pg_get_functiondef(('public.'||name||'()')::regprocedure);
   IF NOT EXISTS(SELECT 1 FROM (VALUES
     ('guard_confirmed_collection_evidence','8cc3c13663bacfb304e38fa7535b3b3d'),
     ('guard_confirmed_service_link','c6400e3c0318c7f9607cbb90825e0077'),
     ('guard_final_offer_state','55ef527e78a29ee08fafb5d87f978573'),
     ('guard_quote_delete','4970c97d531b8f5f29eebaf4a7f5ecfb'),
     ('guard_quote_payment_window','3fd76cb63342744649cfa6006745bccc'),
     ('guard_quote_receipt','0d6e3d9c25a3e9e9fdb0e740d4c5d313'),
     -- Earlier reviewed Toku + current-role receipt guard. Keep its original
     -- timing/webhook-only policy; cleanup must not install historical-payment
     -- acceptance or API recovery just to obtain the later preimage.
     ('guard_quote_receipt','24d746b8fef3dd64c098be54132a2825'),
     ('guard_quote_scope_write','e8fed300181ca17c0697f2e8143b501f'),
     ('guard_round_bid','4140ad78b9e07cb3a1b6197fa970af37'),
     ('guard_sourcing_packet','ffccb3f0f825847411e7c0070fb8fc23'),
     ('guard_sourcing_round','ccc6fa8457cd3d9b83cc4871e0aa2500'),
     ('protect_service_confirmation_intent','31caa6e0d2f08e2f10fde014f54395a7'),
     ('quote_finance_immutable','8ceb758ca1eaf26f6599a0da05bf7f9a')
   ) AS reviewed(fn,hash) JOIN pg_proc p ON p.oid=('public.'||name||'()')::regprocedure
     WHERE reviewed.fn=name AND reviewed.hash=md5(p.prosrc))
   THEN RAISE EXCEPTION 'Unreviewed cleanup guard body: %',name; END IF;
   IF position('quote_test_cleanup_permits' in body)>0 OR position('BEGIN' in body)=0 THEN
     RAISE EXCEPTION 'Cleanup guard drift: %',name;
   END IF;
   body:=overlay(body placing E'BEGIN\n IF public.quote_test_cleanup_permits(TG_TABLE_NAME,to_jsonb(OLD),TG_OP,to_jsonb(NEW)) THEN\n IF TG_OP=''DELETE'' THEN RETURN OLD; ELSE RETURN NEW; END IF;\n END IF;'
     from position('BEGIN' in body) for 5);
   EXECUTE body;
 END LOOP;
 -- Allocation receipts share an immutable function with personnel credential
 -- decisions. Clone only the receipt binding, never the shared function.
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.retain_service_allocation_evidence()'))
   IS DISTINCT FROM '2de9bb26b8a167820ac0224538ecd1f4'
   OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.service_allocation_receipts'::regclass
     AND tgname='allocation_receipt_retained' AND tgfoid='public.retain_service_allocation_evidence()'::regprocedure
     AND tgenabled='O' AND tgtype=27 AND tgnargs=0 AND tgqual IS NULL AND NOT tgisinternal)
 THEN RAISE EXCEPTION 'Unreviewed allocation receipt prerequisite'; END IF;
 body:=pg_get_functiondef('public.retain_service_allocation_evidence()'::regprocedure);
 body:=replace(body,'FUNCTION public.retain_service_allocation_evidence()','FUNCTION public.quote_test_cleanup_allocation_receipt()');
 body:=overlay(body placing E'BEGIN\n IF TG_TABLE_NAME=''service_allocation_receipts'' AND TG_OP=''DELETE'' AND public.quote_test_cleanup_permits(TG_TABLE_NAME,to_jsonb(OLD),TG_OP,NULL) THEN RETURN OLD; END IF;'
   from position('BEGIN' in body) for 5);
 EXECUTE body;
 DROP TRIGGER allocation_receipt_retained ON public.service_allocation_receipts;
 CREATE TRIGGER allocation_receipt_retained BEFORE UPDATE OR DELETE ON public.service_allocation_receipts
   FOR EACH ROW EXECUTE FUNCTION public.quote_test_cleanup_allocation_receipt();
 -- Do not modify the shared history guard: ordinary activity/status/audit
 -- evidence retains its exact independently pinned immutable contract.
 body:=pg_get_functiondef('public.quote_history_immutable()'::regprocedure);
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.quote_history_immutable()'::regprocedure)<>'6db95c584da156c6212b25b1f49f4f73' THEN
   RAISE EXCEPTION 'Unreviewed immutable history prerequisite';
 END IF;
 body:=replace(body,'FUNCTION public.quote_history_immutable()','FUNCTION public.quote_test_cleanup_owned_history()');
 body:=overlay(body placing E'BEGIN\n IF TG_OP=''DELETE'' AND public.quote_test_cleanup_permits(TG_TABLE_NAME,to_jsonb(OLD),TG_OP,to_jsonb(NEW)) THEN RETURN OLD; END IF;'
   from position('BEGIN' in body) for 5);
 EXECUTE body;
 FOR t IN SELECT * FROM public.quote_test_cleanup_relations() WHERE effect IN ('delete','release') LOOP
   FOR name IN SELECT tgname FROM pg_trigger WHERE tgrelid=to_regclass('public.'||t.tab)
     AND tgfoid='public.quote_history_immutable()'::regprocedure AND NOT tgisinternal LOOP
     EXECUTE format('DROP TRIGGER %I ON public.%I',name,t.tab);
     EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.quote_test_cleanup_owned_history()',name,t.tab);
   END LOOP;
 END LOOP;
 -- Removing this test's resource reservations must not manufacture new
 -- preparation/timeline evidence for the very service being removed.
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.invalidate_service_preparation(character varying,text,text)'::regprocedure)
   IS DISTINCT FROM '0d160c10aa9710432716d4ed49272945' THEN
   RAISE EXCEPTION 'Unreviewed service invalidation prerequisite';
 END IF;
 body:=pg_get_functiondef('public.invalidate_service_preparation(character varying,text,text)'::regprocedure);
 body:=overlay(body placing E'BEGIN\n IF public.quote_test_cleanup_permits(''operational_services'',jsonb_build_object(''id'',sid),''DELETE'',NULL) THEN RETURN; END IF;'
   from position('BEGIN' in body) for 5);
 EXECUTE body;
 FOR t IN SELECT * FROM public.quote_test_cleanup_relations() WHERE tab<>'quotes' AND effect IN ('delete','release') LOOP
   IF to_regclass('public.'||t.tab) IS NULL THEN CONTINUE; END IF;
   EXECUTE format('CREATE TRIGGER test_cleanup_live_reference BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_test_cleanup_live_reference()',t.tab);
   EXECUTE format('CREATE TRIGGER test_cleanup_delete_scope BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_test_cleanup_delete_scope()',t.tab);
 END LOOP;
END $install$;
CREATE TRIGGER test_cleanup_delete_scope BEFORE DELETE ON public.quotes
 FOR EACH ROW EXECUTE FUNCTION public.guard_test_cleanup_delete_scope();

CREATE OR REPLACE FUNCTION public.quote_test_cleanup_local_request(request jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT request IS NULL OR request='null'::jsonb OR (
   jsonb_typeof(request)='object'
   AND (request-ARRAY['id','quoteId','amount','currency','instructions','method','preparationHash','enforcement','expiry','authorization','linkVerification','hostedUrl'])='{}'
   AND coalesce(request->>'method','no_link') IN ('no_link','toku_pending')
   AND nullif(request->>'hostedUrl','') IS NULL
   AND nullif(request->>'authorization','') IS NULL
   AND nullif(request->>'linkVerification','') IS NULL)
$$;

-- Versioned readiness pins function bodies AND enabled trigger definitions.
-- It is generated only inside the atomic reviewed installer, never repaired
-- by readiness probes. Subsequent drift disables this mode, not normal login.
DO $contract$
DECLARE checks text; trigger_checks text; functions_count integer; triggers_count integer; fn record;
BEGIN
 FOR fn IN SELECT p.oid::regprocedure signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND (p.proname LIKE 'quote_test_cleanup_%' OR p.proname LIKE 'guard_test_cleanup_%')
 LOOP EXECUTE format('ALTER FUNCTION %s SET search_path=pg_catalog,public',fn.signature); END LOOP;
 SELECT count(*),string_agg(format('(p.proname=%L AND md5(pg_get_functiondef(p.oid))=%L)',p.proname,md5(pg_get_functiondef(p.oid))),' OR ' ORDER BY p.proname)
 INTO functions_count,checks FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND (p.proname LIKE 'quote_test_cleanup_%' OR p.proname IN
   ('guard_test_cleanup_audit','guard_test_cleanup_live_reference','guard_test_cleanup_delete_scope','guard_test_cleanup_provider_work',
    'guard_quote_history_reference','immutable_quote_history_reference','quote_history_immutable','retain_service_allocation_evidence','invalidate_service_preparation','guard_quote_delete','guard_quote_scope_write',
    'guard_confirmed_service_link','guard_confirmed_collection_evidence','guard_final_offer_state',
    'quote_finance_immutable','guard_quote_receipt','guard_sourcing_packet','guard_quote_payment_window',
    'protect_service_confirmation_intent','guard_round_bid','guard_sourcing_round'));
 SELECT count(*),string_agg(format('(t.tgrelid=%L::regclass AND t.tgname=%L AND t.tgenabled=''O'' AND md5(pg_get_triggerdef(t.oid))=%L)',
   t.tgrelid::regclass::text,t.tgname,md5(pg_get_triggerdef(t.oid))),' OR ' ORDER BY t.tgrelid,t.tgname)
 INTO triggers_count,trigger_checks FROM pg_trigger t WHERE NOT t.tgisinternal AND
   (t.tgrelid IN (SELECT to_regclass('public.'||tab) FROM public.quote_test_cleanup_relations())
    OR t.tgrelid IN ('public.admin_deletion_operations'::regclass,'public.toku_operations'::regclass));
 EXECUTE format('CREATE FUNCTION public.quote_test_cleanup_ready() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public AS %L',
   'SELECT /* production-test-cleanup-v1 */ (SELECT count(*)='||
   functions_count::text||' FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=''public'' AND ('||checks||'))
   AND NOT EXISTS (SELECT 1 FROM public.quote_test_cleanup_relations() r
     WHERE r.tab NOT IN (''quote_calculations'',''support_tickets'')
       AND to_regclass(''public.''||r.tab) IS NULL)
   AND (SELECT count(*)='||
   triggers_count::text||
   ' FROM pg_trigger t WHERE '||trigger_checks||')');
END $contract$;

-- Feature-local reviewed installation. No record correction or deletion occurs
-- at installation. Ordinary guards are retained verbatim after a narrow branch.
CREATE TABLE IF NOT EXISTS public.scheduled_closure_corrections (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(), quote_id varchar NOT NULL,
 service_id varchar NOT NULL, service_number text NOT NULL, actor_id varchar NOT NULL,
 reason text NOT NULL, request_digest text NOT NULL, transaction_id text NOT NULL,
 snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS scheduled_correction_service ON public.scheduled_closure_corrections(service_id);

CREATE OR REPLACE FUNCTION public.guard_scheduled_correction_audit() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE q jsonb; s jsonb; r record; has_rows boolean; beforeq jsonb; afterq jsonb;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Scheduled correction evidence is immutable'; END IF;
 IF NEW.transaction_id<>txid_current()::text OR length(trim(NEW.reason)) NOT BETWEEN 1 AND 2000
   OR NEW.actor_id IS DISTINCT FROM nullif(current_setting('app.quote_actor',true),'')
   OR current_setting('app.platform_role',true) IS DISTINCT FROM 'super_admin'
   OR NOT EXISTS(SELECT 1 FROM users u JOIN user_roles ur ON ur.user_id=u.id
      JOIN platform_roles p ON p.slug=ur.role JOIN platform_role_modules m ON m.role_id=p.id
      WHERE u.id=NEW.actor_id AND u.is_active AND ur.is_active AND ur.role='super_admin'
        AND p.is_active AND m.module_key='*')
 THEN RAISE EXCEPTION 'Active superadmin correction authority required'; END IF;
 SELECT to_jsonb(t) INTO q FROM quotes t WHERE id=NEW.quote_id FOR UPDATE;
 SELECT to_jsonb(t) INTO s FROM operational_services t WHERE id=NEW.service_id FOR UPDATE;
 IF q IS NULL OR q IS DISTINCT FROM NEW.snapshot->'quote'
   OR s IS DISTINCT FROM nullif(NEW.snapshot->'service','null'::jsonb)
   OR (s IS NOT NULL AND (s->>'quote_id'<>NEW.quote_id OR s->>'service_number'<>NEW.service_number
     OR s->>'stage' NOT IN ('confirmed','scheduled','preparation','ready')
     OR coalesce(s->>'started_at',s->>'finished_at',s->>'completed_at',s->>'cancelled_at') IS NOT NULL))
   OR coalesce(q->>'commercial_stage','') IN ('completed','lost','cancelled')
   OR coalesce(q->>'workflow_status','') IN ('completed','cancelled','lost','closed_lost','service_performed')
   OR (q->>'commercial_stage'='confirmed' OR
     (q->>'commercial_stage' IS NULL AND q->>'commercial_confirmed_at' IS NOT NULL AND s IS NOT NULL) OR
     (q#>>'{final_review,administrativeOutcome,kind}'='advanced_with_warnings'
      AND q#>>'{final_review,administrativeOutcome,target}'='confirmed')) IS NOT TRUE
 THEN RAISE EXCEPTION 'Exact unperformed scheduled target required'; END IF;
 -- Independent financial/execution checks. Never treat absent tables as empty.
 FOR r IN SELECT * FROM (VALUES
   ('quote_payment_receipts'),('quote_additional_charge_receipts'),('quote_refunds'),
   ('quote_adjustment_refunds'),('quote_cancellations'),('quote_additional_charges'),
   ('quote_price_adjustments'),('toku_links'),('quote_service_completions')) t(tab)
 LOOP
   EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE quote_id=$1)',r.tab)
     INTO has_rows USING NEW.quote_id;
   IF has_rows THEN RAISE EXCEPTION 'Financial or performed obligations block correction: %',r.tab; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM quote_finance_events WHERE quote_id=NEW.quote_id
      AND type ~* '(payment|receipt|refund|invoice|toku|charge|cancel)')
 OR EXISTS(SELECT 1 FROM service_collections WHERE service_id=NEW.service_id AND
   (status<>'pending' OR method<>'manual' OR coalesce(provider,external_reference,evidence_reference) IS NOT NULL
    OR coalesce(verified_at,submitted_at,refunded_at) IS NOT NULL))
 OR EXISTS(SELECT 1 FROM service_collection_events e JOIN service_collections c ON c.id=e.collection_id WHERE c.service_id=NEW.service_id)
 OR EXISTS(SELECT 1 FROM service_confirmations WHERE quote_id=NEW.quote_id
   AND (service_id<>NEW.service_id OR status<>'suppressed' OR attempts<>0 OR provider_id IS NOT NULL))
 OR EXISTS(SELECT 1 FROM service_preparations WHERE service_id=NEW.service_id AND departed_at IS NOT NULL)
 OR EXISTS(SELECT 1 FROM service_physical_completions WHERE quote_id=NEW.quote_id)
 OR EXISTS(SELECT 1 FROM partner_service_evidence WHERE service_id=NEW.service_id)
 OR EXISTS(SELECT 1 FROM service_feedback_requests WHERE service_id=NEW.service_id)
 OR EXISTS(SELECT 1 FROM quote_offer_revisions WHERE quote_id=NEW.quote_id AND
   (payment_request->>'hostedUrl' IS NOT NULL OR payment_request->>'method'='hosted_link'))
 THEN RAISE EXCEPTION 'Financial, delivery or execution evidence blocks correction'; END IF;
 beforeq:=NEW.snapshot->'quote'; afterq:=NEW.snapshot->'nextQuote';
 IF (beforeq-ARRAY['commercial_stage','workflow_status','status','commercial_confirmed_at',
   'owner_at_confirmation_id','commercial_version','final_review']) IS DISTINCT FROM
   (afterq-ARRAY['commercial_stage','workflow_status','status','commercial_confirmed_at',
   'owner_at_confirmation_id','commercial_version','final_review'])
 OR afterq->>'commercial_stage' IS DISTINCT FROM (CASE WHEN beforeq->>'commercial_stage'='confirmed'
   OR (beforeq->>'commercial_stage' IS NULL AND beforeq->>'commercial_confirmed_at' IS NOT NULL) THEN 'sent' ELSE beforeq->>'commercial_stage' END)
 OR afterq->>'workflow_status' IS DISTINCT FROM (CASE WHEN beforeq->>'commercial_stage'='confirmed'
   OR (beforeq->>'commercial_stage' IS NULL AND beforeq->>'commercial_confirmed_at' IS NOT NULL) THEN 'sent' ELSE beforeq->>'workflow_status' END)
 OR afterq->>'status'<>'pending' OR afterq->>'commercial_confirmed_at' IS NOT NULL OR afterq->>'owner_at_confirmation_id' IS NOT NULL
 OR (afterq->>'commercial_version')::int<>(beforeq->>'commercial_version')::int+1
 OR (coalesce(nullif(beforeq->'final_review','null'::jsonb),'{}'::jsonb)-ARRAY['administrativeOutcome','administrativeProgression','manualSendConfirmationRequired']) IS DISTINCT FROM
   ((afterq->'final_review')-ARRAY['administrativeOutcome','administrativeProgression','manualSendConfirmationRequired'])
 THEN RAISE EXCEPTION 'Correction cannot rewrite quote scope, delivery or financial history'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS scheduled_correction_audit ON public.scheduled_closure_corrections;
CREATE TRIGGER scheduled_correction_audit BEFORE INSERT OR UPDATE OR DELETE ON public.scheduled_closure_corrections
 FOR EACH ROW EXECUTE FUNCTION public.guard_scheduled_correction_audit();

CREATE OR REPLACE FUNCTION public.scheduled_correction_permits(tab text,op text,oldrow jsonb,newrow jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE a public.scheduled_closure_corrections; t jsonb;
BEGIN
 SELECT * INTO a FROM public.scheduled_closure_corrections
 WHERE id=nullif(current_setting('app.scheduled_correction',true),'')
   AND transaction_id=txid_current()::text
   AND actor_id=nullif(current_setting('app.quote_actor',true),'');
 IF NOT FOUND THEN RETURN false; END IF;
 IF tab='quotes' AND op='UPDATE' THEN
   RETURN oldrow=a.snapshot->'quote' AND (newrow-'updated_at')=((a.snapshot->'nextQuote')-'updated_at');
 END IF;
 -- Exact old-row snapshots, not quote-wide or table-wide delete permission.
 FOR t IN SELECT value FROM jsonb_array_elements(a.snapshot->'tables')
 LOOP
   IF t->>'name'=tab AND t->'rows' @> jsonb_build_array(oldrow) THEN
     IF op='DELETE' AND t->>'disposition'='delete' AND tab IN
       ('operational_services','service_collections','service_collection_events','service_confirmations',
        'service_preparations','service_execution_receipts','service_checklist_items','service_timeline_events')
     THEN
       IF tab='operational_services' THEN RETURN oldrow->>'id'=a.service_id; END IF;
       IF tab='service_collection_events' THEN
         RETURN EXISTS(SELECT 1 FROM jsonb_array_elements(a.snapshot->'tables') ct,
           jsonb_array_elements(ct->'rows') cr WHERE ct->>'name'='service_collections'
           AND cr->>'id'=oldrow->>'collection_id' AND cr->>'service_id'=a.service_id);
       END IF;
       RETURN oldrow->>'service_id'=a.service_id;
     END IF;
     IF op='UPDATE' AND t->>'disposition'='release' THEN
       IF tab='dispatch_assignments' THEN
         RETURN newrow->>'status'='cancelled' AND (oldrow-ARRAY['status','updated_at'])=(newrow-ARRAY['status','updated_at']);
       ELSIF tab IN ('assignment_reservations','crew_assignment_reservations') THEN
         RETURN newrow->>'status'='released' AND (oldrow-ARRAY['status','released_at'])=(newrow-ARRAY['status','released_at']);
       END IF;
     END IF;
   END IF;
 END LOOP;
 RETURN false;
END $$;

-- Retained tombstones prevent service identity reuse and delayed stale creation.
CREATE OR REPLACE FUNCTION public.guard_corrected_service_admission() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE a public.scheduled_closure_corrections; q public.quotes;
BEGIN
 IF EXISTS(SELECT 1 FROM public.scheduled_closure_corrections WHERE service_id=NEW.id
    OR (NEW.service_number IS NOT NULL AND service_number=NEW.service_number))
 THEN RAISE EXCEPTION 'Removed USG identities cannot be reused'; END IF;
 SELECT * INTO a FROM public.scheduled_closure_corrections WHERE quote_id=NEW.quote_id ORDER BY created_at DESC LIMIT 1;
 IF FOUND THEN
   SELECT * INTO q FROM public.quotes WHERE id=NEW.quote_id FOR UPDATE;
   IF ((q.commercial_stage='confirmed' AND q.commercial_version>(a.snapshot#>>'{nextQuote,commercial_version}')::int)
     OR current_setting('app.scheduled_rebooking',true)=q.id||':'||q.commercial_version::text) IS NOT TRUE
   THEN RAISE EXCEPTION 'Corrected closure requires a new explicit booking'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zz_corrected_service_admission ON public.operational_services;
CREATE TRIGGER zz_corrected_service_admission BEFORE INSERT ON public.operational_services
 FOR EACH ROW EXECUTE FUNCTION public.guard_corrected_service_admission();

-- Preserve every ordinary BEFORE guard, including currently installed reviewed
-- variants. Inject ONLY the exact audit/transaction-bound correction branch.
-- AFTER audit triggers remain untouched and continue recording actual changes.
DO $install$
DECLARE f record; definition text; body text; old_hash text; new_hash text; cleanup_contract text; marker text:=
 E'\n IF public.scheduled_correction_permits(TG_TABLE_NAME,TG_OP,to_jsonb(OLD),to_jsonb(NEW)) THEN\n IF TG_OP=''DELETE'' THEN RETURN OLD; ELSE RETURN NEW; END IF;\n END IF;\n';
BEGIN
 IF to_regprocedure('public.quote_test_cleanup_ready()') IS NOT NULL THEN
   IF NOT public.quote_test_cleanup_ready() THEN RAISE EXCEPTION 'Existing test-cleanup contract requires review before correction installation'; END IF;
   SELECT prosrc INTO cleanup_contract FROM pg_proc WHERE oid=to_regprocedure('public.quote_test_cleanup_ready()');
   IF position('production-test-cleanup-v1' IN cleanup_contract)=0 THEN RAISE EXCEPTION 'Unreviewed cleanup readiness contract'; END IF;
 END IF;
 FOR f IN SELECT DISTINCT p.oid FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
   WHERE NOT t.tgisinternal AND (t.tgtype & 2)=2 AND (t.tgtype & 24)>0
     AND p.proname IN ('guard_quote_commercial_write','guard_confirmed_service_link',
       'guard_confirmed_collection_evidence','protect_service_confirmation_intent',
       'quote_test_cleanup_owned_history')
     AND t.tgrelid=ANY(ARRAY['quotes','operational_services','service_collections','service_collection_events',
       'service_confirmations','service_preparations','service_execution_receipts','service_checklist_items',
       'service_timeline_events','dispatch_assignments','assignment_reservations','crew_assignment_reservations']::regclass[])
 LOOP
   SELECT pg_get_functiondef(f.oid),prosrc INTO definition,body FROM pg_proc WHERE oid=f.oid;
   IF position('scheduled_correction_permits' IN body)>0 THEN CONTINUE; END IF;
   IF position('BEGIN' IN body)=0 OR (SELECT lanname FROM pg_language WHERE oid=(SELECT prolang FROM pg_proc WHERE oid=f.oid))<>'plpgsql'
   THEN RAISE EXCEPTION 'Unreviewed correction guard language'; END IF;
   old_hash:=md5(definition);
   definition:=replace(definition,body,overlay(body placing 'BEGIN'||marker FROM position('BEGIN' IN body) FOR 5));
   EXECUTE definition;
   SELECT md5(pg_get_functiondef(f.oid)) INTO new_hash;
   IF cleanup_contract IS NOT NULL THEN cleanup_contract:=replace(cleanup_contract,old_hash,new_hash); END IF;
 END LOOP;
 IF cleanup_contract IS NOT NULL THEN
   -- Re-pin only the exact before/after narrow branches installed above.
   -- All other approved cleanup hashes, counts and trigger checks stay intact.
   cleanup_contract:=cleanup_contract||format(
     ' AND md5(pg_get_functiondef(to_regprocedure(%L)))=%L AND md5(pg_get_functiondef(to_regprocedure(%L)))=%L',
     'public.scheduled_correction_permits(text,text,jsonb,jsonb)',
     md5(pg_get_functiondef(to_regprocedure('public.scheduled_correction_permits(text,text,jsonb,jsonb)'))),
     'public.guard_scheduled_correction_audit()',
     md5(pg_get_functiondef(to_regprocedure('public.guard_scheduled_correction_audit()'))));
   EXECUTE format('CREATE OR REPLACE FUNCTION public.quote_test_cleanup_ready() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public AS %L',cleanup_contract);
   IF NOT public.quote_test_cleanup_ready() THEN RAISE EXCEPTION 'Correction must preserve the existing test-cleanup readiness'; END IF;
 END IF;
END $install$;

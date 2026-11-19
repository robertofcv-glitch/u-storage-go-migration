-- Owner-approved preparation for authenticated API payment recovery.
-- Install/test only on an explicitly approved target. No backfill, runtime
-- installer, activation, or production installation is authorized by this file.
-- Publish does not copy these function/trigger changes.
DO $migration$
DECLARE
  body text;
  original text := $old$AND NEW.evidence_reference='toku_event:'||e.event_id)$old$;
  replacement text := $new$AND NEW.evidence_reference='toku_event:'||e.event_id
     UNION ALL
     SELECT 1 FROM public.toku_reconciliation r
       JOIN public.toku_transactions t ON t.event_id=r.key
       JOIN public.toku_links l ON l.id=t.link_id
     WHERE r.key=toku_event AND r.key='api_recovery:'||t.provider_id
       AND r.resource='transaction_recovery' AND r.state='verifying'
       AND r.provider_id=t.provider_id AND t.status='succeeded'
       AND NOT t.dry_run AND NOT l.dry_run
       AND t.account_id=l.account_id AND t.customer_id=l.provider_customer_id
       AND r.checkpoint->>'providerId'=t.provider_id
       AND r.checkpoint->>'accountId'=t.account_id
       AND r.checkpoint->>'customerId'=t.customer_id
       AND r.checkpoint->>'sessionId'=l.provider_session_id
       AND r.checkpoint->>'currency'=t.currency
       AND (r.checkpoint->>'amount')::numeric=t.amount
       AND (r.checkpoint->>'fee')::numeric=NEW.transaction_fee
       AND (r.checkpoint->>'effectiveAt')::timestamptz=t.effective_at
       AND NEW.effective_at=t.effective_at
       AND NEW.key='toku:'||t.provider_id AND NEW.reference=NEW.key
       AND l.quote_id=NEW.quote_id AND l.offer_revision_id=NEW.offer_revision_id
       AND NEW.amount=t.amount AND NEW.currency=t.currency
       AND NEW.source='toku_provider'
       AND NEW.fee_evidence='toku_authenticated_fees:'||t.provider_id||':'||r.key
       AND NEW.evidence_reference='toku_api_recovery:'||t.provider_id)$new$;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  PERFORM set_config('statement_timeout','30s',true);
  PERFORM set_config('search_path','pg_catalog,public',true);
  IF to_regprocedure('public.guard_quote_receipt()') IS NULL
     OR to_regclass('public.toku_reconciliation') IS NULL THEN
    RAISE EXCEPTION 'Toku finance prerequisites missing; nothing installed';
  END IF;
  body:=pg_get_functiondef('public.guard_quote_receipt()'::regprocedure);
  -- Patch the provider evidence branch only, retaining all current human
  -- authority, timing, historical-payment and immutable-receipt safeguards.
  IF position('toku_api_recovery:' in body)=0 THEN
    IF position(original in body)=0 OR
       position(original in substring(body from position(original in body)+length(original)))>0 THEN
      RAISE EXCEPTION 'Unrecognized provider receipt guard; nothing installed';
    END IF;
    EXECUTE replace(body,original,replacement);
  ELSIF position(replacement in body)=0 THEN
    RAISE EXCEPTION 'Different API recovery guard already installed; nothing changed';
  END IF;

  EXECUTE $definition$
  CREATE OR REPLACE FUNCTION public.guard_toku_api_recovery()
  RETURNS trigger LANGUAGE plpgsql AS $guard$
  BEGIN
    IF TG_OP='DELETE' THEN
      IF OLD.resource='transaction_recovery' THEN
        RAISE EXCEPTION 'Toku API recovery evidence cannot be deleted';
      END IF;
      RETURN OLD;
    END IF;
    IF TG_OP='UPDATE' AND OLD.resource='transaction_recovery' THEN
      IF (to_jsonb(OLD)-'state') IS DISTINCT FROM (to_jsonb(NEW)-'state')
         OR OLD.state<>'verifying' OR NEW.state<>'recovered' THEN
        RAISE EXCEPTION 'Toku API recovery evidence is immutable';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.resource='transaction_recovery' AND (
      TG_OP<>'INSERT' OR NEW.state<>'verifying' OR NEW.provider_id IS NULL
      OR NEW.key IS DISTINCT FROM 'api_recovery:'||NEW.provider_id
      OR NEW.checkpoint IS NULL
      OR nullif(NEW.checkpoint->>'fingerprint','') IS NULL
      OR NEW.checkpoint->>'providerId' IS DISTINCT FROM NEW.provider_id
    ) THEN
      RAISE EXCEPTION 'Toku API recovery requires its original detail evidence';
    END IF;
    RETURN NEW;
  END $guard$
  $definition$;
  DROP TRIGGER IF EXISTS toku_api_recovery_immutable ON public.toku_reconciliation;
  CREATE TRIGGER toku_api_recovery_immutable
    BEFORE INSERT OR UPDATE OR DELETE ON public.toku_reconciliation
    FOR EACH ROW EXECUTE FUNCTION public.guard_toku_api_recovery();
END $migration$;

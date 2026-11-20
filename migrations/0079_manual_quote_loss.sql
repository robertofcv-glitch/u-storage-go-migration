-- Reviewed manual-loss source. The bounded startup installer extracts only these
-- two functions after verifying predecessor definitions. No historical backfill.
-- The manual path uses existing quote-management authority, not a role grant.
CREATE OR REPLACE FUNCTION guard_quote_closure_action() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target text; actor text; cid text; w quote_offer_payment_windows; manual boolean;
BEGIN
 target:=NEW.commercial_stage;
 IF NEW.workflow_status IS DISTINCT FROM OLD.workflow_status THEN
   IF NEW.workflow_status IN ('closed_lost','lost') THEN target:='lost';
   ELSIF NEW.workflow_status='cancelled' THEN target:='cancelled'; END IF;
 END IF;
 IF target IS NOT DISTINCT FROM OLD.commercial_stage OR target NOT IN ('lost','cancelled') THEN RETURN NEW; END IF;
 actor:=nullif(current_setting('app.quote_actor',true),'');
 manual:=target='lost' AND coalesce(current_setting('app.quote_manual_loss',true),'')=NEW.id;
 IF target='lost' THEN
   IF NEW.commercial_closed_reason IS DISTINCT FROM nullif(current_setting('app.quote_loss_command',true),'')
     OR NEW.commercial_closed_reason NOT IN ('price_declined','competitor_selected','date_unavailable','scope_unserviceable',
       'customer_no_longer_needs','customer_postponed','no_response_after_followup','expired_offer_closed','other',
       'outside_coverage','no_mover_capacity','customer_unreachable','scope_not_accepted','duplicate_invalid')
     THEN RAISE EXCEPTION 'Structured Lost command required'; END IF;
   IF manual AND (actor IS NULL OR NEW.commercial_closed_reason NOT IN
     ('price_declined','competitor_selected','customer_no_longer_needs','date_unavailable','outside_coverage',
      'no_mover_capacity','customer_unreachable','scope_not_accepted','duplicate_invalid','other'))
     THEN RAISE EXCEPTION 'Manual Lost requires an actor and preset category'; END IF;
   IF manual AND length(trim(coalesce(current_setting('app.quote_loss_explanation',true),''))) NOT BETWEEN 1 AND 2000
     THEN RAISE EXCEPTION 'Manual Lost requires a case-specific explanation'; END IF;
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
 IF actor IS NOT NULL THEN
   IF manual THEN
     IF NOT (platform_actor_has_permission(actor,'module:quotes') AND platform_actor_has_permission(actor,'action:quotes:manage'))
       THEN RAISE EXCEPTION 'Active quote-management capability is required'; END IF;
   ELSIF NOT platform_actor_has_permission(actor,'capability:quotes:supervise') THEN
     RAISE EXCEPTION 'Closure requires separate supervisor authority';
   END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION quote_manual_loss_ready() RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='quotes'::regclass
   AND tgname='guard_quote_closure_action' AND tgenabled='O' AND NOT tgisinternal)
   AND position('app.quote_manual_loss' in pg_get_functiondef('guard_quote_closure_action()'::regprocedure))>0
$$;

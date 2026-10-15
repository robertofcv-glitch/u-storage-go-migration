-- Read-only evidence inventory, not an approved classifier or migration.
-- Run only in an explicitly authorized environment after schema preflight.
-- Source timestamps are raw legacy values; do NOT infer their timezone.
-- Provider acceptance/settlement must be independently reconciled.
-- Deliberately excludes contacts, addresses, message bodies, evidence contents,
-- arbitrary metadata, external payment refs/URLs and provider secrets.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';

WITH offer_evidence AS (
  SELECT quote_id, count(*) AS revision_count,
    jsonb_agg(jsonb_build_object(
      'id', id, 'version', version, 'amount', amount, 'currency', currency,
      'legacy_prepared_at', sent_at, 'legacy_deadline', deadline
    ) ORDER BY version) AS revisions
  FROM quote_offer_revisions GROUP BY quote_id
), decision_evidence AS (
  SELECT quote_id,
    count(*) FILTER (WHERE decision IN ('offer_sent', 'offer_resent')) AS send_markers,
    jsonb_agg(jsonb_build_object(
      'id', id, 'offer_revision_id', offer_revision_id,
      'decision', decision, 'recorded_at', created_at
    ) ORDER BY created_at, id) AS decisions
  FROM quote_customer_decisions GROUP BY quote_id
), activity_evidence AS (
  SELECT quote_id,
    count(*) FILTER (WHERE action_type = 'assisted_draft_finalized') AS finalize_markers,
    jsonb_agg(jsonb_build_object(
      'id', id, 'action', action_type, 'recorded_at', created_at,
      'offer_revision_id', metadata->>'offerRevisionId'
    ) ORDER BY created_at, id) AS markers
  FROM quote_activity_log
  WHERE action_type IN (
    'assisted_draft_finalized', 'quote_submitted', 'quote.submitted',
    'quote.offer_sent', 'quote.offer_resent'
  )
  GROUP BY quote_id
), collection_evidence AS (
  SELECT s.quote_id,
    bool_or(c.status IN ('verified', 'refunded') OR c.verified_at IS NOT NULL
      OR c.refunded_at IS NOT NULL OR EXISTS (
        SELECT 1 FROM service_collection_events e
        WHERE e.collection_id = c.id
          AND (e.to_status IN ('verified', 'refunded')
            OR e.from_status IN ('verified', 'refunded'))
      )) AS historical_money_indicator,
    bool_or(c.status IN ('waived', 'deferred')) AS waiver_or_credit_indicator,
    jsonb_agg(jsonb_build_object(
      'id', c.id, 'service_id', s.id, 'status', c.status, 'amount', c.amount,
      'currency', c.currency, 'method', c.method,
      'verified_at', c.verified_at,
      'has_external_reference', nullif(btrim(c.external_reference), '') IS NOT NULL,
      'has_evidence_reference', nullif(btrim(c.evidence_reference), '') IS NOT NULL,
      'events', (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', e.id, 'from', e.from_status, 'to', e.to_status,
          'recorded_at', e.created_at
        ) ORDER BY e.created_at, e.id), '[]'::jsonb)
        FROM service_collection_events e WHERE e.collection_id = c.id
      )
    ) ORDER BY c.id) AS collections
  FROM operational_services s JOIN service_collections c ON c.service_id = s.id
  GROUP BY s.quote_id
), service_evidence AS (
  SELECT quote_id, count(*) AS service_count,
    jsonb_agg(jsonb_build_object(
      'id', id, 'stage', stage, 'assignment_id', assignment_id,
      'created_at', created_at
    ) ORDER BY id) AS services
  FROM operational_services GROUP BY quote_id
), assignment_evidence AS (
  SELECT quote_id,
    jsonb_agg(jsonb_build_object(
      'id', a.id, 'status', a.status, 'starts_at', a.starts_at, 'ends_at', a.ends_at,
      'vehicle_holds', (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', r.id, 'status', r.status
        ) ORDER BY r.id), '[]'::jsonb)
        FROM assignment_reservations r WHERE r.assignment_id = a.id
      ),
      'crew_holds', (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', r.id, 'status', r.status
        ) ORDER BY r.id), '[]'::jsonb)
        FROM crew_assignment_reservations r WHERE r.assignment_id = a.id
      )
    ) ORDER BY a.id) AS assignments
  FROM dispatch_assignments a GROUP BY quote_id
)
SELECT transaction_timestamp() AS extracted_at,
  current_database() AS database_name,
  current_setting('transaction_read_only') AS report_transaction_read_only,
  q.id AS quote_id, q.status AS raw_status, q.workflow_status AS raw_workflow_status,
  q.workflow_mode AS raw_workflow_mode, q.workflow_version, q.quote_review_version,
  q.is_partial, q.quote_origin, q.created_by_admin_id, q.acting_employee_id,
  q.follow_up_owner_id, q.company_id, q.partner,
  -- Presence only: retain original attribution in source, not copied raw URLs.
  (q.utm_source IS NOT NULL OR q.utm_medium IS NOT NULL
    OR q.utm_campaign IS NOT NULL OR q.utm_term IS NOT NULL
    OR q.utm_content IS NOT NULL OR q.landing_page IS NOT NULL
    OR q.referrer_url IS NOT NULL) AS has_marketing_attribution,
  EXISTS (SELECT 1 FROM quote_workflow_statuses ws
    WHERE ws.key = q.workflow_status) AS has_configured_label,
  CASE
    WHEN q.is_partial IS TRUE THEN 'draft_candidate'
    WHEN q.workflow_status IN ('intake', 'pending', 'draft', 'solicited')
      THEN 'submission_review'
    WHEN q.workflow_status IN ('triage', 'reviewing', 'under_review',
      'bidding_open', 'bidding', 'bidding_closed', 'selection') THEN 'review_candidate'
    WHEN q.workflow_status IN ('sent', 'price_awaiting_client', 'awaiting_decision',
      'accepted_pending_booking_payment', 'dispatch_planning',
      'assignment_pending_partner', 'expired') THEN 'sent_evidence_review'
    WHEN q.workflow_status IN ('confirmed', 'scheduled', 'in_progress',
      'completed', 'closed_won') THEN 'confirmation_evidence_review'
    WHEN q.workflow_status IN ('lost', 'closed_lost') THEN 'loss_evidence_review'
    WHEN q.workflow_status = 'cancelled' THEN 'cancellation_evidence_review'
    ELSE 'unknown_status_review'
  END AS review_family,
  'review_required'::text AS mapping_status,
  NULL::text AS approved_target_stage,
  'unproven_requires_provider_revision_recipient_reconciliation'::text AS actual_send_evidence,
  'unproven_requires_receipts_revision_and_approved_required_amount'::text AS verified_required_payment,
  coalesce(o.revision_count, 0) AS revision_count,
  coalesce(d.send_markers, 0) AS callback_send_marker_count,
  coalesce(a.finalize_markers, 0) AS assisted_finalize_marker_count,
  coalesce(p.historical_money_indicator, false) AS historical_money_indicator,
  coalesce(p.waiver_or_credit_indicator, false) AS waiver_or_credit_indicator,
  coalesce(s.service_count, 0) AS existing_service_count,
  coalesce(o.revisions, '[]'::jsonb) AS offer_evidence,
  coalesce(d.decisions, '[]'::jsonb) AS decision_evidence,
  coalesce(a.markers, '[]'::jsonb) AS activity_evidence,
  coalesce(p.collections, '[]'::jsonb) AS collection_evidence,
  coalesce(s.services, '[]'::jsonb) AS existing_services,
  coalesce(x.assignments, '[]'::jsonb) AS existing_assignments,
  array_remove(ARRAY[
    'policy_unapproved', 'send_unproven', 'payment_revision_unlinked',
    'deadline_unproven', 'timezone_unproven',
    CASE WHEN coalesce(a.finalize_markers, 0) = 0 THEN 'submission_unproven' END,
    CASE WHEN coalesce(p.waiver_or_credit_indicator, false) THEN 'waived_or_deferred' END,
    CASE WHEN coalesce(p.historical_money_indicator, false) THEN 'historically_paid' END,
    CASE WHEN q.workflow_status IN ('lost', 'closed_lost')
      AND coalesce(p.historical_money_indicator, false) THEN 'paid_loss_conflict' END,
    CASE WHEN coalesce(s.service_count, 0) > 0 THEN 'service_confirmation_review' END,
    CASE WHEN q.is_partial IS TRUE AND
      (coalesce(d.send_markers, 0) > 0 OR coalesce(s.service_count, 0) > 0
        OR coalesce(a.finalize_markers, 0) > 0 OR coalesce(p.historical_money_indicator, false))
      THEN 'draft_conflict' END
  ], NULL) AS review_flags
FROM quotes q
LEFT JOIN offer_evidence o ON o.quote_id = q.id
LEFT JOIN decision_evidence d ON d.quote_id = q.id
LEFT JOIN activity_evidence a ON a.quote_id = q.id
LEFT JOIN collection_evidence p ON p.quote_id = q.id
LEFT JOIN service_evidence s ON s.quote_id = q.id
LEFT JOIN assignment_evidence x ON x.quote_id = q.id
ORDER BY q.id;

ROLLBACK;

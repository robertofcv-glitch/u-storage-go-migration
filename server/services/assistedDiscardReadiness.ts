import { sql } from "drizzle-orm";
import { db, inspectQuoteWriter } from "../db";
import { isAssistedDiscardApproved } from "../quotePersistenceContext";

const children = [
  "inventory_items", "quote_services", "quote_add_ons", "quote_intake_attachments",
  "quote_documents", "quote_calculations", "crm_outbox", "pre_quote_notifications", "quote_followup_attempts",
  "operational_services", "quote_bids", "quote_invitations", "quote_offer_revisions", "quote_final_offer_states",
  "quote_customer_decisions", "guest_quote_submissions", "payments", "quote_payment_receipts",
  "quote_finance_events", "quote_offer_payment_windows", "quote_cancellations", "quote_refunds", "toku_links",
];
const quoteColumns = [
  "id", "quote_origin", "is_partial", "created_by_admin_id", "acting_employee_id", "commercial_stage",
  "status", "workflow_status", "bidding_status", "assigned_mover_profile_id", "selected_bid_id",
  "partner_finalized_at", "partner_selected_at", "bidding_opens_at", "bidding_closes_at",
  "client_confirmed_at", "price_proposed_at", "price_proposal_amount", "final_price", "price_proposal_version",
  "owner_at_send_id", "owner_at_confirmation_id", "commercial_sent_at", "commercial_confirmed_at",
  "storage_reservation_status", "storage_reservation_ref_hash", "storage_exchange_id", "storage_redemption_ref",
];

/** SELECT-only inspection, on the selected connection. Never installs schema. */
export async function inspectAssistedDiscardReadiness(database = db, allOrigins = false) {
  const requiredColumns = [
    ...quoteColumns.map(column => ["quotes", column]),
    ...["quote_id", "discarded_by", "discarded_at"].map(column => ["assisted_draft_closures", column]),
    ...["quote_id", "action_type", "actor_type", "actor_id", "description", "metadata"].map(column => ["quote_activity_log", column]),
  ];
  const triggers = [
    ["quotes", "assisted_closed_quote_guard", "guard_closed_assisted_quote"],
    ["quotes", "assisted_original_creator_guard", "guard_assisted_original_creator"],
    ["inventory_items", "assisted_closed_child_guard", "guard_closed_assisted_child"],
    ["assisted_draft_closures", "assisted_closure_guard", allOrigins ? "guard_all_draft_closure" : "guard_assisted_closure"],
    ["assisted_draft_closures", "assisted_closure_audit", "audit_assisted_closure"],
  ];
  const result = await database.execute(sql`
    WITH required_columns(t,c) AS (VALUES ${sql.join(requiredColumns.map(([t,c]) => sql`(${t},${c})`), sql`, `)}),
    required_triggers(t,g,f) AS (VALUES ${sql.join(triggers.map(([t,g,f]) => sql`(${t},${g},${f})`), sql`, `)}
      UNION SELECT table_name, 'assisted_closed_child_guard', 'guard_closed_assisted_child'
        FROM information_schema.columns WHERE table_schema='public' AND column_name='quote_id'
        AND table_name IN (${sql.join([...children, ...(allOrigins ? ["quote_prospects", "quote_client_intakes"] : [])].map(t => sql`${t}`), sql`, `)})
      UNION SELECT relname, 'assisted_closed_history_guard', 'guard_closed_assisted_child'
        FROM pg_class WHERE oid IN (to_regclass('public.quote_activity_log'),to_regclass('public.quote_status_history'))),
    blockers AS (
      SELECT 'missing_column:' || t || '.' || c AS reason FROM required_columns r
      WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns x
        WHERE x.table_schema='public' AND x.table_name=r.t AND x.column_name=r.c)
      UNION ALL SELECT 'missing_or_disabled_guard:' || t || '.' || g FROM required_triggers r
      WHERE NOT EXISTS (SELECT 1 FROM pg_trigger x JOIN pg_proc p ON p.oid=x.tgfoid
         WHERE x.tgrelid=to_regclass('public.' || r.t) AND x.tgname=r.g AND x.tgenabled='O'
           AND (p.proname=r.f OR (r.f='guard_assisted_closure' AND p.proname='guard_all_draft_closure')))
      UNION ALL SELECT 'missing_closure_primary_key' WHERE NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('public.assisted_draft_closures') AND contype='p'
          AND conkey=ARRAY[(SELECT attnum FROM pg_attribute
            WHERE attrelid=conrelid AND attname='quote_id')]::smallint[])
      UNION ALL SELECT 'missing_closure_references' WHERE (
        SELECT count(DISTINCT confrelid) FROM pg_constraint WHERE conrelid=to_regclass('public.assisted_draft_closures') AND contype='f'
          AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=confrelid AND attname='id')]::smallint[]
          AND ((confrelid=to_regclass('public.quotes') AND conkey=ARRAY[
            (SELECT attnum FROM pg_attribute WHERE attrelid=conrelid AND attname='quote_id')]::smallint[])
            OR (confrelid=to_regclass('public.users') AND conkey=ARRAY[
            (SELECT attnum FROM pg_attribute WHERE attrelid=conrelid AND attname='discarded_by')]::smallint[]))
      ) <> 2
      UNION ALL SELECT 'missing_closure_not_null' WHERE (
        SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='assisted_draft_closures'
          AND column_name IN ('quote_id','discarded_by','discarded_at') AND is_nullable='NO'
      ) <> 3
    )
    SELECT current_setting('transaction_read_only')='off' AS writable,
      md5(json_build_array(current_database(), inet_server_addr()::text,
        inet_server_port(), current_user)::text) AS target_fingerprint,
      coalesce((SELECT json_agg(reason ORDER BY reason) FROM blockers), '[]'::json) AS blockers`);
  const blockers = result.rows[0]?.blockers as string[];
  if (!Array.isArray(blockers)) throw new Error("Discard readiness inspection failed");
  return { schemaReady: blockers.length === 0, writable: result.rows[0]?.writable === true, blockers,
    targetFingerprint: result.rows[0]?.target_fingerprint as string, checkedAt: new Date().toISOString() };
}

/** SELECT-only capability for list requests. Inspect both safeguards and
 * writability on the same selected target/role, never two independent pools.
 * Mutations still recheck readiness inside their own locked transaction. */
export async function inspectAssistedDiscardCapability(allOrigins = false) {
  const operationApproved = isAssistedDiscardApproved();
  const scoped = process.env.FRESH_LAUNCH_MODE !== "true" &&
    process.env.CLERK_ACCOUNT_MODE === "existing-platform";
  const readiness = operationApproved && scoped
    ? await inspectQuoteWriter(database => inspectAssistedDiscardReadiness(database, allOrigins))
    : await inspectAssistedDiscardReadiness(db, allOrigins);
  const reason = !readiness.schemaReady ? "schema_unavailable"
    : !operationApproved ? "approval_required" : !readiness.writable ? "writer_unavailable" : null;
  return { ...readiness, operationApproved, available: reason === null, reason };
}

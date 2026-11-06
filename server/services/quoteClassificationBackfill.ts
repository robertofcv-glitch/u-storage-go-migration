import { createHash } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { quotes } from "@shared/schema";
import { classifyHistoricalQuote } from "@shared/quoteLifecycle";
import { commercialEvidence } from "./quoteLifecycle";
import { commercialGuardTriggers, commercialGuardFunctions } from "../commercialEvidenceContract";
import { resolvePlatformContext } from "../platformAccessPolicy";

const rowSchema = z.object({ id: z.string().min(1).max(150), version: z.number().int().nonnegative(),
  fingerprint: z.string().regex(/^[a-f0-9]{32}$/) }).strict();
const planSchema = z.object({
  format: z.literal(1), target: z.string().regex(/^[a-f0-9]{32}$/),
  actorId: z.string().min(1).max(150), preparedAt: z.string().datetime(),
  guardFingerprint: z.string().regex(/^[a-f0-9]{32}$/),
  rows: z.array(rowSchema).min(1).max(100),
}).strict();
export type ClassificationBackfillPlan = z.infer<typeof planSchema>;
export const classificationBackfillDigest = (plan: ClassificationBackfillPlan) =>
  createHash("sha256").update(JSON.stringify(planSchema.parse(plan))).digest("hex");

const targetSql = `md5(current_database()||':'||(SELECT oid::text FROM pg_database WHERE datname=current_database())||
  ':'||coalesce(inet_server_addr()::text,'local')||':'||coalesce(inet_server_port()::text,'local'))`;
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;
// Historical batch repair is deliberately narrower than interactive review
// entry, which may retain obligations. Recheck this same boundary at apply time.
const noHistoricalObligationsSql = `NOT quote_has_funds(q.id)
  AND NOT EXISTS(SELECT 1 FROM operational_services WHERE quote_id=q.id)
  AND NOT EXISTS(SELECT 1 FROM quote_customer_decisions WHERE quote_id=q.id AND decision IN ('offer_sent','offer_resent'))
  AND NOT EXISTS(SELECT 1 FROM quote_offer_revisions WHERE quote_id=q.id AND snapshot IS NOT NULL)
  AND NOT EXISTS(SELECT 1 FROM quote_payment_receipts WHERE quote_id=q.id)
  AND NOT EXISTS(SELECT 1 FROM quote_additional_charge_receipts WHERE quote_id=q.id)
  AND NOT EXISTS(SELECT 1 FROM quote_finance_events WHERE quote_id=q.id AND type IN ('toku.refunded','toku.chargeback','toku.chargeback_reversed'))
  AND NOT EXISTS(SELECT 1 FROM quote_service_completions WHERE quote_id=q.id)
  AND NOT EXISTS(SELECT 1 FROM quote_cancellations WHERE quote_id=q.id)`;
const guardsSql = `SELECT md5(string_agg(signature||':'||pg_get_functiondef(to_regprocedure('public.'||signature)),
  E'\\n' ORDER BY signature)) AS fingerprint FROM (VALUES
  ${commercialGuardFunctions.map(name => `(${literal(name)})`).join(",")}) f(signature)`;

/** Necessary catalog checks; the actual reader and initialization predicate are
 * exercised below. This never installs schema or returns empty evidence. */
export async function prepareClassificationBackfill(tx: any, actorId: string, quoteIds: string[]) {
  const ids = z.array(z.string().min(1).max(150)).min(1).max(100).parse(quoteIds);
  if (new Set(ids).size !== ids.length) throw new Error("Duplicate quote IDs are not allowed");
  // Read-only preview uses fresh request-selected policy. Applying the generated
  // command separately locks and reauthorizes its explicit canonical role.
  const { access } = await resolvePlatformContext(actorId);
  if (!access.effectivePermissions.includes("*")) throw new Error("Active selected superadmin authority is required for a backfill");
  const mode = (await tx.execute(sql`SELECT current_setting('transaction_isolation') AS isolation,
    current_setting('transaction_read_only') AS access`)).rows[0];
  if (mode?.isolation !== "repeatable read" || mode?.access !== "on")
    throw new Error("Backfill preview requires a read-only repeatable-read transaction configured at BEGIN");
  for (const [table, trigger] of commercialGuardTriggers) {
    const installed = await tx.execute(sql`SELECT EXISTS (
      SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=${table} AND t.tgname=${trigger} AND t.tgenabled='O') AS ready`);
    if (!installed.rows[0]?.ready) throw new Error("Commercial database guards are not ready; no backfill plan was created");
  }
  for (const signature of commercialGuardFunctions) {
    const result = await tx.execute(sql`SELECT to_regprocedure(${"public." + signature}) IS NOT NULL AS ready`);
    if (!result.rows[0]?.ready) throw new Error("Commercial database functions are not ready; no backfill plan was created");
  }
  await tx.execute(sql`SELECT set_config('app.quote_actor',${actorId},true)`);
  const selected = await tx.select().from(quotes).where(inArray(quotes.id, [...ids].sort()));
  if (selected.length !== ids.length) throw new Error("One or more selected quotes no longer exist");
  const rows: ClassificationBackfillPlan["rows"] = [];
  const excluded: Array<{ id: string; reason: string }> = [];
  for (const q of selected.sort((a: any, b: any) => a.id.localeCompare(b.id))) {
    // Read all authoritative evidence even when an old operational label looks
    // harmless. A failed read aborts the entire preview, not an empty plan.
    const evidence = await commercialEvidence(tx, q);
    const classification = classifyHistoricalQuote(q, evidence);
    await tx.execute(sql`SELECT set_config('app.quote_initialize_unresolved',${q.id},true)`);
    const allowed = await tx.execute(sql`SELECT (quote_unresolved_initialization_allowed(q)
      AND ${sql.raw(noHistoricalObligationsSql)}) AS allowed,
      md5(to_jsonb(q)::text) AS fingerprint FROM quotes q WHERE id=${q.id}`);
    if (!classification.fallback || !allowed.rows[0]?.allowed) {
      excluded.push({ id: q.id, reason: classification.fallback ? "existing_obligations" : "draft_or_verified_stage" });
    } else rows.push({ id: q.id, version: q.commercialVersion, fingerprint: String(allowed.rows[0].fingerprint) });
  }
  const target = await tx.execute(sql.raw(`SELECT ${targetSql} AS fingerprint, clock_timestamp() AS prepared_at`));
  const guards = await tx.execute(sql.raw(guardsSql));
  if (!rows.length) return { plan: null, digest: null, excluded };
  const plan = planSchema.parse({ format: 1, target: target.rows[0].fingerprint, actorId,
    preparedAt: new Date(target.rows[0].prepared_at).toISOString(),
    guardFingerprint: guards.rows[0].fingerprint, rows });
  return { plan, digest: classificationBackfillDigest(plan), excluded };
}

/** Data-only, owner-run, single atomic statement. No connection/execution path
 * exists here. The generated file is locked until its exact digest is approved.
 * Keep approval files private; IDs are internal record identifiers. */
export function renderClassificationBackfill(input: ClassificationBackfillPlan): string {
  const plan = planSchema.parse(input);
  if (new Set(plan.rows.map(row => row.id)).size !== plan.rows.length) throw new Error("Duplicate plan IDs");
  const digest = classificationBackfillDigest(plan);
  const rows = JSON.stringify(plan.rows);
  const lockTables = [...new Set([
    "quotes", "users", "admin_permissions", "user_roles", "platform_roles", "platform_role_modules",
    ...commercialGuardTriggers.map(([table]) => table), "operational_services", "service_collections",
    "quote_cancellations", "quote_additional_charge_receipts",
  ])].sort().map(name => `public.${name}`).join(", ");
  return `-- REVIEW ONLY. No schema changes or automatic execution.
-- Confirm the actual database/environment and approve this exact candidate snapshot.
-- At most 100 quotes. Brief write locks include evidence and authorization tables.
-- If lock acquisition fails, nothing changes; schedule a quieter window.
-- Replace NOT_APPROVED below with this digest only after reviewing the plan:
-- ${digest}
DO $backfill$
DECLARE owner_approval text := 'NOT_APPROVED';
  expected jsonb := ${literal(rows)}::jsonb; item jsonb; q public.quotes;
  initialized_version integer; body_fingerprint text; replay_count integer;
BEGIN
  PERFORM set_config('lock_timeout','3s',true);
  PERFORM set_config('statement_timeout','30s',true);
  IF owner_approval <> ${literal(digest)} THEN RAISE EXCEPTION 'Exact backfill snapshot is not approved'; END IF;
  IF ${targetSql} <> ${literal(plan.target)} THEN RAISE EXCEPTION 'Wrong database target'; END IF;
  IF clock_timestamp() < ${literal(plan.preparedAt)}::timestamptz OR
     clock_timestamp() > ${literal(plan.preparedAt)}::timestamptz + interval '1 hour' THEN
    RAISE EXCEPTION 'Backfill plan expired; prepare and review again';
  END IF;
  -- Locks prevent late evidence/authority writes, including legacy paths that
  -- do not take the quote advisory lock. Never disable any trigger.
  LOCK TABLE public.users, public.user_roles, public.admin_permissions, public.platform_roles,
    public.platform_role_modules, public.platform_invitations, public.sessions, public.activity_logs IN SHARE ROW EXCLUSIVE MODE;
  PERFORM public.platform_lock_authority(${literal(plan.actorId)},'super_admin',ARRAY['*']::text[]);
  LOCK TABLE ${lockTables} IN SHARE ROW EXCLUSIVE MODE;
  ${commercialGuardTriggers.map(([table, trigger]) => `IF NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=${literal(table)}
    AND t.tgname=${literal(trigger)} AND t.tgenabled='O') THEN RAISE EXCEPTION 'Required guard unavailable'; END IF;`).join("\n  ")}
  SELECT fingerprint INTO body_fingerprint FROM (${guardsSql}) guard_snapshot;
  IF body_fingerprint IS DISTINCT FROM ${literal(plan.guardFingerprint)} THEN RAISE EXCEPTION 'Guard definitions changed'; END IF;
  SELECT count(*) INTO replay_count FROM jsonb_array_elements(expected) i
    WHERE EXISTS(SELECT 1 FROM public.quote_activity_log a WHERE a.quote_id=i->>'id'
      AND a.action_type='commercial.classification_initialized' AND a.metadata->>'backfillDigest'=${literal(digest)});
  IF replay_count=jsonb_array_length(expected) THEN RETURN; END IF;
  IF replay_count<>0 THEN RAISE EXCEPTION 'Partial backfill marker found; investigate before retrying'; END IF;
  PERFORM set_config('app.quote_actor',${literal(plan.actorId)},true);
  PERFORM set_config('app.quote_reason','owner_approved_historical_classification_backfill',true);
  FOR item IN SELECT value FROM jsonb_array_elements(expected) ORDER BY value->>'id' LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('quote:'||(item->>'id'),0));
    SELECT * INTO q FROM public.quotes WHERE id=item->>'id' FOR UPDATE;
    IF q.id IS NULL OR q.commercial_version<>(item->>'version')::integer OR
      md5(to_jsonb(q)::text)<>item->>'fingerprint' THEN
      RAISE EXCEPTION 'Candidate changed; prepare and review again';
    END IF;
    PERFORM set_config('app.quote_initialize_unresolved',q.id,true);
    IF NOT public.quote_unresolved_initialization_allowed(q) OR NOT (${noHistoricalObligationsSql}) THEN
      RAISE EXCEPTION 'Candidate no longer eligible; no quotes were changed';
    END IF;
    UPDATE public.quotes SET commercial_stage='submitted_new'
      WHERE id=q.id AND commercial_version=q.commercial_version
      RETURNING commercial_version INTO initialized_version;
    IF NOT FOUND THEN RAISE EXCEPTION 'Candidate changed'; END IF;
    INSERT INTO public.quote_activity_log(quote_id,actor_id,actor_type,action_type,description,description_es,metadata)
      VALUES(q.id,${literal(plan.actorId)},'admin','commercial.classification_initialized',
        'Historical classification backfilled; not a new submission',
        'Clasificación histórica guardada; no es una nueva solicitud',
        jsonb_build_object('originalCommercialStage',q.commercial_stage,'originalWorkflowStatus',q.workflow_status,
          'classification','submitted_new','initializedVersion',initialized_version,
          'reason','owner_approved_backfill','backfillDigest',${literal(digest)}));
    -- Assert preservation using full database precision, not JS timestamps.
    IF EXISTS(SELECT 1 FROM public.quotes n WHERE n.id=q.id AND
      (to_jsonb(n)-ARRAY['commercial_stage','commercial_version']) IS DISTINCT FROM
      (to_jsonb(q)-ARRAY['commercial_stage','commercial_version'])) THEN
      RAISE EXCEPTION 'Backfill changed protected quote fields';
    END IF;
  END LOOP;
  PERFORM set_config('app.quote_initialize_unresolved','',true);
  PERFORM set_config('app.quote_actor','',true);
  PERFORM set_config('app.quote_reason','',true);
END $backfill$;
`;
}

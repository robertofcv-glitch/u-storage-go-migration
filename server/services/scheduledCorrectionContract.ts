import type { PoolClient } from "pg";
import type { CorrectionSetupCode } from "@shared/scheduledCorrectionReadiness";

/** Shared by the runtime verifier and the installation-only console package. */
export const scheduledCorrectionFingerprintSql = `SELECT md5(string_agg(pg_get_functiondef(p.oid),'' ORDER BY p.oid) ||
  coalesce((SELECT string_agg(pg_get_triggerdef(t.oid),'' ORDER BY t.oid) FROM pg_trigger t
    WHERE NOT t.tgisinternal AND (t.tgrelid=to_regclass('public.scheduled_closure_corrections') OR
    t.tgname='zz_corrected_service_admission' OR position('scheduled_correction_permits' in pg_get_functiondef(t.tgfoid))>0)),'')) AS hash
  FROM pg_proc p WHERE p.oid IN (
    SELECT DISTINCT tgfoid FROM pg_trigger t WHERE NOT t.tgisinternal AND
    (tgrelid=to_regclass('public.scheduled_closure_corrections') OR
     tgname='zz_corrected_service_admission' OR
     position('scheduled_correction_permits' in pg_get_functiondef(tgfoid))>0))
    OR p.oid=to_regprocedure('public.scheduled_correction_permits(text,text,jsonb,jsonb)')`;

export const scheduledCorrectionReadySql = `SELECT
  EXISTS(SELECT 1 FROM public.scheduled_correction_installation
    WHERE id=1 AND guard_hash=(${scheduledCorrectionFingerprintSql}))
  AND NOT EXISTS(SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgenabled<>'O'
    AND (tgrelid=to_regclass('public.scheduled_closure_corrections') OR
     tgname='zz_corrected_service_admission' OR
     position('scheduled_correction_permits' in pg_get_functiondef(tgfoid))>0)) AS ready`;

export async function scheduledCorrectionStatus(client: PoolClient): Promise<{ ready: boolean; code?: CorrectionSetupCode }> {
  const installed = await client.query(`SELECT to_regclass('public.scheduled_closure_corrections') IS NOT NULL
    AND to_regclass('public.scheduled_correction_installation') IS NOT NULL AS present`);
  if (!installed.rows[0]?.present) return { ready: false, code: "managed_schema_missing" };
  const disabled = await client.query(`SELECT EXISTS(SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgenabled<>'O'
    AND (tgrelid=to_regclass('public.scheduled_closure_corrections') OR tgname='zz_corrected_service_admission'
      OR position('scheduled_correction_permits' in pg_get_functiondef(tgfoid))>0)) AS disabled`);
  if (disabled.rows[0]?.disabled) return { ready: false, code: "binding_disabled" };
  const marker = await client.query("SELECT count(*)::int AS n FROM public.scheduled_correction_installation");
  if (marker.rows[0]?.n) return marker.rows[0].n === 1 && (await client.query(scheduledCorrectionReadySql)).rows[0]?.ready === true
    ? { ready: true } : { ready: false, code: "fingerprint_changed" };
  const partial = await client.query(`SELECT to_regprocedure('public.scheduled_correction_permits(text,text,jsonb,jsonb)') IS NOT NULL
    OR to_regprocedure('public.guard_scheduled_correction_audit()') IS NOT NULL
    OR to_regprocedure('public.guard_corrected_service_admission()') IS NOT NULL
    OR EXISTS(SELECT 1 FROM pg_trigger WHERE NOT tgisinternal
      AND tgname IN ('zz_corrected_service_admission','scheduled_correction_audit_guard')) AS partial`);
  if (partial.rows[0]?.partial) return { ready: false, code: "partial_installation" };
  const predecessor = await client.query(`SELECT to_regprocedure('public.guard_quote_commercial_write()') IS NOT NULL
    AND to_regprocedure('public.guard_confirmed_service_link()') IS NOT NULL
    AND to_regprocedure('public.protect_service_confirmation_intent()') IS NOT NULL AS ready`);
  return { ready: false, code: predecessor.rows[0]?.ready ? "installation_missing" : "predecessor_missing" };
}

export async function scheduledCorrectionReady(client: PoolClient) {
  return (await scheduledCorrectionStatus(client)).ready;
}

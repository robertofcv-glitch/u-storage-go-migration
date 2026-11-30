import type { PoolClient } from "pg";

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

export async function scheduledCorrectionReady(client: PoolClient) {
  const installed = await client.query(`SELECT to_regclass('public.scheduled_closure_corrections') IS NOT NULL
    AND to_regclass('public.scheduled_correction_installation') IS NOT NULL AS present`);
  if (!installed.rows[0]?.present) return false;
  return (await client.query(scheduledCorrectionReadySql)).rows[0]?.ready === true;
}

/** Only for the marker-verified loopback launch rehearsal, never production.
 * Legacy guard migrations can destroy later correction/cleanup wrappers.
 * Presence (even drifted/partial presence) freezes replay, not just readiness:
 * no automatic repair, marker reset or authorization to correct records. */
export async function previewGuardReplayFrozen(client) {
  const { rows: [row] } = await client.query(`SELECT
    to_regprocedure('public.scheduled_correction_permits(text,text,jsonb,jsonb)') IS NOT NULL
    OR to_regprocedure('public.quote_test_cleanup_ready()') IS NOT NULL AS protected,
    to_regclass('public.scheduled_correction_installation') IS NOT NULL AS marker`);
  if (row.protected) return true;
  return row.marker && (await client.query("SELECT 1 FROM public.scheduled_correction_installation LIMIT 1")).rowCount > 0;
}

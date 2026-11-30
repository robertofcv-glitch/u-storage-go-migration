import { scheduledCorrectionReadySql } from "../services/scheduledCorrectionContract";

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;
export const manualRetentionRegistryBefore = "b19af66640c5d4ef105690627995c2c0";
export const manualRetentionRegistryAfter = "40f1b26b601cde56aeeb34e8c50c7171";
export const manualRetentionAnchor = "('sourcing_commands','id','quote_id','quotes','retain'),";
export const manualRetentionAddition = "\n ('manual_sourcing_commands','id','quote_id','quotes','retain'),";

/** Generates operator-reviewed text only. Does not connect or install at startup. */
export function createManualSourcingRetentionPackage(options = {
  database: "neondb", role: "neondb_owner",
  beforeHash: "653dc3d77cdfe9fefb732af7dea91652",
  afterHash: "78bcd8e11448a25a6480c42ad0c20628",
}) {
  for (const hash of [options.beforeHash, options.afterHash]) {
    if (!/^[a-f0-9]{32}$/.test(hash)) throw new Error("Invalid reviewed contract hash");
  }
  return `-- RETAIN MANUAL SOURCING HISTORY. NO RECORD DELETION.
-- Execute ALL of this file in this project's Production SQL console.
-- Only the reviewed registry entry and its expected readiness hash change.
SET lock_timeout='5s';
SET statement_timeout='30s';
DO $manual_sourcing_retention$
DECLARE registry text; readiness text; repaired_registry text; repaired_readiness text; ready boolean;
BEGIN
 IF current_database()<>${literal(options.database)} OR current_user<>${literal(options.role)} THEN
   RAISE EXCEPTION 'Wrong database/role; repair refused';
 END IF;
 IF current_setting('statement_timeout')::interval NOT BETWEEN interval '1 millisecond' AND interval '30 seconds'
    OR current_setting('lock_timeout')::interval NOT BETWEEN interval '1 millisecond' AND interval '5 seconds' THEN
   RAISE EXCEPTION 'Run the complete package with bounded timeouts';
 END IF;
 PERFORM set_config('search_path','pg_catalog,public',true);
 PERFORM pg_advisory_xact_lock(hashtext('shared_dossier_install'));
 PERFORM pg_advisory_xact_lock(hashtext('production_test_cleanup_install_v1'));
 PERFORM pg_advisory_xact_lock(hashtext('scheduled-correction-install'));
 IF to_regclass('public.manual_sourcing_commands') IS NULL
    OR to_regprocedure('public.quote_test_cleanup_relations()') IS NULL
    OR to_regprocedure('public.quote_test_cleanup_ready()') IS NULL THEN
   RAISE EXCEPTION 'Missing existing manual sourcing/cleanup installation';
 END IF;
 IF public.platform_role_guard_contract() IS NOT TRUE OR public.quote_test_cleanup_ready() IS NOT TRUE THEN
   RAISE EXCEPTION 'Existing role/cleanup safeguards not ready';
 END IF;
 EXECUTE ${literal(scheduledCorrectionReadySql)} INTO ready;
 IF ready IS NOT TRUE THEN RAISE EXCEPTION 'Scheduled correction safeguards not ready'; END IF;
 SELECT pg_get_functiondef('public.quote_test_cleanup_relations()'::regprocedure),
        pg_get_functiondef('public.quote_test_cleanup_ready()'::regprocedure) INTO registry,readiness;
 IF md5(registry)=${literal(manualRetentionRegistryAfter)} AND md5(readiness)=${literal(options.afterHash)} THEN
   RAISE NOTICE 'Manual sourcing retention already verified. No records changed.';
   RETURN;
 END IF;
 IF md5(registry)<>${literal(manualRetentionRegistryBefore)} OR md5(readiness)<>${literal(options.beforeHash)} THEN
   RAISE EXCEPTION 'Unreviewed registry/readiness definitions; repair refused';
 END IF;
 repaired_registry:=replace(registry,${literal(manualRetentionAnchor)},${literal(manualRetentionAnchor + manualRetentionAddition)});
 repaired_readiness:=replace(readiness,${literal(manualRetentionRegistryBefore)},${literal(manualRetentionRegistryAfter)});
 IF md5(repaired_registry)<>${literal(manualRetentionRegistryAfter)}
    OR md5(repaired_readiness)<>${literal(options.afterHash)} THEN
   RAISE EXCEPTION 'Repair differs from reviewed retention-only change';
 END IF;
 EXECUTE repaired_registry;
 EXECUTE repaired_readiness;
 IF public.quote_test_cleanup_ready() IS NOT TRUE THEN
   RAISE EXCEPTION 'Safeguard verification failed; entire repair rolled back';
 END IF;
 RAISE NOTICE 'Manual sourcing receipts retained. Safeguards verified. No records deleted.';
END $manual_sourcing_retention$;
RESET lock_timeout;
RESET statement_timeout;
`;
}

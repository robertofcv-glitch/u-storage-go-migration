import { scheduledCorrectionReadySql } from "../services/scheduledCorrectionContract";

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;
const oldRegistryHash = "2b1517b210b381541452b172c7678b34";
const retainedRegistryHash = "b19af66640c5d4ef105690627995c2c0";

/** Text only. Never connects, installs at startup, or changes business records.
 * Production defaults pin the independently inspected, already installed
 * contract. Test overrides must be obtained from an isolated fixture.
 */
export function createCleanupRetentionConsolePackage(options: {
  database: string; role: string; beforeHash: string; afterHash: string;
} = {
  database: "neondb", role: "neondb_owner",
  beforeHash: "22c3a76c33181858ba16a0013a46afe2",
  afterHash: "653dc3d77cdfe9fefb732af7dea91652",
}) {
  for (const hash of [options.beforeHash, options.afterHash]) {
    if (!/^[a-f0-9]{32}$/.test(hash)) throw new Error("Invalid reviewed contract hash");
  }
  return `-- RETAINED FILE INVENTORY COMPATIBILITY REPAIR ONLY.
-- Run ALL of this file in this project's Production SQL console.
-- No quotes, services, payments, roles, history, tables or triggers are changed.
-- Changes exactly one expected registry fingerprint in the installed readiness function.
SET lock_timeout='5s';
SET statement_timeout='30s';
DO $cleanup_retention_repair$
DECLARE definition text; repaired text; ready boolean;
BEGIN
 IF current_database()<>${literal(options.database)} OR current_user<>${literal(options.role)} THEN
   RAISE EXCEPTION 'Wrong database/role; repair refused';
 END IF;
 IF current_setting('statement_timeout')::interval NOT BETWEEN interval '1 millisecond' AND interval '30 seconds'
    OR current_setting('lock_timeout')::interval NOT BETWEEN interval '1 millisecond' AND interval '5 seconds' THEN
   RAISE EXCEPTION 'Run the complete package with its bounded timeouts';
 END IF;
 PERFORM set_config('search_path','pg_catalog,public',true);
 PERFORM pg_advisory_xact_lock(hashtext('shared_dossier_install'));
 PERFORM pg_advisory_xact_lock(hashtext('production_test_cleanup_install_v1'));
 PERFORM pg_advisory_xact_lock(hashtext('scheduled-correction-install'));
 IF to_regclass('public.dossier_binary_objects') IS NULL
    OR to_regprocedure('public.quote_test_cleanup_ready()') IS NULL
    OR to_regprocedure('public.quote_test_cleanup_relations()') IS NULL THEN
   RAISE EXCEPTION 'Missing existing retention/cleanup installation; repair refused';
 END IF;
 IF md5(pg_get_functiondef('public.quote_test_cleanup_relations()'::regprocedure))<>${literal(retainedRegistryHash)} THEN
   RAISE EXCEPTION 'Unreviewed cleanup registry; repair refused';
 END IF;
 IF public.platform_role_guard_contract() IS NOT TRUE THEN
   RAISE EXCEPTION 'Current-role safeguards not ready; repair refused';
 END IF;
 EXECUTE ${literal(scheduledCorrectionReadySql)} INTO ready;
 IF ready IS NOT TRUE THEN
   RAISE EXCEPTION 'Scheduled correction safeguards not ready; repair refused';
 END IF;
 SELECT pg_get_functiondef('public.quote_test_cleanup_ready()'::regprocedure) INTO definition;
 IF md5(definition)=${literal(options.afterHash)} THEN
   IF public.quote_test_cleanup_ready() IS NOT TRUE THEN
     RAISE EXCEPTION 'Previously repaired cleanup contract has other drift; repair refused';
   END IF;
   RAISE NOTICE 'Retention repair already verified. No records changed.';
   RETURN;
 END IF;
 IF md5(definition)<>${literal(options.beforeHash)} THEN
   RAISE EXCEPTION 'Unreviewed cleanup readiness contract; repair refused';
 END IF;
 repaired:=replace(definition,${literal(oldRegistryHash)},${literal(retainedRegistryHash)});
 IF md5(repaired)<>${literal(options.afterHash)} THEN
   RAISE EXCEPTION 'Repair differs from reviewed one-fingerprint change';
 END IF;
 EXECUTE repaired;
 IF public.quote_test_cleanup_ready() IS NOT TRUE THEN
   RAISE EXCEPTION 'Other cleanup safeguard drift; entire repair rolled back';
 END IF;
 RAISE NOTICE 'Retained file inventory recognized; cleanup safeguards verified. No records deleted.';
END $cleanup_retention_repair$;
RESET lock_timeout;
RESET statement_timeout;
`;
}

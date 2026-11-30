import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createTestCleanupConsolePackage } from "./testCleanupConsolePackage";
import {
  scheduledCorrectionFingerprintSql, scheduledCorrectionReadySql,
} from "../services/scheduledCorrectionContract";

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;

/** Text generation only: no database imports, connections, business writes or
 * schema repair. The operator installs after the approved managed-schema release. */
export async function createClosedQuoteConsolePackage(
  target = { database: "neondb", role: "neondb_owner" },
) {
  const cleanup = await createTestCleanupConsolePackage(target);
  const correction = await readFile("migrations/0096_scheduled_closure_correction.sql", "utf8");
  if (/\b(?:CREATE|ALTER|DROP)\s+TABLE\b/i.test(cleanup + correction)) {
    throw new Error("Console installation cannot change managed tables");
  }
  const sourceHash = createHash("sha256").update(correction).digest("hex");
  return `-- CLOSED-QUOTE SAFEGUARD INSTALLATION ONLY. NO RECORD DELETION OR CORRECTION.
-- Target: this project's Production environment, ${target.database} / ${target.role}.
-- Publish the prepared main source/schema, then independently verify prerequisites.
-- Run this entire package only after exact-target approval. Never run a fragment.
-- Cleanup is installed before correction, in ONE atomic statement.
SET lock_timeout='5s';
SET statement_timeout='120s';
DO $closed_quote_install$
DECLARE ready boolean; marker_count integer;
BEGIN
 IF current_database()<>${literal(target.database)} OR current_user<>${literal(target.role)} THEN
   RAISE EXCEPTION 'Wrong database/role; no installation performed';
 END IF;
 IF current_setting('statement_timeout')::interval NOT BETWEEN interval '1 millisecond' AND interval '120 seconds'
    OR current_setting('lock_timeout')::interval NOT BETWEEN interval '1 millisecond' AND interval '5 seconds' THEN
   RAISE EXCEPTION 'Run the complete package with its bounded timeouts';
 END IF;
 PERFORM set_config('search_path','pg_catalog,public',true);
 PERFORM pg_advisory_xact_lock(hashtext('production_test_cleanup_install_v1'));
 PERFORM pg_advisory_xact_lock(hashtext('service_first_allocation_install'));
 PERFORM pg_advisory_xact_lock(hashtext('scheduled-correction-install'));
 IF to_regclass('public.scheduled_closure_corrections') IS NULL OR
    to_regclass('public.scheduled_correction_installation') IS NULL THEN
   RAISE EXCEPTION 'Missing correction audit tables; publish the managed schema first';
 END IF;
 SELECT count(*) INTO marker_count FROM public.scheduled_correction_installation;
 IF marker_count>0 THEN
   EXECUTE ${literal(scheduledCorrectionReadySql)} INTO ready;
   IF marker_count<>1 OR ready IS NOT TRUE THEN
     RAISE EXCEPTION 'Scheduled correction guard drift requires review';
   END IF;
 ELSE
   IF to_regprocedure('public.scheduled_correction_permits(text,text,jsonb,jsonb)') IS NOT NULL
      OR to_regprocedure('public.guard_scheduled_correction_audit()') IS NOT NULL
      OR to_regprocedure('public.guard_corrected_service_admission()') IS NOT NULL
      OR EXISTS(SELECT 1 FROM pg_trigger WHERE NOT tgisinternal
        AND tgname IN ('zz_corrected_service_admission','scheduled_correction_audit_guard')) THEN
     RAISE EXCEPTION 'Partial scheduled correction installation requires review';
   END IF;
 END IF;
 -- Includes its original history, role, receipt-predecessor and binding checks.
 -- Failure anywhere below also rolls back all earlier cleanup restoration.
 EXECUTE ${literal(cleanup)};
 PERFORM set_config('lock_timeout','5s',true);
 PERFORM set_config('statement_timeout','120s',true);
 IF marker_count=0 THEN
   EXECUTE ${literal(correction)};
   INSERT INTO public.scheduled_correction_installation(id,source_hash,guard_hash)
     SELECT 1,${literal(sourceHash)},hash FROM (${scheduledCorrectionFingerprintSql}) fingerprint;
 END IF;
 EXECUTE ${literal(scheduledCorrectionReadySql)} INTO ready;
 IF ready IS NOT TRUE OR public.quote_test_cleanup_ready() IS NOT TRUE
    OR public.platform_role_guard_contract() IS NOT TRUE THEN
   RAISE EXCEPTION 'Combined safeguard verification failed; all installation changes rolled back';
 END IF;
 RAISE NOTICE 'Cleanup and scheduled-correction safeguards verified. No quotes or services changed.';
END $closed_quote_install$;
RESET lock_timeout;
RESET statement_timeout;
`;
}

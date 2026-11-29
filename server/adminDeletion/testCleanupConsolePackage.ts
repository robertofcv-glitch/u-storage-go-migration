import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { cleanupRepairGuards, cleanupRepairBindings, cleanupRepairColumns } from "./testCleanupRepairManifest";

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;

/**
 * Creates a functions/triggers-only SQL-console artifact, never connects to a
 * database. Structural production changes remain owned by Publish. Explicit
 * installation approval and the reviewed release are operator prerequisites.
 */
export async function createTestCleanupConsolePackage(
  target = { database: "neondb", role: "neondb_owner" },
) {
  if (![target.database, target.role].every(value => /^[a-zA-Z0-9_]+$/.test(value))) {
    throw new Error("Invalid reviewed database target");
  }
  const definitions = [];
  for (const guard of cleanupRepairGuards) {
    const source = await readFile(`migrations/${guard.file}`, "utf8");
    const definition = source.match(new RegExp(`CREATE OR REPLACE FUNCTION ${guard.name}\\([^]*?AS \\$\\$([^]*?)\\$\\$;`));
    if (!definition || createHash("md5").update(definition[1]).digest("hex") !== guard.hash) {
      throw new Error(`Reviewed guard source changed: ${guard.name}`);
    }
    const args = "args" in guard ? guard.args : "";
    definitions.push(`(${literal(`public.${guard.name}(${args})`)},${literal(guard.hash)},${literal(args ? "void" : "trigger")},
      ${literal(definition[0].replace(`FUNCTION ${guard.name}(`, `FUNCTION public.${guard.name}(`))})`);
  }
  const guards = definitions.join(",\n");
  const bindings = cleanupRepairBindings.map(([table, name, fn, type, events]) =>
    `(${literal(table)},${literal(name)},${literal(fn)},${type},${literal(events)})`).join(",\n");
  const columns = Object.entries(cleanupRepairColumns).flatMap(([table, names]) =>
    names.map(name => `(${literal(table)},${literal(name)})`)).join(",\n");
  const historySource = await readFile("server/adminDeletion/historyRetention.ts", "utf8");
  const historyQuery = historySource.match(/client\.query\(`([\s\S]*?)`\)/)?.[1];
  if (!historyQuery) throw new Error("Reviewed history query unavailable");
  const migration = await readFile("migrations/0090_production_test_cleanup.sql", "utf8");
  return `-- REVIEWED PACKAGE FOR ${target.database} / ${target.role}.
-- Do not run until the reviewed application release and structural prerequisites
-- are confirmed and the owner approves this exact package. No record deletion.
-- Run ALL statements. The DO statement is the single atomic installation:
-- selecting it alone without bounded session timeouts fails before any changes.
SET lock_timeout='5s';
SET statement_timeout='120s';
DO $cleanup_install$
DECLARE r record; installed record; ready boolean;
BEGIN
 IF current_database()<>${literal(target.database)} OR current_user<>${literal(target.role)} THEN
   RAISE EXCEPTION 'Wrong database/role; no installation performed';
 END IF;
 IF current_setting('statement_timeout')::interval<=interval '0' OR
    current_setting('statement_timeout')::interval>interval '120 seconds' OR
    current_setting('lock_timeout')::interval<=interval '0' OR
    current_setting('lock_timeout')::interval>interval '5 seconds' THEN
   RAISE EXCEPTION 'Run the complete package with its bounded timeouts';
 END IF;
 PERFORM set_config('search_path','pg_catalog,public',true);
 PERFORM pg_advisory_xact_lock(hashtext('production_test_cleanup_install_v1'));
 PERFORM pg_advisory_xact_lock(hashtext('service_first_allocation_install'));
 IF (${historyQuery}) IS NOT TRUE THEN RAISE EXCEPTION 'Retained history prerequisite differs'; END IF;
 IF to_regprocedure('public.platform_lock_authority(text,text,text[])') IS NULL OR
    to_regprocedure('public.platform_role_guard_contract()') IS NULL THEN
   RAISE EXCEPTION 'Current-role prerequisites absent; no roles repaired';
 END IF;
 EXECUTE 'SELECT public.platform_role_guard_contract()' INTO ready;
 IF ready IS NOT TRUE THEN RAISE EXCEPTION 'Current-role contract differs'; END IF;
 IF to_regprocedure('public.quote_test_cleanup_ready()') IS NOT NULL THEN
   EXECUTE 'SELECT public.quote_test_cleanup_ready()' INTO ready;
   IF ready IS TRUE THEN
     RAISE NOTICE 'Cleanup safeguards already verified; no objects rewritten';
     RETURN;
   END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND (starts_with(p.proname,'quote_test_cleanup_')
     OR starts_with(p.proname,'guard_test_cleanup_')))
   OR EXISTS(SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
     JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal
       AND starts_with(t.tgname,'test_cleanup_')) THEN
   RAISE EXCEPTION 'Partial or drifted cleanup contract; separate review required';
 END IF;
 FOR r IN SELECT * FROM (VALUES ${columns}) AS required(tab,col) LOOP
   IF NOT EXISTS(SELECT 1 FROM information_schema.columns
     WHERE table_schema='public' AND table_name=r.tab AND column_name=r.col) THEN
     RAISE EXCEPTION 'Missing structural prerequisite %.%; use the approved schema release',r.tab,r.col;
   END IF;
 END LOOP;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.guard_quote_receipt()'))
   IS DISTINCT FROM '24d746b8fef3dd64c098be54132a2825' THEN
   RAISE EXCEPTION 'Receipt policy changed since target review; no financial guard overwritten';
 END IF;
 FOR r IN SELECT * FROM (VALUES ${guards}) AS reviewed(signature,hash,result,ddl) LOOP
   SELECT md5(p.prosrc) AS hash,p.prosecdef,p.prokind,l.lanname,p.prorettype::regtype::text AS result
     INTO installed FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
     WHERE p.oid=to_regprocedure(r.signature);
   IF FOUND AND (installed.hash<>r.hash OR installed.prosecdef OR installed.prokind<>'f'
     OR installed.lanname<>'plpgsql' OR installed.result<>r.result) THEN
     RAISE EXCEPTION 'Unreviewed predecessor %',r.signature;
   END IF;
 END LOOP;
 FOR r IN SELECT * FROM (VALUES ${bindings}) AS reviewed(tab,name,fn,kind,events) LOOP
   SELECT t.tgfoid=to_regprocedure('public.'||r.fn||'()') AND t.tgenabled='O' AND t.tgtype=r.kind
     AND t.tgnargs=0 AND t.tgqual IS NULL AND NOT t.tgisinternal
     AND cardinality(t.tgattr::smallint[])=0 AND NOT t.tgdeferrable
     AND NOT t.tginitdeferred AND t.tgconstraint=0 AS valid INTO installed
     FROM pg_trigger t WHERE t.tgrelid=to_regclass('public.'||r.tab) AND t.tgname=r.name;
   IF FOUND AND installed.valid IS NOT TRUE THEN RAISE EXCEPTION 'Unreviewed trigger %.%',r.tab,r.name; END IF;
 END LOOP;
 FOR r IN SELECT * FROM (VALUES ${guards}) AS reviewed(signature,hash,result,ddl) LOOP
   IF to_regprocedure(r.signature) IS NULL THEN EXECUTE r.ddl; END IF;
 END LOOP;
 FOR r IN SELECT * FROM (VALUES ${bindings}) AS reviewed(tab,name,fn,kind,events) LOOP
   IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('public.'||r.tab) AND tgname=r.name) THEN
     EXECUTE format('CREATE TRIGGER %I BEFORE %s ON public.%I FOR EACH ROW EXECUTE FUNCTION public.%I()',
       r.name,r.events,r.tab,r.fn);
   END IF;
 END LOOP;
 -- Same reviewed migration, advisory lock and commit-blocking readiness as the
 -- explicit TypeScript installer, inside ONE atomic console statement.
 EXECUTE ${literal(migration)};
 EXECUTE 'SELECT public.quote_test_cleanup_ready() AND public.platform_role_guard_contract()' INTO ready;
 IF ready IS NOT TRUE OR (${historyQuery}) IS NOT TRUE THEN
   RAISE EXCEPTION 'Installation verification failed; all changes rolled back';
 END IF;
 RAISE NOTICE 'Cleanup safeguards verified; no opportunities deleted';
END $cleanup_install$;
RESET lock_timeout;
RESET statement_timeout;
`;
}

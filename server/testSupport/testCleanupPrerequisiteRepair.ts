import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import { quoteHistoryRetentionReady } from "../adminDeletion/historyRetention";
import { testCleanupRoleReady } from "../adminDeletion/testCleanup";
import { assertIsolatedTestTarget } from "./databaseTarget";
import { cleanupRepairGuards as guards, cleanupRepairBindings as bindings,
  cleanupRepairColumns as requiredColumns } from "../adminDeletion/testCleanupRepairManifest";

/**
 * Rehearsal ONLY. There is no route, startup hook, schema installer or production
 * connection runner. Removing the isolation gate requires a separately reviewed
 * production installation path and exact-target approval.
 */
// Structural changes belong to the schema/Publish flow, not this guard repair.
// Include every column consumed by the extracted bodies and the missing
// sidecars' command identity; this does not claim complete schema/FK parity.

export async function rehearseTestCleanupPrerequisiteRepair(client: PoolClient) {
  assertIsolatedTestTarget(process.env);
  // Also bind the supplied client to the runner's database, not just the env.
  const { rows: [target] } = await client.query(`SELECT current_database() AS name,
    current_user AS role, host(inet_server_addr()) AS address, inet_server_port() AS port`);
  const expected = new URL(process.env.TEST_DATABASE_URL!);
  if (target.name !== expected.pathname.slice(1) || target.role !== "fixture_runner" ||
    target.address !== "127.0.0.1" || target.port !== Number(expected.port)) {
    throw new Error("Guard repair rehearsal requires the exact isolated client");
  }
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout='5s'");
    await client.query("SET LOCAL statement_timeout='120s'");
    await client.query("SET LOCAL search_path=pg_catalog,public");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('production_test_cleanup_install_v1'))");
    if (!await quoteHistoryRetentionReady(client)) throw new Error("Reviewed retained-history prerequisite required");
    if (!await testCleanupRoleReady(client)) throw new Error("Reviewed current-role prerequisite required");
    const { rows: [cleanup] } = await client.query(`SELECT EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND (starts_with(p.proname,'quote_test_cleanup_')
        OR starts_with(p.proname,'guard_test_cleanup_'))) AS present`);
    if (cleanup.present) throw new Error("Cleanup contract already present; separate repair review required");
    const columns = (await client.query(`SELECT table_name,column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name=ANY($1::text[])`, [Object.keys(requiredColumns)])).rows;
    for (const [table, names] of Object.entries(requiredColumns)) {
      for (const name of names) {
        if (!columns.some(row => row.table_name === table && row.column_name === name)) {
          throw new Error(`Structural prerequisite missing: ${table}.${name}; use reviewed schema flow`);
        }
      }
    }
    const receipt = (await client.query(`SELECT md5(prosrc) AS hash FROM pg_proc
      WHERE oid=to_regprocedure('public.guard_quote_receipt()')`)).rows[0];
    if (!["24d746b8fef3dd64c098be54132a2825", "0d6e3d9c25a3e9e9fdb0e740d4c5d313"].includes(receipt?.hash)) {
      throw new Error("Unreviewed receipt predecessor; financial repair review required");
    }
    // Validate all installed definitions and all named bindings BEFORE writing.
    const definitions = [];
    for (const guard of guards) {
      const args = "args" in guard ? guard.args : "";
      const signature = `public.${guard.name}(${args})`;
      const { rows: [installed] } = await client.query(`SELECT md5(p.prosrc) AS hash,
        p.prosecdef, p.prokind, l.lanname, p.prorettype::regtype::text AS returns
        FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
        WHERE p.oid=to_regprocedure($1)`, [signature]);
      if (installed && (installed.hash !== guard.hash || installed.prosecdef || installed.prokind !== "f" ||
        installed.lanname !== "plpgsql" || installed.returns !== (args ? "void" : "trigger"))) {
        throw new Error(`Unreviewed guard predecessor: ${guard.name}`);
      }
      const source = await readFile(`migrations/${guard.file}`, "utf8");
      const definition = source.match(new RegExp(
        `CREATE OR REPLACE FUNCTION ${guard.name}\\([^]*?AS \\$\\$([^]*?)\\$\\$;`,
      ));
      if (!definition || createHash("md5").update(definition[1]).digest("hex") !== guard.hash) {
        throw new Error(`Reviewed source changed: ${guard.name}`);
      }
      definitions.push({ signature, hash: guard.hash, missing: !installed,
        sql: definition[0].replace(`FUNCTION ${guard.name}(`, `FUNCTION public.${guard.name}(`) });
    }
    const missingBindings = [];
    for (const [table, name, fn, type, events] of bindings) {
      const { rows: [existing] } = await client.query(`SELECT
        t.tgfoid=to_regprocedure($3) AND t.tgenabled='O' AND t.tgtype=$4
        AND t.tgnargs=0 AND t.tgqual IS NULL AND NOT t.tgisinternal
        AND cardinality(t.tgattr::smallint[])=0 AND NOT t.tgdeferrable
        AND NOT t.tginitdeferred AND t.tgconstraint=0 AS valid
        FROM pg_trigger t WHERE t.tgrelid=to_regclass($1) AND t.tgname=$2`,
      [`public.${table}`, name, `public.${fn}()`, type]);
      if (existing && !existing.valid) throw new Error(`Unreviewed trigger predecessor: ${table}.${name}`);
      if (!existing) missingBindings.push({ table, name, fn, events });
    }
    for (const definition of definitions) if (definition.missing) await client.query(definition.sql);
    for (const { table, name, fn, events } of missingBindings) {
      // All interpolated identifiers/events are constants from the manifest.
      await client.query(`CREATE TRIGGER ${name} BEFORE ${events} ON public.${table}
        FOR EACH ROW EXECUTE FUNCTION public.${fn}()`);
    }
    for (const { signature, hash } of definitions) {
      if ((await client.query("SELECT md5(prosrc)=$2 AS valid FROM pg_proc WHERE oid=to_regprocedure($1)",
        [signature, hash])).rows[0]?.valid !== true) throw new Error(`Guard verification failed: ${signature}`);
    }
    if (!await quoteHistoryRetentionReady(client) || !await testCleanupRoleReady(client)) {
      throw new Error("Independent prerequisites changed during repair");
    }
    if ((await client.query("SELECT md5(prosrc) AS hash FROM pg_proc WHERE oid=to_regprocedure('public.guard_quote_receipt()')"))
      .rows[0]?.hash !== receipt.hash) throw new Error("Receipt policy changed during repair");
    await client.query("COMMIT");
    return definitions.some(item => item.missing) || missingBindings.length ? "installed" : "ready";
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

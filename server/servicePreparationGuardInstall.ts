import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool, type PoolClient } from "pg";
import { logEvent } from "./privateLogging";
import { sql } from "drizzle-orm";

export const SERVICE_PREPARATION_GUARD_SOURCES = [
  "0063_commercial_outcomes.sql", "0092_service_subsection_completion.sql",
] as const;
const fail = (code: string) => Object.assign(new Error(code), { code });
let sources: Promise<{ predecessor: string; current: string; statement: string }> | undefined;

/** Extract only the owner-approved function, never replay either migration. */
export function servicePreparationGuardSources() {
  return sources ??= (async () => {
    const directory = process.env.NODE_ENV === "production"
      ? path.resolve("dist/service-preparation") : path.resolve("migrations");
    const extract = async (file: string) => {
      const source = await readFile(path.join(directory, file), "utf8")
        .catch(() => { throw fail("SERVICE_PREPARATION_INSTALL_SOURCE"); });
      const match = source.match(/CREATE OR REPLACE FUNCTION guard_commercial_physical_completion\(\) RETURNS trigger LANGUAGE plpgsql AS \$\$([\s\S]*?)\$\$;/);
      if (!match) throw fail("SERVICE_PREPARATION_INSTALL_SOURCE");
      return { body: match[1], statement: match[0] };
    };
    const [old, current] = await Promise.all(SERVICE_PREPARATION_GUARD_SOURCES.map(extract));
    return { predecessor: old.body, current: current.body, statement: current.statement };
  })();
}

const ROUTINE = `SELECT p.prosrc, l.lanname, p.provolatile, p.prosecdef,
  p.proconfig, p.pronargs, p.proretset, p.proleakproof, p.prokind,
  p.prorettype::regtype::text AS result
  FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
  WHERE p.oid=to_regprocedure('public.guard_commercial_physical_completion()')`;
const matches = (routine: any, body: string) => !!routine &&
  routine.prosrc === body && routine.lanname === "plpgsql" &&
  routine.provolatile === "v" && routine.prosecdef === false &&
  routine.proconfig === null && routine.pronargs === 0 &&
  routine.proretset === false && routine.proleakproof === false &&
  routine.prokind === "f" && routine.result === "trigger";
const PREREQUISITES = `SELECT
  to_regprocedure('public.commercial_outcome_actor_allowed(character varying)') IS NOT NULL AND
  NOT EXISTS (
    SELECT 1 FROM (VALUES
      ('operational_services','id'),('operational_services','quote_id'),
      ('operational_services','stage'),('operational_services','started_at'),
      ('service_preparations','service_id'),('service_preparations','approvals'),
      ('service_preparations','departed_at'),('service_preparations','working_details'),
      ('service_physical_completions','service_id'),('service_physical_completions','quote_id'),
      ('service_physical_completions','actor_id'),('service_physical_completions','evidence_reference')
    ) required(relation, column_name)
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_attribute a
      WHERE a.attrelid=to_regclass('public.'||required.relation)
        AND a.attname=required.column_name AND a.attnum>0 AND NOT a.attisdropped
    )
  ) AS ready`;
const TRIGGER = `SELECT count(*)::int AS count FROM pg_trigger
  WHERE tgrelid=to_regclass('public.service_physical_completions')
    AND tgname='commercial_physical_completion_guard' AND NOT tgisinternal
    AND tgenabled='O' AND tgtype=7 AND tgqual IS NULL AND tgnargs=0
    AND tgconstraint=0
    AND tgfoid=to_regprocedure('public.guard_commercial_physical_completion()')`;

/** Read only: compatibility is not permission to install a newer workflow. */
export async function physicalCompletionGuardReady(tx: any, mode: "legacy" | "subsection" | "protocol2") {
  const sources = await Promise.all([servicePreparationGuardSources(),
    (await import("./serviceHandoffGuardInstall")).handoffGuardSources()]).catch(() => null);
  if (!sources) return false;
  const [reviewed, handoff] = sources;
  const successor = handoff[1].body;
  const progression = await (await import("./servicePhysicalProgressionInstall")).physicalProgressionSources()
    .then(sources => sources[0].body).catch(() => null);
  const routine = (await tx.execute(sql.raw(ROUTINE))).rows[0];
  const bodies = mode === "protocol2" ? [successor]
    : mode === "subsection" ? [reviewed.current, successor] : [reviewed.predecessor, reviewed.current, successor];
  return [...bodies, ...(progression ? [progression] : [])].some(body => matches(routine, body)) &&
    (await tx.execute(sql.raw(TRIGGER))).rows[0]?.count === 1;
}

/** Approved for the next Publish: installs once; later starts only verify.
 * Never connects until called. Uses only the runtime database URL, not another
 * environment's credentials. A refusal leaves the installed protection intact.
 */
export async function ensureServicePreparationGuard(connectionString = process.env.DATABASE_URL):
  Promise<"ready" | "installed" | "failed"> {
  if (!connectionString) {
    logEvent("service.preparation_guard_install", { result: "failed" }, "warn");
    return "failed";
  }
  const writer = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000 });
  writer.on("error", error => logEvent("service.preparation_guard_install", { result: "failed", error }, "warn"));
  let client: PoolClient | undefined;
  try {
    const reviewed = await servicePreparationGuardSources();
    client = await writer.connect();
    await client.query("BEGIN");
    try {
      await client.query("SET LOCAL lock_timeout='5s'");
      await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SET LOCAL search_path=public,pg_catalog");
      await client.query("SELECT pg_advisory_xact_lock(hashtext('service_subsection_guard_install'))");
      if (!(await client.query(PREREQUISITES)).rows[0]?.ready ||
          (await client.query(TRIGGER)).rows[0]?.count !== 1)
        throw fail("SERVICE_PREPARATION_INSTALL_PREREQUISITES");
      const routine = (await client.query(ROUTINE)).rows[0];
      // Recognize the separately installed successor, but NEVER install it
      // using the older startup approval.
      const successor = (await import("./serviceHandoffGuardInstall")).handoffGuardSources;
      const successorBody = await successor().then(sources => sources[1].body).catch(() => null);
      const progressionBody = await (await import("./servicePhysicalProgressionInstall")).physicalProgressionSources()
        .then(sources => sources[0].body).catch(() => null);
      const isProgression = !!progressionBody && matches(routine, progressionBody);
      const isSuccessor = !!successorBody && matches(routine, successorBody);
      const current = isProgression || isSuccessor || matches(routine, reviewed.current);
      if (!current && !matches(routine, reviewed.predecessor))
        throw fail("SERVICE_PREPARATION_INSTALL_DRIFT");
      if (!current) await client.query(reviewed.statement);
      if (!matches((await client.query(ROUTINE)).rows[0], isProgression ? progressionBody! : isSuccessor ? successorBody! : reviewed.current) ||
          (await client.query(TRIGGER)).rows[0]?.count !== 1)
        throw fail("SERVICE_PREPARATION_INSTALL_VERIFY");
      await client.query("COMMIT");
      const result = current ? "ready" : "installed";
      logEvent("service.preparation_guard_install", { result });
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  } catch (error) {
    logEvent("service.preparation_guard_install", { result: "failed", error }, "warn");
    return "failed";
  } finally {
    client?.release();
    await writer.end().catch(() => undefined);
  }
}

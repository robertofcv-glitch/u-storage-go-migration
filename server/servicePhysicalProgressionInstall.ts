import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { sql } from "drizzle-orm";

export const PHYSICAL_PROGRESSION_SOURCE = "0101_service_physical_progression.sql";
const names = ["guard_commercial_physical_completion", "guard_service_outcome", "check_service_completion_handoff"];
export async function physicalProgressionSources() {
  const folder = process.env.NODE_ENV === "production" ? "dist/service-preparation" : "migrations";
  const source = await readFile(path.resolve(folder, PHYSICAL_PROGRESSION_SOURCE), "utf8");
  return names.map(name => {
    const match = source.match(new RegExp(`CREATE OR REPLACE FUNCTION ${name}\\(\\) RETURNS trigger LANGUAGE plpgsql AS \\$\\$([\\s\\S]*?)\\$\\$;`));
    if (!match) throw new Error("SERVICE_PROGRESSION_INSTALL_SOURCE");
    return { name, body: match[1], statement: match[0] };
  });
}

const triggersReady = `SELECT count(*)::int=3 AS ready FROM pg_trigger t
  JOIN (VALUES
    ('service_physical_completions','commercial_physical_completion_guard','guard_commercial_physical_completion',7),
    ('operational_services','service_outcome_guard','guard_service_outcome',23),
    ('operational_services','service_completion_handoff','check_service_completion_handoff',21)
  ) expected(relation,name,routine,kind)
  ON t.tgrelid=to_regclass('public.'||expected.relation) AND t.tgname=expected.name
    AND t.tgfoid=to_regprocedure('public.'||expected.routine||'()') AND t.tgtype=expected.kind
  WHERE t.tgenabled='O' AND NOT t.tgisinternal AND t.tgqual IS NULL AND t.tgnargs=0`;

/** Missing or drifted setup cannot silently fall back to obsolete blockers. */
export async function servicePhysicalProgressionReady(tx: any): Promise<boolean> {
  try {
    for (const source of await physicalProgressionSources()) {
      const routine = (await tx.execute(sql`SELECT prosrc,prosecdef,proconfig FROM pg_proc
        WHERE oid=to_regprocedure(${"public." + source.name + "()"})`)).rows[0];
      if (routine?.prosrc !== source.body || routine.prosecdef || routine.proconfig !== null) return false;
    }
    return (await tx.execute(sql.raw(triggersReady))).rows[0]?.ready === true;
  } catch { return false; }
}

/** Only reviewed function bodies; never replay migrations or change business data. */
export async function ensureServicePhysicalProgression(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error("SERVICE_PROGRESSION_DATABASE_REQUIRED");
  const sources = await physicalProgressionSources();
  const folder = process.env.NODE_ENV === "production" ? "dist/service-preparation" : "migrations";
  const predecessors = await Promise.all(["0063_commercial_outcomes.sql", "0092_service_subsection_completion.sql",
    "0099_service_preparation_handoff.sql"].map(file => readFile(path.resolve(folder, file), "utf8")));
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000 });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'; SET LOCAL search_path=public,pg_catalog");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('service_subsection_guard_install'))");
    if (!(await client.query(triggersReady)).rows[0]?.ready)
      throw new Error("SERVICE_PROGRESSION_INSTALL_PREREQUISITES");
    for (const source of sources) {
      const routine = (await client.query(`SELECT prosrc,provolatile,prosecdef,proconfig,proretset,proleakproof,prokind,
        l.lanname,p.prorettype::regtype::text AS result FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
        WHERE p.oid=to_regprocedure($1)`, [`public.${source.name}()`])).rows[0];
      const allowed = [source.body, ...predecessors.flatMap(text => {
        const match = text.match(new RegExp(`CREATE OR REPLACE FUNCTION ${source.name}\\(\\) RETURNS trigger LANGUAGE plpgsql AS \\$\\$([\\s\\S]*?)\\$\\$;`));
        return match ? [match[1]] : [];
      })];
      if (!routine || !allowed.includes(routine.prosrc) || routine.provolatile !== "v" || routine.prosecdef ||
          routine.proconfig !== null || routine.proretset || routine.proleakproof || routine.prokind !== "f" ||
          routine.lanname !== "plpgsql" || routine.result !== "trigger")
        throw new Error("SERVICE_PROGRESSION_INSTALL_DRIFT");
      if (routine.prosrc !== source.body) await client.query(source.statement);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); await pool.end(); }
}

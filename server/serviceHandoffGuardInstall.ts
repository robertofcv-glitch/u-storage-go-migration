import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { sql } from "drizzle-orm";

export const SERVICE_HANDOFF_SOURCES = ["0062_service_execution.sql", "0092_service_subsection_completion.sql", "0099_service_preparation_handoff.sql"] as const;
const signatures = ["invalidate_service_preparation(character varying,text,text)", "guard_commercial_physical_completion()", "invalidate_changed_service_evidence()"];
const functions = ["invalidate_service_preparation", "guard_commercial_physical_completion", "invalidate_changed_service_evidence"];
export async function handoffGuardSources() {
  const folder = process.env.NODE_ENV === "production" ? "dist/service-preparation" : "migrations";
  const [invalidation, completion, next] = await Promise.all(SERVICE_HANDOFF_SOURCES.map(file => readFile(path.resolve(folder, file), "utf8")));
  const extract = (source: string, name: string) => {
    const match = source.match(new RegExp(`CREATE OR REPLACE FUNCTION ${name}\\([\\s\\S]*?\\$\\$([\\s\\S]*?)\\$\\$;`));
    if (!match) throw new Error("SERVICE_HANDOFF_INSTALL_SOURCE");
    return { body: match[1], statement: match[0] };
  };
  return functions.map((name, i) => ({ ...extract(next, name), predecessor: extract(i === 1 ? completion : invalidation, name).body }));
}
const routineQuery = `SELECT prosrc,provolatile,prosecdef,proconfig,proretset,proleakproof,prokind,
  l.lanname FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang WHERE p.oid=to_regprocedure($1)`;
const matches = (r: any, body: string) => r?.prosrc === body && r.provolatile === "v" &&
  !r.prosecdef && r.proconfig === null && !r.proretset && !r.proleakproof && r.prokind === "f" && r.lanname === "plpgsql";
const HANDOFF_SCHEMA_READY = `SELECT
  to_regprocedure('public.commercial_outcome_actor_allowed(character varying)') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM (VALUES
      ('operational_services','id'),('operational_services','quote_id'),('operational_services','stage'),
      ('operational_services','started_at'),('operational_services','assignment_id'),
      ('service_preparations','service_id'),('service_preparations','version'),('service_preparations','working_details'),
      ('service_preparations','approvals'),('service_preparations','departed_at'),
      ('service_execution_receipts','service_id'),('service_execution_receipts','key'),
      ('service_execution_receipts','fingerprint'),('service_execution_receipts','result'),
      ('service_timeline_events','service_id'),('service_timeline_events','actor_id'),('service_timeline_events','metadata'),
      ('service_physical_completions','service_id'),('service_physical_completions','quote_id'),
      ('service_physical_completions','actor_id'),('service_physical_completions','evidence_reference')
    ) required(relation,column_name) WHERE NOT EXISTS (
      SELECT 1 FROM pg_attribute a WHERE a.attrelid=to_regclass('public.'||required.relation)
        AND a.attname=required.column_name AND a.attnum>0 AND NOT a.attisdropped)
  ) AS ready`;
const SOURCE_TRIGGERS_READY = `SELECT NOT EXISTS (
  SELECT 1 FROM (VALUES
    ('quotes','service_quote_scope_changed','invalidate_changed_service_evidence()'),
    ('quotes','service_quote_contact_changed','invalidate_changed_service_evidence()'),
    ('operational_services','service_snapshot_changed','invalidate_service_snapshot()'),
    ('dispatch_assignments','service_assignment_changed','invalidate_changed_service_evidence()'),
    ('assignment_vehicles','service_vehicle_links_changed','invalidate_changed_service_evidence()'),
    ('assignment_crews','service_personnel_links_changed','invalidate_changed_service_evidence()'),
    ('assignment_reservations','service_vehicle_reservation_changed','invalidate_changed_service_evidence()'),
    ('crew_assignment_reservations','service_personnel_reservation_changed','invalidate_changed_service_evidence()'),
    ('partner_vehicles','service_vehicle_eligibility_changed','invalidate_changed_service_evidence()'),
    ('partner_crews','service_personnel_eligibility_changed','invalidate_changed_service_evidence()'),
    ('mover_profiles','service_partner_eligibility_changed','invalidate_changed_service_evidence()'),
    ('truck_types','service_capacity_changed','invalidate_changed_service_evidence()'),
    ('companies','service_company_eligibility_changed','invalidate_changed_service_evidence()'),
    ('vehicle_availability_windows','service_vehicle_calendar_changed','invalidate_service_calendar()'),
    ('crew_availability_windows','service_personnel_calendar_changed','invalidate_service_calendar()'),
    ('partner_calendar_exceptions','service_company_calendar_changed','invalidate_service_calendar()')
  ) expected(relation, name, routine) WHERE NOT EXISTS (
    SELECT 1 FROM pg_trigger t WHERE t.tgrelid=to_regclass('public.'||expected.relation)
      AND t.tgname=expected.name AND t.tgfoid=to_regprocedure('public.'||expected.routine)
      AND t.tgenabled='O' AND NOT t.tgisinternal AND t.tgqual IS NULL)
  ) AS ready`;

/** Read-only capability probe; absent or drifted guards block only new handoffs. */
export async function serviceHandoffGuardReady(tx: any): Promise<boolean> {
  try {
    const sources = await handoffGuardSources();
    const progression = await (await import("./servicePhysicalProgressionInstall")).physicalProgressionSources()
      .then(sources => sources[0]).catch(() => null);
    if (!(await tx.execute(sql.raw(HANDOFF_SCHEMA_READY))).rows[0]?.ready) return false;
    for (let i = 0; i < sources.length; i++) {
      const result = await tx.execute(sql`SELECT prosrc,provolatile,prosecdef,proconfig,proretset,proleakproof,prokind,l.lanname
        FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang WHERE p.oid=to_regprocedure(${signatures[i]})`);
      if (!matches(result.rows[0], sources[i].body) && !(i === 1 && progression && matches(result.rows[0], progression.body))) return false;
    }
    if (!(await tx.execute(sql.raw(SOURCE_TRIGGERS_READY))).rows[0]?.ready) return false;
    const result = await tx.execute(sql`select exists(select 1 from pg_trigger
      where tgrelid=to_regclass('public.service_physical_completions')
      and tgname='commercial_physical_completion_guard' and tgenabled='O' and tgtype=7
      and tgfoid=to_regprocedure('public.guard_commercial_physical_completion()')
      and tgqual is null and tgnargs=0) and exists(select 1 from pg_attribute
        where attrelid=to_regclass('public.service_preparations') and attname='working_details'
        and not attisdropped) as ready`);
    return result.rows[0]?.ready === true;
  } catch {
    return false;
  }
}

/** Deliberately NOT called by startup. A separately reviewed rollout must opt in.
 * Installs exactly three reviewed functions, atomically; never replays migrations.
 */
export async function installServiceHandoffGuards(connectionString: string, approval: "reviewed_service_handoff_v2") {
  if (approval !== "reviewed_service_handoff_v2") throw new Error("SERVICE_HANDOFF_APPROVAL_REQUIRED");
  const sources = await handoffGuardSources();
  const progression = await (await import("./servicePhysicalProgressionInstall")).physicalProgressionSources()
    .then(sources => sources[0]).catch(() => null);
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'; SET LOCAL search_path=public,pg_catalog");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('service_subsection_guard_install'))");
    const prerequisite = await client.query(`select exists(select 1 from pg_attribute
      where attrelid=to_regclass('public.service_preparations') and attname='working_details' and not attisdropped)
      and exists(select 1 from pg_trigger where tgrelid=to_regclass('public.service_physical_completions')
        and tgname='commercial_physical_completion_guard' and tgenabled='O' and tgtype=7 and tgqual is null and tgnargs=0
        and tgfoid=to_regprocedure('public.guard_commercial_physical_completion()')) as ready`);
    if (!prerequisite.rows[0]?.ready) throw new Error("SERVICE_HANDOFF_PREREQUISITES");
    if (!(await client.query(HANDOFF_SCHEMA_READY)).rows[0]?.ready) throw new Error("SERVICE_HANDOFF_PREREQUISITES");
    if (!(await client.query(SOURCE_TRIGGERS_READY)).rows[0]?.ready) throw new Error("SERVICE_HANDOFF_PREREQUISITES");
    let changed = false;
    for (let i = 0; i < sources.length; i++) {
      const r = (await client.query(routineQuery, [signatures[i]])).rows[0];
      if (matches(r, sources[i].body) || (i === 1 && progression && matches(r, progression.body))) continue;
      if (!matches(r, sources[i].predecessor)) throw new Error("SERVICE_HANDOFF_GUARD_DRIFT");
      await client.query(sources[i].statement);
      changed = true;
    }
    await client.query("COMMIT");
    return changed ? "installed" : "ready";
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); await pool.end(); }
}

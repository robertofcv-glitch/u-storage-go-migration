import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool, type PoolClient } from "pg";
import { sql } from "drizzle-orm";
import { logEvent } from "./privateLogging";
import { installStartedQuoteLossGuard } from "./startedQuoteLossGuard";

export const MANUAL_LOSS_SOURCES = ["0020_quote_finance.sql", "0079_manual_quote_loss.sql"] as const;
type Routine = { prosrc: string; lanname: string; provolatile: string; prosecdef: boolean; proconfig: unknown; pronargs: number; result: string };
type Sources = { guard: string; ready: string; predecessor: string; guardStatement: string; readyStatement: string };
let sources: Promise<Sources> | undefined;
const installationError = (code: string, message: string) => Object.assign(new Error(message), { code });

/** Release assets are copied alongside the compiled server. Never download SQL
 * or replay the broader finance/authority migrations from this installer. */
export function manualLossSources(): Promise<Sources> {
  return sources ??= (async () => {
    const directory = process.env.NODE_ENV === "production"
      ? path.resolve(process.cwd(), "dist/manual-loss") : path.resolve(process.cwd(), "migrations");
    const [finance, manual] = await Promise.all(MANUAL_LOSS_SOURCES.map(file =>
      readFile(path.join(directory, file), "utf8").catch(() => {
        throw installationError("LOSS_INSTALL_SOURCE", "Reviewed manual-loss release assets are missing or unreadable; correct the release package and restart");
      })));
    const statement = (source: string, name: string) => {
      const match = source.match(new RegExp(`CREATE OR REPLACE FUNCTION ${name}\\(\\)[\\s\\S]*?AS \\$\\$([\\s\\S]*?)\\$\\$;`));
      if (!match) throw installationError("LOSS_INSTALL_SOURCE", "Reviewed manual-loss installation source is missing");
      return { statement: match[0], body: match[1] };
    };
    const guard = statement(manual, "guard_quote_closure_action");
    const ready = statement(manual, "quote_manual_loss_ready");
    // This is the exact 0020 predecessor after 0077's reviewed authorization-only
    // replacement. Legacy authority is deliberately NOT upgraded here.
    const predecessor = statement(finance, "guard_quote_closure_action").body.replace(
      /EXISTS\s*\(\s*SELECT 1 FROM users u JOIN admin_permissions p ON p.user_id\s*=\s*u.id\s+JOIN user_roles ur ON ur.user_id\s*=\s*u.id\s+WHERE u.id\s*=\s*actor AND u.is_active\s*=\s*true AND p.is_super_admin\s*=\s*true AND ur.role\s*=\s*'admin' AND ur.is_active\s*=\s*true\s*\)/gi,
      "platform_actor_has_permission(actor,'capability:quotes:supervise')");
    if (predecessor.includes("admin_permissions")) throw installationError("LOSS_INSTALL_SOURCE", "Reviewed manual-loss predecessor could not be verified");
    return { guard: guard.body, ready: ready.body, predecessor, guardStatement: guard.statement, readyStatement: ready.statement };
  })();
}

const ROUTINES = `SELECT p.proname, p.prosrc, l.lanname, p.provolatile, p.prosecdef,
  p.proconfig, p.pronargs, p.prorettype::regtype::text AS result
  FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
  WHERE p.oid IN (to_regprocedure('public.guard_quote_closure_action()'),
    to_regprocedure('public.quote_manual_loss_ready()'))`;
const PREREQUISITES = `SELECT
  to_regprocedure('public.platform_actor_has_permission(text,text)') IS NOT NULL AND
  to_regprocedure('public.platform_role_guard_contract()') IS NOT NULL AND
  to_regclass('public.quote_offer_payment_windows') IS NOT NULL AND
  to_regclass('public.quote_cancellations') IS NOT NULL AND
  to_regclass('public.quote_followup_attempts') IS NOT NULL AND
  NOT EXISTS (SELECT 1 FROM (VALUES ('guard_quote_commercial'),('quote_durable_audit')) required(name)
    WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid=to_regclass('public.quotes')
      AND t.tgname=required.name AND t.tgenabled='O' AND NOT t.tgisinternal)) AS ready`;
const TRIGGER = `SELECT t.tgenabled, t.tgtype, t.tgfoid='public.guard_quote_closure_action()'::regprocedure AS correct,
  t.tgqual IS NULL AS unconditional, t.tgnargs, cardinality(t.tgattr::smallint[]) AS attributes
  FROM pg_trigger t WHERE t.tgrelid=to_regclass('public.quotes')
    AND t.tgname='guard_quote_closure_action' AND NOT t.tgisinternal`;
function routineMatches(routine: Routine | undefined, body: string, language: string, volatility: string, result: string) {
  return !!routine && routine.prosrc === body && routine.lanname === language && routine.provolatile === volatility &&
    !routine.prosecdef && routine.proconfig === null && routine.pronargs === 0 && routine.result === result;
}
function triggerMatches(trigger: any) {
  return trigger && trigger.correct === true && trigger.tgtype === 19 && trigger.unconditional === true &&
    trigger.tgnargs === 0 && trigger.attributes === 0;
}

export type ManualLossCapability = { ready: boolean; code?: "LOSS_SETUP_REQUIRED" | "LOSS_GUARD_REPAIR_REQUIRED" };
/** Inspect authoritative definitions as well as the old readiness boolean. An
 * unknown/newer guard is never accepted merely because it contains a marker. */
export async function manualLossCapability(tx: { execute: (query: any) => Promise<any> }): Promise<ManualLossCapability> {
  const reviewed = await manualLossSources();
  if ((await tx.execute(sql.raw(PREREQUISITES))).rows[0]?.ready !== true)
    return { ready: false, code: "LOSS_SETUP_REQUIRED" };
  if ((await tx.execute(sql`SELECT public.platform_role_guard_contract() AS ready`)).rows[0]?.ready !== true)
    return { ready: false, code: "LOSS_GUARD_REPAIR_REQUIRED" };
  const routines = (await tx.execute(sql.raw(ROUTINES))).rows as Array<Routine & { proname: string }>;
  const guard = routines.find(r => r.proname === "guard_quote_closure_action");
  const ready = routines.find(r => r.proname === "quote_manual_loss_ready");
  if (!ready) return { ready: false, code: "LOSS_SETUP_REQUIRED" };
  if (!routineMatches(guard, reviewed.guard, "plpgsql", "v", "trigger") ||
      !routineMatches(ready, reviewed.ready, "sql", "s", "boolean"))
    return { ready: false, code: "LOSS_GUARD_REPAIR_REQUIRED" };
  const trigger = (await tx.execute(sql.raw(TRIGGER))).rows[0];
  if (!triggerMatches(trigger) || trigger.tgenabled !== "O")
    return { ready: false, code: "LOSS_GUARD_REPAIR_REQUIRED" };
  return { ready: true };
}

/** One independent connection, bounded cross-instance lock and one atomic DDL
 * transaction. No grants, history writes, financial changes or broad replay. */
export async function ensureManualLossGuard(connectionString = process.env.DATABASE_URL): Promise<"ready" | "installed" | "failed"> {
  const writer = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000 });
  writer.on("error", error => logEvent("quote.manual_loss_install", { result: "failed", error }, "warn"));
  let client: PoolClient | undefined;
  try {
    const reviewed = await manualLossSources();
    client = await writer.connect();
    await client.query("BEGIN");
    try {
      await client.query("SET LOCAL lock_timeout='5s'");
      await client.query("SET LOCAL statement_timeout='30s'");
      await client.query("SET LOCAL search_path=public,pg_catalog");
      await client.query("SELECT pg_advisory_xact_lock(hashtext('manual_quote_loss_install'))");
      const prerequisite = (await client.query(PREREQUISITES)).rows[0];
      if (!prerequisite.ready || !(await client.query("SELECT public.platform_role_guard_contract() AS ready")).rows[0].ready)
        throw installationError("LOSS_INSTALL_PREREQUISITES", "Manual-loss prerequisites missing; restore the reviewed commercial and current-role safeguards, then restart");
      const routines = (await client.query(ROUTINES)).rows;
      const guard = routines.find(r => r.proname === "guard_quote_closure_action");
      const ready = routines.find(r => r.proname === "quote_manual_loss_ready");
      const current = routineMatches(guard, reviewed.guard, "plpgsql", "v", "trigger");
      if (!current && !routineMatches(guard, reviewed.predecessor, "plpgsql", "v", "trigger"))
        throw installationError("LOSS_INSTALL_GUARD_DRIFT", "Manual-loss guard drift; review the installed closure protection before restart; no protections replaced");
      if (ready && !routineMatches(ready, reviewed.ready, "sql", "s", "boolean"))
        throw installationError("LOSS_INSTALL_READINESS_DRIFT", "Manual-loss readiness drift; review the installed readiness contract before restart");
      const trigger = (await client.query(TRIGGER)).rows[0];
      if (trigger && (!triggerMatches(trigger) || !["O", "D"].includes(trigger.tgenabled)))
        throw installationError("LOSS_INSTALL_TRIGGER_DRIFT", "Manual-loss trigger drift; review the installed closure trigger before restart");
      const startedInstalled = await installStartedQuoteLossGuard(client);
      const result = current && ready && trigger?.tgenabled === "O" && !startedInstalled ? "ready" : "installed";
      if (!current) await client.query(reviewed.guardStatement);
      if (!ready) await client.query(reviewed.readyStatement);
      if (!trigger) await client.query(`CREATE TRIGGER guard_quote_closure_action BEFORE UPDATE ON public.quotes
        FOR EACH ROW EXECUTE FUNCTION public.guard_quote_closure_action()`);
      else if (trigger.tgenabled !== "O") await client.query("ALTER TABLE public.quotes ENABLE TRIGGER guard_quote_closure_action");
      const installed = (await client.query(ROUTINES)).rows;
      const installedTrigger = (await client.query(TRIGGER)).rows[0];
      if (!routineMatches(installed.find(r => r.proname === "guard_quote_closure_action"), reviewed.guard, "plpgsql", "v", "trigger") ||
          !routineMatches(installed.find(r => r.proname === "quote_manual_loss_ready"), reviewed.ready, "sql", "s", "boolean") ||
          !triggerMatches(installedTrigger) || installedTrigger.tgenabled !== "O" ||
          !(await client.query("SELECT public.quote_manual_loss_ready() AS ready")).rows[0].ready)
        throw installationError("LOSS_INSTALL_VERIFY", "Manual-loss post-install verification failed; installation rolled back");
      await client.query("COMMIT");
      logEvent("quote.manual_loss_install", { result });
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  } catch (error) {
    logEvent("quote.manual_loss_install", { result: "failed", error }, "warn");
    return "failed";
  } finally {
    client?.release();
    await writer.end().catch(() => undefined);
  }
}

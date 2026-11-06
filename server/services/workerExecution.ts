import { randomUUID, timingSafeEqual } from "node:crypto";
import { pool } from "../db";
import { migrationModeEnabled } from "../migrationSafety";
import { logEvent } from "../privateLogging";

const activeRuns = new Set<Promise<unknown>>();
let shuttingDown = false;
export function beginWorkerShutdown() { shuttingDown = true; }
export async function drainWorkers(timeoutMs = 30_000): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      Promise.allSettled([...activeRuns]).then(() => true),
      new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), timeoutMs); }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
}
export function workerAuthorized(header: string | undefined, token = process.env.WORKER_INVOCATION_TOKEN) {
  if (!token || token.length < 32 || !header?.startsWith("Bearer ")) return false;
  const actual = Buffer.from(header.slice(7)), expected = Buffer.from(token);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Session-scoped database lock survives overlapping Autoscale instances and
 * releases on disconnect/crash. Job runs must themselves be bounded; never race
 * a timeout then release while an effect can still be executing. */
export function exclusiveWorker<T>(name: string, run: () => Promise<T>) {
  return trackWorker(() => runExclusiveWorker(name, run));
}
/** Track bounded work for graceful shutdown without writing business-db leases.
 * Services with their own shared-datastore lock must not create a second,
 * environment-local delivery ownership or require business write readiness. */
export function trackWorker<T>(run: () => Promise<T>) {
  if (shuttingDown) return Promise.reject(new Error("Worker shutdown in progress"));
  const operation = run();
  activeRuns.add(operation);
  operation.then(() => activeRuns.delete(operation), () => activeRuns.delete(operation));
  return operation;
}
async function runExclusiveWorker<T>(name: string, run: () => Promise<T>) {
  const client = await pool.connect();
  const id = randomUUID();
  let locked = false;
  try {
    const { rows: [row] } = await client.query("SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked", [`worker:${name}`]);
    locked = row.locked;
    if (!locked) return { state: "overlap" as const };
    await client.query("UPDATE worker_runs SET state='interrupted',finished_at=now() WHERE name=$1 AND state='running'", [name]);
    await client.query("INSERT INTO worker_runs(id,name,state) VALUES($1,$2,'running')", [id, name]);
    const result = await run();
    await client.query("UPDATE worker_runs SET state='completed',finished_at=now() WHERE id=$1", [id]);
    logEvent("worker.completed");
    return { state: "completed" as const, result };
  } catch (error) {
    if (locked) await client.query("UPDATE worker_runs SET state='failed',finished_at=now() WHERE id=$1", [id]).catch(() => {});
    logEvent("worker.failed", {}, "error");
    throw error;
  } finally {
    try {
      if (locked) await client.query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [`worker:${name}`]);
      client.release();
    } catch (error) {
      // Never return a connection with an uncertain session lock to the pool.
      client.release(true);
      throw error;
    }
  }
}

export async function invokeWorker(header: string | undefined) {
  if (!workerAuthorized(header)) return { status: 401, state: "unauthorized" };
  if (shuttingDown) return { status: 503, state: "shutting_down" };
  if (migrationModeEnabled() || process.env.CRM_WORKER_APPROVED !== "true") return { status: 423, state: "approval_required" };
  const { processCrmOutbox } = await import("./salesforceService");
  return { status: 200, ...(await processCrmOutbox()) };
}

import { pool } from "../db";
import { logEvent } from "../privateLogging";
import { setGoLiveHold } from "../migrationSafety";

/**
 * Outgoing services went live (migration mode off) on this date. Anything
 * queued before it came from the original site or from the migration period and
 * must never be sent. Rows are marked retired with a reason; history is kept.
 */
export const OUTBOUND_SWITCH_AT = new Date("2026-11-06T04:30:00Z");
export const RETIRED_STATUS = "retired";
export const RETIREMENT_REASON = "Retired at go-live: created before outgoing services were turned on; never sent";

export type RetirementCategory = "crm_outbox" | "pre_quote_notifications" | "service_confirmations";
export type RetirementCounts = Record<RetirementCategory, number>;

type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> };

async function exists(client: Queryable, table: string) {
  return (await client.query("SELECT to_regclass($1) IS NOT NULL AS present", [`public.${table}`])).rows[0]?.present === true;
}

/**
 * One-time and repeat-safe: only rows created before the switch date and still
 * in a sendable state change. Re-running finds nothing new. Never deletes.
 *
 * Covered elsewhere (no retirement needed):
 * - support email messages: dispatch refuses stale generations and anything
 *   created before the mailbox cutoff;
 * - Toku operations: everything created while paused is a dry run;
 * - WhatsApp: there is no outgoing queue;
 * - held pre-quote receipts never become sendable; review/sending/uncertain
 *   rows stay in review and are never replayed.
 */
export async function retirePreSwitchOutbound(options: { switchAt?: Date; client?: Queryable } = {}): Promise<RetirementCounts> {
  const switchAt = options.switchAt ?? OUTBOUND_SWITCH_AT;
  const owned = !options.client;
  const client: Queryable & { release?: () => void } = options.client ?? await pool.connect();
  const counts: RetirementCounts = { crm_outbox: 0, pre_quote_notifications: 0, service_confirmations: 0 };
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('outbound-go-live-retirement'))");
    // Discarded assisted drafts are guarded by a trigger and already unsendable.
    const closures = await exists(client, "assisted_draft_closures");
    const notClosed = (alias: string) => closures
      ? `AND NOT EXISTS (SELECT 1 FROM public.assisted_draft_closures c WHERE c.quote_id = ${alias}.quote_id)` : "";
    if (await exists(client, "crm_outbox")) {
      const r = await client.query(`UPDATE public.crm_outbox t SET status = $2,
          last_error = $3 || ' (was ' || coalesce(t.status, 'unknown') || ')', updated_at = now()
        WHERE t.created_at < $1 AND coalesce(t.status, '') NOT IN ('sent', $2) ${notClosed("t")}`,
        [switchAt, RETIRED_STATUS, RETIREMENT_REASON]);
      counts.crm_outbox = r.rowCount ?? 0;
    }
    if (await exists(client, "pre_quote_notifications")) {
      // The payload is a frozen snapshot, so the reason is kept as an audit entry.
      const r = await client.query(`WITH retired AS (
          UPDATE public.pre_quote_notifications t SET state = $2, updated_at = now()
          WHERE t.created_at < $1 AND t.state = 'pending' ${notClosed("t")}
          RETURNING t.id, t.quote_id, t.channel)
        INSERT INTO public.activity_logs (actor_role, action, entity_type, entity_id, details)
        SELECT 'system', 'outbound.retired', 'pre_quote_notification', id,
          jsonb_build_object('reason', $3::text, 'previousState', 'pending', 'switchAt', $1::timestamptz,
            'quoteId', quote_id, 'channel', channel)
        FROM retired`, [switchAt, RETIRED_STATUS, RETIREMENT_REASON]);
      counts.pre_quote_notifications = r.rowCount ?? 0;
    }
    if (await exists(client, "service_confirmations")) {
      // suppressed/review/provider_accepted are immutable by trigger and never sent.
      const r = await client.query(`UPDATE public.service_confirmations SET status = $2,
          safe_error = $3 || ' (was ' || status || ')', updated_at = now()
        WHERE created_at < $1 AND status IN ('pending', 'failed')`, [switchAt, RETIRED_STATUS, RETIREMENT_REASON]);
      counts.service_confirmations = r.rowCount ?? 0;
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    if (owned) client.release?.();
  }
  for (const [component, resultCount] of Object.entries(counts))
    logEvent("outbound.retired", { component, resultCount, result: "completed" });
  return counts;
}

export const RETIREMENT_RETRY_MS = 5 * 60_000;

/**
 * Startup prerequisite, fail-closed: outbound stays held (paused exactly like
 * migration mode) until retirement commits. On failure it stays held and retries;
 * workers waiting on the release start only after success.
 */
export async function retirePreSwitchOutboundOnStartup(options: {
  retire?: () => Promise<unknown>; retryMs?: number; force?: boolean;
} = {}): Promise<boolean> {
  if (!options.force && (process.env.MIGRATION_MODE === "true" || process.env.NODE_ENV === "test")) return true;
  const retire = options.retire ?? (() => retirePreSwitchOutbound());
  const retryMs = options.retryMs ?? RETIREMENT_RETRY_MS;
  setGoLiveHold("retiring");
  const attempt = async (): Promise<boolean> => {
    try {
      await retire();
      setGoLiveHold("none");
      return true;
    } catch (error) {
      setGoLiveHold("failed");
      logEvent("outbound.retired", { error, result: "failed" }, "error");
      setTimeout(() => { void attempt(); }, retryMs).unref?.();
      return false;
    }
  };
  return attempt();
}

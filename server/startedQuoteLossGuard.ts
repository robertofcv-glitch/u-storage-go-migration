import { sql } from "drizzle-orm";
import type { PoolClient } from "pg";

// Change only the reviewed draft predicates. All other commercial, financial,
// immutable-evidence and authorization checks remain in the installed function.
const patches = [
  [
    "IF OLD.is_partial AND NOT NEW.is_partial THEN",
    `-- started_loss_preserves_unsubmitted_capture
  IF OLD.is_partial AND OLD.commercial_stage = 'lost' AND NOT (
    NEW.is_partial AND NEW.commercial_stage = 'draft'
    AND coalesce(current_setting('app.quote_reopen_started',true),'') = OLD.id
    AND actor IS NOT NULL
    AND platform_actor_has_permission(actor,'module:quotes')
    AND platform_actor_has_permission(actor,'action:quotes:manage')
  ) THEN RAISE EXCEPTION 'Reopen the lost Started opportunity before editing or submitting'; END IF;
  IF OLD.is_partial AND NOT NEW.is_partial THEN`,
  ],
  [
    "IF NEW.is_partial AND target <> 'draft' THEN RAISE EXCEPTION 'Submit the draft first'; END IF;",
    `IF NEW.is_partial AND target <> 'draft' AND NOT (
      target = 'lost' AND coalesce(OLD.commercial_stage,'draft') = 'draft'
      AND coalesce(current_setting('app.quote_manual_loss',true),'') = NEW.id
      AND actor IS NOT NULL
      AND platform_actor_has_permission(actor,'module:quotes')
      AND platform_actor_has_permission(actor,'action:quotes:manage')
    ) THEN RAISE EXCEPTION 'Submit the draft first'; END IF;`,
  ],
  [
    "(target = 'submitted_new' AND quote_unresolved_initialization_allowed(OLD))",
    `(target = 'submitted_new' AND quote_unresolved_initialization_allowed(OLD)) OR
   (target = 'draft' AND OLD.is_partial AND NEW.is_partial AND OLD.commercial_stage = 'lost'
    AND coalesce(current_setting('app.quote_reopen_started',true),'') = NEW.id)`,
  ],
  [
    "IF old_stage IN ('lost','cancelled','sent') AND target = 'under_review' THEN",
    "IF old_stage IN ('lost','cancelled','sent') AND (target = 'under_review' OR (target = 'draft' AND OLD.is_partial AND NEW.is_partial)) THEN",
  ],
] as const;

function patched(body: string): boolean {
  return patches.every(([, replacement]) => body.split(replacement).length === 2);
}

/** Bounded, repeat-safe upgrade inside the existing manual-loss startup
 * transaction. No rows, tables, grants or historical records are changed. */
export async function installStartedQuoteLossGuard(client: PoolClient): Promise<boolean> {
  const result = await client.query(`SELECT pg_get_functiondef('public.guard_quote_commercial_write()'::regprocedure) AS definition`);
  let definition: string = result.rows[0].definition;
  if (patched(definition)) return false;
  if (definition.includes("started_loss_preserves_unsubmitted_capture"))
    throw new Error("Started-loss guard differs from the reviewed definition; no protections replaced");
  for (const [anchor, replacement] of patches) {
    if (definition.split(anchor).length !== 2)
      throw new Error("Started-loss prerequisite differs; no protections replaced");
    definition = definition.replace(anchor, replacement);
  }
  await client.query(definition);
  const installed = await client.query(`SELECT p.prosrc FROM pg_proc p
    WHERE p.oid='public.guard_quote_commercial_write()'::regprocedure`);
  if (!patched(installed.rows[0]?.prosrc || "")) throw new Error("Started-loss guard installation did not verify");
  return true;
}

export async function startedQuoteLossGuardReady(tx: { execute: (query: any) => Promise<any> }): Promise<boolean> {
  const result = await tx.execute(sql`SELECT p.prosrc FROM pg_proc p
    WHERE p.oid=to_regprocedure('public.guard_quote_commercial_write()')`);
  return !!result.rows[0] && patched(result.rows[0].prosrc);
}

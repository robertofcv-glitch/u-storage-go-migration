import { getTableColumns, getTableName, sql } from "drizzle-orm";
import { db } from "../db";
import { quoteBids, quoteInvitations, sourcingRounds, sourcingCommitments,
  sourcingCommands, sourcingLaunch } from "@shared/schema";
import { partnerParticipationSchemaReady } from "./partnerParticipation";

/** Read-only inspection. Installing schema never grants rollout approval.
 * No cache: retries must observe a completed staged upgrade immediately.
 */
export async function biddingSchemaReady(tx: any = db, obligationsOnly = false): Promise<boolean> {
  if (!obligationsOnly && !await partnerParticipationSchemaReady(tx)) return false;
  const tables = [quoteBids, quoteInvitations, sourcingRounds, sourcingCommitments,
    sourcingCommands, ...(!obligationsOnly ? [sourcingLaunch] : [])];
  const columns = await tx.execute(sql`SELECT table_name, column_name
    FROM information_schema.columns WHERE table_schema='public'
    AND table_name IN (${sql.join(tables.map(t => sql`${getTableName(t)}`), sql`, `)})`);
  const present = new Set(columns.rows.map((r: any) => `${r.table_name}.${r.column_name}`));
  if (tables.some(t => Object.values(getTableColumns(t)).some(c =>
    !present.has(`${getTableName(t)}.${c.name}`)))) return false;
  const linkage = await tx.execute(sql`SELECT table_name,column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name IN ('quotes','dispatch_assignments')`);
  const links = new Set(linkage.rows.map((r: any) => `${r.table_name}.${r.column_name}`));
  if (["quotes.sourcing_required", "quotes.sourcing_version", "dispatch_assignments.sourcing_commitment_id"]
    .some(name => !links.has(name))) return false;
  const keys = await tx.execute(sql`SELECT c.relname AS table_name,
    pg_get_constraintdef(k.oid) AS definition
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND k.contype='p'`);
  if (tables.some(t => !keys.rows.some((r: any) =>
    r.table_name === getTableName(t) && r.definition === "PRIMARY KEY (id)"))) return false;

  // Check actual usable unique indexes, not just an index with the right name.
  const indexes = await tx.execute(sql`SELECT c.relname AS name, t.relname AS table_name,
    i.indisunique, i.indisvalid, i.indisready,
    pg_get_indexdef(i.indexrelid) AS definition
    FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
    JOIN pg_class t ON t.oid=i.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='public' AND c.relname IN
      ('sourcing_round_current','sourcing_round_invitee','sourcing_round_bid',
       'sourcing_one_current','sourcing_quote_version','sourcing_command_key',
       'sourcing_partner','sourcing_one_active_assignment')`);
  const expected = [
    ["sourcing_round_current", "sourcing_rounds", "(quote_id) WHERE current"],
    ["sourcing_round_invitee", "quote_invitations", "(round_id, mover_profile_id) WHERE (round_id IS NOT NULL)"],
    ["sourcing_round_bid", "quote_bids", "(round_id, mover_profile_id) WHERE (round_id IS NOT NULL)"],
    ["sourcing_one_current", "sourcing_commitments", "(quote_id) WHERE current"],
    ["sourcing_quote_version", "sourcing_commitments", "(quote_id, version)"],
    ["sourcing_command_key", "sourcing_commands", "(quote_id, key)"],
    ["sourcing_one_active_assignment", "dispatch_assignments", "(quote_id) WHERE ((sourcing_commitment_id IS NOT NULL) AND (status = ANY (ARRAY['proposed'::text, 'accepted'::text])))"],
  ];
  if (expected.some(([name, table, suffix]) => !indexes.rows.some((r: any) =>
    r.name === name && r.table_name === table && r.indisunique && r.indisvalid &&
    r.indisready && r.definition.endsWith(suffix)))) return false;
  if (!indexes.rows.some((r: any) => r.name === "sourcing_partner" &&
    r.table_name === "sourcing_commitments" && r.indisvalid && r.indisready &&
    r.definition.endsWith("(mover_profile_id, current)"))) return false;

  const triggers = await tx.execute(sql`SELECT c.relname AS table_name, t.tgname AS name,
    t.tgenabled AS enabled, t.tgtype AS type, p.proname AS function_name,
    t.tgnargs AS arguments, t.tgqual IS NULL AS unconditional, p.pronargs AS function_arguments,
    pn.nspname AS function_schema,
    md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g'))) AS body_hash
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
    WHERE n.nspname='public' AND NOT t.tgisinternal`);
  // tgtype: ROW|BEFORE|UPDATE|DELETE (27), plus INSERT for bid guard (31).
  // Whitespace-normalized bodies from the reviewed 0064/0065 functions.
  // A same-named no-op is not an installed guard. Keep these in step with any
  // separately reviewed guard revision; migration round-trip tests pin them.
  const guards = [
    ["sourcing_rounds", "sourcing_round_guard", "guard_sourcing_round", 27, "ac86aa6b063e2863024b0f2cc6607a93"],
    ["quote_bids", "sourcing_bid_guard", "guard_round_bid", 31, "f836106715a3b49cb49e02d3dd7eea3f"],
    ["sourcing_commitments", "sourcing_packet_guard", "guard_sourcing_packet", 27, "ee4820e82963c6406fcd097882b5dbe8"],
    ["sourcing_commands", "sourcing_command_guard", "guard_sourcing_command", 27, "8083e74f3dcee2f7336e31c8b08fa557"],
    ["quotes", "sourcing_quote_guard", "guard_sourcing_quote", 19, "5d232054f8fc889f0010288bacc8fbea"],
  ];
  return guards.every(([table, name, fn, type, bodyHash]) => triggers.rows.some((r: any) =>
    r.table_name === table && r.name === name && r.function_name === fn &&
    r.function_schema === "public" && r.type === type && r.body_hash === bodyHash &&
    r.arguments === 0 && r.function_arguments === 0 && r.unconditional === true &&
    ["O", "A"].includes(r.enabled)));
}

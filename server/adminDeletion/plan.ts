import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type { DeletionKind, DeletionPreview } from "@shared/adminDeletion";
import { DeletionError, ident, tableSql, referenceAction, financialQuoteTables } from "./policy";

export type Edge = {
  child_schema: string; child_table: string; child_column: string;
  parent_schema: string; parent_table: string; parent_column: string;
  nullable: boolean; key_count: number;
};
type Action = { schema: string; table: string; scope: string; column?: string };
export type DeletionPlan = {
  preview: Omit<DeletionPreview, "previewToken">; digest: string;
  deletes: Action[]; unlinks: Action[]; root: Record<string, any>; subjects: string[];
};
const rootTable = { quotes: "quotes", users: "users", companies: "companies" };
export async function deletionMetadata(client: PoolClient) {
  const { rows: edges } = await client.query<Edge>(`SELECT
    cn.nspname AS child_schema, c.relname AS child_table, ca.attname AS child_column,
    pn.nspname AS parent_schema, p.relname AS parent_table, pa.attname AS parent_column,
    NOT ca.attnotnull AS nullable, cardinality(f.conkey) AS key_count
    FROM pg_constraint f JOIN pg_class c ON c.oid=f.conrelid JOIN pg_namespace cn ON cn.oid=c.relnamespace
    JOIN pg_class p ON p.oid=f.confrelid JOIN pg_namespace pn ON pn.oid=p.relnamespace
    JOIN pg_attribute ca ON ca.attrelid=c.oid AND ca.attnum=f.conkey[1]
    JOIN pg_attribute pa ON pa.attrelid=p.oid AND pa.attnum=f.confkey[1]
    WHERE f.contype='f' ORDER BY cn.nspname,c.relname,ca.attname`);
  const { rows } = await client.query(`SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public'`);
  const columns = new Set(rows.map(row => `${row.table_name}.${row.column_name}`));
  return { edges, columns };
}

/** Rare destructive actions lock only the target's reachable reference tables.
 * This prevents a concurrent insert from being silently removed by FK CASCADE
 * after the reviewed dependency snapshot was computed.
 */
export async function lockDeletionTables(client: PoolClient, kind: DeletionKind, edges: Edge[], columns: Set<string>) {
  const roots = kind === "companies" ? ["companies", "mover_profiles"] : [rootTable[kind]];
  const queue = [...roots];
  const visited = new Set<string>();
  const locks = new Set(roots.map(table => tableSql("public", table)));
  while (queue.length) {
    const parent = queue.shift()!;
    if (visited.has(parent)) continue;
    visited.add(parent);
    for (const edge of edges.filter(item => item.parent_schema === "public" && item.parent_table === parent)) {
      locks.add(tableSql(edge.child_schema, edge.child_table));
      if (referenceAction(kind, edge.child_schema, edge.child_table, edge.child_column, edge.nullable) === "delete")
        queue.push(edge.child_table);
    }
  }
  if (kind === "quotes") for (const table of financialQuoteTables)
    if (columns.has(`${table}.quote_id`)) locks.add(tableSql("public", table));
  await client.query(`LOCK TABLE ${[...locks].sort().join(", ")} IN SHARE ROW EXCLUSIVE MODE`);
}

export async function buildDeletionPlan(client: PoolClient, kind: DeletionKind, id: string, actorId: string,
  providedMetadata?: Awaited<ReturnType<typeof deletionMetadata>>): Promise<DeletionPlan> {
  const table = rootTable[kind];
  const { rows: [root] } = await client.query(`SELECT * FROM public.${ident(table)} WHERE id=$1`, [id]);
  if (!root) throw new DeletionError("NOT_FOUND", 404);
  const { edges, columns } = providedMetadata || await deletionMetadata(client);
  const blockers: DeletionPreview["blockers"] = [];
  const affected: DeletionPreview["affected"] = [];
  const deletes: Action[] = [], unlinks: Action[] = [];
  const snapshots: unknown[] = [];
  const roots = new Set([table, ...(kind === "companies" ? ["mover_profiles"] : [])]);
  const visited = new Set<string>();
  const stats = async (schema: string, name: string, scope: string) => {
    const { rows: [row] } = await client.query(`SELECT count(*)::int AS count,
      md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' ORDER BY md5(to_jsonb(t)::text)), '')) AS checksum
      FROM ${tableSql(schema, name)} t WHERE ${scope}`, [id]);
    snapshots.push([schema, name, scope, row.count, row.checksum]);
    return Number(row.count);
  };
  async function walk(name: string, scope: string, ancestors: Set<string>) {
    const key = `${name}:${scope}`;
    if (visited.has(key)) return;
    visited.add(key);
    const count = await stats("public", name, scope);
    if (!count) return;
    for (const edge of edges.filter(item => item.parent_schema === "public" && item.parent_table === name)) {
      // A circular reference to the root is cleared explicitly on the root.
      if (edge.child_schema === "public" && (roots.has(edge.child_table) || ancestors.has(edge.child_table))) continue;
      const childScope = `${ident(edge.child_column)} IN (SELECT ${ident(edge.parent_column)}
        FROM public.${ident(name)} WHERE ${scope})`;
      const n = await stats(edge.child_schema, edge.child_table, childScope);
      if (!n) continue;
      const action = referenceAction(kind, edge.child_schema, edge.child_table, edge.child_column, edge.nullable);
      if (edge.key_count !== 1 || action === "block") {
        blockers.push({ code: edge.child_table === "initial_admin_claims" ? "INITIAL_ADMIN_PROTECTED" : "RELATED_RECORDS",
          table: edge.child_table, count: n });
      } else if (action === "unlink") {
        unlinks.push({ schema: edge.child_schema, table: edge.child_table, scope: childScope, column: edge.child_column });
        affected.push({ table: edge.child_table, count: n, action: "unlink" });
      } else {
        await walk(edge.child_table, childScope, new Set([...ancestors, name]));
      }
    }
    deletes.push({ schema: "public", table: name, scope });
    affected.push({ table: name, count, action: "delete" });
  }
  await walk(table, "id=$1", new Set());
  if (kind === "companies" && root.mover_profile_id)
    await walk("mover_profiles", "id IN (SELECT mover_profile_id FROM public.companies WHERE id=$1)", new Set());

  let linkedQuotes: DeletionPreview["linkedQuotes"] = [];
  let linkedCompanies: DeletionPreview["linkedCompanies"] = [];
  if (kind !== "quotes") {
    const direct = kind === "users"
      ? ["user_id", "acting_employee_id", "lead_customer_id", "created_by_admin_id", "follow_up_owner_id",
        "owner_at_send_id", "owner_at_confirmation_id", "price_proposed_by"]
      : ["company_id", "assigned_mover_profile_id"];
    const conditions = direct.filter(column => columns.has(`quotes.${column}`))
      .map(column => `q.${ident(column)}=$1`);
    // Identify indirect links too (e.g. an invitation's author, a service's
    // customer, an uploaded attachment, or a partner's dispatch assignment).
    for (const edge of edges) {
      if (edge.child_schema !== "public" || edge.parent_schema !== "public" ||
          edge.child_table === "quotes" || !columns.has(`${edge.child_table}.quote_id`)) continue;
      if (kind === "users" && edge.parent_table === "users")
        conditions.push(`q.id IN (SELECT quote_id FROM ${ident(edge.child_table)} WHERE ${ident(edge.child_column)}=$1)`);
      if (kind === "companies" && edge.parent_table === "companies")
        conditions.push(`q.id IN (SELECT quote_id FROM ${ident(edge.child_table)} WHERE ${ident(edge.child_column)}=$1)`);
      if (kind === "companies" && edge.parent_table === "mover_profiles" && root.mover_profile_id)
        conditions.push(`q.id IN (SELECT quote_id FROM ${ident(edge.child_table)}
          WHERE ${ident(edge.child_column)}=(SELECT mover_profile_id FROM companies WHERE id=$1))`);
    }
    if (kind === "companies" && root.mover_profile_id) {
      if (columns.has("quotes.assigned_mover_profile_id"))
        conditions.push("q.assigned_mover_profile_id=(SELECT mover_profile_id FROM companies WHERE id=$1)");
      for (const child of ["quote_bids", "quote_invitations"])
        if (columns.has(`${child}.mover_profile_id`) && columns.has(`${child}.quote_id`))
          conditions.push(`q.id IN (SELECT quote_id FROM ${ident(child)}
            WHERE mover_profile_id=(SELECT mover_profile_id FROM companies WHERE id=$1))`);
    }
    if (conditions.length) {
      const { rows } = await client.query(`SELECT id,quote_number FROM quotes q WHERE ${conditions.join(" OR ")} ORDER BY created_at,id`, [id]);
      linkedQuotes = rows.map(row => ({ id: row.id, reference: row.quote_number || row.id,
        href: `/admin/dashboard/quotes/${encodeURIComponent(row.id)}` }));
      if (rows.length) blockers.unshift({ code: "LINKED_QUOTES", count: rows.length });
    }
  }
  if (kind === "users") {
    if (columns.has("companies.owner_user_id")) {
      const { rows } = await client.query(`SELECT id,name FROM companies WHERE owner_user_id=$1
        OR mover_profile_id IN (SELECT id FROM mover_profiles WHERE user_id=$1) ORDER BY name,id`, [id]);
      linkedCompanies = rows.map(row => ({ id: row.id, name: row.name,
        href: `/admin/dashboard/companies/${encodeURIComponent(row.id)}` }));
      if (rows.length) blockers.unshift({ code: "OWNED_COMPANIES", count: rows.length });
    }
    if (id === actorId) blockers.unshift({ code: "SELF_DELETION_DENIED" });
    const { rows: [privileged] } = await client.query(`SELECT
      EXISTS(SELECT 1 FROM admin_permissions WHERE user_id=$1 AND is_super_admin=true)
      OR EXISTS(SELECT 1 FROM user_roles WHERE user_id=$1 AND role='super_admin' AND is_active=true) AS protected`, [id]);
    if (privileged.protected) blockers.unshift({ code: "SUPERADMIN_PROTECTED" });
  }
  if (kind === "quotes") {
    if (columns.has("pre_quote_notifications.state")) {
      const n = await stats("public", "pre_quote_notifications", "quote_id=$1 AND state IN ('sending','review','ambiguous')");
      if (n) blockers.unshift({ code: "DELIVERY_REQUIRES_REVIEW", table: "pre_quote_notifications", count: n });
    }
    if (columns.has("crm_outbox.status")) {
      const attempted = columns.has("crm_outbox.attempts") ? " OR attempts>0" : " OR true";
      const n = await stats("public", "crm_outbox", `quote_id=$1 AND (status IS NULL OR status NOT IN ('pending','held')${attempted})`);
      if (n) blockers.unshift({ code: "DELIVERY_REQUIRES_REVIEW", table: "crm_outbox", count: n });
    } else if (columns.has("crm_outbox.quote_id")) {
      const n = await stats("public", "crm_outbox", "quote_id=$1");
      if (n) blockers.unshift({ code: "DELIVERY_REQUIRES_REVIEW", table: "crm_outbox", count: n });
    }
    if (root.commercial_stage === "confirmed" || root.commercial_confirmed_at)
      blockers.unshift({ code: "FINANCIAL_OR_OPERATIONAL_HISTORY" });
    for (const name of financialQuoteTables) {
      if (!columns.has(`${name}.quote_id`)) continue;
      const n = await stats("public", name, "quote_id=$1");
      if (n) blockers.unshift({ code: "FINANCIAL_OR_OPERATIONAL_HISTORY", table: name, count: n });
    }
  }
  const { rows: operations } = columns.has("admin_deletion_operations.target_id")
    ? await client.query("SELECT state FROM admin_deletion_operations WHERE kind=$1 AND target_id=$2", [kind, id])
    : { rows: [] };
  const recovery = operations.some(row => row.state !== "completed");
  const subjects = kind === "users" && columns.has("auth_identities.subject")
    ? (await client.query("SELECT subject FROM auth_identities WHERE user_id=$1 ORDER BY subject", [id])).rows.map(row => row.subject as string)
    : [];
  const label = kind === "quotes" ? root.quote_number || root.id
    : kind === "companies" ? root.name : root.email || root.full_name || root.id;
  const preview: Omit<DeletionPreview, "previewToken"> = {
    kind, id, label, canDelete: !blockers.length, blockers, linkedQuotes, linkedCompanies, affected,
    retainedAudit: true, removesSignInAccount: subjects.length > 0, recovery,
    confirmationText: `DELETE ${label}`,
  };
  const digest = createHash("sha256").update(JSON.stringify({ kind, id, snapshots, linkedQuotes, linkedCompanies, subjects, blockers })).digest("hex");
  return { preview, digest, deletes, unlinks, root, subjects };
}

export async function applyDeletionPlan(client: PoolClient, plan: DeletionPlan) {
  if (!plan.preview.canDelete) throw new DeletionError("DELETION_BLOCKED");
  const { kind, id } = plan.preview;
  // Clear only internal circular references on the record being removed.
  if (kind === "quotes" && "selected_bid_id" in plan.root)
    await client.query("UPDATE quotes SET selected_bid_id=NULL WHERE id=$1", [id]);
  for (const action of plan.unlinks)
    await client.query(`UPDATE ${tableSql(action.schema, action.table)} SET ${ident(action.column!)}=NULL WHERE ${action.scope}`, [id]);
  // Owned descendants precede roots. The companion mover profile must be
  // removed before its canonical company, while the scope subquery exists.
  const actions = kind === "companies"
    ? [...plan.deletes.filter(action => action.table !== "companies"), ...plan.deletes.filter(action => action.table === "companies")]
    : plan.deletes;
  for (const action of actions)
    await client.query(`DELETE FROM ${tableSql(action.schema, action.table)} WHERE ${action.scope}`, [id]);
}

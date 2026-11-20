import { accountIdentityLabel } from "@shared/accountIdentity";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type { DeletionKind, DeletionMode, DeletionPreview } from "@shared/adminDeletion";
import { buildTestCleanupPlan } from "./testCleanup";
import { DeletionError, ident, tableSql, referenceAction, financialQuoteTables, deletionDatabaseGuardName, type DeletionFailureStage } from "./policy";
import { logEvent } from "../privateLogging";
import { bilingual, describeRelationship, relationshipReason, quoteReference } from "./relationships";
import { companyDeletionIdentity } from "./companyIdentity";
import { deletionSnapshotReader } from "./snapshots";
import { quoteHistoryRetentionReady, retainedQuoteHistory } from "./historyRetention";

export type Edge = {
  child_schema: string; child_table: string; child_column: string;
  parent_schema: string; parent_table: string; parent_column: string;
  nullable: boolean; key_count: number; delete_action: string;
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
    NOT ca.attnotnull AS nullable, cardinality(f.conkey) AS key_count, f.confdeltype AS delete_action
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
  // Display evidence (names, ownership and quote eligibility) is part of the
  // signed snapshot too. Serialize writes to those evidence tables at execution.
  const roots = ["users", "companies", "mover_profiles", "quotes"];
  const queue = [...roots];
  const visited = new Set<string>();
  const locks = new Set(roots.map(table => tableSql("public", table)));
  while (queue.length) {
    const parent = queue.shift()!;
    if (visited.has(parent)) continue;
    visited.add(parent);
    for (const edge of edges.filter(item => item.parent_schema === "public" && item.parent_table === parent)) {
      locks.add(tableSql(edge.child_schema, edge.child_table));
      if ([kind, "quotes" as const].some(policy =>
        referenceAction(policy, edge.child_schema, edge.child_table, edge.child_column, edge.nullable,
          edge.parent_schema, edge.parent_table, edge.parent_column) === "delete"))
        queue.push(edge.child_table);
    }
  }
  for (const table of financialQuoteTables)
    if (columns.has(`${table}.quote_id`)) locks.add(tableSql("public", table));
  if (kind === "quotes") {
    for (const table of retainedQuoteHistory)
      if (columns.has(`${table}.quote_id`)) locks.add(tableSql("public", table));
    if (columns.has("quote_history_references.id")) locks.add(tableSql("public", "quote_history_references"));
  }
  await client.query(`LOCK TABLE ${[...locks].sort().join(", ")} IN SHARE ROW EXCLUSIVE MODE`);
}

export async function buildDeletionPlan(client: PoolClient, kind: DeletionKind, id: string, actorId: string,
  providedMetadata?: Awaited<ReturnType<typeof deletionMetadata>>, mode: DeletionMode = "ordinary"): Promise<DeletionPlan> {
  const table = rootTable[kind];
  const { rows: [root] } = await client.query(`SELECT * FROM public.${ident(table)} WHERE id=$1`, [id]);
  if (!root) throw new DeletionError("NOT_FOUND", 404);
  const { edges, columns } = providedMetadata || await deletionMetadata(client);
  if (mode === "production_test") {
    if (kind !== "quotes") throw new DeletionError("INVALID_DELETION_MODE", 400);
    return buildTestCleanupPlan(client, root, columns);
  }
  const blockers: DeletionPreview["blockers"] = [];
  const affected: DeletionPreview["affected"] = [];
  const deletes: Action[] = [], unlinks: Action[] = [];
  const snapshots: unknown[] = [];
  const dependencies: NonNullable<DeletionPreview["dependencies"]> = [];
  const { rows: [bidGuard] } = kind === "quotes" ? await client.query(`SELECT EXISTS(SELECT 1 FROM pg_trigger
    WHERE tgrelid=to_regclass('public.quote_bids') AND tgname='sourcing_bid_guard'
      AND tgenabled <> 'D') AS installed`) : { rows: [{ installed: false }] };
  const describe = async (schema: string, name: string, scope: string, column: string,
    action: "block" | "delete" | "unlink" | "retain", count: number) => {
    dependencies.push(await describeRelationship(client, schema, name, scope, id, column, action, count, columns));
  };
  const roots = new Set([table, ...(kind === "companies" ? ["mover_profiles"] : [])]);
  const visited = new Set<string>();
  const snapshotReader = deletionSnapshotReader(client, id);
  const stats = async (schema: string, name: string, scope: string) => {
    const row = await snapshotReader.read({ schema, name, scope });
    // Preserve the original traversal order (including repeated snapshots):
    // the signed digest depends on it, not on the order SQL returns a batch.
    snapshots.push([schema, name, scope, row.count, row.checksum]);
    return Number(row.count);
  };
  const quoteScopes: string[] = [];
  async function walk(name: string, scope: string, ancestors: Set<string>) {
    const key = `${name}:${scope}`;
    if (visited.has(key)) return;
    visited.add(key);
    const count = await stats("public", name, scope);
    if (!count) return;
    const children = edges.filter(item => item.parent_schema === "public" && item.parent_table === name)
      // A circular reference to the root is cleared explicitly on the root.
      .filter(edge => !(edge.child_schema === "public" && (roots.has(edge.child_table) || ancestors.has(edge.child_table))))
      .map(edge => ({ edge, childScope: `${ident(edge.child_column)} IN (SELECT ${ident(edge.parent_column)}
        FROM public.${ident(name)} WHERE ${scope})` }));
    await snapshotReader.load(children.map(({ edge, childScope }) =>
      ({ schema: edge.child_schema, name: edge.child_table, scope: childScope })));
    for (const { edge, childScope } of children) {
      const n = await stats(edge.child_schema, edge.child_table, childScope);
      if (!n) continue;
      // On the old schema these are still root children. Report the precise
      // transition prerequisite below, never a DELETE or generic history hold.
      if (kind === "quotes" && edge.child_schema === "public" &&
          retainedQuoteHistory.some(t => t === edge.child_table) &&
          edge.child_column === "quote_id" && edge.parent_table === "quotes" &&
          edge.parent_column === "id" && edge.key_count === 1) continue;
      const quoteExpression = quoteReference(edge.child_table, columns);
      if (edge.child_schema === "public" && edge.child_table !== "quotes" && quoteExpression)
        quoteScopes.push(`q.id IN (SELECT ${quoteExpression} FROM ${ident(edge.child_table)} WHERE ${childScope})`);
      const action = kind === "quotes" && bidGuard.installed && edge.child_schema === "public" && edge.child_table === "quote_bids"
        ? "block" : referenceAction(kind, edge.child_schema, edge.child_table, edge.child_column, edge.nullable,
          edge.parent_schema, edge.parent_table, edge.parent_column);
      if (edge.key_count !== 1 || action === "block") {
        blockers.push({ code: edge.child_table === "initial_admin_claims" ? "INITIAL_ADMIN_PROTECTED" : "RELATED_RECORDS",
          table: edge.child_table, count: n });
        await describe(edge.child_schema, edge.child_table, childScope, edge.child_column, "block", n);
      } else if (action === "unlink") {
        unlinks.push({ schema: edge.child_schema, table: edge.child_table, scope: childScope, column: edge.child_column });
        affected.push({ table: edge.child_table, count: n, action: "unlink" });
        await describe(edge.child_schema, edge.child_table, childScope, edge.child_column, "unlink", n);
      } else {
        await walk(edge.child_table, childScope, new Set([...ancestors, name]));
      }
    }
    deletes.push({ schema: "public", table: name, scope });
    affected.push({ table: name, count, action: "delete" });
    await describe("public", name, scope, "owned", "delete", count);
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
    const directColumns = direct.filter(column => columns.has(`quotes.${column}`));
    const conditions = directColumns.map(column => `q.${ident(column)}=$1`);
    const directReasons = directColumns.map(column => relationshipReason("quotes", column));
    conditions.push(...quoteScopes);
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
      const reasonFields = directColumns.map((column, index) => `q.${ident(column)}=$1 AS ${ident(`reason_${index}`)}`);
      const { rows } = await client.query(`SELECT id,quote_number${reasonFields.length ? `,${reasonFields.join(",")}` : ""} FROM quotes q WHERE ${conditions.join(" OR ")} ORDER BY created_at,id`, [id]);
      linkedQuotes = rows.map(row => ({ id: row.id, reference: row.quote_number || row.id,
        href: `/admin/dashboard/quotes/${encodeURIComponent(row.id)}` }));
      if (rows.length) blockers.unshift({ code: "LINKED_QUOTES", count: rows.length });
      for (const row of rows) {
        const quotePlan = await buildDeletionPlan(client, "quotes", row.id, actorId, { edges, columns });
        // Include the complete quote snapshot, not merely its folio/eligibility.
        snapshots.push(["linked-quote", row.id, quotePlan.digest]);
        dependencies.push({
          key: `quote:${row.id}`, disposition: "block", count: 1,
          label: bilingual("Cotización vinculada", "Linked quote"),
          reason: quotePlan.preview.canDelete
            ? bilingual("Relación directa o mediante invitación, propuesta, adjunto o servicio. Revisa y elimina esta cotización por separado si corresponde.",
              "Direct relationship or through an invitation, bid, attachment or service. Review and separately delete this quote if appropriate.")
            : bilingual("Relación directa o indirecta. Esta cotización está protegida o requiere revisión; no borres historial financiero, ofertas enviadas ni servicios para desbloquear.",
              "Direct or indirect relationship. This quote is protected or requires review; do not erase financial history, sent offers or services to unblock deletion."),
          records: [{ id: row.id, label: row.quote_number || row.id, href: `/admin/dashboard/quotes/${encodeURIComponent(row.id)}` }],
        });
        const relationReasons = directReasons.filter((_reason, index) => row[`reason_${index}`]);
        // The walk supplies precise indirect relationship records; include those
        // reasons with the folio as well, so operators need not infer a table.
        relationReasons.push(...dependencies.filter(d => !d.key.startsWith("quote:") && d.records.some(r =>
          r.href === `/admin/dashboard/quotes/${encodeURIComponent(row.id)}`)).map(d => d.reason));
        const dependency = dependencies.at(-1)!;
        dependency.reason = bilingual(
          `${relationReasons.map(r => r.es).join(" ")} ${dependency.reason.es}`,
          `${relationReasons.map(r => r.en).join(" ")} ${dependency.reason.en}`);
      }
    }
  }
  if (kind === "users") {
    if (columns.has("companies.owner_user_id")) {
      const { rows } = await client.query(`SELECT id,name FROM companies WHERE owner_user_id=$1
        OR mover_profile_id IN (SELECT id FROM mover_profiles WHERE user_id=$1) ORDER BY name,id`, [id]);
      linkedCompanies = rows.map(row => ({ id: row.id, name: companyDeletionIdentity(row.id, row.name).label,
        href: `/admin/dashboard/companies/${encodeURIComponent(row.id)}` }));
      if (rows.length) blockers.unshift({ code: "OWNED_COMPANIES", count: rows.length });
      if (rows.length) dependencies.push({
        key: "ownership", disposition: "block", count: rows.length,
        label: bilingual("Empresas propias", "Owned businesses"),
        reason: bilingual("Transfiere la propiedad desde Miembros y propietarios o elimina por separado una empresa elegible. Una membresía ordinaria no exige eliminar la empresa.",
          "Transfer ownership from Members & ownership or separately delete an eligible business. Ordinary membership does not require deleting the business."),
        records: linkedCompanies.map(company => ({ id: company.id, label: company.name, href: company.href })),
      });
    }
    if (id === actorId) blockers.unshift({ code: "SELF_DELETION_DENIED" });
    const { rows: [privileged] } = await client.query(`SELECT
      EXISTS(SELECT 1 FROM user_roles ur JOIN platform_roles r ON r.slug=ur.role
        JOIN platform_role_modules m ON m.role_id=r.id WHERE ur.user_id=$1 AND ur.role='super_admin'
        AND ur.is_active=true AND r.is_active=true AND m.module_key='*') AS protected`, [id]);
    if (privileged.protected) blockers.unshift({ code: "SUPERADMIN_PROTECTED" });
  }
  if (kind === "quotes") {
    const retentionReady = await quoteHistoryRetentionReady(client);
    snapshots.push(["history-retention-ready", retentionReady]);
    if (!retentionReady) blockers.unshift({ code: "QUOTE_HISTORY_RETENTION_NOT_READY" });
    if (retentionReady) {
      const n = await stats("public", "quote_history_references", "id=$1");
      if (n !== 1) blockers.unshift({ code: "QUOTE_HISTORY_RETENTION_NOT_READY" });
    }
    for (const name of retainedQuoteHistory) {
      if (!columns.has(`${name}.quote_id`)) {
        blockers.unshift({ code: "QUOTE_HISTORY_RETENTION_NOT_READY", table: name });
        continue;
      }
      const n = await stats("public", name, "quote_id=$1");
      if (n) await describe("public", name, "quote_id=$1", "quote_id", "retain", n);
    }
    // Bidding's installed trigger rejects every bid DELETE, even without a
    // declared round FK. Do not advertise such children as disposable.
    snapshots.push(["sourcing-bid-delete-guard", bidGuard.installed]);
    if (columns.has("pre_quote_notifications.state")) {
      const n = await stats("public", "pre_quote_notifications", "quote_id=$1 AND state IN ('sending','review','ambiguous')");
      if (n) blockers.unshift({ code: "DELIVERY_REQUIRES_REVIEW", table: "pre_quote_notifications", count: n });
    }
    if (columns.has("crm_outbox.status")) {
      // Settled CRM outcomes are local delivery logs: sent/failed are terminal
      // and never reselected. Pending/dry_run rows are only selected by the
      // worker once they carry an active exact-payload release approval, so an
      // unapproved row cannot be in flight. Block anything the worker may be
      // delivering: approved pending/dry_run, a retry after an attempt, or an
      // unknown status.
      // An attempted row stays uncertain even after the worker moves it to
      // dry_run (credentials removed) without resetting attempts.
      const retrying = columns.has("crm_outbox.attempts") ? "(t.status IN ('pending','dry_run') AND t.attempts>0)" : "false";
      const approved = columns.has("crm_release_approvals.outbox_id")
        ? "(t.status IN ('pending','dry_run') AND EXISTS(SELECT 1 FROM public.crm_release_approvals a WHERE a.outbox_id=t.id AND NOT a.revoked))"
        : "false";
      const n = await stats("public", "crm_outbox", `quote_id=$1 AND (t.status IS NULL OR t.status NOT IN ('pending','held','dry_run','sent','failed','retired') OR ${retrying} OR ${approved})`);
      if (n) blockers.unshift({ code: "DELIVERY_REQUIRES_REVIEW", table: "crm_outbox", count: n });
    } else if (columns.has("crm_outbox.quote_id")) {
      const n = await stats("public", "crm_outbox", "quote_id=$1");
      if (n) blockers.unshift({ code: "DELIVERY_REQUIRES_REVIEW", table: "crm_outbox", count: n });
    }
    // Match the installed commercial DELETE guard, including cancellation
    // without a receipt row. Completion is protected even on historical rows
    // missing their normal service/financial links.
    if (["confirmed", "cancelled", "completed"].includes(root.commercial_stage) || root.commercial_confirmed_at)
      blockers.unshift({ code: "FINANCIAL_OR_OPERATIONAL_HISTORY" });
    if (root.commercial_stage === "sent") {
      // These child-table guards reject even DELETE while sent. Do not offer a
      // cleanup that would require rewriting the commercial stage to succeed.
      for (const name of ["inventory_items", "quote_services", "quote_add_ons"]) {
        if (!columns.has(`${name}.quote_id`)) continue;
        const n = await stats("public", name, "quote_id=$1");
       if (n && !blockers.some(b => b.table === name))
         blockers.unshift({ code: "FINANCIAL_OR_OPERATIONAL_HISTORY", table: name, count: n });
      }
    }
    await snapshotReader.load(financialQuoteTables.filter(name => columns.has(`${name}.quote_id`))
      .map(name => ({ schema: "public", name, scope: "quote_id=$1" })));
    for (const name of financialQuoteTables) {
      if (!columns.has(`${name}.quote_id`)) continue;
      const n = await stats("public", name, "quote_id=$1");
      if (n) blockers.unshift({ code: "FINANCIAL_OR_OPERATIONAL_HISTORY", table: name, count: n });
      if (n) await describe("public", name, "quote_id=$1", "quote_id", "block", n);
    }
  }
  const { rows: operations } = columns.has("admin_deletion_operations.target_id")
    ? await client.query("SELECT state FROM admin_deletion_operations WHERE kind=$1 AND target_id=$2", [kind, id])
    : { rows: [] };
  const recovery = operations.some(row => row.state !== "completed");
  if (kind === "companies") {
    const { rows } = await client.query(`SELECT DISTINCT u.id,u.full_name,u.first_name,u.last_name,u.email FROM users u WHERE
      u.id IN (SELECT user_id FROM company_memberships WHERE company_id=$1)
      OR u.id IN (SELECT user_id FROM partner_company_memberships WHERE company_id IN
        (SELECT mover_profile_id FROM companies WHERE id=$1))
      OR u.id IN (SELECT owner_user_id FROM companies WHERE id=$1)
      OR u.id IN (SELECT user_id FROM mover_profiles WHERE id IN
        (SELECT mover_profile_id FROM companies WHERE id=$1)) ORDER BY u.id`, [id]);
    dependencies.push({
      key: "member-accounts", disposition: "retain", count: rows.length,
      label: bilingual("Cuentas y acceso de miembros", "Member accounts and sign-in"),
      reason: bilingual("Las personas conservan sus cuentas y acceso a otras empresas. Solo se eliminan las asociaciones de esta empresa.",
        "People keep their accounts and access to other businesses. Only this business's associations are deleted."),
      records: rows.map(row => ({ id: row.id, label: accountIdentityLabel({ fullName: row.full_name, firstName: row.first_name, lastName: row.last_name, email: row.email }),
        labelEs: accountIdentityLabel({ fullName: row.full_name, firstName: row.first_name, lastName: row.last_name, email: row.email }, true),
        href: `/admin/dashboard/users/${encodeURIComponent(row.id)}` })),
    });
  }
  if (kind === "users") {
    const { rows } = await client.query(`SELECT DISTINCT c.id,c.name FROM companies c WHERE
      c.id IN (SELECT company_id FROM company_memberships WHERE user_id=$1)
      OR c.mover_profile_id IN (SELECT company_id FROM partner_company_memberships WHERE user_id=$1)
      ORDER BY c.id`, [id]);
    dependencies.push({
      key: "membership-businesses", disposition: "retain", count: rows.length,
      label: bilingual("Empresas de las membresías", "Membership businesses"),
      reason: bilingual("Se quitan las membresías permitidas de esta persona, no sus empresas ni las cuentas de otros miembros. La propiedad sigue siendo un bloqueo independiente.",
        "This person's permitted memberships are removed, not their businesses or other members' accounts. Ownership remains a separate blocker."),
      records: rows.map(row => ({ id: row.id, label: companyDeletionIdentity(row.id, row.name).label, href: `/admin/dashboard/companies/${encodeURIComponent(row.id)}` })),
    });
  }
  const subjects = kind === "users" && columns.has("auth_identities.subject")
    ? (await client.query("SELECT subject FROM auth_identities WHERE user_id=$1 ORDER BY subject", [id])).rows.map(row => row.subject as string)
    : [];
  const label = kind === "quotes" ? root.quote_number || root.id
    : kind === "companies" ? companyDeletionIdentity(root.id, root.name).label : root.email || root.full_name || root.id;
  const preview: Omit<DeletionPreview, "previewToken"> = {
    kind, id, label, ...(kind === "users" ? { account: { fullName: root.full_name, firstName: root.first_name, lastName: root.last_name, email: root.email } } : {}), canDelete: !blockers.length, blockers, linkedQuotes, linkedCompanies, affected,
    retainedAudit: true, removesSignInAccount: subjects.length > 0, recovery,
    confirmationText: kind === "companies" ? companyDeletionIdentity(root.id, root.name).confirmationText : `DELETE ${label}`,
    dependencies: [...dependencies, {
      key: "retained-audit", disposition: "retain",
      label: bilingual("Auditoría e historial protegido", "Audit and protected history"),
      reason: bilingual("La auditoría se conserva. No es una eliminación de historial ni de archivos almacenados.",
        "Audit is retained. This does not erase history or stored files."), records: [],
    }],
    businessClassification: kind === "companies" ? root.classification : undefined,
  };
  const digest = createHash("sha256").update(JSON.stringify({ kind, id, snapshots, linkedQuotes, linkedCompanies, subjects, blockers, dependencies })).digest("hex");
  return { preview, digest, deletes, unlinks, root, subjects };
}

export async function applyDeletionPlan(client: PoolClient, plan: DeletionPlan) {
  if (!plan.preview.canDelete) throw new DeletionError("DELETION_BLOCKED");
  const { kind, id } = plan.preview;
  let stage: DeletionFailureStage = "deletion-prepare";
  try {
    // Clear only a populated internal circular reference. An UPDATE with no
    // actual change still fires guards, changes versions and may append audit.
    if (kind === "quotes" && plan.root.selected_bid_id != null)
      await client.query("UPDATE quotes SET selected_bid_id=NULL WHERE id=$1", [id]);
    stage = "deletion-unlink";
    for (const action of plan.unlinks)
      await client.query(`UPDATE ${tableSql(action.schema, action.table)} SET ${ident(action.column!)}=NULL WHERE ${action.scope}`, [id]);
    // Owned descendants precede roots. The companion mover profile must be
    // removed before its canonical company, while the scope subquery exists.
    const actions = kind === "companies"
      ? [...plan.deletes.filter(action => action.table !== "companies"), ...plan.deletes.filter(action => action.table === "companies")]
      : plan.deletes;
    stage = "deletion-owned-records";
    for (const action of actions) {
      stage = action.table === kind ? "deletion-root" : "deletion-owned-records";
      await client.query(`DELETE FROM ${tableSql(action.schema, action.table)} WHERE ${action.scope}`, [id]);
    }
  } catch (error) {
    logEvent("admin.deletion_failed", { error, stage, deletionGuard: deletionDatabaseGuardName(error) }, "warn");
    // Preserve the original error for the transaction to roll back first.
    throw error;
  }
}

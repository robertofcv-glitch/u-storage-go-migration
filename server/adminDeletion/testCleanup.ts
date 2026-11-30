import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type { DeletionPreview } from "@shared/adminDeletion";
import type { DeletionPlan } from "./plan";
import { quoteHistoryRetentionReady } from "./historyRetention";
import { bilingual, describeRelationship } from "./relationships";
import { cleanupRepairColumns } from "./testCleanupRepairManifest";

function missingCleanupStores(columns: Set<string>): DeletionPreview["blockers"] {
  return Object.entries(cleanupRepairColumns).flatMap(([table, required]) => {
    const missing = required.filter(column => !columns.has(`${table}.${column}`));
    return missing.length ? [{ code: "TEST_CLEANUP_SCHEMA_MISSING", table, detail: missing.join(", ") }] : [];
  });
}

/** No migration or role allocation. A missing authority contract is not ready. */
export async function testCleanupRoleReady(client: PoolClient) {
  const { rows: [row] } = await client.query(`SELECT
    to_regprocedure('public.platform_lock_authority(text,text,text[])') IS NOT NULL
    AND to_regprocedure('public.platform_role_guard_contract()') IS NOT NULL AS present`);
  return row?.present === true &&
    (await client.query("SELECT public.platform_role_guard_contract() AS ready")).rows[0]?.ready === true;
}

/** No cached readiness: SQL functions and their trigger bindings are part of the
 * reviewed contract, independently of ordinary cleanup readiness. */
export async function testCleanupReady(client: PoolClient) {
  const { rows: [r] } = await client.query(`SELECT
    to_regprocedure('public.quote_test_cleanup_ready()') IS NOT NULL AS installed`);
  if (!r?.installed) return false;
  const { rows } = await client.query(`SELECT table_name,column_name
    FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[])`,
  [Object.keys(cleanupRepairColumns)]);
  if (missingCleanupStores(new Set(rows.map(row => `${row.table_name}.${row.column_name}`))).length) return false;
  return (await client.query("SELECT public.quote_test_cleanup_ready() ready")).rows[0]?.ready === true &&
    await testCleanupRoleReady(client);
}

export async function buildTestCleanupPlan(client: PoolClient, root: Record<string, any>,
  columns: Set<string>): Promise<DeletionPlan> {
  const id = root.id;
  const blockers: DeletionPreview["blockers"] = missingCleanupStores(columns);
  if (!blockers.length && !await testCleanupReady(client)) blockers.push({ code: "TEST_CLEANUP_GUARDS_NOT_READY" });
  if (!await quoteHistoryRetentionReady(client)) blockers.push({ code: "QUOTE_HISTORY_RETENTION_NOT_READY" });
  const report = blockers.length ? { rows: [], blockers: [], classification: "unavailable" }
    : (await client.query("SELECT public.quote_test_cleanup_report($1) report", [id])).rows[0].report;
  blockers.push(...report.blockers);
  const uniqueBlockers = [...new Map(blockers.map(b => [`${b.code}:${b.table || ""}:${b.detail || ""}`, b])).values()];
  const dependencies: NonNullable<DeletionPreview["dependencies"]> = [];
  const deletes: DeletionPlan["deletes"] = [];
  const unlinks: DeletionPlan["unlinks"] = [];
  const affected: DeletionPreview["affected"] = [];
  for (const row of report.rows) {
    if (!row.count) continue;
    const disposition = row.effect === "release" ? "delete" : row.effect;
    const dep = await describeRelationship(client, "public", row.tab, row.scope, id,
      row.col, disposition, row.count, columns);
    if (row.effect === "release") {
      dep.disposition = "release";
      dep.label = bilingual("Reservas de recursos compartidos", "Shared-resource reservations");
      dep.reason = bilingual("Se liberan las reservas de esta prueba. Se conservan vehículos, personal y sus otras reservas.",
        "Only this test's reservations are released. Vehicles, personnel and their other reservations remain.");
    } else if (row.effect === "delete") {
      dep.reason = bilingual("Se elimina exclusivamente el registro de esta prueba, sujeto a la atestación y a la verificación financiera.",
        "Only this test's owned record is deleted, subject to attestation and independent financial checks.");
    }
    dependencies.push(dep);
    if (disposition === "delete") deletes.push({ schema: "public", table: row.tab, scope: row.scope });
    if (disposition === "unlink") unlinks.push({ schema: "public", table: row.tab, scope: row.scope, column: row.col });
    if (disposition === "delete" || disposition === "unlink")
      affected.push({ table: row.tab, count: row.count, action: row.effect === "release" ? "release" : disposition });
  }
  dependencies.push({ key: "test-cleanup-audit", disposition: "retain",
    label: bilingual("Identidad, historial y auditoría permanente", "Identity, history and permanent audit"),
    reason: bilingual("Se conservan folio, actividad y estados originales, autor y evidencia de eliminación. No se borran usuarios, empresas, activos del Mover ni otras oportunidades. Los vínculos Toku se conservan para correlacionar resultados tardíos.",
      "Original folio, activity, statuses, actor and cleanup evidence remain. Users, businesses, Mover assets and other opportunities are not deleted. Toku correlations remain for late outcomes."), records: [] });
  const label = root.quote_number || id;
  const preview: Omit<DeletionPreview, "previewToken"> = {
    kind: "quotes", mode: "production_test", id, label, evidenceClassification: report.classification,
    canDelete: uniqueBlockers.length === 0, blockers: uniqueBlockers, dependencies, affected,
    linkedQuotes: [], linkedCompanies: [], retainedAudit: true, removesSignInAccount: false, recovery: false,
    confirmationText: `ELIMINAR PRUEBA ${label} ${id}`,
  };
  const digest = createHash("sha256").update(JSON.stringify({ root, report, preview })).digest("hex");
  return { root, preview, digest, deletes, unlinks, subjects: [] };
}

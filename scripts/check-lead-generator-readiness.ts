import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { readFile } from "node:fs/promises";
import { db, pool } from "../server/db";
import * as schema from "../shared/schema";

// Static, report-specific identifiers only. No quote/customer data is read and
// no schema or permissions are changed. Run only against an approved target.
const dependencies = {
  quotes: ["id", "is_partial", "commercial_stage", "quote_origin", "created_by_admin_id", "owner_at_confirmation_id", "commercial_confirmed_at", "price_proposal_version", "user_id"],
  users: ["id", "full_name", "first_name", "last_name"],
  quote_activity_log: ["id", "quote_id", "action_type", "actor_id", "actor_type", "created_at", "metadata"],
  quote_status_history: ["id", "quote_id", "to_status", "actor_id", "actor_type", "created_at"],
  quote_audit_events: ["id", "quote_id", "event_type", "actor_id", "actor_type", "created_at", "revision", "changes"],
  quote_offer_revisions: ["id", "quote_id", "version", "amount", "currency", "snapshot", "sent_at"],
  quote_payment_receipts: ["quote_id", "offer_revision_id", "status", "amount", "currency", "verified_at", "verified_by", "created_at"],
  quote_customer_decisions: ["quote_id", "offer_revision_id", "decision", "actor_id", "created_at"],
  quote_finance_events: ["quote_id", "type", "reason", "created_at"],
  operational_services: ["id", "quote_id", "stage", "finished_at", "completed_at"],
  service_collections: ["service_id", "offer_revision_id", "status", "amount", "currency", "verified_at"],
  quote_service_completions: ["id", "quote_id", "service_id", "actor_id", "completed_at", "evidence_reference"],
  service_physical_completions: ["quote_id", "service_id", "actor_id", "completed_at", "evidence_reference"],
};
let previewPool: Pool | undefined;
try {
  let target = db;
  if (process.argv.includes("--isolated-preview")) {
    const bundle = JSON.parse(await readFile(".migration-private/fresh-launch/dataset.json", "utf8"));
    const manifest = JSON.parse(await readFile(".migration-private/fresh-launch/manifest.json", "utf8"));
    const rehearsal = JSON.parse(await readFile(".migration-private/fresh-launch/rehearsal.json", "utf8"));
    if (!/^[a-f0-9]{64}$/.test(bundle.datasetDigest) || !rehearsal.initialized ||
      rehearsal.manifestDigest !== bundle.manifestDigest || rehearsal.datasetDigest !== bundle.datasetDigest)
      throw new Error("Prepared preview proof required");
    previewPool = new Pool({ host: "127.0.0.1", port: 55439, user: "launch_preview",
      database: `launch_${bundle.datasetDigest.slice(0, 16)}`,
      options: "-c default_transaction_read_only=on", connectionTimeoutMillis: 10000, statement_timeout: 15000 });
    const marker = await previewPool.query("select manifest_digest from fresh_launch_state where key = $1", ["setup-imported"]);
    if (marker.rows[0]?.manifest_digest !== manifest.digest) throw new Error("Preview target marker mismatch");
    target = drizzle(previewPool, { schema });
  }
  const checks: Array<{ identifier: string; ready: boolean }> = [];
  await target.transaction(async tx => {
    const required = Object.entries(dependencies).flatMap(([table, columns]) =>
      columns.map(column => sql`(${table}, ${column})`));
    const result = await tx.execute(sql`with required(table_name,column_name) as (values ${sql.join(required, sql`,`)})
      select r.table_name || '.' || r.column_name as identifier,
        case when c.column_name is null then false
          else has_column_privilege('public.' || r.table_name, r.column_name, 'SELECT') end as ready
      from required r left join information_schema.columns c on c.table_schema = 'public'
        and c.table_name = r.table_name and c.column_name = r.column_name`);
    checks.push(...result.rows.map(row => ({ identifier: String(row.identifier), ready: row.ready === true })));
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
  console.log(JSON.stringify({ state: checks.every(check => check.ready) ? "ready" : "setup_required",
    missingOrUnreadable: checks.filter(check => !check.ready).map(check => check.identifier) }, null, 2));
  if (checks.some(check => !check.ready)) process.exitCode = 1;
} catch {
  console.error("Report readiness could not be inspected; no changes were made.");
  process.exitCode = 1;
} finally { await Promise.all([pool.end(), previewPool?.end()]); }

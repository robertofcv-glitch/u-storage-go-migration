import { db } from "../db";
import { sql } from "drizzle-orm";
import { logEvent } from "../privateLogging";

let ready = false;
export const deletionSchemaReady = () => ready;
export async function initializeAdminDeletion() {
  ready = false;
  try {
    // Readiness only. Production schema belongs to Publish, not application
    // startup; missing audit/recovery storage disables deletion, not sign-in.
    const result = await db.execute(sql`SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='admin_deletion_operations'`);
    const present = new Set(result.rows.map(row => row.column_name));
    const constraints = await db.execute(sql`SELECT indexdef FROM pg_indexes WHERE schemaname='public'
      AND tablename='admin_deletion_operations'`);
    ready = ["id", "kind", "target_id", "actor_id", "state", "reason", "details", "created_at", "updated_at"]
      .every(name => present.has(name)) &&
      constraints.rows.some(row => /UNIQUE INDEX/.test(String(row.indexdef)) && /\(kind, target_id\)/.test(String(row.indexdef)));
    logEvent("admin.deletion_schema", { result: ready ? "ready" : "not-ready" });
  } catch (error) {
    logEvent("admin.deletion_schema", { result: "failed", error }, "error");
  }
}

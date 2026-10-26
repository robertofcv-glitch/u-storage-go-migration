import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { getTableColumns, sql } from "drizzle-orm";
import { quotes, guestQuoteSubmissions, quoteAccessRateLimits } from "@shared/schema";
import { getAccountDatabase, inspectQuoteWriterReadiness } from "./db";
import { setQuotePersistenceReady } from "./quotePersistenceContext";
import { logEvent } from "./privateLogging";
import { inspectProspectWriteReadiness } from "./services/quoteProspectReadiness";

export const QUOTE_SAVING_REPAIR_DIGEST = "6e9e617729d64ab8acbc978fecd743de427b4e9e593face103a020b4b54988b5";
const repairableQuoteColumns = new Set([
  "commercial_stage", "commercial_version", "owner_at_send_id", "owner_at_confirmation_id",
  "commercial_sent_at", "commercial_confirmed_at", "commercial_closed_reason", "final_review",
]);
const required = { quotes, guest_quote_submissions: guestQuoteSubmissions, quote_access_rate_limits: quoteAccessRateLimits };

export async function inspectQuotePersistenceSchema() {
  const result = await getAccountDatabase().execute(sql`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('quotes', 'guest_quote_submissions', 'quote_access_rate_limits')
  `);
  const missing: { table: keyof typeof required; columns: string[]; absent: boolean }[] = [];
  for (const [name, table] of Object.entries(required)) {
    const present = new Set(result.rows.filter(row => row.table_name === name).map(row => String(row.column_name)));
    const columns = Object.values(getTableColumns(table)).map(column => column.name).filter(name => !present.has(name));
    if (columns.length) missing.push({ table: name as keyof typeof required, columns, absent: present.size === 0 });
  }
  return missing;
}

export async function initializeQuotePersistence() {
  setQuotePersistenceReady(false);
  if (process.env.FRESH_LAUNCH_MODE === "true" || process.env.CLERK_ACCOUNT_MODE !== "existing-platform") return;
  if (process.env.QUOTE_SAVING_REPAIR_APPROVAL !== QUOTE_SAVING_REPAIR_DIGEST) {
    setQuotePersistenceReady(false, { reason: "quote-approval-required" });
    logEvent("quote.schema_repair", { result: "blocked", reason: "quote-approval-required" }, "warn");
    return;
  }
  try {
    // New mandatory dependencies cannot be installed by the older, separately
    // approved repair payload. Fail closed before any legacy repair DDL.
    const prospectMissing = await inspectProspectWriteReadiness(getAccountDatabase());
    // Inspect both contracts before returning, so one missing feature does not
    // hide a second gap until the next publish. These are read-only probes.
    let missing = await inspectQuotePersistenceSchema();
    if (prospectMissing.length || missing.length) setQuotePersistenceReady(false, { reason: "quote-schema-not-ready",
      missingIdentifiers: [
        ...prospectMissing.flatMap(item => item.missingIdentifiers),
        ...missing.flatMap(item => item.columns.map(column => `${item.table}.${column}`)),
      ] });
    for (const item of prospectMissing)
      logEvent("quote.schema_checked", { result: "not-ready", ...item }, "error");
    for (const item of missing) logEvent("quote.schema_checked", {
      result: "not-ready", component: item.table, missingCount: item.columns.length,
      missingIdentifiers: item.columns.map(column => `${item.table}.${column}`),
    }, "error");
    if (prospectMissing.length) return;
    // Refuse unknown schema drift rather than running a general migration.
    const canRepair = missing.every(item => item.table === "quotes"
      ? !item.absent && item.columns.every(column => repairableQuoteColumns.has(column))
      : item.absent);
    if (!canRepair) {
      logEvent("quote.schema_repair", { result: "blocked" }, "error");
      return;
    }
    if (missing.length) {
      if (process.env.NODE_ENV !== "production") return;
      const statement = await readFile(resolve("quote-saving-repair.sql"), "utf8").catch(error => {
        if (error.code !== "ENOENT") throw error;
        return readFile(resolve("dist/quote-saving-repair.sql"), "utf8");
      });
      if (createHash("sha256").update(statement).digest("hex") !== QUOTE_SAVING_REPAIR_DIGEST) {
        logEvent("quote.schema_repair", { result: "blocked", reason: "repair-digest-mismatch" }, "error");
        return;
      }
      logEvent("quote.schema_repair", { result: "started" });
      await getAccountDatabase().execute(sql.raw(statement));
      missing = await inspectQuotePersistenceSchema();
      if (missing.length) throw new Error("Quote schema remains unavailable");
      logEvent("quote.schema_repair", { result: "completed" });
    }
    if (!(await inspectQuoteWriterReadiness())) {
      setQuotePersistenceReady(false, { reason: "quote-writer-read-only" });
      logEvent("quote.schema_checked", { result: "not-ready", reason: "quote-writer-read-only" }, "error");
      return;
    }
    setQuotePersistenceReady(true);
    logEvent("quote.schema_checked", { result: "ready" });
  } catch (error) {
    setQuotePersistenceReady(false, { reason: "quote-inspection-failed" });
    logEvent("quote.schema_repair", { result: "failed", reason: "quote-inspection-failed", error }, "error");
  }
}

import { getTableColumns, sql } from "drizzle-orm";
import { clientProspects, quoteProspects, quoteClientIntakes, users, userRoles, authIdentities } from "@shared/schema";
import { db } from "../db";
import { logEvent } from "../privateLogging";
import { randomUUID } from "node:crypto";
import type { Response } from "express";

// Required for every new capture, including a no-contact draft. These objects
// belong to the schema source / Publish flow, never a request-time migration.
export const prospectWriteTables = {
  quote_client_intakes: quoteClientIntakes,
  client_prospects: clientProspects,
  quote_prospects: quoteProspects,
};

export class QuoteSavingUnavailable extends Error {
  readonly code = "QUOTE_SAVING_UNAVAILABLE";
  readonly status = 503;
  constructor() { super("Quote saving setup is temporarily unavailable"); }
}

const readColumns: Record<string, string[]> = Object.fromEntries(
  Object.entries({ ...prospectWriteTables, users, user_roles: userRoles, auth_identities: authIdentities })
    .map(([name, table]) => [name, Object.values(getTableColumns(table)).map(c => c.name)]),
);
// These identity-exclusion probes select only user_id, not the entire row.
for (const name of ["admin_permissions", "mover_profiles", "company_memberships", "partner_company_memberships"])
  readColumns[name] = ["user_id"];

type Executor = Pick<typeof db, "execute">;
export async function inspectProspectWriteReadiness(database: Executor = db) {
  const result = await database.execute(sql`
    SELECT 'column' AS kind, table_name AS component, column_name AS name
      FROM information_schema.columns
      WHERE table_schema='public' AND table_name IN
        (${sql.join(Object.keys(readColumns).map(name => sql`${name}`), sql`, `)})
    UNION ALL
    SELECT 'check', c.relname, con.conname
      FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND con.contype='c' AND con.convalidated
        AND ((c.relname='client_prospects' AND con.conname='client_prospects_lifecycle')
          OR (c.relname='quote_prospects' AND con.conname='quote_prospects_state'))
    UNION ALL
    SELECT 'index', t.relname, i.relname FROM pg_index x
      JOIN pg_class i ON i.oid=x.indexrelid
      JOIN pg_class t ON t.oid=x.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname='public' AND t.relname='client_prospects'
        AND i.relname='client_prospects_claimable_email'
        AND x.indisvalid AND x.indisready AND x.indisunique
        AND x.indnkeyatts=1 AND pg_get_indexdef(x.indexrelid,1,true)='email'
        AND regexp_replace(pg_get_expr(x.indpred,x.indrelid), '[()[:space:]]', '', 'g')
          = 'state=''unclaimed''::textANDemailISNOTNULL'
    UNION ALL
    SELECT 'key', c.relname, pg_get_constraintdef(con.oid)
      FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND con.contype IN ('p','f') AND con.convalidated
        AND c.relname IN ('quote_client_intakes','client_prospects','quote_prospects')
    UNION ALL
    SELECT 'sequence', 'quotes', 'quote_number_seq'
      WHERE to_regclass('public.quote_number_seq') IS NOT NULL
        AND has_sequence_privilege(to_regclass('public.quote_number_seq'), 'USAGE')
  `);
  const missing: Array<{ component: string; missingCount: number }> = [];
  for (const [name, expectedColumns] of Object.entries(readColumns)) {
    const columns = new Set(result.rows.filter(r => r.kind === "column" && r.component === name).map(r => r.name));
    const missingCount = expectedColumns.filter(c => !columns.has(c)).length;
    if (missingCount) missing.push({ component: name, missingCount });
  }
  for (const [kind, component, name] of [
    ["check", "client_prospects", "client_prospects_lifecycle"],
    ["check", "quote_prospects", "quote_prospects_state"],
    ["index", "client_prospects", "client_prospects_claimable_email"],
    ["key", "quote_client_intakes", "PRIMARY KEY (quote_id)"],
    ["key", "client_prospects", "PRIMARY KEY (user_id)"],
    ["key", "quote_prospects", "PRIMARY KEY (quote_id)"],
    ["key", "quote_client_intakes", "FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE"],
    ["key", "client_prospects", "FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE"],
    ["key", "quote_prospects", "FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE"],
    ["key", "quote_prospects", "FOREIGN KEY (user_id) REFERENCES users(id)"],
    ["sequence", "quotes", "quote_number_seq"],
  ]) {
    if (!result.rows.some(r => r.kind === kind && r.component === component && r.name === name))
      missing.push({ component, missingCount: 1 });
  }
  return missing;
}

export async function assertProspectWriteReady(database: Executor = db) {
  const missing = await inspectProspectWriteReadiness(database);
  if (!missing.length) return;
  for (const item of missing) logEvent("quote.schema_checked", { result: "not-ready", ...item }, "error");
  throw new QuoteSavingUnavailable();
}

export function sendQuoteSavingUnavailable(res: Response, error: unknown): boolean {
  if (!(error instanceof QuoteSavingUnavailable)) return false;
  const supportReference = randomUUID();
  logEvent("quote.persistence_failed", { quoteStage: "readiness", status: 503, supportReference }, "error");
  res.set("Cache-Control", "no-store").status(503).json({
    code: error.code, outcome: "not_saved", supportReference,
    message: res.req.get("accept-language")?.startsWith("en")
      ? "Quote saving is temporarily unavailable while setup is completed. Your quote was not saved. Please try again later."
      : "Guardar cotizaciones no está disponible mientras se completa la configuración. Tu cotización no se guardó. Intenta más tarde.",
  });
  return true;
}

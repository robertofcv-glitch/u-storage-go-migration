import type { RequestHandler } from "express";
import { sql } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import { db } from "./db";
import { fleetReadColumns, type FleetReadFeature } from "./fleetReadContract";
import { logEvent } from "./privateLogging";

export class FleetSchemaUnavailable extends Error {
  constructor(public feature: FleetReadFeature, public missingIdentifiers: string[]) {
    super("Fleet database prerequisites require verification");
  }
}

// Read-only, feature-local, deliberately uncached: preparation and later drift
// must be visible without a restart. Never inspect row data or parse SQL errors.
export async function assertFleetReadReady(feature: FleetReadFeature, executor: Pick<typeof db, "execute"> = db) {
  const required = fleetReadColumns(feature);
  const result = await executor.execute(sql`
    SELECT table_name || '.' || column_name AS identifier
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name || '.' || column_name IN (${sql.join(required.map(value => sql`${value}`), sql`, `)})
  `);
  const found = new Set(result.rows.map(row => String(row.identifier)));
  const missing = required.filter(identifier => !found.has(identifier));
  if (missing.length) throw new FleetSchemaUnavailable(feature, missing);
}

export function fleetUnavailableResponse(res: any, error: FleetSchemaUnavailable) {
  const supportReference = randomUUID();
  logEvent("dispatch.schema_unavailable", { supportReference, status: 503,
    missingIdentifiers: error.missingIdentifiers, missingCount: error.missingIdentifiers.length }, "error");
  const problemKey = createHash("sha256").update([...error.missingIdentifiers].sort().join("\n")).digest("hex").slice(0, 24);
  return res.status(503).json({ code: "DISPATCH_SCHEMA_UNAVAILABLE", supportReference, problemKey,
    message: "Fleet, personnel or calendar data is unavailable. Ask support to verify the reviewed database prerequisites using this reference. No resources or schedules were changed." });
}

// Command readiness is deliberately separate from list readiness. ORM/Publish
// can supply every column without supplying any of the reviewed SQL protections.
const personnelGuards = [
  ["partner_crews", "personnel_owner_guard", "personnel_owner_guard", 19],
  ["partner_crews", "trg_partner_personnel_identity", "guard_partner_personnel_identity", 23],
  ["personnel_events", "personnel_history_guard", "personnel_history_guard", 19],
  ["partner_company_memberships", "trg_partner_membership_identity", "guard_partner_membership_identity", 23],
] as const;
export type PersonnelCommandFeature = "personnel-command" | "personnel-window-command" | "personnel-allocation-command";
export async function assertPersonnelCommandReady(feature: PersonnelCommandFeature, executor: Pick<typeof db, "execute"> = db) {
  await assertFleetReadReady(feature, executor);
  const required: ReadonlyArray<readonly [string, string, string, number]> = [
    ...personnelGuards,
    ...(feature === "personnel-window-command"
      ? [["crew_availability_windows", "personnel_window_guard", "personnel_window_guard", 23] as const] : []),
    ...(feature === "personnel-allocation-command"
      ? [["personnel_allocations", "personnel_allocation_guard", "personnel_allocation_guard", 23] as const] : []),
  ];
  const result = await executor.execute(sql`
    SELECT c.relname AS table_name, t.tgname, p.proname, t.tgtype
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
    WHERE n.nspname='public' AND pn.nspname='public' AND NOT t.tgisinternal
      AND t.tgenabled IN ('O','A') AND t.tgqual IS NULL AND t.tgnargs=0
      AND c.relname IN ('partner_crews','personnel_events','partner_company_memberships',
        'crew_availability_windows','personnel_allocations')
  `);
  const missing = required.filter(([table, trigger, fn, type]) => !result.rows.some(row =>
    row.table_name === table && row.tgname === trigger && row.proname === fn && Number(row.tgtype) === type))
    .map(([table, trigger]) => `${table}.${trigger}`);
  if (missing.length) throw new FleetSchemaUnavailable(feature, missing);
}

export const requirePersonnelCommandSchema = (feature: PersonnelCommandFeature): RequestHandler => async (_req, res, next) => {
  try { await assertPersonnelCommandReady(feature); next(); }
  catch (error) {
    if (error instanceof FleetSchemaUnavailable) { fleetUnavailableResponse(res, error); return; }
    next(error);
  }
};

// Always install AFTER the existing authorization middleware.
export const requireFleetReadSchema = (feature: FleetReadFeature): RequestHandler => async (_req, res, next) => {
  try { await assertFleetReadReady(feature); next(); }
  catch (error) {
    if (error instanceof FleetSchemaUnavailable) { fleetUnavailableResponse(res, error); return; }
    next(error); // Preserve connection, permission and timeout classification.
  }
};

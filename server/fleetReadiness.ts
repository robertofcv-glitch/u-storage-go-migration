import type { RequestHandler } from "express";
import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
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
  return res.status(503).json({ code: "DISPATCH_SCHEMA_UNAVAILABLE", supportReference,
    message: "Fleet, personnel or calendar data is unavailable. Ask support to verify the reviewed database prerequisites using this reference. No resources or schedules were changed." });
}

// Always install AFTER the existing authorization middleware.
export const requireFleetReadSchema = (feature: FleetReadFeature): RequestHandler => async (_req, res, next) => {
  try { await assertFleetReadReady(feature); next(); }
  catch (error) {
    if (error instanceof FleetSchemaUnavailable) { fleetUnavailableResponse(res, error); return; }
    next(error); // Preserve connection, permission and timeout classification.
  }
};

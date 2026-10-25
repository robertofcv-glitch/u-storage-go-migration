import type { RequestHandler } from "express";
import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "./db";
import { logEvent } from "./privateLogging";

// Feature-specific, read-only capability. Missing personnel linkage must block
// team operations, not identity verification or unrelated account loading.
export const requirePartnerPersonnelSchema: RequestHandler = async (_req, res, next) => {
  try {
    const result = await db.execute(sql`SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='partner_company_memberships' AND column_name='personnel_id'`);
    if (result.rows.length) return next();
    const supportReference = randomUUID();
    logEvent("partner.team_schema", { result: "not-ready", component: "partner_company_memberships",
      missingCount: 1, missingIdentifiers: ["partner_company_memberships.personnel_id"], supportReference }, "error");
    res.status(503).json({ code: "PARTNER_TEAM_SCHEMA_UNAVAILABLE", supportReference,
      message: "Partner team access requires its separately reviewed schema setup. Nothing changed." });
  } catch (error) { next(error); }
};

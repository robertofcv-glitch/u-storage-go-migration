import type { RequestHandler } from "express";
import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "./db";
import { logEvent } from "./privateLogging";

export async function partnerPersonnelSchemaReady() {
  const result = await db.execute(sql`SELECT count(*)::int AS count FROM information_schema.columns
    WHERE table_schema='public' AND ((table_name='partner_company_memberships' AND column_name='personnel_id')
      OR (table_name='partner_crews' AND column_name IN ('identity_kind','account_binding_id')))`);
  return Number(result.rows[0]?.count) === 3;
}

// Feature-specific, read-only capability. Missing personnel linkage must block
// team operations, not identity verification or unrelated account loading.
export const requirePartnerPersonnelSchema: RequestHandler = async (_req, res, next) => {
  try {
    if (await partnerPersonnelSchemaReady()) return next();
    const supportReference = randomUUID();
    logEvent("partner.team_schema", { result: "not-ready", component: "partner_company_memberships",
      supportReference }, "error");
    res.status(503).json({ code: "PARTNER_TEAM_SCHEMA_UNAVAILABLE", supportReference,
      message: "Partner team access requires its separately reviewed schema setup. Nothing changed." });
  } catch (error) { next(error); }
};

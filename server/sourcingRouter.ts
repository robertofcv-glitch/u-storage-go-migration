import { Router } from "express";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { quotes, sourcingCommitments } from "@shared/schema";
import { getActiveUserId, requireAdmin, requireAdminPermission, requirePlatformPermission } from "./authMiddleware";
import { requireCompanyPermission } from "./companyAuthorization";
import { listOperationsPartners, PartnerParticipationError } from "./services/partnerParticipation";
import { SourcingError, selectDirect, respondDirect, cancelDirect, sourcingSummary, sourcingIssue } from "./services/quoteSourcing";

export function registerSourcingRouter() {
  const r = Router();
  const admin = [requireAdmin, requirePlatformPermission("module:quotes"), requireAdminPermission("canManageQuotes")];
  const errors = (res: any, e: any) => {
    if (e instanceof z.ZodError) return res.status(400).json({ message: e.message });
    if (e instanceof SourcingError || e instanceof PartnerParticipationError) return res.status(e.status).json({ message: e.message });
    console.error("Sourcing operation failed");
    return res.status(500).json({ message: "Sourcing could not be verified" });
  };
  r.get("/admin/quotes/:quoteId/sourcing", ...admin, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try { res.json(await sourcingSummary(req.params.quoteId)); } catch (e) { errors(res, e); }
  });
  r.get("/admin/quotes/:quoteId/sourcing/partners", ...admin, async (_req, res) => {
    try {
      res.json({ partners: (await listOperationsPartners()).filter(p => p.eligibleDirectAllocation)
        .map(({ id, companyName, isInternal, operatingTimezone }) => ({ id, companyName, isInternal, operatingTimezone })) });
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/sourcing/select", ...admin, async (req, res) => {
    try { res.json(await selectDirect(req.params.quoteId, req.body, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/sourcing/cancel", ...admin, async (req, res) => {
    try { res.json(await cancelDirect(req.params.quoteId, req.body, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.get("/partner/sourcing/proposals", requireCompanyPermission("company:read"), async (req: any, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const rows = await db.select({ c: sourcingCommitments, q: quotes }).from(sourcingCommitments)
        .innerJoin(quotes, eq(quotes.id, sourcingCommitments.quoteId))
        .where(eq(sourcingCommitments.moverProfileId, req.company.id)).orderBy(desc(sourcingCommitments.createdAt));
      const proposals = await Promise.all(rows.map(async ({ c, q }) => ({
        ...c, issue: !c.current ? "superseded" : await sourcingIssue(db, q, c),
        expectedVersion: q.sourcingVersion, expectedReviewVersion: q.quoteReviewVersion,
        expectedCommercialVersion: q.commercialVersion,
      })));
      res.json({ proposals });
    } catch (e) { errors(res, e); }
  });
  r.post("/partner/sourcing/proposals/:id/respond", requireCompanyPermission("dispatch:manage"), async (req: any, res) => {
    try {
      const c = await db.query.sourcingCommitments.findFirst({ where: and(eq(sourcingCommitments.id, req.params.id),
        eq(sourcingCommitments.moverProfileId, req.company.id)) });
      if (!c) return res.status(404).json({ message: "Proposal not found" });
      res.json(await respondDirect(c.quoteId, req.body, getActiveUserId(req)!, req.company.id, req.companyMembership.id));
    } catch (e) { errors(res, e); }
  });
  return r;
}

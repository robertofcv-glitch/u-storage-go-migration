import { CompanyCommandError } from "./companyCommandAuthority";
import { Router } from "express";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { quotes, sourcingCommitments } from "@shared/schema";
import { getActiveUserId, requireAdmin, requireAdminPermission, requirePlatformPermission } from "./authMiddleware";
import { requireCompanyPermission } from "./companyAuthorization";
import { listOperationsPartners, PartnerParticipationError, requireParticipationSchema } from "./services/partnerParticipation";
import { SourcingError, selectDirect, respondDirect, cancelDirect, sourcingSummary, sourcingIssue,
  chooseSourcingRoute, confirmInternalAllocation } from "./services/quoteSourcing";
import { biddingPreview, biddingSummary, openRound, closeRound, respondBid, selectBid, fallbackToDirect,
  partnerBidInvitations, sendBidInvitation, parkBidInvitation } from "./services/sourcingBidding";
import { privateHeaders, tokuCsrf } from "./tokuRouter";
import { quoteFeatureReadFailure } from "./quoteFeatureReadFailure";
import { commercialCapacityView, suitabilityInput } from "@shared/partnerCapacity";
import { assessPartnerCapacity } from "./services/partnerCapacity";
import { dispatchErrors } from "./dispatchRouter";
import { sourcingWorkspaceSetup } from "./services/sourcingReadSchema";
import { manualSourcingSchemaReady, currentManualSourcing, confirmManualSourcing, assertNoMoverObligations,
  currentManualAssignment, confirmManualAssignment, currentManualAssignmentCheck,
  checkManualAssignment } from "./services/manualSourcing";
import { inspectManualSourcingInstallation } from "./services/manualSourcing";
import { PersonnelError } from "./services/personnel";
import { ServiceOperationError } from "./services/serviceOperations";
import { serviceAssignmentAccess } from "./serviceAssignmentAccess";

export function registerSourcingRouter() {
  const r = Router();
  const admin = [requireAdmin, requirePlatformPermission("module:quotes"), requireAdminPermission("canManageQuotes")];
  const readAdmin = [requireAdmin, requirePlatformPermission("module:quotes")];
  // The ordinary admin guard also enforces the Commercial section for these URLs.
  // Linked-service authority is an alternative, not a grant to that section.
  const preparation = [serviceAssignmentAccess(admin)];
  const preparationRead = [serviceAssignmentAccess(readAdmin, true)];
  r.use(["/admin/quotes/:quoteId/sourcing", "/partner/sourcing"], privateHeaders, tokuCsrf);
  r.use("/admin/quotes/:quoteId/manual-sourcing", privateHeaders, tokuCsrf);
  const errors = (res: any, e: any) => {
    if (e instanceof CompanyCommandError) return res.status(e.status).json({ message: e.message });
    if (e instanceof PersonnelError || e instanceof ServiceOperationError) return dispatchErrors(res, e);
    if (e instanceof z.ZodError) return res.status(400).json({ message: e.message });
    if (e instanceof SourcingError || e instanceof PartnerParticipationError) return res.status(e.status).json({
      message: e.message, ...(e instanceof PartnerParticipationError ? { code: e.code } : {}),
    });
    console.error("Sourcing operation failed");
    return res.status(500).json({ message: "Sourcing could not be verified" });
  };
  r.get("/admin/quotes/:quoteId/manual-sourcing", ...admin, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const q = await db.query.quotes.findFirst({ where: eq(quotes.id, req.params.quoteId) });
      if (!q) throw new SourcingError("Quote not found", 404);
      const installation = await inspectManualSourcingInstallation();
      const ready = installation.ready;
      let blocker: string | null = ready ? null : "Manual authority setup requires approved installation.";
      if (ready) {
        try { await assertNoMoverObligations(db, q); }
        catch (e) { if (!(e instanceof SourcingError)) throw e; blocker = e.message; }
      }
      const authority = !blocker ? await currentManualSourcing(db, q) : null;
      const confirmation = !blocker ? await currentManualAssignment(db, q) : null;
      const reviewConfirmation = confirmation ? await currentManualAssignmentCheck(db, q, confirmation) : null;
      res.json({ ready, installation, blocker, route: q.finalReview?.sourcingRoute || null,
        version: q.sourcingVersion, reviewVersion: q.quoteReviewVersion, commercialVersion: q.commercialVersion,
        agreementId: q.finalReview?.guidedPriceEvidence?.id || null,
        appointment: q.finalReview?.guidedPriceEvidence?.appointmentInstant || null,
        timezone: q.finalReview?.preparationDraft?.serviceTimezone || null,
        amount: q.finalReview?.preparationDraft?.amount || null,
        currency: q.finalReview?.preparationDraft?.currency || null,
        editable: q.workflowMode === "dispatch" && q.commercialStage === "under_review" &&
          q.workflowStatus === "under_review" && !q.isPartial,
        confirmation: confirmation ? { id: confirmation.id, actorId: confirmation.actorId, at: confirmation.createdAt,
          reason: confirmation.evidence.reason } : null,
        reviewConfirmation: reviewConfirmation ? { id: reviewConfirmation.id, actorId: reviewConfirmation.actorId,
          at: reviewConfirmation.createdAt } : null,
        authority: authority ? { id: authority.id, actorId: authority.actorId, at: authority.createdAt,
          ...authority.evidence } : null });
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/manual-sourcing/confirm", ...admin, async (req, res) => {
    try { res.json(await confirmManualSourcing(req.params.quoteId, req.body, getActiveUserId(req)!)); }
    catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/manual-sourcing/assignment", ...admin, async (req, res) => {
    try { res.json(await confirmManualAssignment(req.params.quoteId, req.body, getActiveUserId(req)!)); }
    catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/manual-sourcing/assignment-check", ...admin, async (req, res) => {
    try { res.json(await checkManualAssignment(req.params.quoteId, req.body, getActiveUserId(req)!)); }
    catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/sourcing/suitability", ...preparation, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const input = suitabilityInput.parse(req.body);
      if (input.vehicleIds !== undefined || input.crewIds !== undefined)
        return res.status(403).json({ message: "Individual resource selection requires Operations resource access" });
      res.json(commercialCapacityView(await assessPartnerCapacity({ companyId: input.moverProfileId, quoteId: req.params.quoteId,
        from: input.startsAt, to: input.endsAt, method: input.method })));
    } catch (error) { return dispatchErrors(res, error); }
  });
  r.get("/admin/quotes/:quoteId/sourcing", ...preparationRead, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
       const setup = await sourcingWorkspaceSetup(req.params.quoteId, getActiveUserId(req)!);
      res.json(setup || await sourcingSummary(req.params.quoteId, getActiveUserId(req)!));
    } catch (e) {
      if (e instanceof SourcingError || e instanceof PartnerParticipationError || e instanceof z.ZodError) return errors(res, e);
      return quoteFeatureReadFailure(res, e, "quote-sourcing");
    }
  });
  r.get("/admin/quotes/:quoteId/sourcing/partners", ...preparationRead, async (_req, res) => {
    try {
      await requireParticipationSchema();
      res.json({ partners: (await listOperationsPartners()).filter(p => p.eligibleDirectAllocation || p.eligibleBidding)
        .map(({ id, companyName, isInternal, operatingTimezone, eligibleDirectAllocation, eligibleBidding }) =>
          ({ id, companyName, isInternal, operatingTimezone, eligibleDirectAllocation, eligibleBidding })) });
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/sourcing/select", ...preparation, async (req, res) => {
    try { res.json(await selectDirect(req.params.quoteId, req.body, getActiveUserId(req)!, (req as any).session?.activePlatformRole)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/sourcing/route", ...admin, async (req, res) => {
    try { res.json(await chooseSourcingRoute(req.params.quoteId, req.body, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/sourcing/confirm-internal", ...admin, async (req, res) => {
    try { res.json(await confirmInternalAllocation(req.params.quoteId, req.body, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/sourcing/cancel", ...preparation, async (req, res) => {
    try { res.json(await cancelDirect(req.params.quoteId, req.body, getActiveUserId(req)!, (req as any).session?.activePlatformRole)); } catch (e) { errors(res, e); }
  });
  r.get("/admin/quotes/:quoteId/sourcing/bidding/preview", ...admin, async (req, res) => {
    try { res.json(await biddingPreview(req.params.quoteId)); } catch (e) { errors(res, e); }
  });
  r.get("/admin/quotes/:quoteId/sourcing/bidding", ...admin, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
       const setup = await sourcingWorkspaceSetup(req.params.quoteId, getActiveUserId(req)!);
      res.json(setup || await biddingSummary(req.params.quoteId));
    } catch (e) {
      if (e instanceof SourcingError || e instanceof PartnerParticipationError || e instanceof z.ZodError) return errors(res, e);
      return quoteFeatureReadFailure(res, e, "quote-sourcing-bidding");
    }
  });
  for (const [name, action] of Object.entries({ open: openRound, close: closeRound, select: selectBid, fallback: fallbackToDirect })) {
    r.post(`/admin/quotes/:quoteId/sourcing/bidding/${name}`, ...admin, async (req, res) => {
      try { res.json(await action(req.params.quoteId, req.body, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
    });
  }
  r.post("/admin/quotes/:quoteId/sourcing/bidding/invitations/:id/send", ...admin, async (req, res) => {
    try { res.json(await sendBidInvitation(req.params.quoteId, req.params.id, undefined, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/sourcing/bidding/invitations/:id/review", ...admin, async (req, res) => {
    try { res.json(await parkBidInvitation(req.params.quoteId, req.params.id, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.get("/partner/sourcing/bidding", requireCompanyPermission("dispatch:manage"), async (req: any, res) => {
    try { res.json(await partnerBidInvitations(req.company.id)); } catch (e) { errors(res, e); }
  });
  r.post("/partner/sourcing/bidding/:quoteId/respond", requireCompanyPermission("dispatch:manage"), async (req: any, res) => {
    try { res.json(await respondBid(req.params.quoteId, req.body, getActiveUserId(req)!, req.company.id, req.companyMembership.id)); }
    catch (e) { errors(res, e); }
  });
  r.get("/partner/sourcing/proposals", requireCompanyPermission("company:read"), async (req: any, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const rows = await db.select({ c: sourcingCommitments, q: quotes }).from(sourcingCommitments)
        .innerJoin(quotes, eq(quotes.id, sourcingCommitments.quoteId))
        .where(eq(sourcingCommitments.moverProfileId, req.company.id)).orderBy(desc(sourcingCommitments.createdAt));
      const proposals = await Promise.all(rows.map(async ({ c, q }) => {
        const issue = !c.current ? "superseded" : await sourcingIssue(db, q, c, true, false);
        // Do not evaluate a changed job against mutable quote requirements and
        // present that result as evidence for the immutable proposal.
        const capacity = !issue && c.status === "pending" ? await assessPartnerCapacity({
          companyId: req.company.id, quoteId: q.id, from: c.startsAt, to: c.endsAt,
          method: c.method === "bidding" ? "bidding" : "directAllocation",
        }) : null;
        return {
          ...c, capacity, issue: issue || (capacity && capacity.quoteSuitability.state !== "ready" ? `capacity_${capacity.quoteSuitability.state}` : null),
          expectedVersion: q.sourcingVersion, expectedReviewVersion: q.quoteReviewVersion,
          expectedCommercialVersion: q.commercialVersion,
        };
      }));
      res.json({ proposals });
    } catch (e) { errors(res, e); }
  });
  r.post("/partner/sourcing/proposals/:id/respond", requireCompanyPermission("dispatch:manage"), async (req: any, res) => {
    try {
      const c = await db.query.sourcingCommitments.findFirst({ where: and(eq(sourcingCommitments.id, req.params.id),
        eq(sourcingCommitments.moverProfileId, req.company.id)) });
      if (!c) return res.status(404).json({ message: "Proposal not found" });
      if (req.body?.commitmentId !== c.id) return res.status(409).json({ message: "Reopen the exact proposal before responding" });
      res.json(await respondDirect(c.quoteId, req.body, getActiveUserId(req)!, req.company.id, req.companyMembership.id));
    } catch (e) { errors(res, e); }
  });
  return r;
}

import { activationParticipationReview, reconcileActivationParticipation } from "./services/moverOperatingAccess";
import { Router } from "express";
import { eq, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { dispatchAssignments, operationalServices, quoteBids, quotes, moverProfiles, partnerVehicles, partnerCrews, vehicleAvailabilityWindows, crewAvailabilityWindows, truckTypes } from "@shared/schema";
import { partnerResourceCalendar } from "./services/partnerResourceCalendar";
import { effectiveAvailability } from "./services/vehicleAvailability";
import { safePerson } from "./services/personnel";
import { storage } from "./storage";
import { getCallerUserId, isAdminImpersonating, requireAdmin, requireAdminPermission, requirePlatformPermission } from "./authMiddleware";
import { transitionMover, changeDocumentWaiver, moverReadiness, lifecycleHistory, MoverLifecycleError } from "./services/moverLifecycle";
import { configurePartnerParticipation, listOperationsPartners, participationInput, PartnerParticipationError, requireParticipationSchema } from "./services/partnerParticipation";
import { assertFleetReadReady, FleetSchemaUnavailable, fleetUnavailableResponse } from "./fleetReadiness";
import { dispatchErrors } from "./dispatchRouter";
import type { FleetReadFeature } from "./fleetReadContract";
import { readMoverWorkspaceProfile, updateMoverWorkspaceProfile, MoverWorkspaceError } from "./services/moverWorkspace";
import { activationCapabilities, readMoverOperatingAccess, setMoverOperatingAccess } from "./services/moverOperatingAccess";
import { registerMoverFinanceRouter } from "./moverFinanceRouter";
import { operationsResourcesRouter } from "./operationsResourcesRouter";
import { assessPartnerCapacity } from "./services/partnerCapacity";
import { capacityWindowInput, suitabilityInput } from "@shared/partnerCapacity";
import { moverWork } from "./services/moverWork";
import { SourcingError } from "./services/quoteSourcing";
import { registerMoverQualityRouter } from "./moverQualityRouter";
import { logEvent } from "./privateLogging";

export function registerOperationsPartnersRouter() {
  const router = Router();
  // Finance authority is independent of company/document/fleet administration.
  router.use(registerMoverFinanceRouter());
  router.use(registerMoverQualityRouter());
  const actor = (req: any) => ({ userId: getCallerUserId(req)!, role: req.session?.activePlatformRole,
    impersonating: isAdminImpersonating(req) || !!req.session?.impersonatedUser || !!req.session?.originalAdminUser });
  const lifecycleError = (res: any, error: unknown) => {
    if (error instanceof z.ZodError) return res.status(400).json({ code: "INVALID_ACTIVATION_COMMAND", message: "Invalid lifecycle command" });
    if (error instanceof MoverLifecycleError) return res.status(error.status).json({ code: error.code, message: error.message });
    logEvent("http.error", { error, status: 500, route: "/api/admin/operations/partners/:id/lifecycle" }, "error");
    return res.status(500).json({ code: "ACTIVATION_UNEXPECTED_FAILURE", message: "The change could not be confirmed. Check the saved state before another change." });
  };
  router.use("/admin/operations/partners", requireAdmin, requirePlatformPermission("module:companies"));
  router.use("/admin/operations/partners/:id/resources", operationsResourcesRouter());
  router.get("/admin/operations/partners/:id/capacity", async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const { from, to } = capacityWindowInput.parse(req.query);
      res.json(await assessPartnerCapacity({ companyId: req.params.id, from, to }));
    } catch (error) { return dispatchErrors(res, error); }
  });
  // Resource detail requires company access in addition to quote authority.
  // Commercial's quote-only route deliberately returns a separate redacted DTO.
  router.post("/admin/operations/partners/:id/capacity/suitability",
    requirePlatformPermission("module:quotes"), requireAdminPermission("canManageQuotes"), async (req, res) => {
      res.set("Cache-Control", "no-store");
      try {
        const { quoteId, ...body } = req.body;
        const parsedQuoteId = z.string().min(1).max(100).parse(quoteId);
        const input = suitabilityInput.parse(body);
        if (input.moverProfileId !== req.params.id) return res.status(409).json({ message: "Mover context changed" });
        res.json(await assessPartnerCapacity({ companyId: req.params.id, quoteId: parsedQuoteId, from: input.startsAt,
          to: input.endsAt, method: input.method, vehicleIds: input.vehicleIds, crewIds: input.crewIds }));
      } catch (error) { return dispatchErrors(res, error); }
    });
  router.get("/admin/operations/partners/:id/readiness", async (req, res) => {
    try { res.json(await moverReadiness(req.params.id)); }
    catch (error) { lifecycleError(res, error); }
  });
  router.get("/admin/operations/partners/:id/lifecycle", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const [profile] = await db.select({ id: moverProfiles.id }).from(moverProfiles).where(eq(moverProfiles.id, req.params.id));
    if (!profile) return res.status(404).json({ message: "Mover not found" });
    const activation = await readMoverOperatingAccess(profile.id);
    res.json({ history: await lifecycleHistory(profile.id), activation,
      capabilities: await activationCapabilities(profile.id, actor(req), activation.available, activation.participationAvailable) });
  });
  router.get("/admin/operations/partners/:id/activation-participation", async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(await activationParticipationReview(req.params.id));
  });
  router.post("/admin/operations/partners/:id/activation-participation", async (req, res) => {
    try { res.json(await reconcileActivationParticipation(req.params.id, actor(req), req.body)); }
    catch (error) {
      if (error instanceof MoverWorkspaceError) return res.status(error.status).json({ message: error.message });
      lifecycleError(res, error);
    }
  });
  router.post("/admin/operations/partners/:id/lifecycle", async (req, res) => {
    try { res.json(req.body?.bypassRequirements === true
      ? await setMoverOperatingAccess(req.params.id, actor(req), req.body)
      : await transitionMover(req.params.id, actor(req), req.body)); }
    catch (error) {
      if (error instanceof MoverWorkspaceError) return res.status(error.status).json({
        code: error.code || (error.status === 503 ? "ACTIVATION_SETUP_REQUIRED" : error.status === 404 ? "MOVER_NOT_FOUND" : "ACTIVATION_CONFLICT"),
        message: error.message });
      lifecycleError(res, error);
    }
  });
  router.post("/admin/operations/partners/:id/document-waivers", async (req, res) => {
    try { res.json(await changeDocumentWaiver(req.params.id, actor(req), req.body)); }
    catch (error) { lifecycleError(res, error); }
  });
  router.get("/admin/operations/partners", async (_req, res) => {
    res.json({ partners: await listOperationsPartners() });
  });
  router.get("/admin/operations/partners/legacy/:legacyId", async (req, res) => {
    const [exact] = await db.select({ id: moverProfiles.id }).from(moverProfiles).where(eq(moverProfiles.id, req.params.legacyId));
    if (exact) return res.json(exact);
    const rows = await db.select({ id: moverProfiles.id }).from(moverProfiles).where(eq(moverProfiles.userId, req.params.legacyId));
    if (rows.length !== 1) return res.status(rows.length ? 409 : 404).json({ message: rows.length ? "Choose a company from the Mover directory" : "No Mover company is linked to this account" });
    res.json(rows[0]);
  });
  router.get("/admin/operations/partners/:id/profile", async (req, res) => {
    try { res.json(await readMoverWorkspaceProfile(req.params.id)); }
    catch (error) {
      if (error instanceof MoverWorkspaceError) return res.status(error.status).json({ message: error.message });
      throw error;
    }
  });
  router.patch("/admin/operations/partners/:id/profile", async (req, res) => {
    try { res.json(await updateMoverWorkspaceProfile(req.params.id, getCallerUserId(req)!, req.body)); }
    catch (error) {
      if (error instanceof z.ZodError) return res.status(400).json({ message: "Invalid company profile", issues: error.issues });
      if (error instanceof MoverWorkspaceError) return res.status(error.status).json({ message: error.message });
      throw error;
    }
  });
  router.get("/admin/operations/partners/:id", async (req, res) => {
    const partner = (await listOperationsPartners()).find(row => row.id === req.params.id);
    if (!partner) return res.status(404).json({ message: "Mover not found" });
    const { hasPlatformManagement } = await import("@shared/platformAdmin");
    const legacyProfileAccess = hasPlatformManagement((req as any).platformAdminAccess?.effectivePermissions || [], "action:companies:manage");
    res.json({ partner, legacyProfileAccess });
  });
  router.get("/admin/operations/partners/:id/work", async (req, res) => {
    res.set("Cache-Control", "no-store");
    try { res.json(await moverWork(req.params.id, true)); }
    catch (error) {
      if (error instanceof SourcingError) return res.status(error.status).json({ message: error.message });
      throw error;
    }
  });
  router.get("/admin/operations/partners/:id/commitments", async (req, res) => {
    const [partner] = await db.select({ id: moverProfiles.id }).from(moverProfiles).where(eq(moverProfiles.id, req.params.id));
    if (!partner) return res.status(404).json({ message: "Mover not found" });
    // Only operational references: private customer/financial payloads remain on
    // their existing independently authorized detail routes.
    const [bids, assignments, services] = await Promise.all([
      db.select({ id: quoteBids.id, quoteId: quoteBids.quoteId, status: quoteBids.status }).from(quoteBids).where(eq(quoteBids.moverProfileId, partner.id)),
      db.select({ id: dispatchAssignments.id, quoteId: dispatchAssignments.quoteId, status: dispatchAssignments.status }).from(dispatchAssignments).where(eq(dispatchAssignments.moverProfileId, partner.id)),
      db.select({ id: operationalServices.id, quoteId: operationalServices.quoteId, status: operationalServices.stage }).from(operationalServices)
        .innerJoin(quotes, eq(quotes.id, operationalServices.quoteId))
        .leftJoin(dispatchAssignments, eq(dispatchAssignments.id, operationalServices.assignmentId))
        .where(or(eq(dispatchAssignments.moverProfileId, partner.id), eq(quotes.assignedMoverProfileId, partner.id))),
    ]);
    res.json({ bids, assignments, services });
  });
  router.get("/admin/operations/partners/:id/resources/:resource", async (req, res) => {
    try {
    const features: Record<string, FleetReadFeature> = {
      fleet: "fleet", availability: "availability", "crew-availability": "crew-windows",
      "effective-availability": "availability", calendar: "calendar",
    };
    const feature = features[req.params.resource];
    if (feature) await assertFleetReadReady(feature);
    const [p] = await db.select().from(moverProfiles).where(eq(moverProfiles.id, req.params.id));
    if (!p) return res.status(404).json({ message: "Mover not found" });
    switch (req.params.resource) {
      case "fleet": return res.json(await db.select().from(partnerVehicles).where(eq(partnerVehicles.moverProfileId, p.id)));
      case "truck-types": return res.json(await db.select().from(truckTypes));
      case "availability": return res.json(await db.select({ window: vehicleAvailabilityWindows, vehicle: partnerVehicles }).from(vehicleAvailabilityWindows).innerJoin(partnerVehicles, eq(partnerVehicles.id, vehicleAvailabilityWindows.vehicleId)).where(eq(partnerVehicles.moverProfileId, p.id)));
      case "crews": return res.json(await db.select({ id: partnerCrews.id, name: partnerCrews.name, role: partnerCrews.role, isActive: partnerCrews.isActive }).from(partnerCrews).where(eq(partnerCrews.moverProfileId, p.id)));
      case "crew-availability": {
        const rows = await db.select({ window: crewAvailabilityWindows, crew: partnerCrews }).from(crewAvailabilityWindows).innerJoin(partnerCrews, eq(partnerCrews.id, crewAvailabilityWindows.crewId)).where(eq(partnerCrews.moverProfileId, p.id));
        return res.json(rows.map(row => ({ window: { ...row.window, label: null }, crew: safePerson(row.crew) })));
      }
      case "effective-availability":
      case "calendar": {
        const from = req.query.from ? new Date(String(req.query.from)) : new Date();
        const to = req.query.to ? new Date(String(req.query.to)) : new Date(from.getTime() + 14 * 86400000);
        if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to || to.getTime() - from.getTime() > 62 * 86400000) return res.status(400).json({ message: "Valid calendar range required (maximum 62 days)" });
        return res.json(req.params.resource === "effective-availability" ? await effectiveAvailability(from, to, p.id) : await partnerResourceCalendar(p, from, to));
      }
      default: return res.status(404).json({ message: "Resource not found" });
    }
    } catch (error) {
      if (error instanceof FleetSchemaUnavailable) return fleetUnavailableResponse(res, error);
      return dispatchErrors(res, error);
    }
  });
  router.put("/admin/operations/partners/:id/participation", async (req, res) => {
    try {
      const input = participationInput.parse(req.body);
      await configurePartnerParticipation(req.params.id, getCallerUserId(req)!, input);
      res.json((await listOperationsPartners()).find(row => row.id === req.params.id));
    } catch (error) {
      if (error instanceof z.ZodError) return res.status(400).json({ message: "Invalid participation settings" });
      if (error instanceof PartnerParticipationError) return res.status(error.status).json({ message: error.message, code: error.code });
      throw error;
    }
  });
  // QUOTES is the established sourcing authority, not a new administration grant.
  router.get("/admin/quote-sourcing/partners", requireAdmin, requirePlatformPermission("module:quotes"), async (_req, res) => {
    try { await requireParticipationSchema(); }
    catch (error) {
      if (error instanceof PartnerParticipationError) return res.status(error.status).json({ message: error.message, code: error.code });
      throw error;
    }
    const rows = await listOperationsPartners();
    res.json({ partners: rows.filter(row => row.eligibleDirectAllocation || row.eligibleBidding).map(row => ({
      id: row.id, companyName: row.companyName, isInternal: row.isInternal, serviceAreas: row.serviceAreas,
      directAllocation: row.eligibleDirectAllocation, bidding: row.eligibleBidding,
    })) });
  });
  return router;
}

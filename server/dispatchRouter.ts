import { assertCompanyCommand, CompanyCommandError } from "./companyCommandAuthority";
import { serviceAssignmentAccess } from "./serviceAssignmentAccess";
import { appointmentDisplay } from "@shared/quoteDateDisplay";
import { Router } from "express";
import { z } from "zod";
import { and, desc, eq, gte, inArray, isNull, lte, notExists, sql } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import { getActiveUserId, getCallerUserId, requireAdmin, requireAdminPermission, requirePlatformPermission, requireAuth, requireMover, requireClient } from "./authMiddleware";
import { requireCompanyPermission, resolveActiveCompany } from "./companyAuthorization";
import { partnerVehicles, vehicleAvailabilityWindows, dispatchAssignments, assignmentVehicles, assignmentReservations, quotes, moverProfiles, quoteActivityLog, operationalServices, serviceCollections, quoteOfferRevisions, DISPATCH_ASSIGNMENT_STATUS, DISPATCH_STATUS, RESERVATION_STATUS, truckTypes, partnerCrews, crewAvailabilityWindows, partnerOperatingSchedules, partnerCalendarExceptions } from "@shared/schema";
import { proposeAssignment, releaseAssignment, respondToAssignment, DispatchError } from "./services/dispatchService";
import { toPartnerSafeQuote } from "./services/dispatchDtos";
import { recordCustomerDecision, rejectDispatchOffer, ServiceOperationError } from "./services/serviceOperations";
import { QuoteLifecycleError } from "./services/quoteLifecycle";
import { FinalOfferError } from "./services/finalOffers";
import { configuredAppointmentCity } from "./services/cityAppointments";
import { normalizeQuoteStage, QUOTE_STAGE } from "@shared/workflowStages";
import { AvailabilityError, changeClosure, changeWindow, checkedRange, coversInterval, effectiveAvailability, saveOverrides, saveSchedule, schedulePreview, updateVehicle } from "./services/vehicleAvailability";
import { schedulePatternSchema } from "@shared/vehicleAvailability";
import { assignmentCrews } from "@shared/schema";
import { PartnerParticipationError } from "./services/partnerParticipation";
import { registerPersonnelRoutes, profileBody } from "./personnelRouter";
import { requirePartnerPersonnelSchema } from "./partnerTeamReadiness";
import { PersonnelError, safePerson, savePerson, changePersonnelWindow, effectivePersonnel } from "./services/personnel";
import { personnelAllocations, crewAssignmentReservations } from "@shared/schema";
import { partnerResourceCalendar } from "./services/partnerResourceCalendar";
import { logEvent, safeErrorMetadata } from "./privateLogging";
import type { ErrorRequestHandler } from "express";
import { FleetSchemaUnavailable, fleetUnavailableResponse, requireFleetReadSchema, requirePersonnelCommandSchema } from "./fleetReadiness";
import { registerServiceAllocationRoutes } from "./serviceAllocationRouter";
import { DocumentError } from "./services/partnerDocuments";
import { PLATFORM_CAPABILITIES } from "@shared/platformAdmin";

const id = z.string().min(1);
const windowFields = { startsAt: z.coerce.date(), endsAt: z.coerce.date() };
const windowSchema = z.object(windowFields).refine(x => x.startsAt < x.endsAt, "startsAt must precede endsAt");
const vehicleSchema = z.object({ moverProfileId: id, name: z.string().trim().min(1).max(160), make: z.string().trim().max(100).optional().nullable(), model: z.string().trim().max(100).optional().nullable(), registration: z.string().trim().max(80).optional().nullable(), vehicleType: z.string().optional().nullable(), capacity: z.string().optional().nullable(), truckTypeId: id.optional().nullable(), isActive: z.boolean().optional() });
const crewSchema = z.object({ name: z.string().trim().min(1), role: z.string().trim().max(100).optional(), memberUserId: id.optional().nullable(), isActive: z.boolean().optional() });

export function dispatchErrors(res: any, e: any) {
  if (e instanceof DocumentError) return res.status(e.status).json({ message: e.message });
  if (e instanceof CompanyCommandError) return res.status(e.status).json({ message: e.message });
  if (e instanceof FleetSchemaUnavailable) return fleetUnavailableResponse(res, e);
  if (e instanceof PersonnelError) return res.status(e.status).json({ message: e.message, commitments: e.commitments });
  if (e instanceof PartnerParticipationError) return res.status(e.status).json({ message: e.message });
  if (e instanceof AvailabilityError) return res.status(e.status).json({ message: e.message, commitments: e.commitments });
  if (e instanceof z.ZodError) return res.status(400).json({
    message: "Revisa los campos indicados / Check the indicated fields",
    fields: e.issues.map(i => ({ field: i.path.join("."), message: i.message })),
  });
  if (e instanceof DispatchError || e instanceof ServiceOperationError || e instanceof QuoteLifecycleError || e instanceof FinalOfferError)
    return res.status(e.status).json({ message: e.message });
  const code = safeErrorMetadata(e).code;
  if (code === "25006") {
    logEvent("dispatch.operation_failed", { error: e, status: 423 }, "error");
    return res.status(423).json({ code: "DISPATCH_READ_ONLY",
      message: "The database is temporarily not accepting changes. Nothing was saved; please retry in a few minutes. / La base de datos no acepta cambios temporalmente. No se guardó nada; inténtalo de nuevo en unos minutos." });
  }
  const schemaUnavailable = code === "42703" || code === "42P01";
  const status = schemaUnavailable ? 503 : 500;
  logEvent("dispatch.operation_failed", { error: e, status }, "error");
  return res.status(status).json(schemaUnavailable
    ? { code: "DISPATCH_SCHEMA_UNAVAILABLE", message: "Dispatch data is unavailable until its database prerequisites are verified. Please retry after verification." }
    : { message: "Dispatch operation failed" });
}
const errors = dispatchErrors;
async function partnerForUser(req: any) {
  const active = req.company ? { company: req.company } : await resolveActiveCompany(req);
  return active?.company;
}

export function projectCalendarResourceRows<TWindow, TResource>(
  rows: Array<{ window: TWindow; resource: TResource }>,
  key: "vehicle" | "crew",
) {
  return rows.map(({ window, resource }) => ({ window, [key]: resource }));
}

export function toCustomerOfferRevision(
  offer: typeof quoteOfferRevisions.$inferSelect | undefined,
  workflowStatus: string | null | undefined,
) {
  const stage = normalizeQuoteStage(workflowStatus);
  const visible = ([
    QUOTE_STAGE.SENT,
    QUOTE_STAGE.AWAITING_DECISION,
    QUOTE_STAGE.ACCEPTED_PENDING_BOOKING_PAYMENT,
    QUOTE_STAGE.CLOSED_WON,
    QUOTE_STAGE.CLOSED_LOST,
    QUOTE_STAGE.EXPIRED,
  ] as string[]).includes(stage);
  if (!offer || !visible) return null;
  return {
    id: offer.id,
    version: offer.version,
    amount: offer.amount,
    currency: offer.currency,
    terms: offer.terms,
    paymentTerms: offer.paymentTerms,
    deadline: offer.deadline,
    note: offer.note,
  };
}

export function registerDispatchRouter() {
  const r = Router();
  const admin = [requireAdmin, requirePlatformPermission("module:quotes"), requireAdminPermission("canManageQuotes")];
  const operationsRead = [requireAdmin, requirePlatformPermission(PLATFORM_CAPABILITIES.SERVICE_READ)];
  registerPersonnelRoutes(r, admin, errors);
  registerServiceAllocationRoutes(r, admin, errors);

  r.get("/admin/dispatch/fleet", ...operationsRead, requireFleetReadSchema("fleet"), async (_req, res) => res.json(await db.select({ vehicle: partnerVehicles, partner: moverProfiles }).from(partnerVehicles).leftJoin(moverProfiles, eq(partnerVehicles.moverProfileId, moverProfiles.id))));
  r.post("/admin/dispatch/fleet", ...admin, async (req, res) => {
    try { const data = vehicleSchema.extend({ truckTypeId: id }).parse(req.body); const type = await db.query.truckTypes.findFirst({ where: and(eq(truckTypes.id, data.truckTypeId), eq(truckTypes.isActive, true)) }); if (!type) return res.status(400).json({ message: "An active canonical truck type is required" }); const [row] = await db.insert(partnerVehicles).values({ ...data, legacyCapacityNeedsReview: false }).returning(); res.status(201).json(row); } catch (e) { errors(res, e); }
  });
  r.patch("/admin/dispatch/fleet/:id", ...admin, async (req, res) => {
    try { const data = vehicleSchema.partial().omit({ moverProfileId: true }).parse(req.body); res.json(await updateVehicle(req.params.id, undefined, data)); } catch (e) { errors(res, e); }
  });
  r.delete("/admin/dispatch/fleet/:id", ...admin, async (req, res) => { try { res.json(await updateVehicle(req.params.id, undefined, { isActive: false })); } catch (e) { errors(res, e); } });

  r.get("/admin/dispatch/availability", ...admin, requireFleetReadSchema("availability"), async (req, res) => {
    const q = id.safeParse(req.query.vehicleId);
    const rows = await db.select().from(vehicleAvailabilityWindows).where(q.success ? eq(vehicleAvailabilityWindows.vehicleId, q.data) : undefined).orderBy(desc(vehicleAvailabilityWindows.startsAt));
    res.json(rows);
  });
  r.post("/admin/dispatch/availability", ...admin, async (req, res) => {
    try { const body = z.object({ ...windowFields, vehicleId: id, label: z.string().max(200).optional().nullable(), isAvailable: z.boolean().optional() }).parse(req.body); res.status(201).json(await changeWindow({ vehicleId: body.vehicleId, data: body })); } catch (e) { errors(res, e); }
  });
  r.patch("/admin/dispatch/availability/:id", ...admin, async (req, res) => {
    try { const data = z.object({ startsAt: z.coerce.date().optional(), endsAt: z.coerce.date().optional(), label: z.string().max(200).optional().nullable(), isAvailable: z.boolean().optional() }).parse(req.body); res.json(await changeWindow({ id: req.params.id, data })); } catch (e) { errors(res, e); }
  });
  r.delete("/admin/dispatch/availability/:id", ...admin, async (req, res) => { try { res.json(await changeWindow({ id: req.params.id, remove: true })); } catch (e) { errors(res, e); } });
  r.get("/admin/dispatch/availability/search", ...operationsRead, async (req, res) => {
    try {
      const q = windowSchema.parse(req.query);
      const data = await effectiveAvailability(q.startsAt, q.endsAt);
      const rows = data.vehicles.filter(row => coversInterval(row.intervals, q.startsAt, q.endsAt)).map(row => ({
        id: `effective-${row.vehicle.id}`, vehicleId: row.vehicle.id, ...q, isAvailable: true,
      }));
      res.json(rows);
    } catch (e) { errors(res, e); }
  });

  r.post("/admin/dispatch/quotes/:quoteId/assignments", requireAdmin,
    serviceAssignmentAccess([requirePlatformPermission(PLATFORM_CAPABILITIES.SERVICE_OPERATIONS_PREPARE)]), async (req, res) => {
    try { const body = z.object({ moverProfileId: id, vehicleIds: z.array(id).min(1), crewIds: z.array(id).optional(), key: z.string().min(8).max(150).optional(),
      expectedRoster: z.array(z.object({ crewId: id, vehicleId: id.nullable(), source: z.enum(["manual", "regular", "temporary"]) })).optional(),
      ...windowFields }).parse(req.body); res.status(201).json(await proposeAssignment({ ...body, quoteId: req.params.quoteId, actorId: getActiveUserId(req)!,
        activeRole: (req as any).session?.activePlatformRole })); } catch (e) { errors(res, e); }
  });
  r.get("/admin/dispatch/quotes/:quoteId/detail", requireAdmin, serviceAssignmentAccess([requirePlatformPermission("module:quotes")], true), async (req, res) => {
    const quote = await db.query.quotes.findFirst({ where: eq(quotes.id, req.params.quoteId) });
    if (!quote) return res.status(404).json({ message: "Quote not found" });
    const latestOffer = await db.query.quoteOfferRevisions.findFirst({
      where: eq(quoteOfferRevisions.quoteId, quote.id),
      orderBy: [desc(quoteOfferRevisions.version)],
    });
    const activeOffer = toCustomerOfferRevision(latestOffer, quote.workflowStatus);
    const assignments = await db.select({ assignment: dispatchAssignments, partner: moverProfiles }).from(dispatchAssignments).leftJoin(moverProfiles, eq(dispatchAssignments.moverProfileId, moverProfiles.id)).where(eq(dispatchAssignments.quoteId, quote.id));
    const enriched = await Promise.all(assignments.map(async x => ({ ...x.assignment, partner: x.partner,
      personnel: await db.select({ crewId: assignmentCrews.crewId, vehicleId: assignmentCrews.vehicleId, source: assignmentCrews.source,
        name: partnerCrews.name, role: partnerCrews.role, identityKind: partnerCrews.identityKind, isActive: partnerCrews.isActive, reservationStatus: crewAssignmentReservations.status })
        .from(assignmentCrews).innerJoin(partnerCrews, eq(partnerCrews.id, assignmentCrews.crewId))
        .leftJoin(crewAssignmentReservations, and(eq(crewAssignmentReservations.assignmentId, x.assignment.id),
          eq(crewAssignmentReservations.crewId, partnerCrews.id), inArray(crewAssignmentReservations.status, ["tentative", "confirmed"])))
        .where(eq(assignmentCrews.assignmentId, x.assignment.id)),
      vehicles: await db.select({ vehicle: partnerVehicles, reservation: assignmentReservations }).from(assignmentVehicles).innerJoin(partnerVehicles, eq(assignmentVehicles.vehicleId, partnerVehicles.id)).leftJoin(assignmentReservations, and(eq(assignmentReservations.assignmentId, x.assignment.id), eq(assignmentReservations.vehicleId, partnerVehicles.id), inArray(assignmentReservations.status, ["tentative", "confirmed"]))).where(eq(assignmentVehicles.assignmentId, x.assignment.id)) })));
    res.json({ quote, activeOffer: activeOffer || null, assignments: enriched.map(a => ({ ...a,
      staffingStatus: a.personnel.filter(p => p.reservationStatus && p.identityKind === "individual" && p.isActive).length >= Math.max(1, a.crewCountRequired || 0) ? "staffed" : "pending" })) });
  });
  r.post("/admin/dispatch/assignments/:id/cancel", requireAdmin, async (req, res, next) => {
    try {
      const row = await db.query.dispatchAssignments.findFirst({ where: eq(dispatchAssignments.id, req.params.id) });
      if (!row) return res.status(404).json({ message: "Assignment not found" });
      req.params.quoteId = row.quoteId;
      next();
    } catch (e) { errors(res, e); }
  }, serviceAssignmentAccess(admin.slice(1)), async (req, res) => {
    try { res.json(await releaseAssignment(req.params.id, undefined, getCallerUserId(req)!, (req as any).session?.activePlatformRole)); }
    catch (e) { errors(res, e); }
  });

  r.get("/client/dispatch/quotes/:quoteId/detail", requireClient, async (req, res) => {
    const quote = await db.query.quotes.findFirst({ where: and(eq(quotes.id, req.params.quoteId), eq(quotes.userId, getActiveUserId(req)!)) });
    if (!quote) return res.status(404).json({ message: "Quote not found" });
    const latestOffer = await db.query.quoteOfferRevisions.findFirst({
      where: eq(quoteOfferRevisions.quoteId, quote.id),
      orderBy: [desc(quoteOfferRevisions.version)],
    });
    const activeOffer = latestOffer?.version === quote.priceProposalVersion
      ? toCustomerOfferRevision(latestOffer, quote.workflowStatus) : null;
    const accepted = quote.priceClientResponse === "accepted";
    const assignment = accepted ? await db.query.dispatchAssignments.findFirst({ where: and(eq(dispatchAssignments.quoteId, quote.id), eq(dispatchAssignments.status, DISPATCH_ASSIGNMENT_STATUS.ACCEPTED)) }) : undefined;
    const vehicles = assignment
      ? await db.select({ vehicle: partnerVehicles })
          .from(assignmentVehicles)
          .innerJoin(partnerVehicles, eq(assignmentVehicles.vehicleId, partnerVehicles.id))
          .where(eq(assignmentVehicles.assignmentId, assignment.id))
      : [];
    const partner = assignment
      ? await db.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, assignment.moverProfileId) })
      : undefined;
    const service = await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, quote.id) });
    const collection = service ? await db.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, service.id) }) : undefined;
    res.json({
      quote: {
        id: quote.id,
        workflowMode: quote.workflowMode,
        workflowStatus: quote.workflowStatus,
        commercialStage: quote.commercialStage,
        priceProposalAmount: activeOffer?.amount || null,
        priceProposalVersion: activeOffer?.version || 0,
        priceProposalCurrency: activeOffer?.currency || null,
        priceProposalNote: activeOffer?.note || null,
        priceClientResponse: quote.priceClientResponse,
        assignedMoverProfileId: assignment ? quote.assignedMoverProfileId : null,
        assignedMover: partner ? {
          id: partner.id,
          companyName: partner.companyName,
        } : null,
        collectionStatus: collection?.status || null,
        paymentDeadline: collection?.deadline || null,
      },
      activeOffer,
      assignment: assignment ? { ...assignment, vehicleCount: vehicles.length, vehicles } : null,
    });
  });
  r.post("/client/dispatch/quotes/:quoteId/price-response", requireClient, async (req, res) => {
    try {
      const userId = getActiveUserId(req)!;
      const quote = await db.query.quotes.findFirst({ where: and(eq(quotes.id, req.params.quoteId), eq(quotes.userId, userId)) });
      if (!quote) return res.status(404).json({ message: "Quote not found" });
      const body = z.object({
        response: z.enum(["accepted", "rejected", "change_requested"]),
        proposalVersion: z.number().int().nonnegative(),
        note: z.string().trim().max(2000).optional(),
      }).refine(value => value.response !== "change_requested" && value.response !== "rejected" || !!value.note, {
        message: "A note is required when requesting a change",
        path: ["note"],
      }).parse(req.body);
      if (quote.workflowMode !== "dispatch" || normalizeQuoteStage(quote.workflowStatus) !== QUOTE_STAGE.AWAITING_DECISION || quote.priceClientResponse) return res.status(409).json({ message: "Quote is not awaiting a client price response" });
      if (quote.priceProposalVersion !== body.proposalVersion) return res.status(409).json({ message: "Quote changed while responding" });
      if (body.response === "rejected") {
        const row = await rejectDispatchOffer({ quoteId: quote.id, proposalVersion: body.proposalVersion, actorId: userId, note: body.note });
        return res.json(row);
      }
      await recordCustomerDecision({
        quoteId: quote.id,
        decision: body.response,
        note: body.note,
        actorId: userId,
        expectedProposalVersion: body.proposalVersion,
      });
      const row = await db.query.quotes.findFirst({ where: eq(quotes.id, quote.id) });
      res.json(row);
    } catch (e) { errors(res, e); }
  });

  const currentPartnerAssignment = (companyId: string) => and(
    eq(dispatchAssignments.moverProfileId, companyId), inArray(dispatchAssignments.status, ["proposed", "accepted"]),
    notExists(db.select({ id: operationalServices.id }).from(operationalServices).where(and(
      eq(operationalServices.quoteId, dispatchAssignments.quoteId),
      sql`${operationalServices.assignmentId} is distinct from ${dispatchAssignments.id}`,
      eq(dispatchAssignments.status, "accepted"),
    ))),
  );
  r.get("/partner/dispatch/assignments", requireCompanyPermission("company:read"), async (req, res) => {
    res.set("Cache-Control", "no-store");
    const p = await partnerForUser(req);
    res.json(await db.select({ id: dispatchAssignments.id, status: dispatchAssignments.status,
      startsAt: dispatchAssignments.startsAt, endsAt: dispatchAssignments.endsAt }).from(dispatchAssignments)
      .where(currentPartnerAssignment(p.id)).orderBy(desc(dispatchAssignments.createdAt)));
  });
  r.get("/partner/dispatch/assignments/:id", requireCompanyPermission("company:read"), async (req, res) => {
    res.set("Cache-Control", "no-store");
    const p = await partnerForUser(req);
    const [row] = await db.select({ assignment: dispatchAssignments, quote: quotes }).from(dispatchAssignments)
      .innerJoin(quotes, eq(dispatchAssignments.quoteId, quotes.id))
      .where(and(eq(dispatchAssignments.id, req.params.id), currentPartnerAssignment(p.id)));
    if (!row) return res.status(404).json({ message: "Assignment not found" });
    const vehicles = await db.select({ vehicle: { id: partnerVehicles.id, name: partnerVehicles.name } })
      .from(assignmentVehicles).innerJoin(partnerVehicles, eq(assignmentVehicles.vehicleId, partnerVehicles.id))
      .where(and(eq(assignmentVehicles.assignmentId, row.assignment.id), eq(partnerVehicles.moverProfileId, p.id)));
    const service = await db.query.operationalServices.findFirst({ where: eq(operationalServices.assignmentId, row.assignment.id) });
    let serviceTimezone = (service?.snapshot as any)?.timezone || null;
    if (!service) {
      try { serviceTimezone = (await configuredAppointmentCity(db, row.quote.finalReview?.preparationDraft?.originCityId)).timezone; }
      catch { /* Proposed legacy schedules require review, never company-zone inference. */ }
    }
    res.json({ id: row.assignment.id, status: row.assignment.status, startsAt: row.assignment.startsAt,
      endsAt: row.assignment.endsAt, serviceTimezone, appointment: service ? appointmentDisplay(service.snapshot) : null, quote: toPartnerSafeQuote(row.quote), vehicles });
  });
  r.post("/partner/dispatch/assignments/:id/respond", requireCompanyPermission("dispatch:manage"), async (req: any, res) => { try { const p = await partnerForUser(req); const body = z.object({ response: z.enum(["accepted", "declined"]), note: z.string().max(2000).optional() }).parse(req.body); const result = await respondToAssignment({ assignmentId: req.params.id, moverProfileId: p.id, actorId: getActiveUserId(req)!, companyId: req.company.id, membershipId: req.companyMembership.id, ...body } as any); res.json(result); } catch (e) { errors(res, e); } });

  // Partners may manage only their own fleet and windows.
  r.get("/partner/dispatch/fleet", requireCompanyPermission("company:read"), requireFleetReadSchema("fleet"), async (req, res) => { const p = await partnerForUser(req); res.json(await db.select().from(partnerVehicles).where(eq(partnerVehicles.moverProfileId, p.id))); });
  r.get("/partner/dispatch/truck-types", requireCompanyPermission("company:read"), async (_req, res) => {
    res.json(await db.select().from(truckTypes).where(eq(truckTypes.isActive, true)).orderBy(truckTypes.sortOrder));
  });
  r.post("/partner/dispatch/fleet", requireCompanyPermission("fleet:manage"), async (req, res) => {
    try {
      const p = await partnerForUser(req);
      const body = vehicleSchema.omit({ moverProfileId: true }).extend({ truckTypeId: id }).parse(req.body);
      const row = await db.transaction(async tx => {
        await assertCompanyCommand(tx, p.id);
        const [type] = await tx.select().from(truckTypes).where(and(eq(truckTypes.id, body.truckTypeId), eq(truckTypes.isActive, true))).for("share");
        if (!type) throw new AvailabilityError("An active canonical truck type is required");
        const [created] = await tx.insert(partnerVehicles).values({ ...body, moverProfileId: p.id, legacyCapacityNeedsReview: false }).returning();
        return created;
      });
      res.status(201).json(row);
    } catch (e) { errors(res, e); }
  });
  r.patch("/partner/dispatch/fleet/:id", requireCompanyPermission("fleet:manage"), async (req, res) => { try { const p = await partnerForUser(req); const body = vehicleSchema.omit({ moverProfileId: true }).partial().parse(req.body); const version = z.string().datetime().optional().parse(req.body.expectedUpdatedAt); res.json(await updateVehicle(req.params.id, p.id, body, version)); } catch (e) { errors(res, e); } });
  r.delete("/partner/dispatch/fleet/:id", requireCompanyPermission("fleet:manage"), async (req, res) => { try { const p = await partnerForUser(req); const version = z.string().datetime().optional().parse(req.body?.expectedUpdatedAt); res.json(await updateVehicle(req.params.id, p.id, { isActive: false }, version)); } catch (e) { errors(res, e); } });
  r.get("/partner/dispatch/effective-availability", requireCompanyPermission("company:read"), async (req, res) => {
    try { const p = await partnerForUser(req); const q = z.object({ from: z.coerce.date(), to: z.coerce.date() }).parse(req.query); res.json(await effectiveAvailability(q.from, q.to, p.id)); } catch (e) { errors(res, e); }
  });
  r.post("/partner/dispatch/fleet/:id/schedule/preview", requireCompanyPermission("availability:manage"), async (req, res) => {
    try { const p = await partnerForUser(req); const q = z.object({ pattern: schedulePatternSchema, from: z.coerce.date(), to: z.coerce.date() }).parse(req.body); res.json(await schedulePreview(req.params.id, p.id, q.pattern, q.from, q.to)); } catch (e) { errors(res, e); }
  });
  r.put("/partner/dispatch/fleet/:id/schedule", requireCompanyPermission("availability:manage"), async (req, res) => {
    try { const p = await partnerForUser(req); const q = z.object({ pattern: schedulePatternSchema, expectedRevision: z.number().int().nonnegative(), confirmed: z.literal(true) }).parse(req.body); res.json(await saveSchedule(req.params.id, p.id, q.pattern, q.expectedRevision)); } catch (e) { errors(res, e); }
  });
  r.post("/partner/dispatch/fleet/:id/overrides", requireCompanyPermission("availability:manage"), async (req, res) => {
    try { const p = await partnerForUser(req); const q = z.object({ fromDate: z.string(), toDate: z.string(), blockIndex: z.number().int().min(0).max(2).nullable(), isAvailable: z.boolean(), expectedRevision: z.number().int().nonnegative(), confirmed: z.literal(true) }).parse(req.body); res.json(await saveOverrides(req.params.id, p.id, q)); } catch (e) { errors(res, e); }
  });
  r.get("/partner/dispatch/availability", requireCompanyPermission("company:read"), requireFleetReadSchema("availability"), async (req, res) => { const p = await partnerForUser(req); const rows = await db.select({ window: vehicleAvailabilityWindows, vehicle: partnerVehicles }).from(vehicleAvailabilityWindows).innerJoin(partnerVehicles, eq(vehicleAvailabilityWindows.vehicleId, partnerVehicles.id)).where(eq(partnerVehicles.moverProfileId, p.id)); res.json(rows); });
  r.post("/partner/dispatch/availability", requireCompanyPermission("availability:manage"), async (req, res) => { try { const p = await partnerForUser(req); const body = z.object({ ...windowFields, vehicleId: id, label: z.string().max(200).optional().nullable(), isAvailable: z.boolean().optional() }).parse(req.body); res.status(201).json(await changeWindow({ vehicleId: body.vehicleId, companyId: p.id, data: body })); } catch (e) { errors(res, e); } });
  r.patch("/partner/dispatch/availability/:id", requireCompanyPermission("availability:manage"), async (req, res) => {
    try {
      const p = await partnerForUser(req);
      if (!p) return res.status(403).json({ message: "Mover profile required" });
      const body = z.object({
        startsAt: z.coerce.date().optional(),
        endsAt: z.coerce.date().optional(),
        label: z.string().optional().nullable(),
        isAvailable: z.boolean().optional(),
      }).parse(req.body);
      res.json(await changeWindow({ id: req.params.id, companyId: p.id, data: body }));
    } catch (e) { errors(res, e); }
  });
  r.delete("/partner/dispatch/availability/:id", requireCompanyPermission("availability:manage"), async (req, res) => { try { const p = await partnerForUser(req); res.json(await changeWindow({ id: req.params.id, companyId: p.id, remove: true })); } catch (e) { errors(res, e); } });
  r.get("/partner/dispatch/crews", requireCompanyPermission("company:read"), requireFleetReadSchema("personnel"), async (req, res) => { const p = await partnerForUser(req); res.json((await db.select().from(partnerCrews).where(eq(partnerCrews.moverProfileId, p.id))).map(safePerson)); });
  r.post("/partner/dispatch/crews", requireCompanyPermission("fleet:manage"), requirePartnerPersonnelSchema, requirePersonnelCommandSchema("personnel-command"), async (req, res) => { try { const p = await partnerForUser(req); const body = profileBody(req.body); res.status(201).json(await savePerson(p.id, getActiveUserId(req)!, undefined, body.fields, body.reason)); } catch (e) { errors(res, e); } });
  r.patch("/partner/dispatch/crews/:id", requireCompanyPermission("fleet:manage"), requirePartnerPersonnelSchema, requirePersonnelCommandSchema("personnel-command"), async (req, res) => { try { const p = await partnerForUser(req); const body = profileBody(req.body); res.json(await savePerson(p.id, getActiveUserId(req)!, req.params.id, body.fields, body.reason, body.expectedUpdatedAt)); } catch (e) { errors(res, e); } });
  r.get("/partner/dispatch/crew-availability", requireCompanyPermission("company:read"), requireFleetReadSchema("crew-windows"), async (req, res) => { const p = await partnerForUser(req); const rows = await db.select({ window: crewAvailabilityWindows, crew: partnerCrews }).from(crewAvailabilityWindows).innerJoin(partnerCrews, eq(crewAvailabilityWindows.crewId, partnerCrews.id)).where(eq(partnerCrews.moverProfileId, p.id)); res.json(rows.map(row => ({ window: { ...row.window, label: null }, crew: safePerson(row.crew) }))); });
  r.post("/partner/dispatch/crew-availability", requireCompanyPermission("availability:manage"), requirePersonnelCommandSchema("personnel-window-command"), async (req, res) => { try { const p = await partnerForUser(req); const body = z.object({ ...windowFields, crewId: id, label: z.string().max(200).optional().nullable(), isAvailable: z.boolean().optional() }).parse(req.body); res.status(201).json(await changePersonnelWindow(p.id, getActiveUserId(req)!, undefined, body)); } catch (e) { errors(res, e); } });
  r.get("/partner/dispatch/calendar", requireCompanyPermission("company:read"), async (req, res) => {
    try {
    const p = await partnerForUser(req); const from = req.query.from ? new Date(String(req.query.from)) : new Date(); const to = req.query.to ? new Date(String(req.query.to)) : new Date(from.getTime() + 14 * 86400000);
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || from >= to) return res.status(400).json({ message: "Valid from/to calendar dates are required" });
    checkedRange(from, to);
     res.json(await partnerResourceCalendar(p, from, to));
    } catch (e) { errors(res, e); }
  });
  r.put("/partner/dispatch/calendar/schedule", requireCompanyPermission("availability:manage"), async (req, res) => {
    try {
      const p = await partnerForUser(req);
      res.status(409).json({ message: "Company recurrence is retained as historical metadata only. Configure individual vehicles in Fleet → Availability." });
    } catch (e) { errors(res, e); }
  });
  r.post("/partner/dispatch/calendar/exceptions", requireCompanyPermission("availability:manage"), async (req, res) => {
    try {
      const p = await partnerForUser(req);
      const body = z.object({ startsAt: z.coerce.date(), endsAt: z.coerce.date(), kind: z.literal("blackout"), label: z.string().max(200).optional().nullable(), timezone: z.string().min(1) }).refine(x => x.startsAt < x.endsAt, "startsAt must precede endsAt").parse(req.body);
      res.status(201).json(await changeClosure(p.id, { data: body }));
    } catch (e) { errors(res, e); }
  });
  r.patch("/partner/dispatch/calendar/exceptions/:id", requireCompanyPermission("availability:manage"), async (req, res) => {
    try { const p = await partnerForUser(req); const body = z.object({ startsAt: z.coerce.date().optional(), endsAt: z.coerce.date().optional(), label: z.string().max(200).optional().nullable() }).parse(req.body); res.json(await changeClosure(p.id, { id: req.params.id, data: body })); } catch (e) { errors(res, e); }
  });
  r.delete("/partner/dispatch/calendar/exceptions/:id", requireCompanyPermission("availability:manage"), async (req, res) => {
    try { const p = await partnerForUser(req); res.json(await changeClosure(p.id, { id: req.params.id, remove: true })); } catch (e) { errors(res, e); }
  });
  // Express 5 forwards rejected async reads here as well as caught mutations.
  // Keep the original classification, never SQL text or customer values.
  const dispatchErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error);
    errors(res, error);
  };
  r.use(dispatchErrorHandler);
  return r;
}

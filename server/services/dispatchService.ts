import { db } from "../db";
import { assertCompanyCommand } from "../companyCommandAuthority";
import {
  assignmentReservations, assignmentVehicles, dispatchAssignments, partnerVehicles, truckTypes,
  partnerCrews, crewAvailabilityWindows, crewAssignmentReservations, assignmentCrews,
  quotes, vehicleAvailabilityWindows, quoteActivityLog, quoteStatusHistory, DISPATCH_STATUS, DISPATCH_ASSIGNMENT_STATUS,
  RESERVATION_STATUS, operationalServices, serviceCollections, serviceCollectionEvents, serviceTimelineEvents, COLLECTION_STATUS,
} from "@shared/schema";
import { and, eq, inArray, lt, gt, lte, gte, sql } from "drizzle-orm";
import { commercialEvidence, setAuditActor } from "./quoteLifecycle";
import { assertPartnerEligibility, lockPartnerParticipation } from "./partnerParticipation";

import { coversInterval, effectiveAvailability, lockCompany } from "./vehicleAvailability";
import { validateRoster, PersonnelError } from "./personnel";
import { rosterKey, type RosterEntry } from "@shared/personnel";
import { currentSourcing, sourcingIssue, requireDirectCapacity } from "./quoteSourcing";

export class DispatchError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const ensureWindow = (start: Date, end: Date) => {
  if (!(start instanceof Date) || !(end instanceof Date) || isNaN(start.getTime()) ||
      isNaN(end.getTime()) || start >= end) throw new DispatchError("Invalid half-open time window");
};

/** Creates an assignment and tentative reservations atomically. */
export async function proposeAssignment(input: {
  quoteId: string; moverProfileId: string; vehicleIds: string[]; crewIds?: string[];
  startsAt: Date; endsAt: Date; actorId: string; activeRole?: string; expectedRoster?: RosterEntry[]; key?: string;
}) {
  ensureWindow(input.startsAt, input.endsAt);
  if (!input.vehicleIds.length || new Set(input.vehicleIds).size !== input.vehicleIds.length) {
    throw new DispatchError("At least one distinct vehicle is required");
  }
  return db.transaction(async (tx) => {
    const { requireAllocationSchema, operationsAuthority, lockAllocationEvidence } = await import("./personnelCredentials");
    await lockAllocationEvidence(tx);
    await requireAllocationSchema(tx);
    if (input.crewIds?.length) throw new DispatchError("Confirm explicit personnel by vehicle/function after selecting units", 409);
    // Match sourcing/finance lock order: quote, participation, company, resources.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + input.quoteId}, 0))`);
    await lockPartnerParticipation(tx, input.moverProfileId);
    // Serialize all proposals for a quote, even when admins select disjoint fleets.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + input.quoteId}, 0))`);
    const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, input.quoteId) });
    if (!quote) throw new DispatchError("Quote not found", 404);
     const serviceBefore = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, quote.id) });
      if (serviceBefore) await (await import("./serviceAssignmentAuthority")).serviceAssignmentAuthority(tx, input.actorId, quote.id, input.activeRole);
      else await operationsAuthority(tx, { userId: input.actorId, activeRole: input.activeRole });
      const { allocationHash, allocationReplay, allocationReceipt } = await import("./personnelCredentials");
      const commandScope = "dispatch-proposal:" + quote.id, fingerprint = allocationHash(input);
      if (input.key) {
        const replay = await allocationReplay(tx, commandScope, input.key, fingerprint);
        if (replay) return replay;
      }
     if (serviceBefore && (serviceBefore.startedAt || serviceBefore.completedAt || serviceBefore.cancelledAt ||
       ["en_route", "in_progress", "service_performed", "finished", "closed", "cancelled"].includes(serviceBefore.stage)))
       throw new DispatchError("Service execution or closure requires protected Operations resolution", 409);
    const sourcing = quote.sourcingRequired ? await currentSourcing(tx, quote.id) : null;
     await assertPartnerEligibility(input.moverProfileId, sourcing?.method === "bidding" ? "bidding" : "directAllocation", tx);
    if (quote.sourcingRequired && (!sourcing || sourcing.status !== "accepted" ||
      sourcing.moverProfileId !== input.moverProfileId || await sourcingIssue(tx, quote, sourcing, false, false) ||
      +sourcing.startsAt !== +input.startsAt || +sourcing.endsAt !== +input.endsAt))
      throw new DispatchError("Resolve the selected sourcing commitment and exact service window through Operations", 409);
    const activeAssignment = await tx.query.dispatchAssignments.findFirst({ where: and(
      eq(dispatchAssignments.quoteId, quote.id), inArray(dispatchAssignments.status, ["proposed", "accepted"])) });
    if (activeAssignment) throw new DispatchError("An active assignment already exists; use the authorized replacement flow", 409);
    if (quote.workflowMode !== "dispatch") throw new DispatchError("Quote belongs to the legacy bidding workflow", 409);
    if (quote.priceClientResponse !== "accepted" && quote.commercialStage !== "confirmed") throw new DispatchError("Client price acceptance is required before dispatch", 409);
    const paymentEvidence = await commercialEvidence(tx, quote);
    if (paymentEvidence.offer?.snapshot && quote.commercialStage !== "confirmed") throw new DispatchError("Verified payment confirmation is required before operational assignment", 409);
    if (!["sent", "closed_won", "accepted_pending_booking_payment", DISPATCH_STATUS.DISPATCH_PLANNING, DISPATCH_STATUS.SOLICITED].includes(quote.workflowStatus as any)) throw new DispatchError("Quote is not ready for assignment", 409);
    // Shared with schedule, closure and deactivation mutations. Acquire before
    // reading active/capacity evidence so a waiter cannot assign a stale vehicle.
    await lockCompany(tx, input.moverProfileId);
    if (sourcing) await requireDirectCapacity(tx, quote, { ...sourcing,
      vehicleIds: input.vehicleIds, crewIds: input.crewIds, operational: true });
    const vehicles = await tx.select({ vehicle: partnerVehicles, truckType: truckTypes }).from(partnerVehicles)
      .leftJoin(truckTypes, eq(partnerVehicles.truckTypeId, truckTypes.id))
      .where(inArray(partnerVehicles.id, input.vehicleIds));
    if (vehicles.length !== input.vehicleIds.length || vehicles.some(v => !v.vehicle.isActive)) {
      throw new DispatchError("One or more vehicles are unavailable");
    }
    if (vehicles.some(v => v.vehicle.moverProfileId !== input.moverProfileId)) {
      throw new DispatchError("All vehicles must belong to the selected partner");
    }
    const requiredWeight = Number(quote.requiredVehicleWeightKg || 0);
    const requiredVolume = Number(quote.requiredVehicleVolumeM3 || 0);
    const availableWeight = vehicles.reduce((sum, row) => sum + Number(row.truckType?.capacityKg || 0), 0);
    const availableVolume = vehicles.reduce((sum, row) => sum + Number(row.truckType?.capacityM3 || 0), 0);
    if ((requiredWeight > 0 || requiredVolume > 0) && vehicles.some(v => !v.truckType)) {
      throw new DispatchError("Every selected vehicle must use a canonical truck type", 409);
    }
    if (requiredWeight > availableWeight || requiredVolume > availableVolume) {
      throw new DispatchError("Selected vehicles do not satisfy the quote capacity requirements", 409);
    }
     // Unit occupation and Mover acceptance precede explicit staffing.
     // Habitual allocations never supply authoritative assignment links.
     const staffing = { roster: [] as RosterEntry[], conflicts: [] as string[] };
     if (input.expectedRoster && rosterKey(input.expectedRoster) !== rosterKey(staffing.roster))
       throw new PersonnelError("Vehicle personnel changed; preview again / Cambió el personal de las unidades; vuelve a previsualizar");
     if (staffing.conflicts.length) throw new PersonnelError(staffing.conflicts.join("; "));
     const crewIds = staffing.roster.map(p => p.crewId);
    if (crewIds.length) {
      const crews = await tx.select().from(partnerCrews).where(inArray(partnerCrews.id, crewIds));
      if (crews.length !== crewIds.length || crews.some(c => !c.isActive || c.moverProfileId !== input.moverProfileId)) {
        throw new DispatchError("One or more crews are unavailable");
      }
      // Serialize proposals touching the same crew before checking overlaps.
      // Sort IDs so multi-crew proposals acquire locks consistently.
      for (const id of [...crewIds].sort()) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id}, 0))`);
      }
      const crewOverlaps = await tx.select({ id: crewAssignmentReservations.id }).from(crewAssignmentReservations)
        .where(and(inArray(crewAssignmentReservations.crewId, crewIds),
          inArray(crewAssignmentReservations.status, [RESERVATION_STATUS.TENTATIVE, RESERVATION_STATUS.CONFIRMED]),
          lt(crewAssignmentReservations.startsAt, input.endsAt), gt(crewAssignmentReservations.endsAt, input.startsAt))).limit(1);
      if (crewOverlaps.length) throw new DispatchError("A selected crew is already reserved for this window");
    }
    // Advisory locks are transaction scoped and sorted to avoid deadlocks.
    for (const id of [...input.vehicleIds].sort()) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id}, 0))`);
    }
    const overlaps = await tx.select({ id: assignmentReservations.id })
      .from(assignmentReservations)
      .where(and(inArray(assignmentReservations.vehicleId, input.vehicleIds),
        inArray(assignmentReservations.status, [RESERVATION_STATUS.TENTATIVE, RESERVATION_STATUS.CONFIRMED]),
        lt(assignmentReservations.startsAt, input.endsAt), gt(assignmentReservations.endsAt, input.startsAt)))
      .limit(1);
    if (overlaps.length) throw new DispatchError("A selected vehicle is already reserved for this window");
    const availability = await effectiveAvailability(input.startsAt, input.endsAt, input.moverProfileId, tx, input.vehicleIds);
    if (availability.vehicles.length !== input.vehicleIds.length || availability.vehicles.some(row => !coversInterval(row.intervals, input.startsAt, input.endsAt))) {
      throw new DispatchError("Vehicles are not available for the complete window");
    }
    const [assignment] = await tx.insert(dispatchAssignments).values({
      quoteId: input.quoteId, moverProfileId: input.moverProfileId,
      sourcingCommitmentId: sourcing?.id || null,
      startsAt: input.startsAt, endsAt: input.endsAt, proposedBy: input.actorId,
      status: DISPATCH_ASSIGNMENT_STATUS.PROPOSED,
      crewCountRequired: quote.requiredCrewCount,
      vehicleWeightRequiredKg: quote.requiredVehicleWeightKg,
      vehicleVolumeRequiredM3: quote.requiredVehicleVolumeM3,
      vehicleTypeSnapshot: vehicles.map(row => ({ vehicleId: row.vehicle.id, name: row.vehicle.name, truckTypeId: row.truckType?.id || null, nameEs: row.truckType?.nameEs || null, capacityKg: row.truckType?.capacityKg || null, capacityM3: row.truckType?.capacityM3 || null })),
      crewSnapshot: crewIds.length ? crewIds : null,
    }).returning();
    const { validateServiceVehicles, selectedVehicleKey, vehicleJobKey, vehicleEvidenceKey } = await import("./serviceAllocation");
    const { serviceAllocations } = await import("@shared/schema");
    const selected = sourcing?.packet?.vehicleValidation as any;
    let vehicleValidation: any;
    if (selected && selectedVehicleKey(selected.vehicleIds) === selectedVehicleKey(input.vehicleIds) &&
        selected.resourceKey === await vehicleEvidenceKey(tx, input.vehicleIds) &&
        selected.jobKey === vehicleJobKey(quote, assignment)) vehicleValidation = selected;
    else {
      if (sourcing?.method === "direct") throw new DispatchError("Use the exact Operations-selected direct-allocation vehicles", 409);
      vehicleValidation = { ...await validateServiceVehicles(tx, assignment, quote, input.vehicleIds), actorId: input.actorId, at: new Date().toISOString() };
    }
    await tx.insert(serviceAllocations).values({ assignmentId: assignment.id, companyId: input.moverProfileId, vehicleValidation });
    await tx.insert(assignmentVehicles).values(input.vehicleIds.map(vehicleId => ({ assignmentId: assignment.id, vehicleId })));
    if (crewIds.length) {
       await tx.insert(assignmentCrews).values(staffing.roster.map(person => ({ assignmentId: assignment.id, ...person })));
      await tx.insert(crewAssignmentReservations).values(crewIds.map(crewId => ({
        assignmentId: assignment.id, crewId, startsAt: input.startsAt, endsAt: input.endsAt,
        status: RESERVATION_STATUS.TENTATIVE,
      })));
    }
    await tx.insert(assignmentReservations).values(input.vehicleIds.map(vehicleId => ({
      assignmentId: assignment.id, vehicleId, startsAt: input.startsAt, endsAt: input.endsAt,
      status: RESERVATION_STATUS.TENTATIVE,
    })));
    await setAuditActor(tx, input.actorId, "assignment_proposed");
    await tx.insert(quoteActivityLog).values({ quoteId: input.quoteId, actionType: "dispatch.assignment_proposed", actorType: "admin", actorId: input.actorId, description: "Dispatch assignment proposed", metadata: { assignmentId: assignment.id, vehicleIds: input.vehicleIds } });
    await tx.update(operationalServices).set({ assignmentId: assignment.id, updatedAt: new Date() }).where(and(eq(operationalServices.quoteId, input.quoteId), sql`${operationalServices.assignmentId} IS NULL`));
    const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, input.quoteId) });
    if (service) {
      const collection = await tx.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, service.id) });
      if (!paymentEvidence.offer?.snapshot && collection && !collection.verifiedAt && [COLLECTION_STATUS.CANCELLED, COLLECTION_STATUS.REJECTED, COLLECTION_STATUS.EXPIRED, COLLECTION_STATUS.FAILED].includes(collection.status as any)) {
        await tx.update(serviceCollections).set({ status: COLLECTION_STATUS.PENDING, rejectedAt: null, expiredAt: null, refundedAt: null, updatedAt: new Date(), actorId: input.actorId }).where(eq(serviceCollections.id, collection.id));
        await tx.insert(serviceCollectionEvents).values({ collectionId: collection.id, fromStatus: collection.status, toStatus: COLLECTION_STATUS.PENDING, actorId: input.actorId, notes: "Retry after replacement assignment" });
        await tx.update(operationalServices).set({ stage: "confirmed", exceptionReason: null, updatedAt: new Date() }).where(eq(operationalServices.id, service.id));
      }
    }
    return input.key ? allocationReceipt(tx, commandScope, input.key, fingerprint, assignment) : assignment;
  });
}

export async function releaseAssignment(assignmentId: string, status: string = DISPATCH_ASSIGNMENT_STATUS.CANCELLED, actorId?: string, activeRole?: string | null) {
  return db.transaction(async tx => {
    const pending = await tx.query.dispatchAssignments.findFirst({ where: eq(dispatchAssignments.id, assignmentId) });
    if (!pending) throw new DispatchError("Only a pending assignment can be cancelled", 409);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + pending.quoteId}, 0))`);
    const preparationService = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, pending.quoteId) });
    if (actorId && preparationService) {
      const { serviceAssignmentAuthority } = await import("./serviceAssignmentAuthority");
      await serviceAssignmentAuthority(tx, actorId, pending.quoteId, activeRole);
    }
    const [assignment] = await tx.update(dispatchAssignments)
      .set({ status, updatedAt: new Date() })
      .where(and(
        eq(dispatchAssignments.id, assignmentId),
        eq(dispatchAssignments.status, DISPATCH_ASSIGNMENT_STATUS.PROPOSED),
      )).returning();
    if (!assignment) throw new DispatchError("Only a pending assignment can be cancelled", 409);
    await tx.update(assignmentReservations).set({ status: RESERVATION_STATUS.RELEASED, releasedAt: new Date() })
      .where(and(eq(assignmentReservations.assignmentId, assignmentId),
        inArray(assignmentReservations.status, [RESERVATION_STATUS.TENTATIVE, RESERVATION_STATUS.CONFIRMED])));
    await tx.update(crewAssignmentReservations).set({ status: RESERVATION_STATUS.RELEASED, releasedAt: new Date() })
      .where(and(eq(crewAssignmentReservations.assignmentId, assignmentId),
        inArray(crewAssignmentReservations.status, [RESERVATION_STATUS.TENTATIVE, RESERVATION_STATUS.CONFIRMED])));
    const linkedService = await tx.query.operationalServices.findFirst({ where: and(eq(operationalServices.quoteId, assignment.quoteId), eq(operationalServices.assignmentId, assignmentId)) });
    if (linkedService) {
      await tx.update(operationalServices).set({ assignmentId: null, updatedAt: new Date() }).where(eq(operationalServices.id, linkedService.id));
      await tx.insert(serviceTimelineEvents).values({ serviceId: linkedService.id, actorId, type: "assignment.released", note: "Admin cancelled assignment", metadata: { assignmentId } });
    }
    const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, assignment.quoteId) });
    await tx.insert(quoteActivityLog).values({ quoteId: assignment.quoteId, actionType: "dispatch.assignment_released", actorId, actorType: "admin", description: "Dispatch assignment released", metadata: { assignmentId, status } });
    return assignment;
  });
}

export async function respondToAssignment(input: { assignmentId: string; moverProfileId: string; response: "accepted" | "declined"; note?: string; actorId: string; companyId?: string; membershipId?: string }) {
  return db.transaction(async tx => {
    const pending = await tx.query.dispatchAssignments.findFirst({ where: eq(dispatchAssignments.id, input.assignmentId) });
    if (!pending || pending.moverProfileId !== input.moverProfileId || pending.status !== DISPATCH_ASSIGNMENT_STATUS.PROPOSED) throw new DispatchError("Assignment is no longer awaiting a response", 409);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + pending.quoteId}, 0))`);
    if (input.companyId || input.membershipId) {
      await assertCompanyCommand(tx, input.moverProfileId, { userId: input.actorId,
        companyId: input.companyId || "", membershipId: input.membershipId || "", permission: "dispatch:manage" });
    } else await assertCompanyCommand(tx, input.moverProfileId);
    if (input.response === "accepted") {
      await lockPartnerParticipation(tx, input.moverProfileId);
       const source = await currentSourcing(tx, pending.quoteId);
       await assertPartnerEligibility(input.moverProfileId, source?.method === "bidding" ? "bidding" : "directAllocation", tx);
     if (source) {
          await lockCompany(tx, input.moverProfileId);
          const q = await tx.query.quotes.findFirst({ where: eq(quotes.id, pending.quoteId) });
          const vehicles = await tx.select().from(assignmentVehicles).where(eq(assignmentVehicles.assignmentId, pending.id));
          const crews = await tx.select().from(assignmentCrews).where(eq(assignmentCrews.assignmentId, pending.id));
           if (source.id !== pending.sourcingCommitmentId || source.status !== "accepted" ||
             source.moverProfileId !== pending.moverProfileId || +source.startsAt !== +pending.startsAt || +source.endsAt !== +pending.endsAt)
             throw new DispatchError("Assignment differs from the accepted company or exact interval; Operations must resolve it", 409);
          await requireDirectCapacity(tx, q, { ...source, vehicleIds: vehicles.map(v => v.vehicleId),
            crewIds: crews.map(c => c.crewId), excludeAssignmentId: pending.id });
        }
    }
    // Use the same quote lock as collection updates and assignment proposals.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + pending.quoteId}, 0))`);
    const [assignment] = await tx.update(dispatchAssignments).set({
      status: input.response === "accepted" ? DISPATCH_ASSIGNMENT_STATUS.ACCEPTED : DISPATCH_ASSIGNMENT_STATUS.DECLINED,
      responseNote: input.note || null, respondedAt: new Date(), updatedAt: new Date(),
    }).where(and(eq(dispatchAssignments.id, input.assignmentId), eq(dispatchAssignments.moverProfileId, input.moverProfileId), eq(dispatchAssignments.status, DISPATCH_ASSIGNMENT_STATUS.PROPOSED))).returning();
    if (!assignment) throw new DispatchError("Assignment is no longer awaiting a response", 409);
    const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, assignment.quoteId) });
    if (!quote) throw new DispatchError("Quote not found", 404);
    if (input.response === "accepted" && quote.sourcingRequired) {
      const sourcing = await currentSourcing(tx, quote.id);
      if (!sourcing || sourcing.id !== assignment.sourcingCommitmentId || sourcing.status !== "accepted" ||
        sourcing.moverProfileId !== assignment.moverProfileId || await sourcingIssue(tx, quote, sourcing))
        throw new DispatchError("Sourcing expired or changed; Operations must resolve the commitment", 409);
    }
    if (quote.workflowMode !== "dispatch" ||
        !["sent", "closed_won", "accepted_pending_booking_payment", DISPATCH_STATUS.DISPATCH_PLANNING, DISPATCH_STATUS.SOLICITED, DISPATCH_STATUS.ASSIGNMENT_PENDING_PARTNER].includes(quote.workflowStatus as any) ||
        quote.priceClientResponse !== "accepted") {
      throw new DispatchError("The quote is no longer awaiting this assignment response", 409);
    }
    const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, assignment.quoteId) });
    const collection = service ? await tx.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, service.id) }) : undefined;
    const paymentConfirmed = (await commercialEvidence(tx, quote)).fullyPaid;
    await setAuditActor(tx, input.actorId, "partner_assignment_response");
    await tx.update(assignmentReservations).set({
      status: input.response === "accepted" ? RESERVATION_STATUS.TENTATIVE : RESERVATION_STATUS.RELEASED,
      releasedAt: input.response === "declined" ? new Date() : null,
    }).where(and(eq(assignmentReservations.assignmentId, assignment.id), eq(assignmentReservations.status, RESERVATION_STATUS.TENTATIVE)));
    await tx.update(crewAssignmentReservations).set({
      status: input.response === "accepted" ? RESERVATION_STATUS.TENTATIVE : RESERVATION_STATUS.RELEASED,
      releasedAt: input.response === "declined" ? new Date() : null,
    }).where(and(eq(crewAssignmentReservations.assignmentId, assignment.id), eq(crewAssignmentReservations.status, RESERVATION_STATUS.TENTATIVE)));
    if (input.response === "accepted" && paymentConfirmed && service) {
      const { promotePaidReservations } = await import("./paidServiceReservations");
      const evidence = await commercialEvidence(tx, quote);
      const outcome = service.assignmentId === assignment.id
        ? await promotePaidReservations(tx, quote, service, evidence.offer)
        : { status: "pending_operations", issues: ["service_linked_to_other_assignment"], assignmentId: assignment.id };
      await tx.insert(serviceTimelineEvents).values({ serviceId: service.id, type: "assignment.paid_validation",
        actorId: input.actorId, note: outcome.status, metadata: outcome });
    }
    if (input.response === "accepted") {
      await tx.update(quotes).set({
        assignedMoverProfileId: assignment.moverProfileId,
        ...(!quote.commercialConfirmedAt ? { finalPrice: quote.priceProposalAmount } : {}),
        ...(paymentConfirmed ? { status: "confirmed" } : {}),
        clientConfirmedAt: quote.priceClientRespondedAt || new Date(), partnerFinalizedAt: new Date(),
         updatedAt: new Date(),
      }).where(eq(quotes.id, quote.id));
    }
    if (input.response === "declined") {
      const linkedService = await tx.query.operationalServices.findFirst({ where: and(eq(operationalServices.quoteId, assignment.quoteId), eq(operationalServices.assignmentId, assignment.id)) });
      if (linkedService) {
        await tx.update(operationalServices).set({ assignmentId: null, updatedAt: new Date() }).where(eq(operationalServices.id, linkedService.id));
        await tx.insert(serviceTimelineEvents).values({ serviceId: linkedService.id, type: "assignment.declined", note: input.note || "Partner declined assignment", metadata: { assignmentId: assignment.id } });
      }
    }
     await tx.insert(quoteActivityLog).values({ quoteId: assignment.quoteId, actionType: "dispatch.assignment_responded", actorType: "mover", actorId: input.actorId, description: `Partner ${input.response} dispatch assignment`, metadata: { assignmentId: assignment.id, companyId: input.companyId || null, membershipId: input.membershipId || null } });
    return assignment;
  });
}

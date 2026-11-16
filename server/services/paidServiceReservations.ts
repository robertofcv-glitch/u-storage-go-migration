import { and, eq, inArray, lt, gt, sql } from "drizzle-orm";
import {
  dispatchAssignments, assignmentVehicles, assignmentCrews, assignmentReservations,
  crewAssignmentReservations, partnerVehicles, partnerCrews, truckTypes, crewAvailabilityWindows,
} from "@shared/schema";
import { lockCompany, effectiveAvailability, coversInterval, AvailabilityError } from "./vehicleAvailability";
import { validateRoster } from "./personnel";
import { currentSourcing, sourcingIssue } from "./quoteSourcing";

export type ReservationOutcome = { status: "confirmed" | "pending_operations"; issues: string[]; assignmentId?: string };

/** Read-only presentation of actual commitments, separate from frozen handoff
 * evidence. A proposal or a vehicle link is not a confirmed fleet reservation. */
export async function currentPaidReservation(tx: any, service: any): Promise<ReservationOutcome> {
  if (!service?.assignmentId) return { status: "pending_operations", issues: ["missing_assignment"] };
  const assignment = await tx.query.dispatchAssignments.findFirst({ where: eq(dispatchAssignments.id, service.assignmentId) });
  const issues: string[] = [];
  if (!assignment || assignment.quoteId !== service.quoteId) return { status: "pending_operations", issues: ["unrelated_assignment"] };
  const { quotes } = await import("@shared/schema");
  const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, service.quoteId) });
  if (quote?.sourcingRequired) {
    const sourcing = await currentSourcing(tx, quote.id);
    if (!sourcing || sourcing.id !== assignment.sourcingCommitmentId || sourcing.status !== "accepted" ||
      sourcing.moverProfileId !== assignment.moverProfileId ||
      +sourcing.startsAt !== +assignment.startsAt || +sourcing.endsAt !== +assignment.endsAt)
      issues.push("sourcing_requires_operations_review");
  }
  if (assignment.status !== "accepted") issues.push("partner_acceptance_pending");
  const vehicles = await tx.select().from(assignmentReservations).where(and(eq(assignmentReservations.assignmentId, assignment.id), inArray(assignmentReservations.status, ["tentative", "confirmed"])));
  const crews = await tx.select().from(crewAssignmentReservations).where(and(eq(crewAssignmentReservations.assignmentId, assignment.id), inArray(crewAssignmentReservations.status, ["tentative", "confirmed"])));
  const vehicleLinks = await tx.select().from(assignmentVehicles).where(eq(assignmentVehicles.assignmentId, assignment.id));
  const crewLinks = await tx.select().from(assignmentCrews).where(eq(assignmentCrews.assignmentId, assignment.id));
  try {
    const { allocationStaffingIssues } = await import("./serviceAllocation");
    issues.push(...await allocationStaffingIssues(tx, assignment, quote));
  } catch (error) {
    if ((error as any).status !== 503) throw error;
    issues.push("service_allocation_setup_required");
  }
  const exactInterval = (r: any) => +r.startsAt === +assignment.startsAt && +r.endsAt === +assignment.endsAt;
  if (vehicleLinks.length !== vehicles.length || vehicleLinks.some((l: any) => !vehicles.some((r: any) => r.vehicleId === l.vehicleId && exactInterval(r))))
    issues.push("vehicle_reservation_links_require_review");
  if (crewLinks.length !== crews.length || crewLinks.some((l: any) => !crews.some((r: any) => r.crewId === l.crewId && exactInterval(r))))
    issues.push("crew_reservation_links_require_review");
  const people = crews.length ? await tx.select().from(partnerCrews).where(inArray(partnerCrews.id, crews.map((r: any) => r.crewId))) : [];
  if (people.some((p: any) => p.identityKind !== "individual" || !p.isActive)) issues.push("personnel_requires_review");
  if (!vehicles.length || vehicles.some((r: any) => r.status !== "confirmed" || r.releasedAt)) issues.push("vehicle_reservation_not_confirmed");
  if (crews.length < Number(service.snapshot?.capacity?.crewCount || assignment.crewCountRequired || 0) ||
      crews.some((r: any) => r.status !== "confirmed" || r.releasedAt)) issues.push("crew_reservation_not_confirmed");
  if (!crews.length) issues.push("personnel_pending");
  return { status: issues.length ? "pending_operations" : "confirmed", issues, assignmentId: assignment.id };
}

/** Caller owns the quote lock. Never constructs a new reservation or converts
 * a released/expired hold into a commitment. All validation precedes promotion. */
export async function promotePaidReservations(tx: any, quote: any, service: any, offer?: any,
  options: { validateOnly?: boolean; departed?: boolean } = {}): Promise<ReservationOutcome> {
  const issues: string[] = [];
  if (!service.assignmentId) return { status: "pending_operations", issues: ["missing_assignment"] };
  const assignment = await tx.query.dispatchAssignments.findFirst({ where: eq(dispatchAssignments.id, service.assignmentId) });
  if (!assignment || assignment.quoteId !== quote.id)
    return { status: "pending_operations", issues: ["unrelated_assignment"] };
  const result = (status: ReservationOutcome["status"]): ReservationOutcome => ({ status, issues, assignmentId: assignment.id });
  // Proposal expiry/eligibility gates new commitments, not an already secured
  // booking. Still validate actual links, intervals, schedules and resource
  // conflicts below, including when checking a confirmed booking for departure.
  const committed = quote.sourcingRequired && (await currentPaidReservation(tx, service)).status === "confirmed";
  if (quote.sourcingRequired && !committed) {
    const sourcing = await currentSourcing(tx, quote.id);
    if (!sourcing || sourcing.id !== assignment.sourcingCommitmentId || sourcing.status !== "accepted" ||
      sourcing.moverProfileId !== assignment.moverProfileId ||
      +sourcing.startsAt !== +assignment.startsAt || +sourcing.endsAt !== +assignment.endsAt ||
      await sourcingIssue(tx, quote, sourcing)) {
      issues.push("sourcing_requires_operations_review");
      return result("pending_operations");
    }
  }
  if (assignment.status !== "accepted") { issues.push("partner_acceptance_pending"); return result("pending_operations"); }
  await lockCompany(tx, assignment.moverProfileId);
  const vehicleLinks = await tx.select().from(assignmentVehicles).where(eq(assignmentVehicles.assignmentId, assignment.id));
  const crewLinks = await tx.select().from(assignmentCrews).where(eq(assignmentCrews.assignmentId, assignment.id));
  const vehicleIds = vehicleLinks.map((r: any) => r.vehicleId) as string[];
  const crewIds = crewLinks.map((r: any) => r.crewId) as string[];
  try {
    const { allocationStaffingIssues } = await import("./serviceAllocation");
    issues.push(...await allocationStaffingIssues(tx, assignment, quote));
  } catch (error) {
    if ((error as any).status !== 503) throw error;
    issues.push("service_allocation_setup_required");
  }
  // Same order as dispatch: company, sorted crews, sorted vehicles.
  for (const resourceId of [...crewIds].sort().concat([...vehicleIds].sort()))
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${resourceId}, 0))`);
  const start = assignment.startsAt, end = assignment.endsAt;
  if (start >= end || (!options.departed && end <= new Date())) issues.push("expired_operating_window");
  const agreed = offer?.snapshot?.agreedServiceStart;
  if (agreed && (new Date(agreed) < start || new Date(agreed) >= end)) issues.push("agreed_time_outside_assignment");
  const vehicles = vehicleIds.length ? await tx.select({ vehicle: partnerVehicles, type: truckTypes }).from(partnerVehicles)
    .leftJoin(truckTypes, eq(partnerVehicles.truckTypeId, truckTypes.id)).where(inArray(partnerVehicles.id, vehicleIds)) : [];
  const crews = crewIds.length ? await tx.select().from(partnerCrews).where(inArray(partnerCrews.id, crewIds)) : [];
  if (!vehicles.length || vehicles.length !== vehicleIds.length || vehicles.some((r: any) => !r.vehicle.isActive || r.vehicle.moverProfileId !== assignment.moverProfileId))
    issues.push("vehicles_unavailable");
  if (crews.length !== crewIds.length || crews.some((r: any) => !r.isActive || r.moverProfileId !== assignment.moverProfileId))
    issues.push("crews_unavailable");
  const capacity = service.snapshot?.capacity || {};
  if (Number(capacity.weightKg || 0) > vehicles.reduce((n: number, r: any) => n + Number(r.type?.capacityKg || 0), 0) ||
      Number(capacity.volumeM3 || 0) > vehicles.reduce((n: number, r: any) => n + Number(r.type?.capacityM3 || 0), 0))
    issues.push("insufficient_vehicle_capacity");
  if (Number(capacity.crewCount || assignment.crewCountRequired || 0) > crews.length) issues.push("insufficient_crew_capacity");
  const active = ["tentative", "confirmed"];
  for (const [table, ids, field, key, label] of [
    [assignmentReservations, vehicleIds, assignmentReservations.vehicleId, "vehicleId", "vehicle"],
    [crewAssignmentReservations, crewIds, crewAssignmentReservations.crewId, "crewId", "crew"],
  ] as const) {
    const rows = await tx.select().from(table).where(and(eq(table.assignmentId, assignment.id), inArray(table.status, active)));
    if (rows.length !== ids.length || ids.some(id => rows.filter((r: any) => r[key] === id &&
        (options.validateOnly ? r.status === "confirmed" : active.includes(r.status)) && !r.releasedAt && +r.startsAt === +start && +r.endsAt === +end).length !== 1))
      issues.push(`${label}_hold_missing_or_released`);
    if (ids.length) {
      const [conflict] = await tx.select().from(table).where(and(inArray(field, ids), inArray(table.status, active),
        sql`${table.assignmentId} <> ${assignment.id}`, lt(table.startsAt, end), gt(table.endsAt, start))).limit(1);
      if (conflict) issues.push(`${label}_scheduling_conflict`);
    }
  }
  if (vehicleIds.length && start < end && end > new Date()) {
    // Exclude this assignment's own holds while evaluating operating schedules.
    try {
      const availability = await effectiveAvailability(start, end, assignment.moverProfileId, tx, vehicleIds, assignment.id);
      if (availability.vehicles.some((r: any) => !coversInterval(r.intervals, start, end))) issues.push("vehicle_schedule_unavailable");
    } catch (error) {
      if (!(error instanceof AvailabilityError)) throw error;
      issues.push("operating_window_requires_review");
    }
  }
  if (crewIds.length && start < end) {
    const staffing = await validateRoster(tx, { moverProfileId: assignment.moverProfileId, vehicleIds,
      crewIds, startsAt: start, endsAt: end, requiredCount: Number(capacity.crewCount || assignment.crewCountRequired || 0) }, assignment.id);
    if (staffing.conflicts.length) issues.push("crew_schedule_unavailable");
  }
  if (!crewIds.length) issues.push("personnel_pending");
  if (crews.some((p: any) => p.identityKind !== "individual")) issues.push("personnel_requires_review");
  if (issues.length) return result("pending_operations");
  if (options.validateOnly) return result("confirmed");
  for (const table of [assignmentReservations, crewAssignmentReservations])
    await tx.update(table).set({ status: "confirmed" }).where(and(eq(table.assignmentId, assignment.id), eq(table.status, "tentative")));
  return result("confirmed");
}

import { and, eq, inArray, lt, gt, sql } from "drizzle-orm";
import {
  dispatchAssignments, assignmentVehicles, assignmentCrews, assignmentReservations,
  crewAssignmentReservations, partnerVehicles, partnerCrews, truckTypes, crewAvailabilityWindows,
} from "@shared/schema";
import { lockCompany, effectiveAvailability, coversInterval, AvailabilityError } from "./vehicleAvailability";

export type ReservationOutcome = { status: "confirmed" | "pending_operations"; issues: string[]; assignmentId?: string };

/** Read-only presentation of actual commitments, separate from frozen handoff
 * evidence. A proposal or a vehicle link is not a confirmed fleet reservation. */
export async function currentPaidReservation(tx: any, service: any): Promise<ReservationOutcome> {
  if (!service?.assignmentId) return { status: "pending_operations", issues: ["missing_assignment"] };
  const assignment = await tx.query.dispatchAssignments.findFirst({ where: eq(dispatchAssignments.id, service.assignmentId) });
  const issues: string[] = [];
  if (!assignment || assignment.quoteId !== service.quoteId) return { status: "pending_operations", issues: ["unrelated_assignment"] };
  if (assignment.status !== "accepted") issues.push("partner_acceptance_pending");
  const vehicles = await tx.select().from(assignmentReservations).where(eq(assignmentReservations.assignmentId, assignment.id));
  const crews = await tx.select().from(crewAssignmentReservations).where(eq(crewAssignmentReservations.assignmentId, assignment.id));
  if (!vehicles.length || vehicles.some((r: any) => r.status !== "confirmed" || r.releasedAt)) issues.push("vehicle_reservation_not_confirmed");
  if (crews.length < Number(service.snapshot?.capacity?.crewCount || assignment.crewCountRequired || 0) ||
      crews.some((r: any) => r.status !== "confirmed" || r.releasedAt)) issues.push("crew_reservation_not_confirmed");
  return { status: issues.length ? "pending_operations" : "confirmed", issues, assignmentId: assignment.id };
}

/** Caller owns the quote lock. Never constructs a new reservation or converts
 * a released/expired hold into a commitment. All validation precedes promotion. */
export async function promotePaidReservations(tx: any, quote: any, service: any, offer?: any): Promise<ReservationOutcome> {
  const issues: string[] = [];
  if (!service.assignmentId) return { status: "pending_operations", issues: ["missing_assignment"] };
  const assignment = await tx.query.dispatchAssignments.findFirst({ where: eq(dispatchAssignments.id, service.assignmentId) });
  if (!assignment || assignment.quoteId !== quote.id)
    return { status: "pending_operations", issues: ["unrelated_assignment"] };
  const result = (status: ReservationOutcome["status"]): ReservationOutcome => ({ status, issues, assignmentId: assignment.id });
  if (assignment.status !== "accepted") { issues.push("partner_acceptance_pending"); return result("pending_operations"); }
  await lockCompany(tx, assignment.moverProfileId);
  const vehicleLinks = await tx.select().from(assignmentVehicles).where(eq(assignmentVehicles.assignmentId, assignment.id));
  const crewLinks = await tx.select().from(assignmentCrews).where(eq(assignmentCrews.assignmentId, assignment.id));
  const vehicleIds = vehicleLinks.map((r: any) => r.vehicleId) as string[];
  const crewIds = crewLinks.map((r: any) => r.crewId) as string[];
  // Same order as dispatch: company, sorted crews, sorted vehicles.
  for (const resourceId of [...crewIds].sort().concat([...vehicleIds].sort()))
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${resourceId}, 0))`);
  const start = assignment.startsAt, end = assignment.endsAt;
  if (start >= end || end <= new Date()) issues.push("expired_operating_window");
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
    const rows = await tx.select().from(table).where(eq(table.assignmentId, assignment.id));
    if (rows.length !== ids.length || ids.some(id => rows.filter((r: any) => r[key] === id &&
        active.includes(r.status) && !r.releasedAt && +r.startsAt === +start && +r.endsAt === +end).length !== 1))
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
  if (crewIds.length) {
    const windows = await tx.select().from(crewAvailabilityWindows).where(and(inArray(crewAvailabilityWindows.crewId, crewIds),
      eq(crewAvailabilityWindows.isAvailable, true), sql`${crewAvailabilityWindows.startsAt} <= ${start}`,
      sql`${crewAvailabilityWindows.endsAt} >= ${end}`));
    if (crewIds.some(id => !windows.some((w: any) => w.crewId === id))) issues.push("crew_schedule_unavailable");
  }
  if (issues.length) return result("pending_operations");
  for (const table of [assignmentReservations, crewAssignmentReservations])
    await tx.update(table).set({ status: "confirmed" }).where(and(eq(table.assignmentId, assignment.id), eq(table.status, "tentative")));
  return result("confirmed");
}

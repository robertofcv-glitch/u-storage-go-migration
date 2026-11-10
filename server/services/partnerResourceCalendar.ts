import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { db } from "../db";
import { assignmentCrews, assignmentVehicles, crewAvailabilityWindows, dispatchAssignments, operationalServices, partnerCalendarExceptions, partnerCrews, partnerOperatingSchedules, personnelAllocations, crewAssignmentReservations } from "@shared/schema";
import { checkedRange, effectiveAvailability } from "./vehicleAvailability";
import { effectivePersonnel, safePerson } from "./personnel";
import { assertFleetReadReady } from "../fleetReadiness";

/** One calendar projection for account and Operations read-only resource views. */
export async function partnerResourceCalendar(p: { id: string; operatingTimezone: string | null }, from: Date, to: Date) {
  checkedRange(from, to);
  await assertFleetReadReady("calendar");
  const [effective, crews, schedules, exceptions, assignments] = await Promise.all([
    effectiveAvailability(from, to, p.id),
    db.select({ window: crewAvailabilityWindows, crew: partnerCrews }).from(crewAvailabilityWindows).innerJoin(partnerCrews, eq(crewAvailabilityWindows.crewId, partnerCrews.id)).where(and(eq(partnerCrews.moverProfileId, p.id), lte(crewAvailabilityWindows.startsAt, to), gte(crewAvailabilityWindows.endsAt, from))),
    db.select().from(partnerOperatingSchedules).where(eq(partnerOperatingSchedules.moverProfileId, p.id)),
    db.select().from(partnerCalendarExceptions).where(and(eq(partnerCalendarExceptions.moverProfileId, p.id), lte(partnerCalendarExceptions.startsAt, to), gte(partnerCalendarExceptions.endsAt, from))),
    db.select().from(dispatchAssignments).where(and(eq(dispatchAssignments.moverProfileId, p.id), lte(dispatchAssignments.startsAt, to), gte(dispatchAssignments.endsAt, from))),
  ]);
  const ids = assignments.map(row => row.id);
  const personnelAvailability = await effectivePersonnel(db, p.id, from, to);
  const allocations = await db.select().from(personnelAllocations).where(eq(personnelAllocations.companyId, p.id));
  const reservations = ids.length ? await db.select().from(crewAssignmentReservations).where(and(
    inArray(crewAssignmentReservations.assignmentId, ids), inArray(crewAssignmentReservations.status, ["tentative", "confirmed"]))) : [];
  const [vehicleLinks, crewLinks, services] = ids.length ? await Promise.all([
    db.select().from(assignmentVehicles).where(inArray(assignmentVehicles.assignmentId, ids)),
    db.select().from(assignmentCrews).where(inArray(assignmentCrews.assignmentId, ids)),
    db.select({ id: operationalServices.id, assignmentId: operationalServices.assignmentId, serviceNumber: operationalServices.serviceNumber }).from(operationalServices).where(inArray(operationalServices.assignmentId, ids)),
  ]) : [[], [], []];
  return { timezone: p.operatingTimezone || "America/Mexico_City", from, to,
    vehicles: effective.vehicles.flatMap(row => row.intervals.map((interval, index) => ({ vehicle: row.vehicle, window: { ...interval, id: `effective-${row.vehicle.id}-${index}`, vehicleId: row.vehicle.id, isAvailable: true } }))),
    effectiveVehicles: effective.vehicles,
    crews: crews.filter(row => !row.window.removedAt).map(row => ({ window: { ...row.window, label: null }, crew: safePerson(row.crew) })),
    schedules, exceptions, personnelAvailability, personnel: personnelAvailability.map((row: any) => row.crew),
    personnelAllocations: allocations.map(({ reason, actorId, ...row }) => row), personnelReservations: reservations,
    assignments: assignments.map(row => ({ ...row, vehicleIds: vehicleLinks.filter(link => link.assignmentId === row.id).map(link => link.vehicleId),
      crewIds: crewLinks.filter(link => link.assignmentId === row.id).map(link => link.crewId),
      personnel: crewLinks.filter(link => link.assignmentId === row.id),
      staffingStatus: reservations.filter(r => r.assignmentId === row.id &&
        personnelAvailability.some((p: any) => p.crew.id === r.crewId && p.crew.identityKind === "individual" && p.crew.isActive)).length >= Math.max(1, row.crewCountRequired || 0) ? "staffed" : "pending",
      serviceId: services.find(service => service.assignmentId === row.id)?.id || null,
      serviceNumber: services.find(service => service.assignmentId === row.id)?.serviceNumber || null })) };
}

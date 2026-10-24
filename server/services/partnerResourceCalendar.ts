import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { db } from "../db";
import { assignmentCrews, assignmentVehicles, crewAvailabilityWindows, dispatchAssignments, operationalServices, partnerCalendarExceptions, partnerCrews, partnerOperatingSchedules } from "@shared/schema";
import { checkedRange, effectiveAvailability } from "./vehicleAvailability";

/** One calendar projection for account and Operations read-only resource views. */
export async function partnerResourceCalendar(p: { id: string; operatingTimezone: string | null }, from: Date, to: Date) {
  checkedRange(from, to);
  const [effective, crews, schedules, exceptions, assignments] = await Promise.all([
    effectiveAvailability(from, to, p.id),
    db.select({ window: crewAvailabilityWindows, crew: partnerCrews }).from(crewAvailabilityWindows).innerJoin(partnerCrews, eq(crewAvailabilityWindows.crewId, partnerCrews.id)).where(and(eq(partnerCrews.moverProfileId, p.id), lte(crewAvailabilityWindows.startsAt, to), gte(crewAvailabilityWindows.endsAt, from))),
    db.select().from(partnerOperatingSchedules).where(eq(partnerOperatingSchedules.moverProfileId, p.id)),
    db.select().from(partnerCalendarExceptions).where(and(eq(partnerCalendarExceptions.moverProfileId, p.id), lte(partnerCalendarExceptions.startsAt, to), gte(partnerCalendarExceptions.endsAt, from))),
    db.select().from(dispatchAssignments).where(and(eq(dispatchAssignments.moverProfileId, p.id), lte(dispatchAssignments.startsAt, to), gte(dispatchAssignments.endsAt, from))),
  ]);
  const ids = assignments.map(row => row.id);
  const [vehicleLinks, crewLinks, services] = ids.length ? await Promise.all([
    db.select().from(assignmentVehicles).where(inArray(assignmentVehicles.assignmentId, ids)),
    db.select().from(assignmentCrews).where(inArray(assignmentCrews.assignmentId, ids)),
    db.select({ id: operationalServices.id, assignmentId: operationalServices.assignmentId }).from(operationalServices).where(inArray(operationalServices.assignmentId, ids)),
  ]) : [[], [], []];
  return { timezone: p.operatingTimezone || "America/Mexico_City", from, to,
    vehicles: effective.vehicles.flatMap(row => row.intervals.map((interval, index) => ({ vehicle: row.vehicle, window: { ...interval, id: `effective-${row.vehicle.id}-${index}`, vehicleId: row.vehicle.id, isAvailable: true } }))),
    effectiveVehicles: effective.vehicles, crews, schedules, exceptions,
    assignments: assignments.map(row => ({ ...row, vehicleIds: vehicleLinks.filter(link => link.assignmentId === row.id).map(link => link.vehicleId),
      crewIds: crewLinks.filter(link => link.assignmentId === row.id).map(link => link.crewId), serviceId: services.find(service => service.assignmentId === row.id)?.id || null })) };
}

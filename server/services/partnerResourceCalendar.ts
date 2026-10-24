import { and, eq, gte, lte } from "drizzle-orm";
import { db } from "../db";
import { crewAvailabilityWindows, dispatchAssignments, partnerCalendarExceptions, partnerCrews, partnerOperatingSchedules, partnerVehicles, vehicleAvailabilityWindows } from "@shared/schema";

/** One calendar projection for account and Operations read-only resource views. */
export async function partnerResourceCalendar(p: { id: string; operatingTimezone: string | null }, from: Date, to: Date) {
  const [vehicles, crews, schedules, exceptions, assignments] = await Promise.all([
    db.select({ window: vehicleAvailabilityWindows, vehicle: partnerVehicles }).from(vehicleAvailabilityWindows).innerJoin(partnerVehicles, eq(vehicleAvailabilityWindows.vehicleId, partnerVehicles.id)).where(and(eq(partnerVehicles.moverProfileId, p.id), lte(vehicleAvailabilityWindows.startsAt, to), gte(vehicleAvailabilityWindows.endsAt, from))),
    db.select({ window: crewAvailabilityWindows, crew: partnerCrews }).from(crewAvailabilityWindows).innerJoin(partnerCrews, eq(crewAvailabilityWindows.crewId, partnerCrews.id)).where(and(eq(partnerCrews.moverProfileId, p.id), lte(crewAvailabilityWindows.startsAt, to), gte(crewAvailabilityWindows.endsAt, from))),
    db.select().from(partnerOperatingSchedules).where(eq(partnerOperatingSchedules.moverProfileId, p.id)),
    db.select().from(partnerCalendarExceptions).where(and(eq(partnerCalendarExceptions.moverProfileId, p.id), lte(partnerCalendarExceptions.startsAt, to), gte(partnerCalendarExceptions.endsAt, from))),
    db.select().from(dispatchAssignments).where(and(eq(dispatchAssignments.moverProfileId, p.id), lte(dispatchAssignments.startsAt, to), gte(dispatchAssignments.endsAt, from))),
  ]);
  return { timezone: p.operatingTimezone || "America/Mexico_City", from, to, vehicles, crews, schedules, exceptions, assignments };
}

import { and, eq, gt, inArray, lt } from "drizzle-orm";
import { db } from "../db";
import { quotes, partnerVehicles, moverProfiles, truckTypes, vehicleAvailabilityWindows,
  assignmentReservations, partnerCalendarExceptions } from "@shared/schema";
import { projectIntakeAvailability, requestedIntakeWindows } from "@shared/quoteIntakeAvailability";
import { QuoteLifecycleError } from "./quoteLifecycle";
import { configuredAppointmentCity } from "./cityAppointments";
import { inventoryItems } from "@shared/schema";
import { quoteInventoryLoad } from "./inventoryLoad";
import { quoteSizeRequirements } from "./quoteSizeRequirements";

/** Minimal quote-scoped read projection; never exposes contact, plates, other
 * quote IDs, reservation IDs or dispatch write capabilities. No external traffic. */
export async function quoteIntakeAvailability(quoteId: string) {
  return db.transaction(async tx => {
    const saved = await tx.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
    if (!saved) throw new QuoteLifecycleError("Quote not found", 404);
    let originTimezone: string | null = null;
    try { originTimezone = (await configuredAppointmentCity(tx, saved.finalReview?.preparationDraft?.originCityId)).timezone; }
    catch { /* No fleet suitability claim until a configured origin is reviewed. */ }
    const items = await tx.select().from(inventoryItems).where(eq(inventoryItems.quoteId, saved.id));
    const load = await quoteInventoryLoad(saved, items, tx);
    // Operational requirements may predate the inventory. Never use partial sums
    // or unrelated old truck fields to label the current load suitable.
    const quote = { ...saved, originTimezone,
      requiredVehicleVolumeM3: load.volumeComplete ? load.volumeM3 : null,
      requiredVehicleWeightKg: load.weightComplete ? load.weightKg : null,
      sizeRequirements: await quoteSizeRequirements(tx, saved.id) };
    const requested = requestedIntakeWindows(quote);
    if (!requested.windows.length) return projectIntakeAvailability(quote, []);
    const start = requested.windows[0].startsAt;
    const end = requested.windows.at(-1)!.endsAt;
    const fleet = await tx.select({ vehicle: partnerVehicles, partner: moverProfiles, type: truckTypes }).from(partnerVehicles)
      .innerJoin(moverProfiles, eq(partnerVehicles.moverProfileId, moverProfiles.id))
      .leftJoin(truckTypes, eq(partnerVehicles.truckTypeId, truckTypes.id))
      .where(and(eq(partnerVehicles.isActive, true), eq(moverProfiles.partnerStatus, "active")));
    if (!fleet.length) return projectIntakeAvailability(quote, []);
    const ids = fleet.map(row => row.vehicle.id);
    const partners = [...new Set(fleet.map(row => row.partner.id))];
    // A transaction has one PostgreSQL connection; do not queue parallel queries
    // on that connection (unsupported by newer pg clients).
    const windows = await tx.select().from(vehicleAvailabilityWindows).where(and(inArray(vehicleAvailabilityWindows.vehicleId, ids),
      lt(vehicleAvailabilityWindows.startsAt, end), gt(vehicleAvailabilityWindows.endsAt, start)));
    const reservations = await tx.select().from(assignmentReservations).where(and(inArray(assignmentReservations.vehicleId, ids),
      inArray(assignmentReservations.status, ["tentative", "confirmed"]),
      lt(assignmentReservations.startsAt, end), gt(assignmentReservations.endsAt, start)));
    const blackouts = await tx.select().from(partnerCalendarExceptions).where(and(inArray(partnerCalendarExceptions.moverProfileId, partners),
      eq(partnerCalendarExceptions.kind, "blackout"),
      lt(partnerCalendarExceptions.startsAt, end), gt(partnerCalendarExceptions.endsAt, start)));
    return projectIntakeAvailability(quote, fleet.map(row => ({
      vehicleId: row.vehicle.id, partnerName: row.partner.companyName, vehicleName: row.vehicle.name,
      capacityM3: !row.vehicle.legacyCapacityNeedsReview && row.type?.capacityM3 ? Number(row.type.capacityM3) : null,
      capacityKg: !row.vehicle.legacyCapacityNeedsReview && row.type ? row.type.capacityKg : null,
      truck: !row.vehicle.legacyCapacityNeedsReview && row.type?.isActive ? row.type : null,
      windows: windows.filter(w => w.vehicleId === row.vehicle.id),
      reservations: reservations.filter(w => w.vehicleId === row.vehicle.id),
      blackouts: blackouts.filter(w => w.moverProfileId === row.partner.id),
    })));
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

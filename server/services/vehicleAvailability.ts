import { and, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { historicalCatchup } from "@shared/historicalQuotation";
import { db } from "../db";
import { assignmentReservations, moverProfiles, partnerVehicles, partnerCalendarExceptions, vehicleAvailabilityWindows, vehicleScheduleEvents, truckTypes } from "@shared/schema";
import { boundedRange, coversInterval, dailyBlocks, localBoundary, nextDate, resolveVehicleIntervals, schedulePatternSchema, validDate, type VehiclePattern } from "@shared/vehicleAvailability";
import { formatDateOnly } from "@shared/timezone";
import { assertFleetReadReady } from "../fleetReadiness";
import { bufferedInterval, resourceBuffers } from "@shared/resourceScheduling";
import { assertCompanyCommand } from "../companyCommandAuthority";

type Executor = Pick<typeof db, "select" | "query" | "execute" | "insert" | "update" | "delete">;
export class AvailabilityError extends Error {
  constructor(message: string, public status = 400, public commitments: unknown[] = []) { super(message); }
}
export function checkedRange(from: Date, to: Date) {
  try { boundedRange(from, to); } catch (e) { throw new AvailabilityError((e as Error).message); }
}
export const liveReservation = inArray(assignmentReservations.status, ["tentative", "confirmed"]);
export async function lockCompany(tx: Executor, companyId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"availability-company:" + companyId}, 0))`);
  await assertCompanyCommand(tx, companyId);
}
export async function lockVehicle(tx: Executor, vehicleId: string) {
  // Same namespace as dispatch proposal locks. Always company first, then sorted resources.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${vehicleId}, 0))`);
}
export async function effectiveAvailability(from: Date, to: Date, companyId?: string, tx: Executor = db, vehicleIds?: string[], excludeAssignmentId?: string) {
  checkedRange(from, to);
  await assertFleetReadReady("availability", tx);
  const fleet = await tx.select({ vehicle: partnerVehicles, company: moverProfiles }).from(partnerVehicles)
    .innerJoin(moverProfiles, eq(moverProfiles.id, partnerVehicles.moverProfileId))
    .where(and(companyId ? eq(partnerVehicles.moverProfileId, companyId) : undefined,
      vehicleIds ? inArray(partnerVehicles.id, vehicleIds) : undefined));
  if (!fleet.length) return { from, to, timezone: "America/Mexico_City", vehicles: [] };
  const ids = fleet.map(x => x.vehicle.id);
  const companies = [...new Set(fleet.map(x => x.company.id))];
  const paddingBefore = Math.max(0, ...fleet.map(x => resourceBuffers(x.company)?.before || 0)) * 60000;
  const paddingAfter = Math.max(0, ...fleet.map(x => resourceBuffers(x.company)?.after || 0)) * 60000;
  const [windows, reservations, closures] = await Promise.all([
    tx.select().from(vehicleAvailabilityWindows).where(and(inArray(vehicleAvailabilityWindows.vehicleId, ids), lt(vehicleAvailabilityWindows.startsAt, to), gt(vehicleAvailabilityWindows.endsAt, from))),
    tx.select().from(assignmentReservations).where(and(inArray(assignmentReservations.vehicleId, ids), liveReservation,
      lt(assignmentReservations.startsAt, new Date(+to + paddingBefore)), gt(assignmentReservations.endsAt, new Date(+from - paddingAfter)))),
    tx.select().from(partnerCalendarExceptions).where(and(inArray(partnerCalendarExceptions.moverProfileId, companies), eq(partnerCalendarExceptions.kind, "blackout"), lt(partnerCalendarExceptions.startsAt, to), gt(partnerCalendarExceptions.endsAt, from))),
  ]);
  return { from, to, timezone: fleet[0].company.operatingTimezone || "America/Mexico_City", vehicles: fleet.map(({ vehicle, company }) => {
    const ownWindows = windows.filter(w => w.vehicleId === vehicle.id);
    const ownReservations = reservations.filter(r => r.vehicleId === vehicle.id && r.assignmentId !== excludeAssignmentId);
    const timezone = company.operatingTimezone || "America/Mexico_City";
    return { vehicle, windows: ownWindows, reservations: ownReservations, intervals: resolveVehicleIntervals({
      active: vehicle.isActive, pattern: vehicle.availabilityPattern, timezone, from, to, windows: ownWindows,
      reservations: ownReservations.map(r => bufferedInterval(r, resourceBuffers(company))), closures: closures.filter(c => c.moverProfileId === company.id),
    }) };
  }) };
}
export async function ownedVehicle(tx: Executor, vehicleId: string, companyId?: string) {
  const vehicle = await tx.query.partnerVehicles.findFirst({ where: and(eq(partnerVehicles.id, vehicleId), companyId ? eq(partnerVehicles.moverProfileId, companyId) : undefined) });
  if (!vehicle) throw new AvailabilityError("Vehicle not found", 404);
  return vehicle;
}
async function commitments(tx: Executor, vehicleId: string, from?: Date, to?: Date) {
  return tx.select().from(assignmentReservations).where(and(eq(assignmentReservations.vehicleId, vehicleId), liveReservation,
    gt(assignmentReservations.endsAt, from || new Date()), to ? lt(assignmentReservations.startsAt, to) : undefined));
}
function conflict(rows: Awaited<ReturnType<typeof commitments>>) {
  if (rows.length) throw new AvailabilityError(
    `Resolve affected commitments in Operations before changing this schedule: ${rows.map(r => `${r.assignmentId} (${r.startsAt.toISOString()} – ${r.endsAt.toISOString()}, ${r.status})`).join("; ")}`,
    409, rows);
}
async function record(tx: Executor, vehicle: typeof partnerVehicles.$inferSelect, kind: string, evidence: unknown) {
  await tx.insert(vehicleScheduleEvents).values({ vehicleId: vehicle.id, revision: vehicle.availabilityRevision + 1, kind, evidence });
  await tx.update(partnerVehicles).set({ availabilityRevision: vehicle.availabilityRevision + 1, updatedAt: new Date() }).where(eq(partnerVehicles.id, vehicle.id));
}
export async function mutateVehicle<T>(vehicleId: string, companyId: string | undefined, callback: (tx: Executor, vehicle: typeof partnerVehicles.$inferSelect) => Promise<T>) {
  // Ownership rechecked after locks. Pre-lock lookup only locates lock namespace.
  const found = await ownedVehicle(db, vehicleId, companyId);
  return db.transaction(async tx => {
    await lockCompany(tx, found.moverProfileId);
    await lockVehicle(tx, vehicleId);
    return callback(tx, await ownedVehicle(tx, vehicleId, companyId));
  });
}
export async function updateVehicle(vehicleId: string, companyId: string | undefined, data: Partial<typeof partnerVehicles.$inferInsert>, expectedUpdatedAt?: string) {
  return mutateVehicle(vehicleId, companyId, async (tx, vehicle) => {
    if (expectedUpdatedAt !== undefined && vehicle.updatedAt.toISOString() !== expectedUpdatedAt)
      throw new AvailabilityError("Vehicle changed. Reload before saving / El vehículo cambió. Recarga antes de guardar", 409);
    if ((data.isActive === false && vehicle.isActive) || (data.truckTypeId !== undefined && data.truckTypeId !== vehicle.truckTypeId))
      conflict(await commitments(tx, vehicle.id));
    if (data.truckTypeId !== undefined) {
      const type = data.truckTypeId && await tx.query.truckTypes.findFirst({ where: and(eq(truckTypes.id, data.truckTypeId), eq(truckTypes.isActive, true)) });
      if (!type) throw new AvailabilityError("An active canonical truck type is required");
    }
    await record(tx, vehicle, "vehicle", { before: vehicle, change: data });
    const [row] = await tx.update(partnerVehicles).set({ ...data, updatedAt: new Date(Math.max(Date.now(), vehicle.updatedAt.getTime() + 1)) }).where(eq(partnerVehicles.id, vehicleId)).returning();
    return row;
  });
}
export async function schedulePreview(vehicleId: string, companyId: string, pattern: VehiclePattern, from: Date, to: Date) {
  const parsed = schedulePatternSchema.parse(pattern);
  checkedRange(from, to);
  return mutateVehicle(vehicleId, companyId, async (tx, vehicle) => {
    const company = await tx.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, companyId) });
    assertEffectiveDate(parsed, company?.operatingTimezone || "America/Mexico_City");
    const before = (await effectiveAvailability(from, to, companyId, tx, [vehicleId])).vehicles[0];
    const closures = await tx.select().from(partnerCalendarExceptions).where(and(eq(partnerCalendarExceptions.moverProfileId, companyId), eq(partnerCalendarExceptions.kind, "blackout"), lt(partnerCalendarExceptions.startsAt, to), gt(partnerCalendarExceptions.endsAt, from)));
    return { before: before.intervals, after: resolveVehicleIntervals({ active: vehicle.isActive, pattern: parsed, timezone: company?.operatingTimezone || "America/Mexico_City", from, to, windows: before.windows, reservations: before.reservations.map(r => bufferedInterval(r, company ? resourceBuffers(company) : null)), closures }), commitments: await commitments(tx, vehicleId), revision: vehicle.availabilityRevision };
  });
}
function assertEffectiveDate(pattern: VehiclePattern, timezone: string) {
  if (!historicalCatchup.enabled && pattern.effectiveFrom < formatDateOnly(new Date(), { timezone }))
    throw new AvailabilityError("Recurring changes must start today or later in the company timezone / La vigencia debe comenzar hoy o después en la zona horaria de la empresa");
}
export async function saveSchedule(vehicleId: string, companyId: string, pattern: VehiclePattern, revision: number, actorId?: string) {
  const parsed = schedulePatternSchema.parse(pattern);
  return mutateVehicle(vehicleId, companyId, async (tx, vehicle) => {
    if (vehicle.availabilityRevision !== revision) throw new AvailabilityError("Schedule changed. Reload and preview again.", 409);
    const company = await tx.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, companyId) });
    assertEffectiveDate(parsed, company?.operatingTimezone || "America/Mexico_City");
    conflict(await commitments(tx, vehicleId));
    await record(tx, vehicle, "pattern", { before: vehicle.availabilityPattern, after: parsed, ...(actorId ? { actorId } : {}) });
    const [row] = await tx.update(partnerVehicles).set({ availabilityPattern: parsed }).where(eq(partnerVehicles.id, vehicleId)).returning();
    return row;
  });
}
export async function saveOverrides(vehicleId: string, companyId: string, input: { fromDate: string; toDate: string; blockIndex: number | null; isAvailable: boolean; expectedRevision: number }) {
  if (!validDate(input.fromDate) || !validDate(input.toDate) || input.fromDate > input.toDate || input.toDate > nextDate(input.fromDate, 61))
    throw new AvailabilityError("Choose a valid inclusive range of at most 62 days");
  return mutateVehicle(vehicleId, companyId, async (tx, vehicle) => {
    if (vehicle.availabilityRevision !== input.expectedRevision) throw new AvailabilityError("Schedule changed. Reload before saving.", 409);
    const company = await tx.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, companyId) });
    const timezone = company?.operatingTimezone || "America/Mexico_City";
    const rows = [];
    for (let date = input.fromDate; date <= input.toDate; date = nextDate(date)) {
      let interval;
      if (input.blockIndex === null) interval = { startsAt: localBoundary(date, "00:00", timezone), endsAt: localBoundary(nextDate(date), "00:00", timezone) };
      else {
        if (!vehicle.availabilityPattern || input.blockIndex >= vehicle.availabilityPattern.blockCount) throw new AvailabilityError("Configure a pattern before choosing a block");
        interval = dailyBlocks(date, vehicle.availabilityPattern, timezone)[input.blockIndex];
      }
      conflict(await commitments(tx, vehicleId, interval.startsAt, interval.endsAt));
      rows.push({ ...interval, vehicleId, isAvailable: input.isAvailable, label: "Dated override" });
    }
    // Positive openings never remove pre-existing negative evidence.
    await record(tx, vehicle, "overrides", { added: rows });
    await tx.insert(vehicleAvailabilityWindows).values(rows);
    return { success: true };
  });
}
export async function changeWindow(input: { id?: string; vehicleId?: string; companyId?: string; remove?: boolean; data?: Partial<typeof vehicleAvailabilityWindows.$inferInsert> }) {
  const existing = input.id ? await db.query.vehicleAvailabilityWindows.findFirst({ where: eq(vehicleAvailabilityWindows.id, input.id) }) : null;
  if (input.id && !existing) throw new AvailabilityError("Availability window not found", 404);
  const vehicleId = existing?.vehicleId || input.vehicleId;
  if (!vehicleId) throw new AvailabilityError("Vehicle required");
  return mutateVehicle(vehicleId, input.companyId, async (tx, vehicle) => {
    const current = input.id ? await tx.query.vehicleAvailabilityWindows.findFirst({ where: eq(vehicleAvailabilityWindows.id, input.id) }) : null;
    if (input.id && !current) throw new AvailabilityError("Availability window changed. Reload.", 409);
    const next = { ...current, ...input.data, vehicleId };
    if (!input.remove && (!(next.startsAt instanceof Date) || !(next.endsAt instanceof Date) || !Number.isFinite(+next.startsAt) || !Number.isFinite(+next.endsAt) || next.startsAt >= next.endsAt))
      throw new AvailabilityError("Start must precede end");
    if (current) conflict(await commitments(tx, vehicleId, current.startsAt, current.endsAt));
    if (!input.remove) conflict(await commitments(tx, vehicleId, next.startsAt!, next.endsAt!));
    await record(tx, vehicle, "window", { before: current, after: input.remove ? null : next });
    if (input.remove) { await tx.delete(vehicleAvailabilityWindows).where(eq(vehicleAvailabilityWindows.id, input.id!)); return { success: true }; }
    if (input.id) return (await tx.update(vehicleAvailabilityWindows).set({ ...input.data, updatedAt: new Date() }).where(eq(vehicleAvailabilityWindows.id, input.id)).returning())[0];
    return (await tx.insert(vehicleAvailabilityWindows).values({ vehicleId, startsAt: next.startsAt!, endsAt: next.endsAt!, ...input.data }).returning())[0];
  });
}
export async function changeClosure(companyId: string, input: { id?: string; remove?: boolean; data?: Partial<typeof partnerCalendarExceptions.$inferInsert> }) {
  return db.transaction(async tx => {
    await lockCompany(tx, companyId);
    const current = input.id ? await tx.query.partnerCalendarExceptions.findFirst({ where: and(eq(partnerCalendarExceptions.id, input.id), eq(partnerCalendarExceptions.moverProfileId, companyId)) }) : null;
    if (input.id && !current) throw new AvailabilityError("Company closure not found", 404);
    const next = { ...current, ...input.data };
    if (!input.remove && (!(next.startsAt instanceof Date) || !(next.endsAt instanceof Date) || next.startsAt >= next.endsAt)) throw new AvailabilityError("Start must precede end");
    if (!input.remove && next.kind === "blackout") {
      const rows = await tx.select({ reservation: assignmentReservations }).from(assignmentReservations)
        .innerJoin(partnerVehicles, eq(assignmentReservations.vehicleId, partnerVehicles.id))
        .where(and(eq(partnerVehicles.moverProfileId, companyId), liveReservation, lt(assignmentReservations.startsAt, next.endsAt!), gt(assignmentReservations.endsAt, next.startsAt!)));
      conflict(rows.map(r => r.reservation));
    }
    const fleet = await tx.select().from(partnerVehicles).where(eq(partnerVehicles.moverProfileId, companyId));
    for (const vehicle of fleet) await record(tx, vehicle, "company-closure", { before: current, after: input.remove ? null : next });
    if (input.remove) { await tx.delete(partnerCalendarExceptions).where(eq(partnerCalendarExceptions.id, input.id!)); return { success: true }; }
    if (input.id) return (await tx.update(partnerCalendarExceptions).set(input.data!).where(eq(partnerCalendarExceptions.id, input.id)).returning())[0];
    return (await tx.insert(partnerCalendarExceptions).values({ moverProfileId: companyId, startsAt: next.startsAt!, endsAt: next.endsAt!, ...input.data }).returning())[0];
  });
}
export { coversInterval };

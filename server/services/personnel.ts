import { and, desc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { bufferedInterval, resourceBuffers } from "@shared/resourceScheduling";
import { db, getAccountDatabase } from "../db";
import { partnerCrews, crewAvailabilityWindows, crewAssignmentReservations, partnerCalendarExceptions, moverProfiles,
  personnelAllocations, personnelEvents, partnerVehicles, assignmentCrews, dispatchAssignments, assignmentReservations, assignmentVehicles,
  operationalServices } from "@shared/schema";
import { personnelIntervals, personnelProfileSchema, resolveRoster, type RosterEntry } from "@shared/personnel";
import { checkedRange, coversInterval, effectiveAvailability, lockCompany } from "./vehicleAvailability";
import { assertFleetReadReady } from "../fleetReadiness";

export class PersonnelError extends Error {
  constructor(message: string, public status = 409, public commitments: unknown[] = []) { super(message); }
}
export const safePerson = (p: typeof partnerCrews.$inferSelect) => ({
  id: p.id, name: p.name, role: p.role, isActive: p.isActive, identityKind: p.identityKind,
});
const activeStatuses = ["tentative", "confirmed"];
export async function personnelCommitments(tx: any, crewId: string) {
  return tx.select().from(crewAssignmentReservations).where(and(eq(crewAssignmentReservations.crewId, crewId),
    inArray(crewAssignmentReservations.status, activeStatuses), gt(crewAssignmentReservations.endsAt, new Date())));
}
export async function effectivePersonnel(tx: any, companyId: string, from: Date, to: Date, excludeAssignment?: string) {
  checkedRange(from, to);
  await assertFleetReadReady("personnel-availability", tx);
  const company = await tx.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, companyId) });
  if (!company) throw new PersonnelError("Company not found", 404);
  const people = await tx.select().from(partnerCrews).where(eq(partnerCrews.moverProfileId, companyId));
  const ids = people.map((p: any) => p.id);
  const buffers = resourceBuffers(company);
  const windows = ids.length ? await tx.select().from(crewAvailabilityWindows).where(and(
    inArray(crewAvailabilityWindows.crewId, ids), lt(crewAvailabilityWindows.startsAt, to), gt(crewAvailabilityWindows.endsAt, from))) : [];
  const reservations = ids.length ? await tx.select().from(crewAssignmentReservations).where(and(
    inArray(crewAssignmentReservations.crewId, ids), inArray(crewAssignmentReservations.status, activeStatuses),
    excludeAssignment ? sql`${crewAssignmentReservations.assignmentId} <> ${excludeAssignment}` : undefined,
    lt(crewAssignmentReservations.startsAt, new Date(+to + (buffers?.before || 0) * 60000)),
    gt(crewAssignmentReservations.endsAt, new Date(+from - (buffers?.after || 0) * 60000)))) : [];
  const closures = await tx.select().from(partnerCalendarExceptions).where(and(eq(partnerCalendarExceptions.moverProfileId, companyId),
    eq(partnerCalendarExceptions.kind, "blackout"), lt(partnerCalendarExceptions.startsAt, to), gt(partnerCalendarExceptions.endsAt, from)));
  return people.map((p: any) => ({ crew: safePerson(p), intervals: personnelIntervals({ from, to,
    timezone: company.operatingTimezone || "America/Mexico_City", active: p.isActive, weeklyHours: p.weeklyHours,
    windows: windows.filter((w: any) => w.crewId === p.id), closures,
    reservations: reservations.filter((w: any) => w.crewId === p.id).map((w: any) => bufferedInterval(w, buffers)) }) }));
}
export async function validateRoster(tx: any, input: { moverProfileId: string; vehicleIds: string[]; startsAt: Date; endsAt: Date; crewIds?: string[]; requiredCount?: number }, excludeAssignment?: string) {
  checkedRange(input.startsAt, input.endsAt);
  const vehicles = await tx.select({ id: partnerVehicles.id }).from(partnerVehicles).where(and(
    inArray(partnerVehicles.id, input.vehicleIds), eq(partnerVehicles.moverProfileId, input.moverProfileId)));
  if (new Set(input.vehicleIds).size !== input.vehicleIds.length || vehicles.length !== input.vehicleIds.length)
    throw new PersonnelError("Select distinct vehicles from this company / Selecciona unidades de esta empresa", 400);
  const allocations = await tx.select().from(personnelAllocations).where(eq(personnelAllocations.companyId, input.moverProfileId));
  let roster: RosterEntry[];
  try { roster = resolveRoster(allocations, input.vehicleIds, input.startsAt, input.endsAt, input.crewIds || []); }
  catch (e) { throw new PersonnelError((e as Error).message); }
  const available = await effectivePersonnel(tx, input.moverProfileId, input.startsAt, input.endsAt, excludeAssignment);
  const conflicts: string[] = [];
  for (const entry of roster) {
    const person = available.find((p: any) => p.crew.id === entry.crewId);
    if (!person) conflicts.push(`${entry.crewId}: Personnel must belong to the selected company / Personal de otra empresa`);
    else if (person.crew.identityKind !== "individual") conflicts.push(`${person.crew.name}: Review legacy team identity before counting individual personnel / Revisa la cuadrilla heredada`);
    else if (!person.crew.isActive) conflicts.push(`${person.crew.name}: Inactive / Inactivo`);
    else if (!coversInterval(person.intervals, input.startsAt, input.endsAt))
      conflicts.push(`${person.crew.name}: Unconfigured hours, leave, closure or overlapping reservation / Horario sin configurar, ausencia, cierre o reserva existente`);
  }
  if (roster.length < Number(input.requiredCount || 0))
    conflicts.push(`Insufficient personnel: ${roster.length}/${input.requiredCount} / Personal insuficiente`);
  return { roster, personnel: available.map((p: any) => p.crew), conflicts,
    staffingStatus: roster.length && !conflicts.length ? "staffed" : "pending" };
}
export async function savePerson(companyId: string, actorId: string, id: string | undefined, input: unknown, reason: string, expectedUpdatedAt?: string, reviewedIndividualOnly = false) {
  const parsed = id ? personnelProfileSchema.partial().parse(input) : personnelProfileSchema.parse(input);
  return getAccountDatabase().transaction(async tx => {
    await lockCompany(tx, companyId);
    const old = id ? await tx.query.partnerCrews.findFirst({ where: and(eq(partnerCrews.id, id), eq(partnerCrews.moverProfileId, companyId)) }) : undefined;
    if (id && !old) throw new PersonnelError("Personnel not found", 404);
    if (old && expectedUpdatedAt !== undefined && old.updatedAt.toISOString() !== expectedUpdatedAt)
      throw new PersonnelError("Personnel changed. Reload before saving / El perfil cambió. Recarga antes de guardar", 409);
    if (old?.accountBindingId && !old.memberUserId)
      throw new PersonnelError("Retired personnel identity is read-only / La identidad retirada es de solo lectura", 409);
    if (old && reviewedIndividualOnly && (old.identityKind !== "individual" || old.accountBindingId && !old.memberUserId))
      throw new PersonnelError("Historical identity is read-only. Create a new individual / La identidad histórica es de solo lectura. Crea otra persona", 409);
    const commitments = id ? await personnelCommitments(tx, id) : [];
    if (commitments.length && (parsed.isActive === false || parsed.identityKind && old?.identityKind !== parsed.identityKind))
      throw new PersonnelError("Resolve existing commitments before deactivation or identity review / Resuelve los servicios reservados antes de desactivar o reclasificar", 409, commitments);
    const [row] = id ? await tx.update(partnerCrews).set({ ...parsed, updatedAt: new Date(Math.max(Date.now(), old!.updatedAt.getTime() + 1)) }).where(eq(partnerCrews.id, id)).returning()
      : await tx.insert(partnerCrews).values({ ...parsed, name: parsed.name!, moverProfileId: companyId }).returning();
    if (parsed.weeklyHours !== undefined && commitments.length) {
      for (const c of commitments) {
        const availability = await effectivePersonnel(tx, companyId, c.startsAt, c.endsAt, c.assignmentId);
        if (!coversInterval(availability.find((p: any) => p.crew.id === id)!.intervals, c.startsAt, c.endsAt))
          throw new PersonnelError("Schedule change conflicts with booked work / El horario afecta servicios reservados", 409, commitments);
      }
    }
    await tx.insert(personnelEvents).values({ companyId, crewId: row.id, actorId, action: id ? "profile.updated" : "profile.created",
      reason, evidence: { before: old || null, after: row } });
    return row;
  });
}
export async function changePersonnelWindow(companyId: string, actorId: string, id: string | undefined, data: {
  crewId?: string; startsAt?: Date; endsAt?: Date; isAvailable?: boolean; label?: string | null; removed?: boolean;
}) {
  return db.transaction(async tx => {
    await lockCompany(tx, companyId);
    const old = id ? await tx.query.crewAvailabilityWindows.findFirst({ where: eq(crewAvailabilityWindows.id, id) }) : undefined;
    if (id && !old) throw new PersonnelError("Window not found", 404);
    const crewId = old?.crewId || data.crewId;
    const person = crewId && await tx.query.partnerCrews.findFirst({ where: and(eq(partnerCrews.id, crewId), eq(partnerCrews.moverProfileId, companyId)) });
    if (!person) throw new PersonnelError("Personnel not found", 404);
    const { removed, crewId: _crew, ...patch } = data;
    const next = { ...old, ...patch, removedAt: removed === undefined ? old?.removedAt : removed ? new Date() : null };
    if (!next.startsAt || !next.endsAt || next.startsAt >= next.endsAt) throw new PersonnelError("Valid start/end required", 400);
    const [row] = old ? await tx.update(crewAvailabilityWindows).set({ ...next, updatedAt: new Date() }).where(eq(crewAvailabilityWindows.id, old.id)).returning()
      : await tx.insert(crewAvailabilityWindows).values({ ...next, crewId: person.id, startsAt: next.startsAt, endsAt: next.endsAt }).returning();
    const commitments = await personnelCommitments(tx, person.id);
    for (const c of commitments) {
      const availability = await effectivePersonnel(tx, companyId, c.startsAt, c.endsAt, c.assignmentId);
      if (!coversInterval(availability.find((p: any) => p.crew.id === person.id)!.intervals, c.startsAt, c.endsAt))
        throw new PersonnelError("Availability change conflicts with booked work / La disponibilidad afecta servicios reservados", 409, commitments);
    }
    await tx.insert(personnelEvents).values({ companyId, crewId: person.id, actorId, action: "availability.changed",
      reason: data.label || "Availability edit", evidence: { before: old || null, after: row } });
    return row;
  });
}
export type AllocationInput = { crewId: string; vehicleId: string; kind: "regular" | "temporary"; startsAt: Date; endsAt?: Date | null; replacesCrewId?: string | null; reason: string };
export async function allocationChange(companyId: string, actorId: string, input: AllocationInput | { id: string; removed: boolean; reason: string }, preview = false) {
  return db.transaction(async tx => {
    await lockCompany(tx, companyId);
    const old = "id" in input ? await tx.query.personnelAllocations.findFirst({ where: and(eq(personnelAllocations.id, input.id), eq(personnelAllocations.companyId, companyId)) }) : undefined;
    if ("id" in input && !old) throw new PersonnelError("Allocation not found", 404);
    const data = old || input as AllocationInput;
    const removing = "removed" in input && input.removed;
    const person = await tx.query.partnerCrews.findFirst({ where: and(eq(partnerCrews.id, data.crewId), eq(partnerCrews.moverProfileId, companyId)) });
    const vehicle = await tx.query.partnerVehicles.findFirst({ where: and(eq(partnerVehicles.id, data.vehicleId), eq(partnerVehicles.moverProfileId, companyId)) });
    if (!person || !vehicle) throw new PersonnelError("Owned personnel and vehicle required", 404);
    if (!removing && (!person.isActive || person.identityKind !== "individual" || !vehicle.isActive)) throw new PersonnelError("Active individual and vehicle required / Revisa identidad y estado");
    if (data.startsAt >= (data.endsAt || new Date("9999-01-01")) || data.kind === "temporary" && !data.endsAt) throw new PersonnelError("Temporary cover needs explicit start and end", 400);
    if (data.replacesCrewId && !removing) {
      if (data.replacesCrewId === data.crewId) throw new PersonnelError("A person cannot replace themselves", 400);
      const replaced = await tx.query.partnerCrews.findFirst({ where: and(eq(partnerCrews.id, data.replacesCrewId), eq(partnerCrews.moverProfileId, companyId)) });
      if (!replaced) throw new PersonnelError("Replacement must belong to the company", 404);
      if (data.kind !== "temporary" || replaced.role !== person.role) throw new PersonnelError("Cover must replace the same operational role / La cobertura debe tener el mismo rol");
      const regular = await tx.select().from(personnelAllocations).where(and(eq(personnelAllocations.crewId, replaced.id),
        eq(personnelAllocations.vehicleId, vehicle.id), eq(personnelAllocations.kind, "regular"), isNull(personnelAllocations.removedAt),
        sql`${personnelAllocations.startsAt} <= ${data.startsAt}`,
        sql`(${personnelAllocations.endsAt} is null or ${personnelAllocations.endsAt} >= ${data.endsAt})`));
      if (!regular.length) throw new PersonnelError("Replaced person has no regular allocation covering this unit and interval / Falta asignación habitual que cubra la unidad y el periodo");
      const otherCover = await tx.select().from(personnelAllocations).where(and(eq(personnelAllocations.replacesCrewId, replaced.id),
        isNull(personnelAllocations.removedAt), old ? sql`${personnelAllocations.id} <> ${old.id}` : undefined,
        lt(personnelAllocations.startsAt, data.endsAt!), sql`${personnelAllocations.endsAt} > ${data.startsAt}`));
      if (otherCover.length && !("removed" in input && input.removed)) throw new PersonnelError("This person already has cover for the interval / La persona ya tiene cobertura");
    }
    if (!("removed" in input && input.removed)) {
      const overlap = await tx.select().from(personnelAllocations).where(and(eq(personnelAllocations.crewId, data.crewId),
        eq(personnelAllocations.kind, data.kind), isNull(personnelAllocations.removedAt),
        old ? sql`${personnelAllocations.id} <> ${old.id}` : undefined,
        lt(personnelAllocations.startsAt, data.endsAt || new Date("9999-01-01")),
        sql`(${personnelAllocations.endsAt} is null or ${personnelAllocations.endsAt} > ${data.startsAt})`));
      if (overlap.length) throw new PersonnelError("Personnel allocations of the same kind cannot overlap / Las asignaciones se traslapan");
    }
    const commitments = await personnelCommitments(tx, person.id);
    const vehicleCommitments = await tx.select().from(assignmentReservations).where(and(eq(assignmentReservations.vehicleId, vehicle.id),
      inArray(assignmentReservations.status, activeStatuses), gt(assignmentReservations.endsAt, new Date()),
      lt(assignmentReservations.startsAt, data.endsAt || new Date("9999-01-01")), gt(assignmentReservations.endsAt, data.startsAt)));
    const affected = [...commitments.filter((c: any) => c.startsAt < (data.endsAt || new Date("9999-01-01")) && c.endsAt > data.startsAt), ...vehicleCommitments]
      .filter((c, index, all) => all.findIndex(other => other.assignmentId === c.assignmentId) === index);
    if (preview) return { commitments: affected };
    const [row] = old ? await tx.update(personnelAllocations).set({ removedAt: "removed" in input && input.removed ? new Date() : null }).where(eq(personnelAllocations.id, old.id)).returning()
      : await tx.insert(personnelAllocations).values({ ...data, companyId, actorId }).returning();
    await tx.insert(personnelEvents).values({ companyId, crewId: person.id, actorId, action: "allocation.changed",
      reason: input.reason, evidence: { before: old || null, after: row, commitments: affected } });
    return { ...row, commitments: affected };
  });
}

/** Quote -> company -> crew -> vehicle lock order matches proposal and payment. */
export async function replacePersonnel(input: { assignmentId: string; actorId: string; crewIds: string[]; startsAt?: Date; endsAt?: Date; reason: string; expectedUpdatedAt: Date }) {
  // Compatibility endpoint cannot erase vehicle/function/credential authority.
  // Retained histories remain readable; all new replacements use explicit rows.
  throw new PersonnelError("Confirma personal por unidad y función en la asignación / Confirm personnel by vehicle and function in allocation", 409);
}

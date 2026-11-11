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
  try { roster = resolveRoster(allocations, input.vehicleIds, input.startsAt, input.endsAt, input.crewIds); }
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
  return db.transaction(async tx => {
    const initial = await tx.query.dispatchAssignments.findFirst({ where: eq(dispatchAssignments.id, input.assignmentId) });
    if (!initial) throw new PersonnelError("Assignment not found", 404);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + initial.quoteId}, 0))`);
    await (await import("./partnerParticipation")).lockPartnerParticipation(tx, initial.moverProfileId);
    await lockCompany(tx, initial.moverProfileId);
    const assignment = (await tx.query.dispatchAssignments.findFirst({ where: eq(dispatchAssignments.id, initial.id) }))!;
    if (!["proposed", "accepted"].includes(assignment.status)) throw new PersonnelError("Assignment is no longer active");
    if (+assignment.updatedAt !== +input.expectedUpdatedAt) {
      const last = await tx.query.personnelEvents.findFirst({ where: and(eq(personnelEvents.assignmentId, assignment.id),
        eq(personnelEvents.action, "service.roster_replaced")), orderBy: [desc(personnelEvents.createdAt)] });
      const evidence = last?.evidence as any;
      if (last?.actorId === input.actorId && last.reason === input.reason && evidence?.expectedUpdatedAt === input.expectedUpdatedAt.toISOString() &&
        evidence?.updatedAt === assignment.updatedAt.toISOString() && JSON.stringify(evidence?.after?.map((p: RosterEntry) => p.crewId)) === JSON.stringify(input.crewIds) &&
        (!input.startsAt || evidence.startsAt === input.startsAt.toISOString()) && (!input.endsAt || evidence.endsAt === input.endsAt.toISOString()))
        return assignment;
      throw new PersonnelError("Assignment changed; reload before replacing / Recarga la asignación");
    }
    const vehicles = await tx.select().from(assignmentVehicles).where(eq(assignmentVehicles.assignmentId, assignment.id));
    const before = await tx.select().from(assignmentCrews).where(eq(assignmentCrews.assignmentId, assignment.id));
    for (const id of [...new Set([...input.crewIds, ...before.map(p => p.crewId)])].sort().concat(vehicles.map(v => v.vehicleId).sort()))
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id}, 0))`);
    const startsAt = input.startsAt || assignment.startsAt, endsAt = input.endsAt || assignment.endsAt;
    // Roster replacement is not authority to amend accepted partner/customer
    // appointments. Retain the exact interval until protected terms are resolved.
    if (+startsAt !== +assignment.startsAt || +endsAt !== +assignment.endsAt) {
      const { quotes, operationalServices } = await import("@shared/schema");
      const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, assignment.quoteId) });
      const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, assignment.quoteId) });
      if (assignment.sourcingCommitmentId || quote?.commercialSentAt || quote?.commercialConfirmedAt || service)
        throw new PersonnelError("Accepted or paid intervals require protected Commercial / Operations amendment; roster replacement cannot reschedule them");
    }
    const { currentSourcing, requireDirectCapacity, sourcingIssue } = await import("./quoteSourcing");
    const { quotes } = await import("@shared/schema");
    const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, assignment.quoteId) });
    if (quote?.sourcingRequired) {
      const source = await currentSourcing(tx, quote.id);
      if (!source || source.id !== assignment.sourcingCommitmentId || source.status !== "accepted" ||
        source.moverProfileId !== assignment.moverProfileId || +source.startsAt !== +startsAt || +source.endsAt !== +endsAt ||
        await sourcingIssue(tx, quote, source, false, false))
        throw new PersonnelError("Resolve the current accepted sourcing commitment before replacing resources");
      await requireDirectCapacity(tx, quote, { ...source, vehicleIds: vehicles.map(v => v.vehicleId),
        crewIds: input.crewIds, excludeAssignmentId: assignment.id });
    }
    const roster = await validateRoster(tx, { moverProfileId: assignment.moverProfileId, vehicleIds: vehicles.map(v => v.vehicleId),
      startsAt, endsAt, crewIds: input.crewIds, requiredCount: assignment.crewCountRequired || 0 }, assignment.id);
    if (roster.conflicts.length) throw new PersonnelError(roster.conflicts.join("; "));
    const availability = await effectiveAvailability(startsAt, endsAt, assignment.moverProfileId, tx, vehicles.map(v => v.vehicleId), assignment.id);
    if (availability.vehicles.length !== vehicles.length || availability.vehicles.some(v => !coversInterval(v.intervals, startsAt, endsAt)))
      throw new PersonnelError("Vehicles unavailable for new interval");
    const oldHolds = await tx.select().from(assignmentReservations).where(and(eq(assignmentReservations.assignmentId, assignment.id), inArray(assignmentReservations.status, activeStatuses)));
    if (oldHolds.length !== vehicles.length) throw new PersonnelError("Released assignment cannot be restored");
    const confirmed = oldHolds.length && oldHolds.every(h => h.status === "confirmed");
    await tx.update(crewAssignmentReservations).set({ status: "released", releasedAt: new Date() }).where(and(eq(crewAssignmentReservations.assignmentId, assignment.id), inArray(crewAssignmentReservations.status, activeStatuses)));
    await tx.delete(assignmentCrews).where(eq(assignmentCrews.assignmentId, assignment.id));
    if (roster.roster.length) {
      await tx.insert(assignmentCrews).values(roster.roster.map(p => ({ ...p, assignmentId: assignment.id })));
      await tx.insert(crewAssignmentReservations).values(roster.roster.map(p => ({ crewId: p.crewId, assignmentId: assignment.id, startsAt, endsAt, status: confirmed ? "confirmed" : "tentative" })));
    }
    await tx.update(assignmentReservations).set({ status: "released", releasedAt: new Date() }).where(and(eq(assignmentReservations.assignmentId, assignment.id), inArray(assignmentReservations.status, activeStatuses)));
    await tx.insert(assignmentReservations).values(vehicles.map(v => ({ assignmentId: assignment.id, vehicleId: v.vehicleId, startsAt, endsAt, status: confirmed ? "confirmed" : "tentative" })));
    const [updated] = await tx.update(dispatchAssignments).set({ startsAt, endsAt, crewSnapshot: input.crewIds,
      updatedAt: new Date(Math.max(Date.now(), +assignment.updatedAt + 1)) }).where(eq(dispatchAssignments.id, assignment.id)).returning();
    await tx.insert(personnelEvents).values({ companyId: assignment.moverProfileId, assignmentId: assignment.id, actorId: input.actorId,
      action: "service.roster_replaced", reason: input.reason, evidence: { before, after: roster.roster,
        expectedUpdatedAt: input.expectedUpdatedAt, updatedAt: updated.updatedAt,
        oldInterval: { startsAt: assignment.startsAt, endsAt: assignment.endsAt }, startsAt, endsAt } });
    // An explicit staffing repair may finish a paid handoff which previously
    // had no individual personnel. Reuse promotion; never manufacture holds.
    const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, assignment.quoteId) });
    if (quote && service?.assignmentId === updated.id && updated.status === "accepted") {
      const evidence = await (await import("./quoteLifecycle")).commercialEvidence(tx, quote);
      if (evidence.fullyPaid)
        await (await import("./paidServiceReservations")).promotePaidReservations(tx, quote, service, evidence.offer);
    }
    return updated;
  });
}

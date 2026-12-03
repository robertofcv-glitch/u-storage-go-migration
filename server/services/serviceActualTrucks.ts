import { createHash } from "node:crypto";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "../db";
import { operationalServices, serviceTimelineEvents, partnerVehicles, moverProfiles, truckTypes, users } from "@shared/schema";
import { ACTUAL_TRUCK_EVENT, actualTrucksStageAllowed, actualTrucksView, canRecordActualTrucks,
  recordActualTrucksInput, type ActualTruckSnapshot, type ActualTruckRevision } from "@shared/serviceActualTrucks";
import { resolvePlatformContext } from "../platformAccessPolicy";
import { ServiceOperationError } from "./serviceOperations";

async function authority(tx: any, actorId: string, activeRole?: string | null) {
  const { access } = await resolvePlatformContext(actorId, activeRole, tx);
  if (!access.activePlatformRole || !canRecordActualTrucks(access.effectivePermissions))
    throw new ServiceOperationError("The active role cannot record actual service trucks", 403);
  return access.activePlatformRole;
}

// Inactive trucks remain valid historical references; no eligibility or availability assertion.
const fleetFields = { vehicleId: partnerVehicles.id, moverProfileId: partnerVehicles.moverProfileId,
  name: partnerVehicles.name, licensePlate: partnerVehicles.registration, companyName: moverProfiles.companyName,
  truckType: truckTypes.name };
export async function findActualTruckFleet(actorId: string, activeRole: string | null | undefined, search: string) {
  return db.transaction(async tx => {
    await authority(tx, actorId, activeRole);
    const term = search.trim().slice(0, 100).replace(/[\\%_]/g, "\\$&");
    if (term.length < 2) return { vehicles: [] };
    const vehicles = await tx.select(fleetFields).from(partnerVehicles)
      .innerJoin(moverProfiles, eq(moverProfiles.id, partnerVehicles.moverProfileId))
      .leftJoin(truckTypes, eq(truckTypes.id, partnerVehicles.truckTypeId))
      .where(or(ilike(partnerVehicles.name, `%${term}%`), ilike(partnerVehicles.registration, `%${term}%`),
        ilike(moverProfiles.companyName, `%${term}%`)))
      .orderBy(partnerVehicles.name, partnerVehicles.id).limit(30);
    return { vehicles };
  });
}

export async function recordServiceActualTrucks(serviceId: string, raw: unknown, actorId: string, activeRole?: string | null) {
  const input = recordActualTrucksInput.parse(raw);
  return db.transaction(async tx => {
    const initial = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.id, serviceId) });
    if (!initial) throw new ServiceOperationError("Service not found", 404);
    // Match the existing service/quote lock order, without updating either record.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + initial.quoteId}, 0))`);
    const [service] = await tx.select().from(operationalServices).where(eq(operationalServices.id, serviceId)).for("update");
    if (!service || service.quoteId !== initial.quoteId) throw new ServiceOperationError("Service changed; reload", 409);
    const role = await authority(tx, actorId, activeRole);
    const events = await tx.select().from(serviceTimelineEvents).where(and(eq(serviceTimelineEvents.serviceId, serviceId),
      eq(serviceTimelineEvents.type, ACTUAL_TRUCK_EVENT))).orderBy(desc(serviceTimelineEvents.createdAt));
    const fingerprint = createHash("sha256").update(JSON.stringify({ input, actorId, role })).digest("hex");
    const prior = events.find(e => (e.metadata as any)?.key === input.key);
    if (prior) {
      if ((prior.metadata as any).fingerprint !== fingerprint)
        throw new ServiceOperationError("Idempotency key belongs to a different truck record", 409);
      const revision = actualTrucksView([prior]).history[0];
      return { version: revision.version, trucks: revision.trucks, revision };
    }
    if (!actualTrucksStageAllowed(service)) throw new ServiceOperationError("Record actual trucks from later service stages", 409);
    const current = actualTrucksView(events);
    if (current.version !== input.expectedVersion) throw new ServiceOperationError("Actual truck record changed; reload before correcting", 409);
    const trucks: ActualTruckSnapshot[] = [];
    for (const truck of input.trucks) {
      if (truck.source === "off_platform") { trucks.push(truck); continue; }
      const retained = current.trucks.find(saved => saved.source === "platform" && saved.vehicleId === truck.vehicleId);
      // Correcting another truck is not permission to refresh historical labels
      // from today's fleet catalog (or discard a since-deleted fleet reference).
      if (retained) { trucks.push(retained); continue; }
      const [vehicle] = await tx.select(fleetFields).from(partnerVehicles)
        .innerJoin(moverProfiles, eq(moverProfiles.id, partnerVehicles.moverProfileId))
        .leftJoin(truckTypes, eq(truckTypes.id, partnerVehicles.truckTypeId))
        .where(eq(partnerVehicles.id, truck.vehicleId)).for("share", { of: [partnerVehicles, moverProfiles] });
      if (!vehicle) throw new ServiceOperationError("Platform truck not found; select a saved truck or record an off-platform truck", 400);
      trucks.push({ source: "platform", ...vehicle, name: vehicle.name || "", licensePlate: vehicle.licensePlate || "",
        truckType: vehicle.truckType || "", notes: "" });
    }
    const actor = await tx.query.users.findFirst({ where: eq(users.id, actorId), columns: { fullName: true } });
    const revision: ActualTruckRevision = { version: current.version + 1, actorId, actorName: actor?.fullName || null,
      activeRole: role, at: new Date().toISOString(), reason: input.reason, before: current.trucks, trucks };
    // Append-only application contract: corrections add a revision; never UPDATE/DELETE history.
    // Reuse the existing service evidence store; no deployment migration or data backfill.
    await tx.insert(serviceTimelineEvents).values({ serviceId, actorId, type: ACTUAL_TRUCK_EVENT, note: input.reason,
      metadata: { ...revision, key: input.key, fingerprint } });
    return { version: revision.version, trucks, revision };
  });
}

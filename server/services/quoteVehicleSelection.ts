import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { quotes, operationalServices, quoteVehicleSelections, partnerVehicles, truckTypes } from "@shared/schema";
import { lockCompany } from "./vehicleAvailability";
import { allocationHash, allocationReplay, allocationReceipt, requireAllocationSchema,
  lockAllocationEvidence, operationsAuthority, type AllocationActor } from "./personnelCredentials";
import { validateServiceVehicles } from "./serviceAllocation";
import { PersonnelError } from "./personnel";
import { quoteSizeRequirements } from "./quoteSizeRequirements";

const input = z.object({
  moverProfileId: z.string().min(1), vehicleIds: z.array(z.string().min(1)).min(1).max(30),
  startsAt: z.coerce.date(), endsAt: z.coerce.date(), reason: z.string().trim().min(1).max(2000),
  key: z.string().min(8).max(150), expectedVersion: z.number().int().nonnegative(),
}).strict().refine(b => b.startsAt < b.endsAt && +b.endsAt - +b.startsAt <= 7 * 86400000, "Revisa el horario / Check service window");
export async function quoteVehicleSelection(quoteId: string, actor: AllocationActor, companyId?: string) {
  return db.transaction(async tx => {
    await requireAllocationSchema(tx);
    const row = await tx.query.quoteVehicleSelections.findFirst({ where: eq(quoteVehicleSelections.quoteId, quoteId) });
    let canSelect = false;
    try { await operationsAuthority(tx, actor); canSelect = true; } catch (e) { if ((e as any).status !== 403) throw e; }
    if (!canSelect || !companyId) return { version: row?.version || 0, selection: row?.selection || null, canSelect };
    // Operations only: inherited truck-type dimensions so the shared fit rule flags
    // a too-small selection before saving. The save path re-checks on the server.
    const sizeRequirements = await quoteSizeRequirements(tx, quoteId);
    const fleet = await tx.select({ id: partnerVehicles.id, needsReview: partnerVehicles.legacyCapacityNeedsReview, type: truckTypes })
      .from(partnerVehicles).leftJoin(truckTypes, eq(truckTypes.id, partnerVehicles.truckTypeId))
      .where(and(eq(partnerVehicles.moverProfileId, companyId), eq(partnerVehicles.isActive, true)));
    const vehicleTrucks = fleet.map((r: any) => ({ vehicleId: r.id, truck: r.type?.isActive && !r.needsReview ? {
      id: r.type.id, name: r.type.name, cargoLengthM: r.type.cargoLengthM, cargoWidthM: r.type.cargoWidthM,
      cargoHeightM: r.type.cargoHeightM, doorWidthM: r.type.doorWidthM, doorHeightM: r.type.doorHeightM } : null }));
    return { version: row?.version || 0, selection: row?.selection || null, canSelect, sizeRequirements, vehicleTrucks };
  });
}
export async function selectQuoteVehicles(quoteId: string, raw: unknown, actor: AllocationActor) {
  const b = input.parse(raw), scope = "quote-vehicles:" + quoteId, fingerprint = allocationHash({ b, actor });
  return db.transaction(async tx => {
    await lockAllocationEvidence(tx);
    await requireAllocationSchema(tx);
    await operationsAuthority(tx, actor);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + quoteId},0))`);
    const q = await tx.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
    if (!q) throw new PersonnelError("Cotización no encontrada / Quote not found", 404);
    const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, quoteId) });
    if (service?.assignmentId || service && (service.startedAt || service.completedAt || service.cancelledAt ||
      ["en_route", "in_progress", "service_performed", "finished", "completed", "post_service", "closed", "cancelled"].includes(service.stage)))
      throw new PersonnelError("Valida las unidades en la asignación del servicio / Validate units in the service allocation");
    const prior = await allocationReplay(tx, scope, b.key, fingerprint); if (prior) return prior;
    const row = await tx.query.quoteVehicleSelections.findFirst({ where: eq(quoteVehicleSelections.quoteId, quoteId) });
    if ((row?.version || 0) !== b.expectedVersion) throw new PersonnelError("La selección cambió; recarga / Vehicle selection changed");
    await lockCompany(tx, b.moverProfileId);
    const selection = { ...await validateServiceVehicles(tx, b, q, b.vehicleIds, undefined, { checkSize: true }), moverProfileId: b.moverProfileId,
      startsAt: b.startsAt.toISOString(), endsAt: b.endsAt.toISOString(), actorId: actor.userId, at: new Date().toISOString(), reason: b.reason };
    await tx.insert(quoteVehicleSelections).values({ quoteId, version: b.expectedVersion + 1, selection })
      .onConflictDoUpdate({ target: quoteVehicleSelections.quoteId, set: { version: b.expectedVersion + 1, selection } });
    return allocationReceipt(tx, scope, b.key, fingerprint, { version: b.expectedVersion + 1, selection, canSelect: true });
  });
}

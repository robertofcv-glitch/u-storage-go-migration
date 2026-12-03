import { z } from "zod";
import { PLATFORM_CAPABILITIES as C, hasPlatformPermission } from "./platformAdmin";

export const ACTUAL_TRUCK_EVENT = "service.actual_trucks_recorded";
export const actualTruck = z.discriminatedUnion("source", [
  z.object({ source: z.literal("platform"), vehicleId: z.string().trim().min(1).max(100) }).strict(),
  z.object({ source: z.literal("off_platform"), name: z.string().trim().min(1).max(200),
    licensePlate: z.string().trim().max(100), companyName: z.string().trim().min(1).max(200),
    truckType: z.string().trim().max(200), notes: z.string().trim().max(1000) }).strict(),
]);
export const recordActualTrucksInput = z.object({
  key: z.string().uuid(), expectedVersion: z.number().int().min(0),
  reason: z.string().trim().min(1).max(2000),
  trucks: z.array(actualTruck).min(1).max(50),
}).strict().superRefine((input, ctx) => {
  const ids = input.trucks.filter(t => t.source === "platform").map(t => t.vehicleId);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: ["trucks"], message: "Select distinct platform trucks" });
});
export type ActualTruckInput = z.infer<typeof actualTruck>;
export type ActualTruckSnapshot = {
  source: "platform" | "off_platform"; vehicleId?: string; moverProfileId?: string;
  name: string; licensePlate: string; companyName: string; truckType: string; notes: string;
};
export type ActualTruckRevision = {
  version: number; actorId: string; actorName: string | null; activeRole: string; at: string;
  reason: string; before: ActualTruckSnapshot[]; trucks: ActualTruckSnapshot[];
};
export type ActualTrucksView = { version: number; trucks: ActualTruckSnapshot[]; history: ActualTruckRevision[] };

export function canRecordActualTrucks(permissions: string[]) {
  return [C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_CX_PREPARE, C.SERVICE_OPERATIONS_EXECUTE]
    .some(p => hasPlatformPermission(permissions, p));
}
export function actualTrucksStageAllowed(service: { stage?: string; completedAt?: unknown; finishedAt?: unknown }) {
  return !!(service.completedAt || service.finishedAt) || [
    "scheduled", "team_assigned", "pre_service", "ready", "ready_for_service", "ready_for_departure", "ready_before_departure",
    "en_route", "in_progress", "service_performed", "finished", "completed", "post_service", "closed", "cancelled", "on_hold", "exception",
  ].includes(service.stage || "");
}

/** A separate staff attestation, never inferred from an assignment or execution. */
export function actualTrucksView(events: { type: string; metadata: unknown }[]): ActualTrucksView {
  const history = events.filter(e => e.type === ACTUAL_TRUCK_EVENT)
    .map(e => {
      const r = e.metadata as ActualTruckRevision;
      return { version: r.version, actorId: r.actorId, actorName: r.actorName, activeRole: r.activeRole,
        at: r.at, reason: r.reason, before: r.before, trucks: r.trucks };
    }).sort((a, b) => b.version - a.version);
  return { version: history[0]?.version || 0, trucks: history[0]?.trucks || [], history };
}

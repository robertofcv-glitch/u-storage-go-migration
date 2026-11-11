import { z } from "zod";
import type { RosterEntry } from "./personnel";

export type CapacityState = "ready" | "blocked" | "unknown" | "unavailable";
export type CapacityReason = { code: string; detail?: string; resourceId?: string };
export type CapacityDimension = { state: CapacityState; reasons: CapacityReason[] };
export type CapacityVehicle = CapacityDimension & {
  id: string; name: string; capacityKg: number | null; capacityM3: number | null;
  intervals: { startsAt: string; endsAt: string }[];
  reservations: { startsAt: string; endsAt: string; status: string }[];
};
export type CapacityCombination = CapacityDimension & { vehicleIds: string[]; roster: RosterEntry[] };
export type CapacityAssessment = {
  checkedAt: string; preliminary: true; holdsResources: false; companyId: string; timezone: string;
  quoteId?: string;
  serviceTimezones?: { origin: { city: string; timezone: string }; destination: { city: string; timezone: string } };
  window: { startsAt: string; endsAt: string; occupiedStartsAt: string; occupiedEndsAt: string };
  companyApproval: CapacityDimension;
  methodEligibility: { directAllocation: CapacityDimension; bidding: CapacityDimension };
  genericCapacity: CapacityDimension; quoteSuitability: CapacityDimension;
  vehicles: CapacityVehicle[]; combinations: CapacityCombination[]; reasons: CapacityReason[];
  personnel?: { id: string; name: string; role: string | null; isActive: boolean; identityKind: string }[];
  supplySummary?: { vehiclesAssessed: number; readyVehicles: number; readyCombinations: number; resolvedPersonnel: number;
    requiredKg: number | null; requiredM3: number | null; requiredPersonnel: number | null };
};
const stateSchema = z.enum(["ready", "blocked", "unknown", "unavailable"]);
const reasonSchema = z.object({ code: z.string(), detail: z.string().optional(), resourceId: z.string().optional() });
const dimensionSchema = z.object({ state: stateSchema, reasons: z.array(reasonSchema) });
const intervalSchema = z.object({ startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }) });
/** A successful HTTP response without evidence is unavailable, never an empty
 * fleet or an implied ready state. Also protects retained UI from old servers.
 */
export const capacityAssessmentSchema: z.ZodType<CapacityAssessment> = z.object({
  checkedAt: z.string().datetime({ offset: true }), preliminary: z.literal(true), holdsResources: z.literal(false),
  companyId: z.string(), timezone: z.string(), quoteId: z.string().optional(),
  window: intervalSchema.extend({ occupiedStartsAt: z.string().datetime({ offset: true }), occupiedEndsAt: z.string().datetime({ offset: true }) }),
  companyApproval: dimensionSchema,
  methodEligibility: z.object({ directAllocation: dimensionSchema, bidding: dimensionSchema }),
  genericCapacity: dimensionSchema, quoteSuitability: dimensionSchema, reasons: z.array(reasonSchema),
  vehicles: z.array(dimensionSchema.extend({ id: z.string(), name: z.string(), capacityKg: z.number().nullable(), capacityM3: z.number().nullable(),
    intervals: z.array(intervalSchema), reservations: z.array(intervalSchema.extend({ status: z.string() })) })),
  combinations: z.array(dimensionSchema.extend({ vehicleIds: z.array(z.string()), roster: z.array(z.object({
    crewId: z.string(), vehicleId: z.string().nullable(), source: z.enum(["manual", "regular", "temporary"]),
  })) })),
  personnel: z.array(z.object({ id: z.string(), name: z.string(), role: z.string().nullable(), isActive: z.boolean(), identityKind: z.string() })).optional(),
  supplySummary: z.object({ vehiclesAssessed: z.number(), readyVehicles: z.number(), readyCombinations: z.number(),
    resolvedPersonnel: z.number(), requiredKg: z.number().nullable(), requiredM3: z.number().nullable(), requiredPersonnel: z.number().nullable() }).optional(),
  serviceTimezones: z.object({
    origin: z.object({ city: z.string(), timezone: z.string() }),
    destination: z.object({ city: z.string(), timezone: z.string() }),
  }).optional(),
});
const instant = z.string().datetime({ offset: true }).transform(value => new Date(value));
export const capacityWindowInput = z.object({ from: instant, to: instant }).strict()
  .refine(v => +v.from < +v.to && +v.to - +v.from <= 7 * 86400000, "Select a window of at most seven days");
export const suitabilityInput = z.object({
  moverProfileId: z.string().min(1).max(100),
  startsAt: instant, endsAt: instant,
  method: z.enum(["directAllocation", "bidding"]),
  vehicleIds: z.array(z.string().min(1).max(100)).min(1).max(6).optional(),
  crewIds: z.array(z.string().min(1).max(100)).max(30).optional(),
}).strict().refine(v => +v.startsAt < +v.endsAt && +v.endsAt - +v.startsAt <= 7 * 86400000,
  "Select a window of at most seven days")
  .refine(v => !v.vehicleIds || new Set(v.vehicleIds).size === v.vehicleIds.length, "Select distinct vehicles")
  .refine(v => !v.crewIds || new Set(v.crewIds).size === v.crewIds.length, "Select distinct personnel");

export const capacityDimension = (state: CapacityState, code?: string, detail?: string, resourceId?: string): CapacityDimension =>
  ({ state, reasons: code ? [{ code, ...(detail ? { detail } : {}), ...(resourceId ? { resourceId } : {}) }] : [] });
/** Unchecked evidence can never be promoted to ready by another dimension. */
export function combineCapacity(dimensions: CapacityDimension[]): CapacityDimension {
  const state = (["unavailable", "unknown", "blocked"] as const).find(s => dimensions.some(d => d.state === s)) || "ready";
  return { state, reasons: dimensions.flatMap(d => d.reasons) };
}

/** Commercial can inspect suitability, not a partner resource directory.
 * Explicit allowlist: new operational evidence fields cannot leak by default.
 */
export function commercialCapacityView(assessment: CapacityAssessment): CapacityAssessment {
  const reasons = (rows: CapacityReason[]): CapacityReason[] =>
    [...new Set(rows.map(r => r.code))].map(code => ({ code }));
  const dimension = (value: CapacityDimension): CapacityDimension => ({ state: value.state, reasons: reasons(value.reasons) });
  return {
    checkedAt: assessment.checkedAt, preliminary: true, holdsResources: false,
    companyId: assessment.companyId, timezone: assessment.timezone, quoteId: assessment.quoteId,
    window: assessment.window, serviceTimezones: assessment.serviceTimezones,
    companyApproval: dimension(assessment.companyApproval),
    methodEligibility: { directAllocation: dimension(assessment.methodEligibility.directAllocation),
      bidding: dimension(assessment.methodEligibility.bidding) },
    genericCapacity: dimension(assessment.genericCapacity), quoteSuitability: dimension(assessment.quoteSuitability),
    reasons: reasons(assessment.reasons), vehicles: [], combinations: [], supplySummary: assessment.supplySummary,
  };
}

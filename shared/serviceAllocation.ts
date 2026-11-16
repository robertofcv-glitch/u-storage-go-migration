import { z } from "zod";

export const operationalFunction = z.enum(["driver", "helper"]);
export type OperationalFunction = z.infer<typeof operationalFunction>;
export const serviceRosterEntry = z.object({
  crewId: z.string().min(1), vehicleId: z.string().min(1), function: operationalFunction,
}).strict();
export type ServiceRosterEntry = z.infer<typeof serviceRosterEntry>;
export const rosterEntries = z.array(serviceRosterEntry).max(100).refine(
  rows => new Set(rows.map(r => r.crewId)).size === rows.length,
  "Cada persona debe aparecer una sola vez / Each person must appear once");
export const personnelPreferences = z.object({
  expectedCompanyId: z.string().min(1), expectedVersion: z.number().int().nonnegative(),
  capabilities: z.array(operationalFunction).max(2).refine(v => new Set(v).size === v.length),
  habitualVehicleId: z.string().min(1).nullable(),
}).strict();
export const allocationCommand = z.object({
  command: z.enum(["draft", "confirm", "request_vehicle", "validate_vehicles", "deny_vehicle"]),
  key: z.string().min(8).max(150), expectedVersion: z.number().int().nonnegative(),
  roster: rosterEntries.optional(), vehicleIds: z.array(z.string().min(1)).min(1).max(30).optional(),
  requestId: z.string().optional(), reason: z.string().trim().min(1).max(2000),
}).strict();
export const credentialCommand = z.object({
  companyId: z.string().min(1), function: operationalFunction,
  status: z.enum(["approved", "rejected", "changes_requested", "suspended"]),
  reason: z.string().trim().min(1).max(2000), evidenceReference: z.string().trim().min(1).max(2000),
  expectedVersion: z.number().int().nonnegative(), key: z.string().min(8).max(150),
}).strict();
export function rosterShapeIssues(roster: ServiceRosterEntry[], vehicles: string[], required: number) {
  const issues: string[] = [];
  if (new Set(roster.map(r => r.crewId)).size !== roster.length) issues.push("duplicate_personnel");
  if (roster.some(r => !vehicles.includes(r.vehicleId))) issues.push("personnel_vehicle_not_validated");
  if (roster.length < Math.max(1, required)) issues.push("insufficient_distinct_personnel");
  for (const id of vehicles) if (!roster.some(r => r.vehicleId === id && r.function === "driver"))
    issues.push("driver_required:" + id);
  return issues;
}
/** Only fill the same operational slots with currently eligible individuals.
 * Headcount or per-unit/function plan changes are not personnel-only swaps. */
export function sameRosterSlots(before: ServiceRosterEntry[], after: ServiceRosterEntry[]) {
  const slots = (rows: ServiceRosterEntry[]) => rows.map(r => `${r.vehicleId}:${r.function}`).sort().join("|");
  return before.length === after.length && slots(before) === slots(after);
}

import { z } from "zod";
import { PLATFORM_CAPABILITIES as C } from "./platformAdmin";

export const PREPARATION_ITEMS = {
  operations: ["equipment", "maneuvers", "operational_blockers"],
  cx: ["customer_contact", "agreed_scope", "addresses", "access_permissions", "arrival_preparation", "special_requirements"],
} as const;
export type PreparationTeam = keyof typeof PREPARATION_ITEMS;
export const preparationEvidence = z.object({
  status: z.enum(["confirmed", "not_applicable", "handed_off", "blocked"]),
  reference: z.string().trim().min(1).max(2000),
  justification: z.string().trim().max(2000).optional(),
}).strict().superRefine((v, ctx) => {
  if (v.status !== "confirmed" && !v.justification?.trim())
    ctx.addIssue({ code: "custom", message: "A justification is required" });
});
export type PreparationEvidence = z.infer<typeof preparationEvidence>;
export const serviceExecutionCommand = z.object({
  command: z.enum(["begin_preparation", "edit_operations", "edit_cx", "approve_operations", "approve_cx", "depart", "start", "perform"]),
  expectedVersion: z.number().int().nonnegative(),
  key: z.string().min(8).max(150),
  items: z.record(z.string(), preparationEvidence).optional(),
  note: z.string().trim().max(2000).optional(),
  evidenceReference: z.string().trim().min(1).max(2000).optional(),
  outstandingItems: z.array(z.string().trim().min(1).max(2000)).max(100).optional(),
  incidents: z.array(z.string().trim().min(1).max(2000)).max(100).optional(),
}).strict().superRefine((v, ctx) => {
  if (v.items && !v.command.startsWith("edit_"))
    ctx.addIssue({ code: "custom", message: "Only preparation edits accept items" });
  if ((v.outstandingItems || v.incidents) && v.command !== "perform")
    ctx.addIssue({ code: "custom", message: "Only completion accepts outstanding items and incidents" });
});
export type ServiceExecutionCommand = z.infer<typeof serviceExecutionCommand>;
export function serviceCommandPermission(command: string) {
  if (["edit_operations", "approve_operations", "begin_preparation"].includes(command)) return C.SERVICE_OPERATIONS_PREPARE;
  if (["edit_cx", "approve_cx"].includes(command)) return C.SERVICE_CX_PREPARE;
  return C.SERVICE_OPERATIONS_EXECUTE;
}

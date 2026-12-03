import { z } from "zod";
import { PLATFORM_CAPABILITIES as C } from "./platformAdmin";
import { SERVICE_WORKING_SECTIONS } from "./serviceWorkingDetails";
import { OPERATIONS_REVIEW_SECTIONS, operationsReviewInput } from "./servicePreparationWorkflow";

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
  command: z.enum(["begin_preparation", "save_details", "review_section", "complete_preparation", "review_operations", "note_operations", "return_to_cx", "complete_operations", "edit_operations", "edit_cx", "approve_operations", "approve_cx", "depart", "start", "perform"]),
  expectedVersion: z.number().int().nonnegative(),
  key: z.string().min(8).max(150),
  items: z.record(z.string(), preparationEvidence).optional(),
  note: z.string().trim().max(2000).optional(),
  evidenceReference: z.string().trim().min(1).max(2000).optional(),
  outstandingItems: z.array(z.string().trim().min(1).max(2000)).max(100).optional(),
  incidents: z.array(z.string().trim().min(1).max(2000)).max(100).optional(),
  section: z.enum(SERVICE_WORKING_SECTIONS).optional(),
  details: z.unknown().optional(),
  reviewed: z.boolean().optional(),
  operationsReview: operationsReviewInput.optional(),
  unresolvedSections: z.array(z.enum(OPERATIONS_REVIEW_SECTIONS)).min(1).max(6).optional(),
  response: z.string().trim().min(1).max(2000).optional(),
}).strict().superRefine((v, ctx) => {
  if ((v.command === "review_operations") !== !!v.operationsReview ||
      (v.command === "return_to_cx") !== !!v.unresolvedSections ||
      v.response !== undefined && v.command !== "complete_preparation")
    ctx.addIssue({ code: "custom", message: "Handoff fields do not match the command" });
  if (["return_to_cx", "note_operations"].includes(v.command) && !v.note?.trim())
    ctx.addIssue({ code: "custom", message: "A nonblank explanation or note is required" });
  if (v.items && !v.command.startsWith("edit_"))
    ctx.addIssue({ code: "custom", message: "Only preparation edits accept items" });
  if ((v.outstandingItems || v.incidents) && v.command !== "perform")
    ctx.addIssue({ code: "custom", message: "Only completion accepts outstanding items and incidents" });
  if (["save_details", "review_section"].includes(v.command) && !v.section)
    ctx.addIssue({ code: "custom", message: "Choose the preparation section" });
  if (v.command === "save_details" && v.details === undefined)
    ctx.addIssue({ code: "custom", message: "Section details are required" });
  if (v.command === "review_section" && v.reviewed === undefined)
    ctx.addIssue({ code: "custom", message: "Explicit review selection required" });
  if (v.command !== "save_details" && v.details !== undefined ||
      v.command !== "review_section" && v.reviewed !== undefined ||
      !["save_details", "review_section"].includes(v.command) && v.section !== undefined)
    ctx.addIssue({ code: "custom", message: "Preparation fields do not match the command" });
});
export type ServiceExecutionCommand = z.infer<typeof serviceExecutionCommand>;
export function serviceCommandPermission(command: string) {
  if (["review_operations", "note_operations", "return_to_cx", "complete_operations"].includes(command)) return C.SERVICE_OPERATIONS_PREPARE;
  if (["edit_operations", "approve_operations", "begin_preparation"].includes(command)) return C.SERVICE_OPERATIONS_PREPARE;
  if (["edit_cx", "approve_cx"].includes(command)) return C.SERVICE_CX_PREPARE;
  return C.SERVICE_OPERATIONS_EXECUTE;
}

/** Preparation entry and working review use existing team capabilities, never role-name exceptions. */
export function serviceCommandPermissions(command: string): string[] {
  return ["begin_preparation", "save_details", "review_section", "complete_preparation", "edit_operations", "edit_cx"].includes(command)
    ? [C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_CX_PREPARE] : [serviceCommandPermission(command)];
}

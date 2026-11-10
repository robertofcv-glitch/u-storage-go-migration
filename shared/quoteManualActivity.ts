import { z } from "zod";

export const manualActivityTypes = ["outbound_contact", "inbound_contact", "call", "unanswered_call", "external_message", "follow_up", "change_request", "service_update", "other"] as const;
export const manualActivityInput = z.object({
  type: z.enum(manualActivityTypes),
  classification: z.enum(["commercial", "customer_service"]),
  channel: z.enum(["phone", "email", "whatsapp", "other"]).optional(),
  outcome: z.enum(["contacted", "no_answer", "callback_requested", "changes_requested", "resolved", "recorded"]).optional(),
  notes: z.string().trim().min(10).max(4000),
  occurredAt: z.string().datetime({ offset: true }).refine(value => +new Date(value) <= Date.now() + 60_000, "Occurrence cannot be in the future"),
  followupAttemptId: z.string().uuid().optional(),
}).strict().superRefine((value, ctx) => {
  if (["outbound_contact", "inbound_contact", "call", "unanswered_call", "external_message", "follow_up"].includes(value.type) && (!value.channel || !value.outcome))
    ctx.addIssue({ code: "custom", message: "Contact activities require channel and outcome" });
  if (["call", "unanswered_call"].includes(value.type) && value.channel !== "phone")
    ctx.addIssue({ code: "custom", message: "Calls require the phone channel" });
  if (value.type === "unanswered_call" && value.outcome !== "no_answer")
    ctx.addIssue({ code: "custom", message: "Unanswered calls require no-answer outcome" });
});
export const manualActivityCommand = z.object({
  key: z.string().min(8).max(150),
  operation: z.enum(["record", "correct", "void"]),
  targetId: z.string().uuid().optional(),
  reason: z.string().trim().min(10).max(2000).optional(),
  activity: manualActivityInput.optional(),
  expectedCustomerId: z.string().uuid().nullable().optional(),
}).strict().superRefine((value, ctx) => {
  if (value.operation !== "void" && !value.activity) ctx.addIssue({ code: "custom", message: "Activity required" });
  if (value.operation !== "record" && (!value.targetId || !value.reason)) ctx.addIssue({ code: "custom", message: "Original entry and correction reason required" });
  if (value.operation === "record" && (value.targetId || value.reason)) ctx.addIssue({ code: "custom", message: "New records cannot correct another entry" });
  if (value.operation === "void" && value.activity) ctx.addIssue({ code: "custom", message: "Void cannot replace an activity" });
});

/** Corrections are new entries, never updates to original evidence. */
export function manualActivityStates<T extends { id: string; metadata?: any }>(rows: T[]) {
  const successors = new Map<string, T>();
  for (const row of rows) if (typeof row.metadata?.targetId === "string") successors.set(row.metadata.targetId, row);
  return rows.map(row => {
    const successor = successors.get(row.id);
    return { ...row, state: successor ? successor.metadata.operation === "void" ? "voided" : "superseded" : "active" };
  });
}

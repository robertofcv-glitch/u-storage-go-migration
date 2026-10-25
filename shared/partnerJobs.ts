import type { AppointmentDisplay } from "./quoteDateDisplay";
import { z } from "zod";

export const PARTNER_REPORT_KINDS = ["readiness", "departure", "arrival", "loading", "transport", "unloading", "completion", "incident", "correction"] as const;
export const CHECK_STATES = ["pending", "completed", "blocked", "not_applicable"] as const;
const text = z.string().trim().min(1).max(2000);
export const partnerCheckSchema = z.object({
  key: z.string().regex(/^[a-z0-9_]{1,60}$/),
  titleEs: z.string().trim().min(1).max(160),
  titleEn: z.string().trim().min(1).max(160),
  description: text,
  applicability: text,
  owner: z.literal("partner"),
  state: z.enum(["draft", "active"]),
}).strict();
const envelope = {
  key: z.string().min(8).max(120),
  expectedCompanyId: z.string().min(1),
  expectedAssignmentId: z.string().min(1),
  expectedVersion: z.string().length(64),
};
export const partnerCommandSchema = z.discriminatedUnion("command", [
  z.object({ ...envelope, command: z.literal("check"), checkKey: z.string().min(1).max(60),
    state: z.enum(CHECK_STATES), note: text, evidenceIds: z.array(z.string().uuid()).max(4).default([]) }).strict(),
  z.object({ ...envelope, command: z.literal("report"), kind: z.enum(PARTNER_REPORT_KINDS),
    occurredAt: z.string().datetime(), note: text,
    category: z.enum(["delay", "access", "damage", "safety", "resources", "other"]).optional(),
    correctsId: z.string().uuid().optional(), evidenceIds: z.array(z.string().uuid()).max(4).default([]) }).strict(),
]);
export const operationsPartnerCommandSchema = z.discriminatedUnion("command", [
  z.object({ ...envelope, command: z.literal("configure"), checks: z.array(partnerCheckSchema).max(24)
    .refine(items => new Set(items.map(i => i.key)).size === items.length, "Duplicate check keys") }).strict(),
  z.object({ ...envelope, command: z.literal("review"), reportId: z.string().uuid(),
    decision: z.enum(["acknowledged", "rejected", "resolved"]), note: text }).strict(),
]);
export type PartnerCheck = z.infer<typeof partnerCheckSchema>;
export type PartnerEvent = {
  id: string; type: "configure" | "check" | "report" | "review" | "lifecycle"; actorId: string | null;
  recordedAt: string; assignmentId: string; revision: string;
  note?: string; checks?: PartnerCheck[]; checkKey?: string; state?: typeof CHECK_STATES[number];
  kind?: typeof PARTNER_REPORT_KINDS[number]; occurredAt?: string; category?: string;
  correctsId?: string; reportId?: string; decision?: "acknowledged" | "rejected" | "resolved";
  evidenceIds?: string[]; stale?: boolean; reviewState?: string;
  source?: "partner" | "operations";
  fromStage?: string; toStage?: string;
};
export type PartnerCommandResult = PartnerEvent & { serviceVersion: string; currentRevision: string };
export type PartnerJob = {
  id: string; folio: string; assignmentId: string; companyId: string; version: string;
  stage: string | null; rawStage: string; compatibility: string; terminal: boolean;
  startsAt: string; endsAt: string; timezone: string | null;
  appointment?: AppointmentDisplay;
  route: { from: string | null; to: string | null };
  vehicles: Array<{ id: string; name: string | null }>;
  personnel: Array<{ id: string; name: string | null; role: string | null }>;
  preparation: string; nextAction: "read_only" | "review_checks" | "await_operations";
  scope?: {
    inventory: Array<{ name: string | null; quantity: number | null; notes: string | null }>;
    storage: Record<string, string | number | boolean | null>;
    access: Record<string, string | number | boolean | null>;
    ancillaries: Array<{ name: string | null; nameEs: string | null; quantity: number | null }>;
    instructions: string | null; exception: string | null;
  };
  checks?: PartnerCheck[]; events?: PartnerEvent[];
};

export const terminalPartnerJob = (stage: string) =>
  ["finished", "completed", "post_service", "service_performed", "closed", "cancelled"].includes(stage);

/** No legal checklist or direct-stage policy has been approved. */
export const PARTNER_JOB_POLICY = {
  checklist: "draft_nonblocking", stageAuthority: "report_only",
  operationsReview: "not_a_stage_command", cxClosure: "cx_only",
} as const;

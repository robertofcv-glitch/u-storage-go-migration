import { z } from "zod";

/** No historical adoption: absence means the previous preparation contract. */
export const OPERATIONS_REVIEW_SECTIONS = ["contact", "route", "inventory", "appointment", "allocation", "handoff"] as const;
export type OperationsReviewSection = typeof OPERATIONS_REVIEW_SECTIONS[number];
export const operationsReviewInput = z.object({
  section: z.enum(OPERATIONS_REVIEW_SECTIONS),
  status: z.enum(["confirmed", "unresolved"]),
  note: z.string().trim().max(2000).optional(),
  evidenceFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();
export type ReviewActor = { actorId: string; activeRole: string; at: string };
export type OperationsReview = ReviewActor & {
  status: "confirmed" | "unresolved"; note?: string; fingerprint: string;
};
export type PreparationWorkflow = {
  protocol: 2;
  cycle: number;
  submission?: ReviewActor & { fingerprint: string; response?: string; invalidatedAt?: string };
  reviews: Partial<Record<OperationsReviewSection, OperationsReview>>;
  approval?: ReviewActor & { fingerprint: string; invalidatedAt?: string };
  returned?: ReviewActor & { sections: OperationsReviewSection[]; explanation: string; resolvedAt?: string };
  history: Array<ReviewActor & { action: string; cycle: number; data: unknown }>;
};

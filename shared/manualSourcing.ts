import { sql } from "drizzle-orm";
import { pgTable, varchar, text, jsonb, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { z } from "zod";

/** Separate from accepted Mover terms. Receipts are immutable, including retries. */
export const manualSourcingCommands = pgTable("manual_sourcing_commands", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(),
  key: text("key").notNull(),
  payloadHash: text("payload_hash").notNull(),
  actorId: varchar("actor_id").notNull(),
  kind: text("kind").notNull(),
  evidence: jsonb("evidence").$type<Record<string, any>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("manual_sourcing_command_key").on(t.quoteId, t.key)]);

export const manualSourcingInput = z.object({
  key: z.string().min(8).max(160),
  expectedVersion: z.number().int().nonnegative(),
  expectedReviewVersion: z.number().int().nonnegative(),
  expectedCommercialVersion: z.number().int().nonnegative(),
  agreementId: z.string().uuid(),
  reason: z.string().trim().min(10).max(2000).optional(),
  acknowledged: z.literal(true),
}).strict();

export const manualAssignmentInput = manualSourcingInput.omit({ agreementId: true, acknowledged: true }).extend({
  reason: z.string().trim().min(10).max(2000).refine(value => /[\p{L}\p{N}]{2}/u.test(value),
    "Describe cómo se gestionará la asignación manual."),
  route: z.literal("manual"),
}).strict();

export const manualAssignmentCheckInput = manualSourcingInput.omit({
  agreementId: true, acknowledged: true, reason: true,
}).extend({
  assignmentId: z.string().min(1).max(160),
  checked: z.boolean(),
}).strict();

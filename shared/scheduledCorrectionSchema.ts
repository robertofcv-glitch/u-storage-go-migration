import { sql } from "drizzle-orm";
import { pgTable, varchar, text, timestamp, jsonb, uniqueIndex, integer } from "drizzle-orm/pg-core";

// Independent immutable evidence: deliberately no FK to the removed USG service.
export const scheduledClosureCorrections = pgTable("scheduled_closure_corrections", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(),
  serviceId: varchar("service_id").notNull(),
  serviceNumber: text("service_number").notNull(),
  actorId: varchar("actor_id").notNull(),
  reason: text("reason").notNull(),
  requestDigest: text("request_digest").notNull(),
  transactionId: text("transaction_id").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("scheduled_correction_service").on(t.serviceId)]);
export const scheduledCorrectionInstallation = pgTable("scheduled_correction_installation", {
  id: integer("id").primaryKey(),
  sourceHash: text("source_hash").notNull(),
  guardHash: text("guard_hash").notNull(),
});

import { pgTable, text, timestamp, jsonb, uniqueIndex } from "drizzle-orm/pg-core";

// Soft references deliberately survive deletion of the target or its operator.
// Store operational IDs/counts only, never account credentials or row backups.
export const adminDeletionOperations = pgTable("admin_deletion_operations", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  targetId: text("target_id").notNull(),
  actorId: text("actor_id").notNull(),
  state: text("state").notNull(),
  reason: text("reason").notNull(),
  details: jsonb("details").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, table => [uniqueIndex("admin_deletion_target").on(table.kind, table.targetId)]);

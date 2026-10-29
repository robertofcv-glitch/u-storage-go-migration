import { sql } from "drizzle-orm";
import { pgTable, varchar, text, integer, timestamp, uniqueIndex, index } from "drizzle-orm/pg-core";

// Soft references retain audit evidence and do not introduce a second company identity.
export const moverLifecycleEvents = pgTable("mover_lifecycle_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  moverProfileId: varchar("mover_profile_id").notNull(),
  version: integer("version").notNull(),
  fromState: text("from_state").notNull(),
  toState: text("to_state").notNull(),
  legacyFromStatus: text("legacy_from_status"),
  action: text("action").notNull(),
  actorId: varchar("actor_id").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("mover_lifecycle_version").on(t.moverProfileId, t.version)]);

export const moverDocumentWaiverEvents = pgTable("mover_document_waiver_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  moverProfileId: varchar("mover_profile_id").notNull(),
  documentTypeId: varchar("document_type_id").notNull(),
  version: integer("version").notNull(),
  action: text("action").notNull(),
  actorId: varchar("actor_id").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("mover_document_waiver_version").on(t.moverProfileId, t.documentTypeId, t.version),
  index("mover_document_waiver_company").on(t.moverProfileId),
]);

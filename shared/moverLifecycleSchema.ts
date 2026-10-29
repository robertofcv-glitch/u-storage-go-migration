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

export const moverDocumentPolicies = pgTable("mover_document_policies", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  documentTypeId: varchar("document_type_id").notNull(),
  version: integer("version").notNull(),
  waivability: text("waivability").notNull(),
  actorId: varchar("actor_id").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("mover_document_policy_version").on(t.documentTypeId, t.version)]);

export const moverDocumentWaiverEvents = pgTable("mover_document_waiver_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  moverProfileId: varchar("mover_profile_id").notNull(),
  documentTypeId: varchar("document_type_id").notNull(),
  version: integer("version").notNull(),
  action: text("action").notNull(),
  actorId: varchar("actor_id").notNull(),
  reason: text("reason").notNull(),
  scope: text("scope").notNull().default("company"),
  targetId: varchar("target_id").notNull().default("company"),
  policyVersion: integer("policy_version"),
  requirementFingerprint: text("requirement_fingerprint"),
  effectiveAt: timestamp("effective_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("mover_document_waiver_version").on(t.moverProfileId, t.documentTypeId, t.scope, t.targetId, t.version),
  index("mover_document_waiver_company").on(t.moverProfileId),
]);

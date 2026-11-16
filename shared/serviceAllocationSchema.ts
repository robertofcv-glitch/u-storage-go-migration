import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, jsonb, timestamp, text, uniqueIndex } from "drizzle-orm/pg-core";
import type { ServiceRosterEntry } from "./serviceAllocation";

// Sidecars intentionally do not change legacy personnel SELECT projections.
// Existing identities and assignment links remain the resource authority.
export const personnelOperationalProfiles = pgTable("personnel_operational_profiles", {
  crewId: varchar("crew_id").primaryKey(),
  companyId: varchar("company_id").notNull(),
  capabilities: jsonb("capabilities").$type<string[]>().notNull().default([]),
  habitualVehicleId: varchar("habitual_vehicle_id"),
  version: integer("version").notNull().default(0),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
export const personnelCredentialDecisions = pgTable("personnel_credential_decisions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  crewId: varchar("crew_id").notNull(), companyId: varchar("company_id").notNull(),
  function: text("function").notNull(), status: text("status").notNull(),
  reason: text("reason").notNull(), evidenceReference: text("evidence_reference").notNull(),
  evidence: jsonb("evidence").notNull(), reviewerId: varchar("reviewer_id").notNull(),
  version: integer("version").notNull(), createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [uniqueIndex("personnel_credential_revision").on(t.crewId, t.version)]);
export const serviceAllocations = pgTable("service_allocations", {
  assignmentId: varchar("assignment_id").primaryKey(), companyId: varchar("company_id").notNull(),
  version: integer("version").notNull().default(0),
  draft: jsonb("draft").$type<ServiceRosterEntry[]>().notNull().default([]),
  confirmed: jsonb("confirmed").$type<ServiceRosterEntry[]>().notNull().default([]),
  vehicleValidation: jsonb("vehicle_validation").$type<any>(),
  confirmedAt: timestamp("confirmed_at"), confirmedBy: varchar("confirmed_by"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
export const serviceVehicleRequests = pgTable("service_vehicle_requests", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  assignmentId: varchar("assignment_id").notNull(), companyId: varchar("company_id").notNull(),
  vehicleIds: jsonb("vehicle_ids").$type<string[]>().notNull(),
  status: text("status").notNull().default("pending"), reason: text("reason").notNull(),
  actorId: varchar("actor_id").notNull(), createdAt: timestamp("created_at").notNull().defaultNow(),
});
export const serviceAllocationReceipts = pgTable("service_allocation_receipts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  scope: varchar("scope").notNull(), key: varchar("key").notNull(), fingerprint: text("fingerprint").notNull(),
  result: jsonb("result").notNull(), createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [uniqueIndex("service_allocation_receipt_key").on(t.scope, t.key)]);
export const quoteVehicleSelections = pgTable("quote_vehicle_selections", {
  quoteId: varchar("quote_id").primaryKey(),
  version: integer("version").notNull().default(0),
  selection: jsonb("selection").$type<any>().notNull(),
});

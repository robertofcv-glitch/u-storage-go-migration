import { pgTable, varchar, integer, text, timestamp, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** Immutable command evidence; SQL migration installs the cross-table guards. */
export const quoteServiceCompletions = pgTable("quote_service_completions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull().unique(),
  serviceId: varchar("service_id").notNull().unique(),
  actorId: varchar("actor_id").notNull(),
  completedAt: timestamp("completed_at").defaultNow().notNull(),
  evidenceReference: text("evidence_reference").notNull(),
});

// Soft references intentionally survive deletion of customers and operational data.
export const quoteAuditEvents = pgTable("quote_audit_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(),
  eventType: text("event_type").notNull(),
  actorId: varchar("actor_id"),
  actorType: text("actor_type").notNull(),
  ownerId: varchar("owner_id"),
  entityId: varchar("entity_id"),
  revision: integer("revision"),
  reasonCode: text("reason_code"),
  changes: jsonb("changes").notNull().default({}),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [index("quote_audit_quote_time").on(t.quoteId, t.createdAt)]);

export const quoteBusinessActions = pgTable("quote_business_actions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(),
  key: text("key").notNull(),
  fingerprint: text("fingerprint").notNull(),
  result: jsonb("result").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [uniqueIndex("quote_action_idempotency").on(t.quoteId, t.key)]);

/** Written by the policy/refund approval workflow, not by generic quote edits.
 * Financial calculations/approval UI belong to the payment/closure workstream. */
export const quoteCancellationAuthorizations = pgTable("quote_cancellation_authorizations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(),
  expectedVersion: integer("expected_version").notNull(),
  policyVersion: text("policy_version").notNull(),
  approvedBy: varchar("approved_by").notNull(),
  approvedAt: timestamp("approved_at").notNull(),
  refundObligation: jsonb("refund_obligation").notNull(),
  reasonCode: text("reason_code").notNull(),
}, t => [index("quote_cancellation_authorizations_quote").on(t.quoteId)]);

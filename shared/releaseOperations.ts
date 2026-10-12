import { pgTable, text, timestamp, integer, boolean, jsonb } from "drizzle-orm/pg-core";

// No startup DDL. These additions require a reviewed schema diff before activation.
export const deliveryOperations = pgTable("delivery_operations", {
  key: text("key").primaryKey(),
  provider: text("provider").notNull(),
  payloadHash: text("payload_hash").notNull(),
  state: text("state").notNull().default("pending"),
  claimToken: text("claim_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  providerId: text("provider_id"),
  attempts: integer("attempts").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Default-deny: attaching credentials never grants delivery eligibility.
export const crmReleaseApprovals = pgTable("crm_release_approvals", {
  outboxId: text("outbox_id").primaryKey(),
  approvedBy: text("approved_by").notNull(),
  evidenceReference: text("evidence_reference").notNull(),
  approvedPayload: jsonb("approved_payload").notNull(),
  approvedAt: timestamp("approved_at", { withTimezone: true }).notNull().defaultNow(),
  revoked: boolean("revoked").notNull().default(false),
});

export const whatsappStatusReceipts = pgTable("whatsapp_status_receipts", {
  sid: text("sid").primaryKey(),
  status: text("status").notNull(),
  errorCode: text("error_code"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const workerRuns = pgTable("worker_runs", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  state: text("state").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

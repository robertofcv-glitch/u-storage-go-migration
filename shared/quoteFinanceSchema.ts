import { pgTable, varchar, text, timestamp, jsonb, decimal, uniqueIndex, index, integer } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// Quote-scoped ledger deliberately does not depend on an operational service.
export const quotePaymentReceipts = pgTable("quote_payment_receipts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(), offerRevisionId: varchar("offer_revision_id").notNull(),
  key: text("key").notNull(), fingerprint: text("fingerprint").notNull(),
  amount: decimal("amount", { precision: 12, scale: 2 }).notNull(), currency: text("currency").notNull(),
  reference: text("reference").notNull(), evidenceReference: text("evidence_reference").notNull(),
  source: text("source").notNull().default("bank_transfer"),
  effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
  transactionFee: decimal("transaction_fee", { precision: 12, scale: 2 }).notNull(), feeEvidence: text("fee_evidence").notNull(),
  status: text("status").notNull().default("awaiting_validation"), exception: text("exception"),
  actorId: varchar("actor_id").notNull(), verifiedBy: varchar("verified_by"),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [uniqueIndex("quote_receipt_key").on(t.quoteId, t.key), index("quote_receipt_quote").on(t.quoteId)]);
export const quoteFinanceEvents = pgTable("quote_finance_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`), quoteId: varchar("quote_id").notNull(),
  entityId: varchar("entity_id"), type: text("type").notNull(), actorId: varchar("actor_id"),
  reason: text("reason").notNull(), evidenceReference: text("evidence_reference"),
  data: jsonb("data").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [index("quote_finance_event_quote").on(t.quoteId)]);
export const quoteOfferPaymentWindows = pgTable("quote_offer_payment_windows", {
  offerRevisionId: varchar("offer_revision_id").primaryKey(), quoteId: varchar("quote_id").notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  timezone: text("timezone").notNull(), serviceStart: timestamp("service_start", { withTimezone: true }).notNull(),
  policy: jsonb("policy").notNull(),
  expiredAt: timestamp("expired_at", { withTimezone: true }),
  deactivationStatus: text("deactivation_status").notNull().default("application_only"),
}, t => [index("quote_payment_window_expiry").on(t.expiresAt)]);
export const quoteFollowupAttempts = pgTable("quote_followup_attempts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`), quoteId: varchar("quote_id").notNull(),
  offerRevisionId: varchar("offer_revision_id").notNull(), key: text("key").notNull(),
  channel: text("channel").notNull(), outcome: text("outcome").notNull(), evidenceReference: text("evidence_reference").notNull(),
  actorId: varchar("actor_id").notNull(), createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [uniqueIndex("quote_followup_key").on(t.quoteId, t.key)]);
// Provider intent history is distinct from evidenced customer contact.
export const quoteReminderIntents = pgTable("quote_reminder_intents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(), offerRevisionId: varchar("offer_revision_id").notNull(),
  key: text("key").notNull(), fingerprint: text("fingerprint").notNull(),
  actorId: varchar("actor_id").notNull(), channel: text("channel").notNull(),
  status: text("status").notNull().default("queued"), providerId: text("provider_id"),
  safeError: text("safe_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("quote_reminder_key").on(t.quoteId, t.key), index("quote_reminder_quote").on(t.quoteId)]);
export const quoteCancellations = pgTable("quote_cancellations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`), quoteId: varchar("quote_id").notNull().unique(),
  status: text("status").notNull(), reasonCode: text("reason_code").notNull(), reason: text("reason").notNull(),
  initiator: text("initiator").notNull(), requestedBy: varchar("requested_by").notNull(),
  evidenceReference: text("evidence_reference").notNull(),
  requestedAt: timestamp("requested_at", { withTimezone: true }).defaultNow().notNull(),
  policy: jsonb("policy").notNull(), calculation: jsonb("calculation").notNull(),
  approvedBy: varchar("approved_by"), approvedAt: timestamp("approved_at", { withTimezone: true }),
  refundStatus: text("refund_status").notNull(), refundAmount: decimal("refund_amount", { precision: 12, scale: 2 }).notNull(),
}, t => [index("quote_cancellation_status").on(t.status)]);
export const quoteRefunds = pgTable("quote_refunds", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`), quoteId: varchar("quote_id").notNull(),
  cancellationId: varchar("cancellation_id").notNull(), key: text("key").notNull(),
  amount: decimal("amount", { precision: 12, scale: 2 }).notNull(), status: text("status").notNull(),
  reference: text("reference"), evidenceReference: text("evidence_reference"), actorId: varchar("actor_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [uniqueIndex("quote_refund_key").on(t.quoteId, t.key)]);

// Independent obligations: never allocated to original-offer receipts/confirmation.
export const quoteAdditionalCharges = pgTable("quote_additional_charges", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(), customerId: varchar("customer_id"),
  offerRevisionId: varchar("offer_revision_id").notNull(),
  amount: decimal("amount", { precision: 12, scale: 2 }).notNull(), currency: text("currency").notNull(),
  concept: text("concept").notNull(), paymentInstructions: text("payment_instructions").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  token: text("token").notNull().unique(), hostedUrl: text("hosted_url"),
  linkCreatedAt: timestamp("link_created_at", { withTimezone: true }),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  actorId: varchar("actor_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [index("quote_additional_charge_quote").on(t.quoteId)]);

export const quoteAdditionalChargeReceipts = pgTable("quote_additional_charge_receipts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(), chargeId: varchar("charge_id").notNull(),
  amount: decimal("amount", { precision: 12, scale: 2 }).notNull(), currency: text("currency").notNull(),
  reference: text("reference").notNull(), evidenceReference: text("evidence_reference").notNull(),
  effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
  status: text("status").notNull().default("awaiting_validation"),
  actorId: varchar("actor_id").notNull(), verifiedBy: varchar("verified_by"),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [uniqueIndex("quote_additional_receipt_reference").on(t.reference),
  index("quote_additional_receipt_quote").on(t.quoteId)]);

// Paid-agreement price adjustments. The original offer, receipts and booking stay
// immutable; an adjustment only records a proposed revised total and its settlement.
export const quotePriceAdjustments = pgTable("quote_price_adjustments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(), baseOfferRevisionId: varchar("base_offer_revision_id").notNull(),
  key: text("key").notNull(), fingerprint: text("fingerprint").notNull(),
  status: text("status").notNull().default("draft"),
  reviewVersion: integer("review_version").notNull().default(0),
  version: integer("version").notNull().default(1),
  terms: jsonb("terms").notNull().default({}),
  preparedDocument: jsonb("prepared_document"),
  deliveryState: text("delivery_state").notNull().default("not_sent"),
  providerId: text("provider_id"),
  reason: text("reason").notNull(), changes: text("changes").notNull(),
  currency: text("currency").notNull(),
  originalTotal: decimal("original_total", { precision: 12, scale: 2 }).notNull(),
  agreedTotal: decimal("agreed_total", { precision: 12, scale: 2 }).notNull(),
  revisedTotal: decimal("revised_total", { precision: 12, scale: 2 }).notNull(),
  difference: decimal("difference", { precision: 12, scale: 2 }).notNull(),
  kind: text("kind").notNull(),
  amountDue: decimal("amount_due", { precision: 12, scale: 2 }).notNull().default("0.00"),
  preview: jsonb("preview").notNull().default({}),
  chargeId: varchar("charge_id"),
  sentChannel: text("sent_channel"), sentEvidence: text("sent_evidence"),
  sentAt: timestamp("sent_at", { withTimezone: true }), sentBy: varchar("sent_by"),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }), resolvedBy: varchar("resolved_by"), resolution: text("resolution"),
  actorId: varchar("actor_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [uniqueIndex("quote_adjustment_key").on(t.quoteId, t.key), index("quote_adjustment_quote").on(t.quoteId),
  uniqueIndex("quote_adjustment_one_open").on(t.quoteId).where(sql`${t.status} in ('draft','proposed','awaiting_settlement')`)]);
export const quoteAdjustmentRefunds = pgTable("quote_adjustment_refunds", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(), adjustmentId: varchar("adjustment_id").notNull(),
  key: text("key").notNull(), amount: decimal("amount", { precision: 12, scale: 2 }).notNull(), currency: text("currency").notNull(),
  status: text("status").notNull().default("pending_approval"),
  reference: text("reference"), evidenceReference: text("evidence_reference"), reason: text("reason"),
  actorId: varchar("actor_id").notNull(), decidedBy: varchar("decided_by"), decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [uniqueIndex("quote_adjustment_refund_key").on(t.quoteId, t.key), index("quote_adjustment_refund_adj").on(t.adjustmentId)]);

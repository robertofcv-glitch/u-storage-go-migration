import { sql } from "drizzle-orm";
import { pgTable, text, integer, boolean, jsonb, timestamp, decimal, index, uniqueIndex } from "drizzle-orm/pg-core";

const id = () => text("id").primaryKey().default(sql`gen_random_uuid()`);
const at = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => decimal(name, { precision: 12, scale: 2 });

export const tokuLinks = pgTable("toku_links", {
  id: id(), key: text("key").notNull().unique(), payloadHash: text("payload_hash").notNull(),
  tokenHash: text("token_hash").notNull().unique(), token: text("token").notNull(),
  customerName: text("customer_name").notNull(), customerEmail: text("customer_email").notNull(),
  customerPhone: text("customer_phone").notNull(), concept: text("concept").notNull(),
  amount: money("amount").notNull(), currency: text("currency").notNull().default("MXN"),
  quoteId: text("quote_id"), offerRevisionId: text("offer_revision_id"),
  creatorId: text("creator_id").notNull(), accountId: text("account_id"),
  status: text("status").notNull().default("simulation_pending"), dryRun: boolean("dry_run").notNull(),
  methods: jsonb("methods").$type<string[]>().notNull(), delivery: text("delivery").notNull(),
  deliveryStatus: text("delivery_status").notNull().default("suppressed"),
  wantsFactura: boolean("wants_factura").notNull(), publicoGeneral: boolean("publico_general").notNull(),
  fiscal: jsonb("fiscal").notNull(), providerSessionId: text("provider_session_id").unique(),
  providerUrl: text("provider_url"), providerInvoiceId: text("provider_invoice_id").unique(),
  providerCustomerId: text("provider_customer_id"), providerState: text("provider_state"),
  expiresAt: at("expires_at").notNull(), createdAt: at("created_at").notNull().defaultNow(),
}, t => [index("toku_link_dates").on(t.createdAt), index("toku_link_quote").on(t.quoteId, t.offerRevisionId)]);

export const tokuOperations = pgTable("toku_operations", {
  id: id(), key: text("key").notNull().unique(), linkId: text("link_id"), refundId: text("refund_id"),
  kind: text("kind").notNull(), payload: jsonb("payload").notNull(), payloadHash: text("payload_hash").notNull(),
  state: text("state").notNull(), dryRun: boolean("dry_run").notNull(),
  actorId: text("actor_id").notNull(), approvedBy: text("approved_by"), approvalEvidence: text("approval_evidence"),
  approvedHash: text("approved_hash"), approvedAt: at("approved_at"),
  attempts: integer("attempts").notNull().default(0), nextAttemptAt: at("next_attempt_at"),
  leaseUntil: at("lease_until"), providerId: text("provider_id"), safeError: text("safe_error"),
  createdAt: at("created_at").notNull().defaultNow(), updatedAt: at("updated_at").notNull().defaultNow(),
}, t => [index("toku_operation_worker").on(t.state, t.nextAttemptAt)]);

export const tokuEvents = pgTable("toku_events", {
  id: id(), eventId: text("event_id").notNull().unique(), eventType: text("event_type").notNull(),
  eventTime: at("event_time"), receivedAt: at("received_at").notNull().defaultNow(),
  signatureTime: at("signature_time").notNull(), payloadHash: text("payload_hash").notNull(),
  // Private evidence only: never returned by admin/public APIs or written to logs.
  rawBody: text("raw_body").notNull(), state: text("state").notNull(),
  attempts: integer("attempts").notNull().default(0), nextAttemptAt: at("next_attempt_at"),
  safeError: text("safe_error"), processedAt: at("processed_at"),
}, t => [index("toku_event_worker").on(t.state, t.nextAttemptAt)]);

export const tokuTransactions = pgTable("toku_transactions", {
  id: id(), providerId: text("provider_id").notNull().unique(), originalProviderId: text("original_provider_id"), linkId: text("link_id").notNull(),
  eventId: text("event_id").notNull(), invoiceId: text("invoice_id"), customerId: text("customer_id").notNull(),
  accountId: text("account_id").notNull(), amount: money("amount").notNull(), currency: text("currency").notNull(),
  method: text("method").notNull(), status: text("status").notNull(), failureReason: text("failure_reason"),
  dryRun: boolean("dry_run").notNull().default(false), effectiveAt: at("effective_at").notNull(),
  reconciliation: text("reconciliation"), createdAt: at("created_at").notNull().defaultNow(),
}, t => [index("toku_transaction_analytics").on(t.dryRun, t.effectiveAt, t.status), index("toku_transaction_link").on(t.linkId)]);

export const tokuRefunds = pgTable("toku_refunds", {
  id: id(), key: text("key").notNull().unique(), transactionId: text("transaction_id").notNull(),
  linkId: text("link_id").notNull(), amount: money("amount").notNull(), currency: text("currency").notNull(),
  reason: text("reason").notNull(), actorId: text("actor_id").notNull(), policyApprovalId: text("policy_approval_id"),
  status: text("status").notNull(), dryRun: boolean("dry_run").notNull(), providerId: text("provider_id").unique(),
  completedAt: at("completed_at"), createdAt: at("created_at").notNull().defaultNow(),
}, t => [index("toku_refund_transaction").on(t.transactionId), index("toku_refund_dates").on(t.completedAt)]);

export const tokuBillingDocuments = pgTable("toku_billing_documents", {
  id: id(), providerId: text("provider_id").notNull().unique(), linkId: text("link_id").notNull(),
  transactionId: text("transaction_id"), invoiceId: text("invoice_id"), customerId: text("customer_id"),
  type: text("type").notNull(), status: text("status").notNull(), folio: text("folio"), satUuid: text("sat_uuid"),
  pdfUrl: text("pdf_url"), xmlUrl: text("xml_url"), providerExternalId: text("provider_external_id"),
  fiscalSnapshot: jsonb("fiscal_snapshot").notNull(), eventId: text("event_id").notNull(),
  createdAt: at("created_at").notNull().defaultNow(),
}, t => [index("toku_document_link").on(t.linkId)]);

export const tokuReconciliation = pgTable("toku_reconciliation", {
  id: id(), key: text("key").notNull().unique(), resource: text("resource").notNull(),
  providerId: text("provider_id"), state: text("state").notNull(), detail: text("detail").notNull(),
  checkpoint: jsonb("checkpoint"), createdAt: at("created_at").notNull().defaultNow(),
}, t => [index("toku_reconciliation_state").on(t.state)]);

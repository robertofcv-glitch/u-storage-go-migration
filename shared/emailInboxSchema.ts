import { sql } from "drizzle-orm";
import { pgTable, text, integer, timestamp, boolean, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";

// Never created at server startup. Review through development schema / Publish.
export const supportMailboxes = pgTable("support_mailboxes", {
  id: text("id").primaryKey(),
  address: text("address").notNull(),
  senderName: text("sender_name").notNull(),
  connectionId: text("connection_id").notNull(),
  environment: text("environment").notNull(),
  generation: integer("generation").notNull().default(1),
  readEnabled: boolean("read_enabled").notNull().default(false),
  sendEnabled: boolean("send_enabled").notNull().default(false),
  cutoff: timestamp("cutoff", { withTimezone: true }).notNull(),
  labelId: text("label_id"),
  historyId: text("history_id"),
  pageToken: text("page_token"),
  bootstrapHistoryId: text("bootstrap_history_id"),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  syncError: text("sync_error"),
  retryAt: timestamp("retry_at", { withTimezone: true }),
  transactionalPolicy: text("transactional_policy").notNull().default("pause"),
  activationRecipient: text("activation_recipient"),
  activatedBy: text("activated_by"),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  roundTripEvidence: text("round_trip_evidence"),
  approvedBy: text("approved_by").notNull(),
  approvalDigest: text("approval_digest").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const supportSwitchPreviews = pgTable("support_switch_previews", {
  id: text("id").primaryKey(),
  digest: text("digest").notNull(),
  payload: jsonb("payload").notNull(),
  actorId: text("actor_id").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
});
export const supportTickets = pgTable("support_tickets", {
  id: text("id").primaryKey().default(sql`gen_random_uuid()`),
  channel: text("channel").notNull().default("email"),
  mailboxId: text("mailbox_id").notNull().references(() => supportMailboxes.id),
  providerThreadId: text("provider_thread_id"),
  subject: text("subject").notNull(),
  participants: jsonb("participants").$type<string[]>().notNull().default([]),
  status: text("status").notNull().default("open"),
  assignedTo: text("assigned_to"),
  humanTakeover: boolean("human_takeover").notNull().default(false),
  quoteId: text("quote_id"),
  contactId: text("contact_id"),
  linkEnvironment: text("link_environment"),
  classifiedEnvironment: text("classified_environment"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("support_ticket_mailbox_thread").on(t.mailboxId, t.providerThreadId),
  index("support_ticket_status_updated").on(t.mailboxId, t.status, t.updatedAt),
]);
export const supportEmailMessages = pgTable("support_email_messages", {
  id: text("id").primaryKey().default(sql`gen_random_uuid()`),
  mailboxId: text("mailbox_id").notNull().references(() => supportMailboxes.id),
  sourceEnvironment: text("source_environment").notNull().default("unclassified"),
  dispatchEnvironment: text("dispatch_environment"),
  environmentInherited: boolean("environment_inherited").notNull().default(false),
  generation: integer("generation").notNull(),
  ticketId: text("ticket_id").notNull().references(() => supportTickets.id),
  providerId: text("provider_id"),
  rfcMessageId: text("rfc_message_id").notNull(),
  parentRfcId: text("parent_rfc_id"),
  references: jsonb("references").$type<string[]>().notNull().default([]),
  intentKey: text("intent_key"),
  payloadHash: text("payload_hash"),
  origin: text("origin").notNull(),
  direction: text("direction").notNull(),
  from: text("from_address").notNull(),
  senderName: text("sender_name"),
  to: jsonb("to_addresses").$type<string[]>().notNull(),
  cc: jsonb("cc_addresses").$type<string[]>().notNull().default([]),
  replyTo: jsonb("reply_to_addresses").$type<string[]>().notNull().default([]),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  attachments: jsonb("attachments").notNull().default([]),
  state: text("state").notNull().default("pending"),
  actorId: text("actor_id"),
  templateKey: text("template_key"),
  automationPolicy: text("automation_policy"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("support_message_provider").on(t.mailboxId, t.providerId),
  uniqueIndex("support_message_intent").on(t.mailboxId, t.intentKey),
  index("support_message_rfc").on(t.mailboxId, t.rfcMessageId),
  index("support_message_timeline").on(t.ticketId, t.createdAt),
]);
export const supportPrivateNotes = pgTable("support_private_notes", {
  id: text("id").primaryKey().default(sql`gen_random_uuid()`),
  ticketId: text("ticket_id").notNull().references(() => supportTickets.id),
  actorId: text("actor_id").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const supportStoreIdentity = pgTable("support_store_identity", {
  id: text("id").primaryKey(),
});
export const supportStaff = pgTable("support_staff", {
  id: text("id").primaryKey(), name: text("name").notNull(),
  environment: text("environment").notNull(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull().defaultNow(),
  active: boolean("active").notNull().default(true),
});
export const supportInboxAudit = pgTable("support_inbox_audit", {
  id: text("id").primaryKey().default(sql`gen_random_uuid()`),
  actorId: text("actor_id").notNull(),
  action: text("action").notNull(),
  entityId: text("entity_id"),
  // Only authored metadata (no subjects, recipients, message bodies or tokens).
  metadata: jsonb("metadata").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
// Opaque metadata-only exclusions let bounded history pages make progress
// without importing bodies/headers of messages outside approved intake.
export const supportSyncExclusions = pgTable("support_sync_exclusions", {
  mailboxId: text("mailbox_id").notNull(),
  generation: integer("generation").notNull(),
  providerId: text("provider_id").notNull(),
}, t => [uniqueIndex("support_sync_exclusion_identity").on(t.mailboxId, t.generation, t.providerId)]);

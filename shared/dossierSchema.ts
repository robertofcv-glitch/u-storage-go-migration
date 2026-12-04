import { sql } from "drizzle-orm";
import { pgTable, varchar, text, timestamp, jsonb, integer, uniqueIndex, index, primaryKey, check, foreignKey } from "drizzle-orm/pg-core";
import type { DossierProvenance } from "./dossier";
import { quotes } from "./schema";

// Soft source references preserve audit evidence when existing authorized
// cleanup removes a source; no identity FK or speculative historical backfill.
export const dossierEntries = pgTable("dossier_entries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(),
  source: text("source").notNull(),
  sourceId: varchar("source_id").notNull(),
  requestKey: text("request_key"),
  fingerprint: text("fingerprint"),
  provenance: jsonb("provenance").$type<DossierProvenance>().notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [
  uniqueIndex("dossier_source_unique").on(t.source, t.sourceId),
  uniqueIndex("dossier_request_unique").on(t.quoteId, t.requestKey),
  index("dossier_quote_created").on(t.quoteId, t.createdAt),
]);
export const serviceEvidenceFiles = pgTable("service_evidence_files", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSize: integer("file_size").notNull(),
  fileData: text("file_data").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [
  index("service_evidence_quote").on(t.quoteId),
  // Keep the existing deployed name and policy; avoid a drop/recreate on Publish.
  foreignKey({ name: "service_evidence_files_quote_id_fkey", columns: [t.quoteId],
    foreignColumns: [quotes.id] }).onDelete("cascade"),
]);

export const dossierBinaryObjects = pgTable("dossier_binary_objects", {
  quoteId: varchar("quote_id").notNull(),
  source: text("source").notNull(),
  sourceId: varchar("source_id").notNull(),
  target: text("target").notNull(),
  objectKey: text("object_key").notNull(),
  byteSize: integer("byte_size").notNull(),
  sha256: text("sha256").notNull(),
  fingerprint: text("fingerprint").notNull(),
  state: text("state").notNull().default("pending"),
  uploadLeaseUntil: timestamp("upload_lease_until", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  primaryKey({ name: "dossier_binary_objects_pkey", columns: [t.source, t.sourceId] }),
  uniqueIndex("dossier_binary_target_key").on(t.target, t.objectKey),
  check("dossier_binary_size", sql`${t.byteSize} > 0 AND ${t.byteSize} <= 52428800`),
  check("dossier_binary_state", sql`${t.state} IN ('pending','committed')`),
]);

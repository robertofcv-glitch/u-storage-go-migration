import { sql } from "drizzle-orm";
import { pgTable, varchar, text, timestamp, jsonb, integer, uniqueIndex, index } from "drizzle-orm/pg-core";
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
  quoteId: varchar("quote_id").notNull().references(() => quotes.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSize: integer("file_size").notNull(),
  fileData: text("file_data").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, t => [index("service_evidence_quote").on(t.quoteId)]);

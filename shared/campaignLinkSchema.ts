import { sql } from "drizzle-orm";
import { index, pgTable, timestamp, uuid, varchar, text, uniqueIndex, jsonb } from "drizzle-orm/pg-core";

export const marketingCampaignLinks = pgTable("marketing_campaign_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  origin: varchar("origin", { length: 20 }).notNull().default("generated"),
  name: varchar("name", { length: 120 }).notNull().default(""),
  partner: varchar("partner", { length: 120 }).notNull().default(""),
  placement: varchar("placement", { length: 120 }).notNull().default(""),
  signature: text("signature"),
  landingPath: varchar("landing_path", { length: 100 }).notNull(),
  utmSource: varchar("utm_source", { length: 120 }).notNull(),
  utmMedium: varchar("utm_medium", { length: 120 }).notNull(),
  utmCampaign: varchar("utm_campaign", { length: 120 }).notNull(),
  utmContent: varchar("utm_content", { length: 120 }),
  utmTerm: varchar("utm_term", { length: 120 }),
  url: varchar("url", { length: 8192 }).notNull(),
  note: varchar("note", { length: 500 }).notNull().default(""),
  createdBy: varchar("created_by").notNull(),
  updatedBy: varchar("updated_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
}, table => [index("idx_marketing_campaign_links_created").on(table.createdAt, table.id),
  uniqueIndex("idx_campaign_link_signature").on(table.signature)]);

export const campaignContactEvents = pgTable("campaign_contact_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  environment: varchar("environment", { length: 20 }).notNull(),
  event: varchar("event", { length: 20 }).notNull(),
  evidence: jsonb("evidence").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [index("idx_campaign_contact_created").on(table.createdAt)]);

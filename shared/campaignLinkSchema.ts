import { sql } from "drizzle-orm";
import { index, pgTable, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

export const marketingCampaignLinks = pgTable("marketing_campaign_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  landingPath: varchar("landing_path", { length: 100 }).notNull(),
  utmSource: varchar("utm_source", { length: 120 }).notNull(),
  utmMedium: varchar("utm_medium", { length: 120 }).notNull(),
  utmCampaign: varchar("utm_campaign", { length: 120 }).notNull(),
  utmContent: varchar("utm_content", { length: 120 }),
  url: varchar("url", { length: 8192 }).notNull(),
  note: varchar("note", { length: 500 }).notNull().default(""),
  createdBy: varchar("created_by").notNull(),
  updatedBy: varchar("updated_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
}, table => [index("idx_marketing_campaign_links_created").on(table.createdAt, table.id)]);

import { pgTable, text, timestamp, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users, quotes } from "./schema";

/** Records creation after this feature, even before a draft has contact data.
 * An edit to an older quote must never manufacture new-intake provenance. */
export const quoteClientIntakes = pgTable("quote_client_intakes", {
  quoteId: text("quote_id").primaryKey().references(() => quotes.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Explicit new-intake provenance. Absence never implies a claimable account. */
export const clientProspects = pgTable("client_prospects", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  state: text("state").notNull(), // unclaimed | claimed | review
  source: text("source").notNull(), // quote_intake_v1 only
  email: text("email"),
  phone: text("phone"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  claimedAt: timestamp("claimed_at"),
}, table => [index("client_prospects_email").on(table.email), index("client_prospects_phone").on(table.phone),
   uniqueIndex("client_prospects_claimable_email").on(table.email).where(sql`${table.state} = 'unclaimed' AND ${table.email} IS NOT NULL`),
   check("client_prospects_lifecycle", sql`${table.source} = 'quote_intake_v1'
     AND ${table.state} IN ('unclaimed', 'claimed', 'review')
     AND (${table.email} IS NOT NULL OR ${table.phone} IS NOT NULL)
     AND (${table.email} IS NULL OR ${table.email} = lower(trim(${table.email})))
     AND ((${table.state} = 'claimed') = (${table.claimedAt} IS NOT NULL))`)]);

/** A prospect link is NOT quote ownership and never belongs in an access predicate. */
export const quoteProspects = pgTable("quote_prospects", {
  quoteId: text("quote_id").primaryKey().references(() => quotes.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id),
  state: text("state").notNull(), // associated | review
  email: text("email"),
  phone: text("phone"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, table => [check("quote_prospects_state", sql`${table.state} IN ('associated', 'review')`)]);

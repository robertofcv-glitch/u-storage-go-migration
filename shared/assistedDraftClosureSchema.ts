import { pgTable, varchar, timestamp } from "drizzle-orm/pg-core";

// Deliberately independent of quotes' selected column set: older schemas must
// continue to render basic quotes before this feature's additive rollout.
export const assistedDraftClosures = pgTable("assisted_draft_closures", {
  quoteId: varchar("quote_id").primaryKey(),
  discardedAt: timestamp("discarded_at", { withTimezone: true }).defaultNow().notNull(),
  discardedBy: varchar("discarded_by").notNull(),
});

import { pgTable, pgSequence, text, timestamp } from "drizzle-orm/pg-core";
import { users } from "./schema";
// Fresh local commercial numbering; never copy a source/external counter.
export const quoteNumberSequence = pgSequence("quote_number_seq", { startWith: 1 });

export const authIdentities = pgTable("auth_identities", {
  subject: text("subject").primaryKey(),
  userId: text("user_id").notNull().unique().references(() => users.id),
  initialVerifiedEmail: text("initial_verified_email").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export const initialAdminClaims = pgTable("initial_admin_claims", {
  key: text("key").primaryKey(),
  subject: text("subject").notNull(),
  userId: text("user_id").notNull().references(() => users.id),
  claimedAt: timestamp("claimed_at").defaultNow().notNull(),
});
export const freshLaunchState = pgTable("fresh_launch_state", {
  key: text("key").primaryKey(),
  manifestDigest: text("manifest_digest").notNull(),
  initializedAt: timestamp("initialized_at").defaultNow().notNull(),
});

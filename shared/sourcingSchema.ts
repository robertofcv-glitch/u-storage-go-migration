import { sql } from "drizzle-orm";
import { pgTable, varchar, text, integer, boolean, timestamp, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import { z } from "zod";

/** Route selection records intent only; manual sending requires separate evidence. */
export const sourcingRouteSchema = z.enum(["manual", "direct", "bidding"]);
export type SourcingRoute = z.infer<typeof sourcingRouteSchema>;
/** Explicit round policy, stored inside the immutable packet, never inferred
 * from a legacy invitation or from the customer's requested schedule. */
export const biddingContractInput = z.object({
  startsAt: z.coerce.date(), endsAt: z.coerce.date(), serviceTimezone: z.string().min(1),
  invitationTerms: z.string().trim().min(1).max(6000),
  bidValidUntil: z.coerce.date(), validityEvidence: z.string().trim().min(1).max(2000),
});
export const sourcingRouteChoiceInput = z.object({
  key: z.string().min(8).max(160),
  expectedVersion: z.number().int().nonnegative(),
  expectedReviewVersion: z.number().int().nonnegative(),
  expectedCommercialVersion: z.number().int().nonnegative(),
  route: sourcingRouteSchema,
  reason: z.string().trim().max(2000).optional().default(""),
}).strict();
export type SourcingRouteCommand = z.infer<typeof sourcingRouteChoiceInput>;
export type RouteChoiceSummary = {
  route?: SourcingRoute | null; version: number; reviewVersion: number; commercialVersion: number;
  routeChoice?: { canSelect?: boolean; canChange: boolean; blocker: string | null; blockers: Record<SourcingRoute, string | null> };
};

/** Deployment/configuration review owns activation. No implicit timeout/hold policy. */
export const sourcingLaunch = pgTable("sourcing_launch", {
  id: text("id").primaryKey(),
  directEnabled: boolean("direct_enabled").notNull().default(false),
  biddingEnabled: boolean("bidding_enabled").notNull().default(false),
  reviewedBy: varchar("reviewed_by"),
  evidenceReference: text("evidence_reference"),
});

export const sourcingCommitments = pgTable("sourcing_commitments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(),
  moverProfileId: varchar("mover_profile_id").notNull(),
  method: text("method").notNull().default("direct"),
  roundId: varchar("round_id"),
  bidId: varchar("bid_id"),
  version: integer("version").notNull(),
  current: boolean("current").notNull().default(true),
  status: text("status").notNull().default("pending"),
  reviewVersion: integer("review_version").notNull(),
  jobHash: text("job_hash").notNull(),
  packet: jsonb("packet").$type<Record<string, any>>().notNull(),
  terms: text("terms").notNull(),
  compensation: text("compensation").notNull(),
  currency: text("currency").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  timezone: text("timezone").notNull(),
  validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
  validityEvidence: text("validity_evidence").notNull(),
  selectedBy: varchar("selected_by").notNull(),
  reason: text("reason").notNull(),
  respondedBy: varchar("responded_by"),
  membershipId: varchar("membership_id"),
  responseNote: text("response_note"),
  respondedAt: timestamp("responded_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("sourcing_one_current").on(t.quoteId).where(sql`${t.current}`),
  uniqueIndex("sourcing_quote_version").on(t.quoteId, t.version),
  index("sourcing_partner").on(t.moverProfileId, t.current),
]);

/** Append-only command receipts: exact retries return the original result. */
export const sourcingCommands = pgTable("sourcing_commands", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(),
  key: text("key").notNull(),
  payloadHash: text("payload_hash").notNull(),
  actorId: varchar("actor_id").notNull(),
  companyId: varchar("company_id"),
  membershipId: varchar("membership_id"),
  kind: text("kind").notNull(),
  result: jsonb("result").$type<Record<string, any>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("sourcing_command_key").on(t.quoteId, t.key)]);

/** Immutable disclosure packet; mutable lifecycle is serialized by the quote lock. */
export const sourcingRounds = pgTable("sourcing_rounds", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quoteId: varchar("quote_id").notNull(),
  current: boolean("current").notNull().default(true),
  status: text("status").notNull().default("open"),
  reviewVersion: integer("review_version").notNull(),
  jobHash: text("job_hash").notNull(),
  packet: jsonb("packet").$type<Record<string, any>>().notNull(),
  deadline: timestamp("deadline", { withTimezone: true }).notNull(),
  timezone: text("timezone").notNull(),
  openedBy: varchar("opened_by").notNull(),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  selectedBidId: varchar("selected_bid_id"),
  selectedBy: varchar("selected_by"),
  selectedAt: timestamp("selected_at", { withTimezone: true }),
  fallbackReason: text("fallback_reason"),
}, t => [
  uniqueIndex("sourcing_round_current").on(t.quoteId).where(sql`${t.current}`),
]);

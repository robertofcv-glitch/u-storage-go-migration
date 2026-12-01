import { pgTable, text, integer, jsonb, timestamp, uniqueIndex, boolean } from "drizzle-orm/pg-core";

// Additive, independently released contest storage. No foreign keys to quotes:
// frozen standings must survive later legitimate test-record cleanup.
export const contests = pgTable("contests", {
  id: text("id").primaryKey(), name: text("name").notNull(),
  settings: jsonb("settings").notNull(), version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export const contestParticipants = pgTable("contest_participants", {
  id: text("id").primaryKey(), contestId: text("contest_id").notNull().references(() => contests.id),
  userId: text("user_id"), email: text("email").notNull(), name: text("name").notNull(),
  teamKey: text("team_key").notNull(), teamName: text("team_name").notNull(),
  kind: text("kind").notNull(), // competitor | manager | unassigned | admin
  matchStatus: text("match_status").notNull(), multipleConfirmedBy: text("multiple_confirmed_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("contest_participant_team_email").on(t.contestId, t.email, t.teamKey)]);
export const contestLeadOverrides = pgTable("contest_lead_overrides", {
  id: text("id").primaryKey(), contestId: text("contest_id").notNull().references(() => contests.id),
  leadId: text("lead_id").notNull(), excluded: integer("excluded").notNull(),
  reason: text("reason").notNull(), actorId: text("actor_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const contestSnapshots = pgTable("contest_snapshots", {
  id: text("id").primaryKey(), label: text("label").notNull(), cutAt: timestamp("cut_at", { withTimezone: true }).notNull(),
  capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
  actorId: text("actor_id").notNull(), data: jsonb("data").notNull(),
  isFinal: boolean("is_final").notNull().default(false),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});
export const contestEmailLog = pgTable("contest_email_log", {
  id: text("id").primaryKey(), snapshotId: text("snapshot_id").notNull().references(() => contestSnapshots.id),
  contestId: text("contest_id").notNull().references(() => contests.id),
  recipient: text("recipient").notNull(), cc: jsonb("cc").notNull(), subject: text("subject").notNull(),
  bodyText: text("body_text").notNull(), status: text("status").notNull(),
  actorId: text("actor_id").notNull(), createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  previewId: text("preview_id").notNull(), payload: jsonb("payload").notNull(),
});

import { pgTable, text, timestamp, jsonb, integer, boolean, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { SurveyDefinition } from "./serviceSurvey";
export const serviceSurveyVersions = pgTable("service_survey_versions", {
  id: text("id").primaryKey(), definition: jsonb("definition").$type<SurveyDefinition>().notNull(),
  publishedBy: text("published_by").notNull(), publishedAt: timestamp("published_at", { withTimezone: true }).defaultNow().notNull(),
});
export const serviceSurveySettings = pgTable("service_survey_settings", {
  id: text("id").primaryKey(), versionId: text("version_id").notNull(), trigger: text("trigger").notNull().default("service_performed"),
  activatedAt: timestamp("activated_at", { withTimezone: true }).defaultNow().notNull(),
  updatedBy: text("updated_by").notNull(), updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
export const serviceSurveyQuestions = pgTable("service_survey_questions", {
  id: text("id").primaryKey(), active: boolean("active").notNull(), createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedBy: text("updated_by").notNull(), updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
export const serviceSurveyOptions = pgTable("service_survey_options", {
  id: text("id").primaryKey(), questionId: text("question_id").notNull(), active: boolean("active").notNull(),
  createdBy: text("created_by").notNull(), updatedBy: text("updated_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
export const serviceSurveyQuestionRevisions = pgTable("service_survey_question_revisions", {
  id: text("id").primaryKey(), questionId: text("question_id").notNull(), revision: integer("revision").notNull(),
  definition: jsonb("definition").notNull(), recordedBy: text("recorded_by").notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [uniqueIndex("service_survey_question_revision_unique").on(t.questionId, t.revision)]);
export const serviceSurveyInvitations = pgTable("service_survey_invitations", {
  id: text("id").primaryKey(), serviceId: text("service_id").notNull().unique(), versionId: text("version_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(), tokenEncrypted: text("token_encrypted").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(), revokedAt: timestamp("revoked_at", { withTimezone: true }),
  answeredAt: timestamp("answered_at", { withTimezone: true }), createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
export const serviceSurveyResponses = pgTable("service_survey_responses", {
  id: text("id").primaryKey(), serviceId: text("service_id").notNull().unique(), invitationId: text("invitation_id").unique(),
  versionId: text("version_id").notNull(), answers: jsonb("answers").notNull(), overall: integer("overall"),
  comments: text("comments").notNull(), respondentName: text("respondent_name").notNull(), incomplete: boolean("incomplete").notNull(),
  mode: text("mode").notNull(), collectedAt: timestamp("collected_at", { withTimezone: true }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
  recordedBy: text("recorded_by"), source: text("source"), evidence: text("evidence"),
});
export const serviceSurveyDeliveries = pgTable("service_survey_deliveries", {
  id: text("id").primaryKey(), invitationId: text("invitation_id").notNull(), serviceId: text("service_id").notNull(),
  automatic: boolean("automatic").notNull(), recipient: text("recipient"), messageRevision: integer("message_revision").notNull().default(1),
  state: text("state").notNull(), safeError: text("safe_error"), requestedBy: text("requested_by").notNull(),
  release: jsonb("release").notNull().default({}),
  providerMessageId: text("provider_message_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [uniqueIndex("service_survey_automatic_unique").on(t.serviceId).where(sql`${t.automatic} = true`)]);
export const serviceSurveyEvents = pgTable("service_survey_events", {
  id: text("id").primaryKey(), serviceId: text("service_id"), actorId: text("actor_id").notNull(),
  type: text("type").notNull(), data: jsonb("data").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

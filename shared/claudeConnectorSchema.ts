import { pgTable, text, jsonb, timestamp, index } from "drizzle-orm/pg-core";
import type { Category } from "./claudeConnector";
// No FK to accounts: retained audit must survive account offboarding.
export const claudeClients = pgTable("claude_connector_clients", {
  id: text("id").primaryKey(), metadata: jsonb("metadata").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export const claudeGrants = pgTable("claude_connector_grants", {
  id: text("id").primaryKey(), userId: text("user_id").notNull(), clientId: text("client_id").notNull(),
  application: text("application").notNull(), role: text("role").notNull(),
  categories: jsonb("categories").$type<Category[]>().notNull(),
  resource: text("resource").notNull(), createdAt: timestamp("created_at").defaultNow().notNull(),
  expiresAt: timestamp("expires_at").notNull(), revokedAt: timestamp("revoked_at"),
  lastAccessAt: timestamp("last_access_at"),
}, t => [index("claude_connector_grants_user").on(t.userId)]);
export const claudeRequests = pgTable("claude_connector_requests", {
  hash: text("hash").primaryKey(), data: jsonb("data").notNull(),
  expiresAt: timestamp("expires_at").notNull(), consumedAt: timestamp("consumed_at"),
});
export const claudeCredentials = pgTable("claude_connector_credentials", {
  hash: text("hash").primaryKey(), kind: text("kind").notNull(),
  grantId: text("grant_id").notNull(), data: jsonb("data").notNull(),
  expiresAt: timestamp("expires_at").notNull(), usedAt: timestamp("used_at"),
}, t => [index("claude_connector_credentials_grant").on(t.grantId)]);
export const claudeAccessEvents = pgTable("claude_connector_access_events", {
  id: text("id").primaryKey(), userId: text("user_id").notNull(), clientId: text("client_id").notNull(),
  grantId: text("grant_id").notNull(), role: text("role").notNull(),
  event: text("event").notNull(), tool: text("tool"), outcome: text("outcome").notNull(),
  correlation: text("correlation").notNull(), createdAt: timestamp("created_at").defaultNow().notNull(),
});

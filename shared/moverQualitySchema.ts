import { sql } from "drizzle-orm";
import { pgTable, varchar, text, integer, timestamp, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";

// Append-only revisions: no mutable incident projection can lose audit history.
export const moverIncidentEvents = pgTable("mover_incident_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  companyId: varchar("company_id").notNull(),
  incidentId: varchar("incident_id").notNull(),
  version: integer("version").notNull(),
  actorId: varchar("actor_id").notNull(),
  action: text("action").notNull(),
  reason: text("reason").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("mover_incident_revision").on(t.incidentId, t.version),
  index("mover_incident_company").on(t.companyId, t.createdAt),
]);

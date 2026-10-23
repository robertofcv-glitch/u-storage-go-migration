import { pgTable, text, jsonb, integer, timestamp } from "drizzle-orm/pg-core";
import type { AncillaryService } from "./ancillaryServices";

// Sidecar deliberately leaves the old catalog and basic quote reads deployable
// before the separately approved additive migration.
export const ancillaryServiceConfig = pgTable("ancillary_service_config", {
  id: text("id").primaryKey(),
  identity: text("identity").notNull().unique(),
  configuration: jsonb("configuration").$type<Omit<AncillaryService, "id" | "version">>().notNull(),
  version: integer("version").notNull().default(1),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

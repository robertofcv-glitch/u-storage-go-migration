/** Managed DDL includes optional rollout columns. Runtime base row projections
 * deliberately omit them so old/unprepared schemas cannot break public intake.
 */
export * from "./schema";
import { jsonb } from "drizzle-orm/pg-core";
import { defineQuotesTable, defineMarketingPageViewsTable } from "./schema";
export const quotes = defineQuotesTable({
  acquisition: jsonb("acquisition"),
  campaignEvidence: jsonb("campaign_evidence"),
});
export const marketingPageViews = defineMarketingPageViewsTable({
  campaignEvidence: jsonb("campaign_evidence"),
});

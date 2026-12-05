import { z } from "zod";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { leadCohort, leadReportFiltersSchema } from "@shared/leadGeneratorReport";
import { aggregateMarketingAttribution, type MarketingLead } from "@shared/marketingAttribution";
import { cohortProjection } from "./leadGeneratorReport";
import { quoteAcquisitionReady } from "./quoteAcquisitionMetadata";

export const marketingAttributionFilters = z.object({
  from: z.string(), to: z.string(), model: z.enum(["first", "latest"]).default("latest"),
}).strict().refine(value =>
  leadReportFiltersSchema.safeParse({ period: "custom", from: value.from, to: value.to }).success &&
  (Date.parse(value.to) - Date.parse(value.from)) / 86_400_000 < 366, "Invalid date range");

export async function getMarketingAttribution(filters: z.infer<typeof marketingAttributionFilters>) {
  return db.transaction(async tx => {
    const clock = await tx.execute(sql`SELECT transaction_timestamp() AS now`);
    const now = new Date(clock.rows[0].now as string);
    const range = leadCohort({ period: "custom", from: filters.from, to: filters.to }, now);
    // Reuse submission evidence/cohort semantics, never change employee credit.
    // Whole-row optional lookup keeps old schemas readable without inventing tags.
    const result = await tx.execute(sql`${cohortProjection(now)}
      SELECT s."quoteId" AS id, s."submittedAt", s."commercialStage", s."isPartial",
        s."finalReview", q.quote_origin AS "quoteOrigin", to_jsonb(q)->'acquisition' AS acquisition
      FROM submitted s JOIN quotes q ON q.id=s."quoteId"
      WHERE s."submittedAt" IS NULL OR
        (s."submittedAt" >= ${range.start}::timestamptz AND s."submittedAt" < ${range.endExclusive}::timestamptz)`);
    const report = aggregateMarketingAttribution(result.rows as MarketingLead[], range, filters.model);
    const session = await tx.execute(sql`SELECT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='quotes' AND column_name='campaign_evidence'
        AND data_type='jsonb') AS ready`);
    return { ...report, captureReady: session.rows[0]?.ready === true && await quoteAcquisitionReady(tx) };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

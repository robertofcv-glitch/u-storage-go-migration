import { and, asc, eq, sql } from "drizzle-orm";
import { activityLogs } from "@shared/schema";
import { estimateApplicability, estimateInputs, latestSavedEstimate, savedEstimateMetrics, validEstimateRange, verifiedEstimateInputs } from "@shared/estimateEvidence";
import { createHash } from "node:crypto";
import { canonical } from "@shared/finalOffer";
import { customerEstimateFromCalculation } from "./customerEstimate";
import { validSubmissionInventory } from "@shared/quoteSubmission";

/** Earliest linked evidence only. Never replace incomplete original history with a later calculation. */
export async function reviewEstimateEvidence(tx: any, q: any, items: any[]) {
  const retained = q.finalReview?.estimateHistory?.original;
  const [log] = retained && validEstimateRange(retained) ? [] : await tx.select({ id: activityLogs.id, createdAt: activityLogs.createdAt, details: activityLogs.details })
    .from(activityLogs).where(and(eq(activityLogs.action, "estimate.calculated"),
      sql`${activityLogs.details}->>'linkedQuoteId' = ${q.id}`))
    .orderBy(asc(activityLogs.createdAt), asc(activityLogs.id)).limit(1);
  const range = log?.details?.result?.estimatedCost;
  const customerEstimate = log ? customerEstimateFromCalculation(log) : null;
  const originalMetrics = customerEstimate ? savedEstimateMetrics({
    ...customerEstimate.truckRecommendation, totalItemCount: customerEstimate.totalItems,
    totalWeightKg: customerEstimate.totalWeightKg, totalVolumeM3: customerEstimate.totalVolumeM3,
  }) : undefined;
  const original = retained && validEstimateRange(retained) ? { ...retained,
    evidenceId: (retained as any).evidenceId || `preserved:${createHash("sha256").update(canonical(retained)).digest("hex")}`,
    provenance: (retained as any).provenance || "preserved_original_history" } : log ? validEstimateRange(range) ? { ...range,
    inputs: verifiedEstimateInputs(log.details.estimateInputs), metrics: originalMetrics,
    evidenceId: `intake:${log.id}`, provenance: "linked_intake_calculation",
    at: new Date(log.createdAt).toISOString(), communicationVerified: false } : null
    : null;
  const applicability = estimateApplicability(estimateInputs(q, items), original, q.finalReview?.calculation,
    !!q.finalReview?.estimateRefreshFailure);
  const pricedCity = q.finalReview?.calculation?.pricingProvenance?.originCity?.cityId;
  if (applicability.state === "recalculated_current" && pricedCity &&
      pricedCity !== q.finalReview?.preparationDraft?.originCityId) {
    applicability.state = "changed";
    applicability.range = null;
    applicability.evidenceId = null;
    applicability.changes = ["origin"];
  }
  return { original, inventoryEligible: validSubmissionInventory(items),
    displayed: latestSavedEstimate(original, q.finalReview?.calculation,
      { low: q.estimatedCost, high: q.estimatedCostHigh, currency: q.estimatedCurrency }),
    applicability };
}

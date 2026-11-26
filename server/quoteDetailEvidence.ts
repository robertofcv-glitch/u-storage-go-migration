import { and, desc, eq } from "drizzle-orm";
import { db } from "./db";
import { quotes, operationalServices, quoteCancellations, quoteRefunds, quoteServiceCompletions, manualSourcingCommands,
  quotePaymentReceipts, quotePriceAdjustments, serviceConfirmations } from "@shared/schema";
import { finalReviewContext, currentGuidedPriceEvidence, finalOfferRows } from "./services/finalOffers";
import { reviewEstimateHistory } from "@shared/reviewPreparation";
import { publicFinalOfferSnapshot } from "@shared/finalOfferPresentation";
import { loadReservationSummary } from "./reservationSummaryData";
import { reservationSummarySections } from "./reservationSummarySections";
import { routeCityReview } from "./services/routeCityReview";
import { quoteVehicleSelections, serviceAllocations } from "@shared/serviceAllocationSchema";
import { dispatchAssignments } from "@shared/schema";

const pick = (value: any, keys: string[]) => Object.fromEntries(keys.filter(key => value?.[key] !== undefined).map(key => [key, value[key]]));
/** Explicit read projection, not a management API. No provider calls, commands,
 * PDF blobs, payment bindings or identity matching are performed here. */
export async function quoteDetailEvidence(quoteId: string, lang: "es" | "en", canReadAllocation = false) {
  const q = await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
  if (!q) throw Object.assign(new Error("Quote not found"), { status: 404 });
  const source = async <T,>(load: () => Promise<T>) => {
    try { return { state: "available" as const, data: await load() }; }
    catch { return { state: "unavailable" as const, data: null }; }
  };
  const [review, documents, outcomes, manualAssignments, ledger, vehicleSelection, rosters] = await Promise.all([
    source(async () => {
      const c = await finalReviewContext(db, q);
      const draft = c.quote.finalReview?.preparationDraft;
      const offers = await finalOfferRows(db, q.id);
      return {
        routeCities: await routeCityReview(db, c.quote).catch(() => ({
          pickup: { issue: "unavailable" }, destination: { issue: "unavailable" }, classification: "unresolved",
        })),
        details: c.details, contactOutcome: q.finalReview?.contactOutcome,
        callSummary: pick(q.finalReview?.callSummary, ["text", "actorName", "at"]),
        preparationDraft: pick(draft, ["amount", "currency", "terms", "exclusions", "policyVersion",
          "deadline", "deadlineOverrideReason", "deadlineOverrideEvidence", "agreedServiceStart", "serviceTimezone", "serviceDisambiguation",
          "pricingReason", "scheduleDifferenceReason", "scheduleDifferenceAcknowledged", "paymentInstructions",
          "subtotal", "baseSubtotal", "taxes", "fees", "baseAmount", "maneuverAdjustment", "termsConfirmed"]),
        guidedPriceEvidence: pick(currentGuidedPriceEvidence(q, c), ["id", "amount", "currency", "appointmentInstant", "actorName", "at"]),
        displayedEstimate: c.estimateEvidence?.displayed,
        estimateApplicability: c.estimateEvidence?.applicability,
        estimateHistory: reviewEstimateHistory(q),
        lastCalculation: { ...pick(q.finalReview?.calculation, ["id", "at", "outcome", "metrics"]),
          summary: pick(q.finalReview?.calculation?.summary || q.finalReview?.calculation?.result?.summary ||
            q.finalReview?.calculation?.inputs || q.finalReview?.calculation?.result, ["truckCount", "loaders", "hours"]) },
        offers: offers.map(o => ({
          ...pick(o, ["id", "version", "amount", "currency", "deadline", "preparedAt", "acceptedAt", "supersededAt", "deliveryState", "deliveryLanguage", "sentAt"]),
          snapshot: o.snapshot ? { ...publicFinalOfferSnapshot(o.snapshot),
            ...pick(o.snapshot, ["sourcingCommitmentId", "manualSourcingAuthorityId"]) } : null,
          delivery: pick(o.providerEvidence, ["channel", "language", "recipient", "messageId"]),
        })),
      };
    }),
    source(async () => reservationSummarySections(await loadReservationSummary(quoteId), lang)
      // Current intake already has dedicated sections. Preserve every frozen
      // revision and its payments, rather than flattening it into current facts.
      .filter(section => ![
        "Referencia y estado", "Reference and status", "Cliente y responsables", "Customer and staff",
        "Solicitud actual guardada", "Current saved request", "Precios preliminares (no son precio final)", "Preliminary pricing (not final pricing)",
      ].includes(section.title))),
    source(async () => ({
      services: await db.select({ id: operationalServices.id, serviceNumber: operationalServices.serviceNumber,
        stage: operationalServices.stage, assignmentId: operationalServices.assignmentId,
        createdAt: operationalServices.createdAt, updatedAt: operationalServices.updatedAt,
        startedAt: operationalServices.startedAt, finishedAt: operationalServices.finishedAt,
        completedAt: operationalServices.completedAt, cancelledAt: operationalServices.cancelledAt,
        cancellationReason: operationalServices.cancellationReason, exceptionReason: operationalServices.exceptionReason })
        .from(operationalServices).where(eq(operationalServices.quoteId, quoteId)),
      cancellations: (await db.select().from(quoteCancellations).where(eq(quoteCancellations.quoteId, quoteId)))
        .map(row => pick(row, ["id", "status", "reasonCode", "reason", "initiator", "requestedAt", "refundAmount", "currency", "evidenceReference"])),
      refunds: (await db.select().from(quoteRefunds).where(eq(quoteRefunds.quoteId, quoteId)))
        .map(row => pick(row, ["id", "status", "amount", "currency", "reference", "evidenceReference", "createdAt"])),
      completions: (await db.select().from(quoteServiceCompletions).where(eq(quoteServiceCompletions.quoteId, quoteId)))
        .map(row => pick(row, ["serviceId", "completedAt", "evidenceReference", "actorId"])),
      confirmations: (await db.select().from(serviceConfirmations).where(eq(serviceConfirmations.quoteId, quoteId)))
        .map(row => ({ ...pick(row, ["id", "serviceId", "status", "createdAt", "safeError"]),
          reservationStatus: (row.reservation as any)?.status, reservationIssues: (row.reservation as any)?.issues,
          ...pick(row.payload, ["offerRevisionId", "offerVersion", "amount", "currency", "serviceStart", "timezone"]) })),
    })),
    source(async () => (await db.select({ id: manualSourcingCommands.id, actorId: manualSourcingCommands.actorId,
      createdAt: manualSourcingCommands.createdAt, evidence: manualSourcingCommands.evidence })
      .from(manualSourcingCommands).where(and(eq(manualSourcingCommands.quoteId, quoteId), eq(manualSourcingCommands.kind, "assignment")))
      .orderBy(desc(manualSourcingCommands.createdAt))).map(row => ({
        id: row.id, actorId: row.actorId, createdAt: row.createdAt, reason: row.evidence?.reason,
      }))),
    source(async () => ({
      receipts: (await db.select().from(quotePaymentReceipts).where(eq(quotePaymentReceipts.quoteId, quoteId)))
        .map(row => pick(row, ["id", "offerRevisionId", "amount", "currency", "reference", "evidenceReference", "status", "exception", "source",
          "effectiveAt", "verifiedAt", "verifiedBy", "transactionFee", "feeEvidence"])),
      adjustments: (await db.select().from(quotePriceAdjustments).where(eq(quotePriceAdjustments.quoteId, quoteId)))
        .map(row => pick(row, ["id", "baseOfferRevisionId", "status", "reason", "changes", "currency", "originalTotal",
          "agreedTotal", "revisedTotal", "difference", "kind", "amountDue", "sentAt", "createdAt"])),
    })),
    source(async () => {
      const row = await db.query.quoteVehicleSelections.findFirst({ where: eq(quoteVehicleSelections.quoteId, quoteId) });
      return row ? { version: row.version, ...pick(row.selection, ["vehicleIds", "moverProfileId", "startsAt", "endsAt", "actorId", "at", "reason"]) } : null;
    }),
    canReadAllocation ? source(async () => (await db.select({ row: serviceAllocations }).from(serviceAllocations)
      .innerJoin(dispatchAssignments, eq(serviceAllocations.assignmentId, dispatchAssignments.id))
      .where(eq(dispatchAssignments.quoteId, quoteId))).map(({ row }) => ({
        ...pick(row, ["assignmentId", "version", "confirmedAt", "confirmedBy"]),
        draft: (row.draft || []).map(entry => pick(entry, ["crewId", "vehicleId", "function"])),
        confirmed: (row.confirmed || []).map(entry => pick(entry, ["crewId", "vehicleId", "function"])),
      }))) : Promise.resolve({ state: "restricted" as const, data: null }),
  ]);
  return { review, documents, outcomes, manualAssignments, ledger, vehicleSelection, rosters };
}

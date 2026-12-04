import { and, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { historicalCatchup } from "@shared/historicalQuotation";
import { db, inQuoteCommercialTransaction } from "../db";
import { storage } from "../storage";
import {
  assignmentReservations, crewAssignmentReservations, quotes, dispatchAssignments,
  users, assignmentVehicles, partnerVehicles, moverProfiles,
  operationalServices, quoteOfferRevisions, quoteCustomerDecisions, serviceCollections,
  serviceCollectionEvents, serviceChecklistItems, serviceTimelineEvents,
  serviceFeedbackRequests, quoteActivityLog, quoteStatusHistory, COLLECTION_STATUS, RESERVATION_STATUS, SERVICE_CHECKLIST_KEYS,
  SERVICE_STAGE, ratings, inventoryItems, serviceConfirmations, cityTruckPricing,
  quoteServiceCompletions, quoteCancellations, servicePreparations, servicePhysicalCompletions,
  assignmentCrews, partnerCrews,
} from "@shared/schema";
import {
  canTransitionServiceStage,
  canTransitionQuoteStage,
  isQuoteStage,
  normalizeQuoteStage,
  normalizeServiceStage,
  QUOTE_STAGE,
  SERVICE_STAGE_V2,
  type QuoteStage,
} from "@shared/workflowStages";
import { hasCommercialConfirmation, moneyMinor } from "@shared/quoteLifecycle";
import { applyCommercialStage, commercialEvidence, setAuditActor } from "./quoteLifecycle";
import { serviceLifecycleForRecord, serviceTransitionBlock } from "@shared/serviceLifecycle";
import { dayInZone } from "@shared/cityTime";
import { isValidTimezone } from "@shared/timezone";
import { createHash, randomUUID } from "node:crypto";
import { estimateRange, reviewEstimateHistory } from "@shared/reviewPreparation";
import { configuredAppointmentCity } from "./cityAppointments";
import { migrationModeEnabled } from "../migrationSafety";
import { estimateInputs } from "@shared/estimateEvidence";
import { reviewEstimateEvidence } from "./reviewEstimateEvidence";
import { routeCityReview } from "./routeCityReview";
import { actualTrucksView } from "@shared/serviceActualTrucks";
import { serviceSurveyProjection } from "./serviceSurveys";

import { buildSizeConstraint, fleetLabel, selectSingleTypeFleet, sizeInventoryRows, REVIEW_RECALC_METHODOLOGY } from "@shared/truckSizeConstraint";
import { completeInventoryLoad, INVENTORY_LOAD_METHODOLOGY } from "@shared/inventoryLoad";
import { loadTruckDimensionRows } from "./truckSizeConstraint";

export class ServiceOperationError extends Error {
  constructor(message: string, public status = 400, public code?: import("@shared/serviceCommandFailure").ServiceCommandFailureCode) { super(message); }
}

export function canTransitionService(fromStage: string, toStage: string) {
  return canTransitionServiceStage(fromStage, toStage);
}

const terminalQuoteStages = new Set<string>([
  QUOTE_STAGE.CLOSED_LOST,
  QUOTE_STAGE.CANCELLED,
  QUOTE_STAGE.EXPIRED,
]);

const toSnapshot = (quote: any) => ({
  quoteId: quote.id, quoteNumber: quote.quoteNumber, customerId: quote.userId,
  companyId: quote.companyId,
  addresses: { from: quote.fromAddress, to: quote.toAddress }, moveDate: quote.moveDate,
  endpointIdentities: { fromPlaceId: quote.fromPlaceId, toPlaceId: quote.toPlaceId,
    fromBranchId: quote.fromBranchId, toBranchId: quote.toBranchId },
  preferredMoveDates: quote.preferredMoveDates, blockedMoveDates: quote.blockedMoveDates,
  moveAvailabilityStart: quote.moveAvailabilityStart, moveAvailabilityEnd: quote.moveAvailabilityEnd,
  serviceMode: quote.serviceMode,
  homeSize: quote.homeSize, storageOption: quote.storageOption, clientNotes: quote.clientNotes,
  capacity: { weightKg: quote.requiredVehicleWeightKg, volumeM3: quote.requiredVehicleVolumeM3, crewCount: quote.requiredCrewCount },
});

export async function linkAssignmentToService(quoteId: string, assignmentId: string) {
  return db.update(operationalServices).set({ assignmentId, updatedAt: new Date() }).where(and(eq(operationalServices.quoteId, quoteId), isNull(operationalServices.assignmentId))).returning().then(rows => rows[0]);
}

async function logTimeline(tx: any, serviceId: string, actorId: string | null, type: string, fields: Record<string, unknown> = {}) {
  await tx.insert(serviceTimelineEvents).values({ serviceId, actorId, type, ...fields });
}

export async function ensureAcceptedServiceTx(tx: any, quote: any, actorId: string | null) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + quote.id}, 0))`);
  // Never trust a pre-lock object after a superadmin correction.
  quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, quote.id) });
  if (!quote || quote.commercialStage !== "confirmed")
    throw new ServiceOperationError("La reserva cambió; vuelve a abrir la cotización antes de confirmar.", 409);
  const existing = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, quote.id) });
  const assignment = await tx.query.dispatchAssignments.findFirst({
    where: and(eq(dispatchAssignments.quoteId, quote.id), inArray(dispatchAssignments.status, ["accepted", "proposed"])),
    orderBy: [sql`case when ${dispatchAssignments.status} = 'accepted' then 0 else 1 end`, desc(dispatchAssignments.createdAt)],
  });
  if (existing) {
    if (assignment && !existing.assignmentId) {
      const [linked] = await tx.update(operationalServices)
        .set({ assignmentId: assignment.id, updatedAt: new Date() })
        .where(eq(operationalServices.id, existing.id))
        .returning();
      return linked || existing;
    }
    return existing;
  }
  if (quote.commercialStage !== "confirmed")
    throw new ServiceOperationError("Only the shared verified booking confirmation may create a move", 409);
  const [latestOffer] = await tx.select().from(quoteOfferRevisions)
    .where(and(eq(quoteOfferRevisions.quoteId, quote.id), eq(quoteOfferRevisions.version, quote.priceProposalVersion)))
    .orderBy(desc(quoteOfferRevisions.version))
    .limit(1);
  const frozen = latestOffer?.snapshot as any;
  if (!frozen) throw new ServiceOperationError("A verified accepted offer is required to create a move", 409);
  const price = latestOffer.amount;
  // Missing accepted fields are unknown, not permission to copy a later edit.
  const frozenRelationships = Object.hasOwn(frozen.quote || {}, "userId") && Object.hasOwn(frozen.quote || {}, "companyId");
  const agreedQuote = { ...frozen.quote, id: quote.id, quoteNumber: frozen.quote?.quoteNumber,
    userId: Object.hasOwn(frozen.quote || {}, "userId") ? frozen.quote.userId : quote.userId,
    companyId: Object.hasOwn(frozen.quote || {}, "companyId") ? frozen.quote.companyId : quote.companyId };
  const snapshot = {
    ...toSnapshot(agreedQuote),
    source: { version: 1, scope: "accepted_offer",
      relationships: frozenRelationships ? "accepted_offer" : "confirmation_time_legacy_offer",
      attachments: frozen?.attachments ? "accepted_offer" : "unknown_in_accepted_offer" },
    contact: { name: agreedQuote.contactName ?? null, email: agreedQuote.contactEmail ?? null, phone: agreedQuote.contactPhone ?? null },
    inventory: frozen.inventory || [],
    details: frozen.details || {},
    storage: Object.fromEntries(Object.entries(agreedQuote).filter(([key]) => key.startsWith("storage"))),
    services: frozen?.services || [], addOns: frozen?.addOns || [],
    ancillaryBreakdown: frozen?.ancillaryBreakdown || null, attachments: frozen.attachments || [],
    serviceStart: frozen?.agreedServiceStart || null, timezone: frozen?.serviceTimezone || null,
    appointmentContext: frozen?.appointmentContext || null,
    ...(frozen?.fulfillment?.mode === "deferred_mover" ? {
      fulfillment: { ...frozen.fulfillment, manualSourcingAuthorityId: frozen.manualSourcingAuthorityId,
        offerRevisionId: latestOffer.id },
    } : {}),
    commercialTerms: { offerRevisionId: latestOffer.id, offerVersion: latestOffer.version,
      amount: latestOffer.amount, currency: latestOffer.currency, snapshot: frozen },
    price: { amount: latestOffer.amount, currency: latestOffer.currency },
  };
  const installed = await tx.execute(sql`select 1 from pg_trigger where tgrelid = 'operational_services'::regclass
    and tgname = 'operational_service_number_guard' and tgenabled = 'O' and not tgisinternal`);
  if (!installed.rows?.length) throw new ServiceOperationError("Service numbering schema requires approved installation before confirmation", 503);
  const [service] = await tx.insert(operationalServices).values({
    quoteId: quote.id,
    assignmentId: assignment?.id || null,
    customerId: quote.userId,
    companyId: quote.companyId,
    stage: SERVICE_STAGE_V2.CONFIRMED,
    snapshot,
  }).onConflictDoNothing({ target: operationalServices.quoteId }).returning();
  const row = service || await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, quote.id) });
  if (!row) throw new ServiceOperationError("Accepted quote booking could not be created", 500);
  if (!service) return row;
  if (!row.serviceNumber) throw new ServiceOperationError("Service number allocation failed", 503);
  const amount = Number(latestOffer?.amount ?? price);
  await tx.insert(serviceCollections).values({
    serviceId: row.id,
    offerRevisionId: latestOffer?.id || null,
    method: "manual",
    status: latestOffer?.snapshot && quote.commercialStage === "confirmed" ? COLLECTION_STATUS.VERIFIED : amount > 0 ? COLLECTION_STATUS.PENDING : COLLECTION_STATUS.WAIVED,
    ...(latestOffer?.snapshot && quote.commercialStage === "confirmed" ? { verifiedAt: new Date(), evidenceReference: "quote_payment_receipts:" + quote.id, actorId } : {}),
    amount: String(amount),
    currency: latestOffer?.currency || quote.priceProposalCurrency || quote.estimatedCurrency || "MXN",
    deadline: latestOffer?.deadline || null,
    notes: latestOffer?.paymentTerms || null,
  }).onConflictDoNothing({ target: serviceCollections.serviceId });
  await tx.insert(serviceChecklistItems).values(SERVICE_CHECKLIST_KEYS.map(key => ({
    serviceId: row.id, key, required: true,
  }))).onConflictDoNothing();
  await logTimeline(tx, row.id, actorId, "service.booking_created", {
    toStage: row.stage,
    metadata: { quoteId: quote.id, commercialStage: quote.commercialStage, offerRevisionId: latestOffer?.id },
  });
  if (amount <= 0) await confirmCollectionTx(tx, row.id, actorId, COLLECTION_STATUS.WAIVED);
  return row;
}

export async function handoffAcceptedQuote(quoteId: string, actorId: string | null = null) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + quoteId}, 0))`);
    const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
    if (!quote) throw new ServiceOperationError("Quote not found", 404);
    if (normalizeQuoteStage(quote.workflowStatus) !== QUOTE_STAGE.CLOSED_WON) {
      throw new ServiceOperationError("The quote must be closed won after booking and payment before service handoff", 409);
    }
    const e = await commercialEvidence(tx, quote);
    if (e.offer?.snapshot && (!e.fullyPaid || quote.commercialStage !== "confirmed")) throw new ServiceOperationError("Full verified payment and customer acknowledgment required", 409);
    if (e.offer?.snapshot) {
      await (await import("./quoteFinance")).confirmQuoteFromLedger(tx, quote, actorId || "system", "ledger_recovery");
      return tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, quoteId) });
    }
    const existing = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, quoteId) });
    if (existing) return existing;
    throw new ServiceOperationError("Historical quote has no verified accepted offer; individual review required, no service manufactured", 409);
  });
}

export async function transitionQuoteStage(input: {
  quoteId: string;
  toStage: string;
  actorId: string | null;
  reason?: string;
  note?: string;
}) {
  const target = input.toStage.trim().toLowerCase();
  if (target === "completed") throw new ServiceOperationError("Use authorized linked service completion", 409);
  if (["closed_lost", "cancelled", "lost"].includes(target)) throw new ServiceOperationError("Use the structured cancellation or Lost workflow", 409);
  if (!isQuoteStage(target)) throw new ServiceOperationError("Unsupported quote stage", 400);
  const reason = input.reason?.trim() || "";
  const note = input.note?.trim() || "";
  if (terminalQuoteStages.has(target) && !reason) {
    throw new ServiceOperationError("A reason is required for terminal quote outcomes", 400);
  }
  const updated = await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + input.quoteId}, 0))`);
    const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, input.quoteId) });
    if (!quote) throw new ServiceOperationError("Quote not found", 404);
    await setAuditActor(tx, input.actorId, reason || note);
    const fromStage = normalizeQuoteStage(quote.workflowStatus);
    if (([QUOTE_STAGE.SENT, QUOTE_STAGE.ACCEPTED_PENDING_BOOKING_PAYMENT, QUOTE_STAGE.CLOSED_WON] as QuoteStage[]).includes(target)) {
      throw new ServiceOperationError("This stage is completed by its required business action", 409);
    }
    if (!canTransitionQuoteStage(fromStage, target)) {
      throw new ServiceOperationError(`Cannot transition quote from ${fromStage} to ${target}`, 409);
    }
    const commercialTarget = target === QUOTE_STAGE.CLOSED_LOST ? "lost" : target === QUOTE_STAGE.CANCELLED ? "cancelled" : "under_review";
    if (target === QUOTE_STAGE.EXPIRED) throw new ServiceOperationError("Expiry is an offer indicator, not a commercial closure stage", 409);
    const row = await applyCommercialStage(tx, quote, commercialTarget, input.actorId, reason || note);
    await tx.insert(quoteActivityLog).values({
      quoteId: input.quoteId, actionType: "quote.stage_changed", actorType: "admin", actorId: input.actorId,
      description: `Quote stage changed from ${fromStage} to ${target}`,
      descriptionEs: `Etapa cambiada de ${fromStage} a ${target}`,
      metadata: { fromStage, toStage: target, reason: reason || null, note: note || null },
    });
    return row;
  });
  return updated;
}

export async function reopenQuoteForInventoryRevision(input: {
  quoteId: string;
  expectedReviewVersion: number;
  actorId: string | null;
  actorName?: string | null;
  reason: string;
}) {
  const reason = input.reason.trim();
  if (!reason) throw new ServiceOperationError("A revision reason is required", 400);
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + input.quoteId}, 0))`);
    const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, input.quoteId) });
    if (!quote) throw new ServiceOperationError("Quote not found", 404);
    await setAuditActor(tx, input.actorId, reason);
    const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, input.quoteId) });
    if (service) throw new ServiceOperationError("Quote has an operational service and cannot be revised", 409);
    const fromStage = normalizeQuoteStage(quote.workflowStatus);
    if (!([QUOTE_STAGE.SENT, QUOTE_STAGE.AWAITING_DECISION] as QuoteStage[]).includes(fromStage)) {
      throw new ServiceOperationError(`Quote is ${fromStage} and cannot be reopened for inventory revision`, 409);
    }
    if (quote.quoteReviewVersion !== input.expectedReviewVersion) {
      throw new ServiceOperationError("Quote changed while the revision dialog was open", 409);
    }
    const { supersedeFinalOffers } = await import("./finalOffers");
    await supersedeFinalOffers(tx, quote);
    const now = new Date();
    const [updated] = await tx.update(quotes).set({
      workflowStatus: QUOTE_STAGE.UNDER_REVIEW,
      commercialStage: "under_review",
      priceProposalAmount: null,
      priceProposalVersion: sql`${quotes.priceProposalVersion} + 1`,
      priceProposalNote: null,
      priceProposedAt: null,
      priceProposedBy: null,
      priceClientResponse: null,
      priceClientChangeRequest: null,
      priceClientRespondedAt: null,
      estimatedCost: null,
      estimatedCostHigh: null,
      suggestedPrice: null,
      requiredVehicleWeightKg: null,
      requiredVehicleVolumeM3: null,
      requiredCrewCount: null,
      quoteReviewVersion: sql`${quotes.quoteReviewVersion} + 1`,
      updatedAt: now,
    }).where(and(
      eq(quotes.id, input.quoteId),
      eq(quotes.quoteReviewVersion, input.expectedReviewVersion),
      inArray(quotes.workflowStatus, [
        QUOTE_STAGE.SENT, "bidding_open", "bidding", "solicited",
        QUOTE_STAGE.AWAITING_DECISION, "price_awaiting_client",
      ]),
    )).returning();
    if (!updated) throw new ServiceOperationError("Quote changed while reopening", 409);
    await tx.insert(quoteStatusHistory).values({
      quoteId: input.quoteId, fromStatus: fromStage, toStatus: QUOTE_STAGE.UNDER_REVIEW,
      actorType: "admin", actorId: input.actorId, note: reason,
    });
    await tx.insert(quoteActivityLog).values({
      quoteId: input.quoteId,
      actionType: "quote.inventory_revision_reopened",
      actorType: "admin",
      actorId: input.actorId,
      actorName: input.actorName || null,
      description: "Admin reopened a sent quote for inventory revision",
      descriptionEs: "Administrador reabrió una cotización enviada para revisar el inventario",
      metadata: {
        fromStage,
        toStage: QUOTE_STAGE.UNDER_REVIEW,
        reason,
        previousOfferVersion: quote.priceProposalVersion,
        estimateInvalidated: true,
        reopenedAt: now.toISOString(),
      },
    });
    return updated;
  });
}

/** The existing Commercial range formula, reusable without changing a quote.
 * Callers own authorization, saved-input validation and city-rate provenance. */
export async function calculateReviewedInventoryRange(
  tx: any, items: any[], pricing: Awaited<ReturnType<typeof storage.getResolvedPricing>>,
  categories: Awaited<ReturnType<typeof storage.getInventoryCategories>>,
  totals?: { weight: number; volume: number },
) {
  // Operational service callers may supply their separately validated load.
  const load = totals ? null : completeInventoryLoad(items, categories);
  const categoryWeights = new Map(categories.map(category => [category.key, Number(category.avgWeightKg)]));
  const totalWeight = totals?.weight ?? load!.totalWeight;
  const sortedTrucks = [...pricing.truckPricing].sort((a, b) => a.capacityKg - b.capacityKg);
  if (!sortedTrucks.length || sortedTrucks.some(t =>
    !Number.isFinite(t.capacityKg) || t.capacityKg <= 0 ||
    !Number.isFinite(t.baseRate) || t.baseRate <= 0 ||
    !Number.isFinite(t.hourlyRate) || t.hourlyRate < 0 ||
    !Number.isFinite(t.baseServiceHours) || t.baseServiceHours <= 0))
    throw new ServiceOperationError("Resolved truck pricing is incomplete. Review city pricing before recalculating.", 409);
  const categoryVolumes = new Map(categories.map(category => [category.key, Number(category.avgVolumeM3)]));
  const totalVolume = totals?.volume ?? load!.totalVolume;
  const sizeTrucks = sortedTrucks.map(truck => ({ ...truck, weightCapacity: truck.capacityKg,
    usableVolume: Number(truck.capacityM3 || 0) * Number(truck.usableVolumeFactor ?? 0.85) }));
  const sizeConstraint = buildSizeConstraint(sizeInventoryRows(items, true), categories as any, sizeTrucks,
    await loadTruckDimensionRows(tx));
  const selection = selectSingleTypeFleet(sizeTrucks, { weight: totalWeight, volume: totalVolume }, sizeConstraint);
  if (!selection) throw new ServiceOperationError(
    "No hay una combinación de camiones activa que pueda llevar este inventario. Revisa los camiones de la ciudad. / No active truck combination can carry this inventory; review city trucks.", 409);
  const fleet = selection.fleet;
  const primary = fleet.reduce((best, truck) => truck.capacityKg > best.capacityKg ? truck : best, fleet[0]);
  const selectedTruck = sortedTrucks.find(truck => truck.truckTypeId === primary.truckTypeId)!;
  const truckCount = fleet.length;
  const recommendedTruck = fleetLabel(fleet);
  const sizeEvidence = sizeConstraint.explain(fleet, selection.unconstrained);
  const baseCost = fleet.reduce((sum, truck) => sum + truck.baseRate, 0);
  const includedMovers = fleet.reduce((sum, truck) => sum + truck.includedMovers, 0);
  const totalCost = baseCost + selectedTruck.baseServiceHours * selectedTruck.hourlyRate;
  return { categoryWeights, categoryVolumes, totalWeight, totalVolume, fleet,
    selectedTruck, truckCount, recommendedTruck, sizeEvidence, includedMovers,
    lowEstimate: Math.round(totalCost * 0.9), highEstimate: Math.round(totalCost * 1.3) };
}

export async function recalculateReviewedQuoteEstimate(input: {
  quoteId: string;
  expectedReviewVersion: number;
  actorId: string | null;
  actorName?: string | null;
}) {
  let calculationAttempted = false;
  return inQuoteCommercialTransaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + input.quoteId}, 0))`);
    let quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, input.quoteId) });
    if (!quote) throw new ServiceOperationError("Quote not found", 404);
    const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, quote.id) });
    const stage = normalizeQuoteStage(quote.workflowStatus);
    if (service || stage !== QUOTE_STAGE.UNDER_REVIEW) {
      throw new ServiceOperationError(service ? "Quote has an operational service" : `Quote is ${stage} and cannot be recalculated`, 409);
    }
    const { commercialEvidence, retainedReviewOfferLocked } = await import("./quoteLifecycle");
    const evidence = await commercialEvidence(tx, quote);
    if (evidence.hasFundsOrUncertainty || evidence.hasSentCommitment || evidence.hasOutcomeEvidence ||
      await retainedReviewOfferLocked(tx, quote))
      throw new ServiceOperationError("Existing commitments remain protected; review ownership does not authorize recalculation", 409);
    const items = await tx.select().from(inventoryItems).where(eq(inventoryItems.quoteId, quote.id));
    const savedInputs = estimateInputs(quote, items);
    if (!savedInputs)
      throw new ServiceOperationError("Valid saved origin, destination and inventory are required before recalculating.", 409);
    const lastCalculation = quote.finalReview?.calculation;
    if (lastCalculation?.requestVersion === input.expectedReviewVersion && lastCalculation.actorId === input.actorId && !lastCalculation.invalidatedAt &&
      quote.quoteReviewVersion === input.expectedReviewVersion + 1 && lastCalculation.outcome === "succeeded") {
      return { quote, estimate: lastCalculation.result, replayed: true };
    }
    if (quote.quoteReviewVersion !== input.expectedReviewVersion) {
      throw new ServiceOperationError("Inventory changed before recalculation started", 409);
    }
    try {
      const route = await routeCityReview(tx, quote);
      if (["conflicting", "invalid"].includes(route.pickup.issue || "") ||
          ["conflicting", "invalid"].includes(route.destination.issue || ""))
        throw new ServiceOperationError("Revisa las ciudades guardadas en Ruta y bodega: la configuración o las direcciones presentan un conflicto.", 409);
      if (route.classification === "local") quote = { ...quote, finalReview: { ...quote.finalReview,
        preparationDraft: { ...quote.finalReview?.preparationDraft, originCityId: route.pickup.cityId,
          destinationCityId: route.destination.cityId, serviceTimezone: route.pickup.timezone } } };
    } catch (error) {
      if (error instanceof ServiceOperationError) throw error;
      throw new ServiceOperationError("City configuration could not be verified. Retry or review Settings → Cities.", 503);
    }
    const savedEvidence = await reviewEstimateEvidence(tx, quote, items);
    let originCity: Awaited<ReturnType<typeof configuredAppointmentCity>>;
    try {
      originCity = await configuredAppointmentCity(tx, quote.finalReview?.preparationDraft?.originCityId);
    } catch {
      throw new ServiceOperationError("Guarda una ciudad de origen activa con zona horaria válida en Ruta y bodega antes de recalcular.", 409);
    }
    calculationAttempted = true;
    const pricing = await storage.getResolvedPricing(originCity.city);
    if (pricing.source !== "city" || pricing.cityId !== originCity.cityId)
      throw new ServiceOperationError("Applicable city pricing is unavailable. Default or country rates cannot price a reviewed quote.", 409);
    const cityRates = await tx.select().from(cityTruckPricing).where(eq(cityTruckPricing.cityId, originCity.cityId));
    if (pricing.truckPricing.some(truck => {
      const rate = cityRates.find(row => row.truckTypeId === truck.truckTypeId);
      return !rate || (["baseRate", "hourlyRate", "perKmRate", "baseServiceHours"] as const)
        .some(key => Number(rate[key]) !== truck[key]);
    })) throw new ServiceOperationError("City truck pricing changed or is unverified. Reload city pricing before recalculating.", 409);
    const categories = await storage.getInventoryCategories();
    const { estimateInventoryLoad } = await import("@shared/inventoryLoad");
    const inventoryLoad = estimateInventoryLoad(items, categories, new Date().toISOString(), "saved");
     const { categoryWeights, categoryVolumes, totalWeight, totalVolume, fleet, selectedTruck,
       truckCount, recommendedTruck, sizeEvidence, includedMovers, lowEstimate, highEstimate } =
       await calculateReviewedInventoryRange(tx, items, pricing, categories);
    const now = new Date();
    const { finalReviewContext } = await import("./finalOffers");
    const reviewContext = await finalReviewContext(tx, quote);
    const history = reviewEstimateHistory(quote);
    const result = { low: lowEstimate, high: highEstimate, currency: pricing.currency || "MXN" };
    const calculation = {
       estimateInputs: savedInputs,
      id: randomUUID(), outcome: "succeeded", trigger: "administrator_requested",
      reason: "Explicit Recalcular rango action", requestVersion: input.expectedReviewVersion,
      reviewVersion: input.expectedReviewVersion + 1,
      fingerprint: reviewContext.pricingScopeFingerprint,
      inventoryFingerprint: reviewContext.fingerprints.inventory,
      actorId: input.actorId, at: now.toISOString(),
       previous: savedEvidence.displayed || history.previous,
      metrics: { recommendedTruck, truckCount, loadMethodology: INVENTORY_LOAD_METHODOLOGY,
        includedMovers,
        estimatedHours: selectedTruck.baseServiceHours, totalItemCount: inventoryLoad.totalUnits,
        totalWeightKg: totalWeight,
        ...(inventoryLoad.volumeComplete ? { totalVolumeM3: inventoryLoad.volumeM3 } : {}),
        ...(sizeEvidence ? { sizeConstraint: sizeEvidence } : {}) },
      result, summary: { truckCount, loaders: includedMovers,
        hours: selectedTruck.baseServiceHours, itemCount: inventoryLoad.totalUnits,
        volumeM3: inventoryLoad.volumeM3, weightKg: inventoryLoad.weightKg,
        ...(sizeEvidence ? { sizeConstraint: sizeEvidence } : {}) },
      inputs: { inventory: items, inventoryLoad, loadMethodology: INVENTORY_LOAD_METHODOLOGY,
        totalWeightKg: totalWeight, totalVolumeM3: totalVolume, selectedTruck, truckCount,
        fleet: fleet.map(truck => ({ truckTypeId: truck.truckTypeId, name: truck.name })),
        categoryWeights: Object.fromEntries(categoryWeights), categoryVolumes: Object.fromEntries(categoryVolumes) },
      pricingProvenance: { resolved: pricing, originCity, cityTruckRates: cityRates,
        fingerprint: createHash("sha256").update(JSON.stringify(pricing)).digest("hex"),
        methodology: REVIEW_RECALC_METHODOLOGY, resolvedAt: now.toISOString() },
    };
    const checks = { ...quote.finalReview?.checks };
    delete checks.pricing;
    // A newly discovered fit exception needs fresh human inventory/scope
    // confirmation before the existing firm-offer checklist can pass.
    if (sizeEvidence?.preliminary) {
      delete checks.inventory;
      delete checks.scope;
    }
    await setAuditActor(tx, input.actorId, "administrator_requested_estimate_recalculation");
    const [updated] = await tx.update(quotes).set({
      estimatedCost: lowEstimate.toFixed(2),
      estimatedCostHigh: highEstimate.toFixed(2),
      estimatedCurrency: pricing.currency || "MXN",
      finalReview: { ...quote.finalReview,
         guidedPriceEvidence: null,
         estimateRefreshFailure: null,
        checks,
        inventoryLoad,
        estimateHistory: {
          original: savedEvidence.original || history.original,
          previous: calculation.previous,
          staleChanges: [],
        },
        calculation },
      quoteReviewVersion: input.expectedReviewVersion + 1,
      updatedAt: now,
    }).where(and(
      eq(quotes.id, quote.id),
      eq(quotes.workflowStatus, quote.workflowStatus!),
      eq(quotes.quoteReviewVersion, input.expectedReviewVersion),
    )).returning();
    if (!updated) throw new ServiceOperationError("Inventory changed during recalculation", 409);
    await tx.insert(quoteActivityLog).values({
      quoteId: quote.id,
      actionType: "quote.estimate_recalculated",
      actorType: "admin",
      actorId: input.actorId,
      actorName: input.actorName || null,
      description: "Quote estimate recalculated from reviewed inventory",
      descriptionEs: "Estimación recalculada con el inventario revisado",
      metadata: {
        ...calculation,
        reviewVersion: updated.quoteReviewVersion,
        estimate: { low: lowEstimate, high: highEstimate, currency: pricing.currency || "MXN" },
        totalWeightKg: totalWeight,
        recalculatedAt: now.toISOString(),
      },
    });
    return {
      quote: updated,
      estimate: { low: lowEstimate, high: highEstimate, currency: pricing.currency || "MXN" },
    };
  }).catch(async error => {
    // Rejected/no-op requests are not calculation attempts or audit events.
    if (!calculationAttempted) throw error;
    // Keep the displayed historical range, but a failed requested refresh
    // cannot leave the prior calculation approved for a new preparation/send.
    try {
      const recovered = await inQuoteCommercialTransaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + input.quoteId}, 0))`);
        const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, input.quoteId) });
        if (!quote) return null;
        const saved = quote.finalReview?.calculation;
        const currentItems = await tx.select().from(inventoryItems).where(eq(inventoryItems.quoteId, quote.id));
        // A lost COMMIT acknowledgment is not a failed calculation. Reuse only
        // a persisted successful result for this exact request/current version.
        if (saved?.requestVersion === input.expectedReviewVersion && saved.actorId === input.actorId &&
          quote.quoteReviewVersion === input.expectedReviewVersion + 1 &&
          saved.outcome === "succeeded" && !saved.invalidatedAt && estimateInputs(quote, currentItems))
          return { quote, estimate: saved.result as { low: number; high: number; currency: string }, replayed: true };
        if (quote.quoteReviewVersion === input.expectedReviewVersion && quote.commercialStage === "under_review") {
          await setAuditActor(tx, input.actorId, "requested_refresh_failed");
          const checks = { ...quote.finalReview?.checks };
          delete checks.pricing;
          await tx.update(quotes).set({ quoteReviewVersion: quote.quoteReviewVersion + 1, updatedAt: new Date(),
            finalReview: { ...quote.finalReview, checks, guidedPriceEvidence: null,
              estimateRefreshFailure: { requestVersion: input.expectedReviewVersion, at: new Date().toISOString() },
              ...(saved ? { calculation: { ...saved,
                invalidatedAt: new Date().toISOString(), invalidationReason: "requested_refresh_failed" } } : {}) },
          }).where(eq(quotes.id, quote.id));
        }
        await tx.insert(quoteActivityLog).values({
          quoteId: quote.id, actionType: "quote.estimate_recalculation_failed", actorType: "admin",
          actorId: input.actorId, actorName: input.actorName || null,
          description: "Requested range calculation did not return success; inspect retained evidence",
          descriptionEs: "El cálculo solicitado no terminó con éxito; revisa la evidencia conservada",
          metadata: { outcome: "failed", trigger: "administrator_requested",
            requestVersion: input.expectedReviewVersion, actorId: input.actorId, at: new Date().toISOString(),
            reason: error instanceof ServiceOperationError ? error.message : "Calculation unavailable; no successful result",
            result: null },
        });
        return null;
      });
      if (recovered) return recovered;
    } catch {
      throw new ServiceOperationError("Calculation was not confirmed and its failure history could not be saved. Review saved evidence before retrying.", 503);
    }
    throw error;
  });
}

export async function markQuoteOfferDelivered(input: { quoteId: string; actorId: string | null; recipient?: string; offerRevisionId?: string; deliveryKey?: string }) {
  throw new ServiceOperationError("Only durable revision-bound provider acceptance can establish Sent; use the final-offer send action", 409);
}

export async function assertQuoteOfferDeliverable(quoteId: string) {
  const quote = await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
  if (!quote) throw new ServiceOperationError("Quote not found", 404);
  const stage = normalizeQuoteStage(quote.workflowStatus);
  if (!([QUOTE_STAGE.UNDER_REVIEW, QUOTE_STAGE.SENT, QUOTE_STAGE.AWAITING_DECISION] as QuoteStage[]).includes(stage)) {
    throw new ServiceOperationError("The quote cannot be delivered at this stage", 409);
  }
    const [offer] = await db.select({ id: quoteOfferRevisions.id }).from(quoteOfferRevisions)
    .where(and(eq(quoteOfferRevisions.quoteId, quoteId), eq(quoteOfferRevisions.version, quote.priceProposalVersion)))
    .orderBy(desc(quoteOfferRevisions.version))
    .limit(1);
  if (!offer) throw new ServiceOperationError("Prepare a formal offer before sending it", 409);
  return { quote, offer };
}

export async function recordOfferRevision(input: { quoteId: string; amount: string | number; currency?: string; terms?: string; paymentTerms?: string; deadline?: Date | null; note?: string; actorId: string }) {
  throw new ServiceOperationError("Complete final review and use the final-offers endpoint to prepare an immutable offer with payment instructions", 409);
}

export async function recordCustomerDecision(input: { quoteId: string; decision: string; note?: string; actorId: string; offerRevisionId?: string; expectedProposalVersion?: number }) {
  if (!["accepted", "rejected", "change_requested"].includes(input.decision)) throw new ServiceOperationError("Unsupported customer decision");
  if (["rejected", "change_requested"].includes(input.decision) && !input.note?.trim()) throw new ServiceOperationError("A reason is required when rejecting or changing an offer", 400);
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + input.quoteId}, 0))`);
    const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, input.quoteId) });
    if (!quote) throw new ServiceOperationError("Quote not found", 404);
    await setAuditActor(tx, input.actorId, input.decision);
    if (quote.priceClientResponse ||
        (input.expectedProposalVersion !== undefined && quote.priceProposalVersion !== input.expectedProposalVersion)) {
      throw new ServiceOperationError("Quote changed while responding", 409);
    }
    const fromStage = normalizeQuoteStage(quote.workflowStatus);
    const evidence = await commercialEvidence(tx, quote);
    if (input.decision === "accepted" && evidence.offer?.snapshot) {
      if (!quote.userId || input.actorId !== quote.userId) throw new ServiceOperationError("The verified customer must acknowledge the exact offer terms", 403);
      const { assertFinalOfferCurrent } = await import("./finalOffers");
      await assertFinalOfferCurrent(tx, quote, evidence.offer.id);
    }
    if (input.decision === "rejected" && evidence.hasFundsOrUncertainty) throw new ServiceOperationError("Funds require finance review", 409);
    if (input.decision === "change_requested") {
      const { supersedeFinalOffers } = await import("./finalOffers");
      await supersedeFinalOffers(tx, quote);
    }
    if (!evidence.currentSend) throw new ServiceOperationError("Current-version send evidence is required before a customer decision", 409);
    if (input.offerRevisionId && input.offerRevisionId !== evidence.offer?.id) throw new ServiceOperationError("Customer decision refers to a stale offer", 409);
    const toStage = input.decision === "accepted"
      ? QUOTE_STAGE.SENT
      : input.decision === "rejected" ? QUOTE_STAGE.SENT : QUOTE_STAGE.UNDER_REVIEW;
    if (!(["accepted", "rejected"].includes(input.decision) && [QUOTE_STAGE.SENT, QUOTE_STAGE.AWAITING_DECISION].includes(fromStage as any)) && !canTransitionQuoteStage(fromStage, toStage)) {
      throw new ServiceOperationError(`Cannot apply ${input.decision} from ${fromStage}`, 409);
    }
    let revisionId = input.offerRevisionId;
    if (!revisionId) {
      const [latest] = await tx.select({ id: quoteOfferRevisions.id }).from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, input.quoteId)).orderBy(desc(quoteOfferRevisions.version)).limit(1);
      revisionId = latest?.id;
    }
    const [decision] = await tx.insert(quoteCustomerDecisions).values({ quoteId: input.quoteId, decision: input.decision, note: input.note, actorId: input.actorId, offerRevisionId: revisionId || null }).returning();
    const [updatedQuote] = await tx.update(quotes).set({
      workflowStatus: toStage,
       commercialStage: input.decision === "change_requested" ? "under_review" : "sent",
      ...(input.decision === "rejected" ? { commercialClosedReason: input.note } : {}),
      ...(input.decision === "change_requested" ? { priceProposalVersion: sql`${quotes.priceProposalVersion} + 1`, priceProposalAmount: null } : {}),
      priceClientResponse: input.decision,
      priceClientChangeRequest: input.decision === "change_requested" ? input.note || null : null,
      priceClientRespondedAt: new Date(),
      updatedAt: new Date(),
    }).where(and(
      eq(quotes.id, input.quoteId),
      isNull(quotes.priceClientResponse),
      eq(quotes.workflowStatus, quote.workflowStatus!),
      ...(input.expectedProposalVersion !== undefined ? [eq(quotes.priceProposalVersion, input.expectedProposalVersion)] : []),
    )).returning();
    if (!updatedQuote) throw new ServiceOperationError("Quote changed while responding", 409);
    await tx.insert(quoteStatusHistory).values({
      quoteId: input.quoteId, fromStatus: fromStage, toStatus: toStage,
      actorType: "client", actorId: input.actorId, note: input.note,
    });
    await tx.insert(quoteActivityLog).values({
      quoteId: input.quoteId, actionType: "quote.customer_decision", actorType: "client", actorId: input.actorId,
      description: `Customer ${input.decision} the offer`, metadata: { fromStage, toStage, note: input.note || null, offerRevisionId: revisionId || null },
    });
    if (input.decision === "accepted") {
      if (evidence.offer?.snapshot) await (await import("./quoteFinance")).confirmQuoteFromLedger(tx, updatedQuote, input.actorId, "ledger_recovery");
    }
    return decision;
  });
}

export async function rejectDispatchOffer(input: { quoteId: string; proposalVersion: number; actorId: string; note?: string }) {
  return recordCustomerDecision({ quoteId: input.quoteId, actorId: input.actorId, decision: "rejected", note: input.note, expectedProposalVersion: input.proposalVersion });
}

export async function transitionService(serviceId: string, toStage: string, actorId: string, note?: string, overrideReason?: string, evidenceReference?: string, activeRole?: string | null) {
  if (normalizeServiceStage(toStage) === SERVICE_STAGE_V2.CANCELLED) throw new ServiceOperationError("Use the quote cancellation workflow to preserve refunds and release resources", 409);
  return db.transaction(async tx => {
    const initial = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.id, serviceId) });
    if (!initial) throw new ServiceOperationError("Service not found", 404);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + initial.quoteId}, 0))`);
    const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.id, serviceId) });
    if (!service || service.quoteId !== initial.quoteId) throw new ServiceOperationError("Service link changed; reload", 409);
    const { authorizeServiceCommand, readinessReport } = await import("./serviceExecution");
    await authorizeServiceCommand(tx, actorId, activeRole, "hold");
    const lockedService = service;
    if (service.stage === "cancelled") throw new ServiceOperationError("Cancelled services cannot be resumed", 409);
    const block = serviceTransitionBlock(service.stage, toStage);
    if (block) throw new ServiceOperationError(block, 409);
    const normalizedFromStage = normalizeServiceStage(service.stage);
    const normalizedToStage = normalizeServiceStage(toStage);
    if (!canTransitionServiceStage(normalizedFromStage, normalizedToStage)) throw new ServiceOperationError(`Cannot transition service from ${service.stage} to ${toStage}`, 409);
    if (normalizedToStage === SERVICE_STAGE_V2.TEAM_ASSIGNED) {
      const missing = await tx.select({ key: serviceChecklistItems.key }).from(serviceChecklistItems).where(and(eq(serviceChecklistItems.serviceId, serviceId), eq(serviceChecklistItems.required, true), eq(serviceChecklistItems.completed, false)));
      if (missing.length) throw new ServiceOperationError(`Required checklist incomplete: ${missing.map(x => x.key).join(", ")}`, 409);
    }
    if (normalizedToStage === SERVICE_STAGE_V2.IN_PROGRESS && normalizedFromStage !== SERVICE_STAGE_V2.EN_ROUTE) throw new ServiceOperationError("Service must be en route before starting", 409);
    if (["cancelled", "on_hold"].includes(normalizedToStage) && !note?.trim() && !overrideReason?.trim()) throw new ServiceOperationError("A reason is required", 400);
    const now = new Date();
    const patch: any = { stage: normalizedToStage, updatedAt: now };
    const preparation = await tx.query.servicePreparations.findFirst({ columns: { workingDetails: false }, where: eq(servicePreparations.serviceId, serviceId) });
    if (preparation) {
      if (toStage === "confirmed") {
        const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, service.quoteId) });
        const readiness = await readinessReport(tx, lockedService, quote, preparation);
        if (!readiness.ready && (lockedService?.startedAt || preparation.departedAt))
          throw new ServiceOperationError("Both current approvals and prerequisites required to resume execution", 409);
        patch.stage = lockedService?.startedAt ? "in_progress" : preparation.departedAt ? "en_route"
          : readiness.preparationWorkflow ? readiness.operationsReview?.approved && readiness.ready ? "ready_for_service"
            : readiness.operationsReview?.submitted ? "operations_preparing" : "preparing"
          : lockedService.stage === "ready_for_service" || readiness.sectionReview?.completed || readiness.ready ? "ready_for_service" : "preparing";
      }
      const approvals: any = preparation.approvals;
      if (toStage === "on_hold" && approvals.operations) {
        approvals.operations = { ...approvals.operations, invalidatedAt: now.toISOString(),
          invalidationReason: `Service placed on hold: ${note || overrideReason}. Resolve operational blockers and explicitly approve again.` };
      }
      await tx.update(servicePreparations).set({ version: preparation.version + 1, approvals }).where(eq(servicePreparations.serviceId, serviceId));
    }
    if (normalizedToStage === SERVICE_STAGE_V2.IN_PROGRESS) patch.startedAt = now;
    if (normalizedToStage === SERVICE_STAGE_V2.CANCELLED) { patch.cancelledAt = now; patch.cancellationReason = note || overrideReason; }
    if (normalizedToStage === SERVICE_STAGE_V2.ON_HOLD) patch.exceptionReason = note || overrideReason;
    await setAuditActor(tx, actorId, note || overrideReason || "successful_service_completion");
    const [updated] = await tx.update(operationalServices).set(patch).where(eq(operationalServices.id, serviceId)).returning();
    await logTimeline(tx, serviceId, actorId, "service.stage_changed", { fromStage: service.stage, toStage, note: note || overrideReason, evidenceReference });
    return updated;
  });
}

async function releaseReservationsTx(tx: any, service: any) {
  if (!service.assignmentId) return;
  await tx.update(assignmentReservations).set({ status: RESERVATION_STATUS.RELEASED, releasedAt: new Date() }).where(and(eq(assignmentReservations.assignmentId, service.assignmentId), inArray(assignmentReservations.status, [RESERVATION_STATUS.TENTATIVE, RESERVATION_STATUS.CONFIRMED])));
  await tx.update(crewAssignmentReservations).set({ status: RESERVATION_STATUS.RELEASED, releasedAt: new Date() }).where(and(eq(crewAssignmentReservations.assignmentId, service.assignmentId), inArray(crewAssignmentReservations.status, [RESERVATION_STATUS.TENTATIVE, RESERVATION_STATUS.CONFIRMED])));
}

async function confirmCollectionTx(tx: any, serviceId: string, actorId: string | null, status: string, fromStatus?: string | null) {
  const collection = await tx.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, serviceId) });
  if (!collection) throw new ServiceOperationError("Collection not found", 404);
  const previous = fromStatus ?? collection.status;
  const [updated] = await tx.update(serviceCollections).set({ status, verifiedAt: status === COLLECTION_STATUS.VERIFIED ? (collection.verifiedAt || new Date()) : collection.verifiedAt, actorId, updatedAt: new Date() }).where(eq(serviceCollections.id, collection.id)).returning();
  if (previous !== status) await tx.insert(serviceCollectionEvents).values({ collectionId: collection.id, fromStatus: previous, toStatus: status, actorId });
  const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.id, serviceId) });
  const quote = service ? await tx.query.quotes.findFirst({ where: eq(quotes.id, service.quoteId) }) : null;
  const evidence = quote ? await commercialEvidence(tx, quote) : null;
  const fullyPaid = evidence?.fullyPaid || false;
  // Legacy collection verification retains its evidence, but is no longer a
  // second booking/reservation writer. Missing historical offer/window evidence
  // remains a finance exception; it cannot be replaced by a collection status.
  if (quote && fullyPaid) await (await import("./quoteFinance")).confirmQuoteFromLedger(tx, quote, actorId || "system", "ledger_recovery");
  return updated;
}

export async function updateCollection(serviceId: string, input: { status: string; actorId: string; collectionId?: string; amount?: string; currency?: string; method?: string; provider?: string; externalReference?: string; evidenceReference?: string; notes?: string; deadline?: Date; expiryBefore?: Date }) {
  if (!Object.values(COLLECTION_STATUS).includes(input.status as any)) throw new ServiceOperationError("Unsupported collection status");
  return db.transaction(async tx => {
    const linked = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.id, serviceId) });
    if (!linked) throw new ServiceOperationError("Service not found", 404);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + linked.quoteId}, 0))`);
    const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.id, serviceId) });
    if (!service) throw new ServiceOperationError("Service not found", 404);
    const collection = await tx.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, serviceId) });
    if (!collection || (input.collectionId && collection.id !== input.collectionId)) throw new ServiceOperationError("Collection does not belong to service", 404);
    const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, service.quoteId) });
    const currentEvidence = quote ? await commercialEvidence(tx, quote) : null;
    if (input.status === "verified") await (await import("./quoteFinance")).requireFinanceAuthority(input.actorId, "verify");
    if (currentEvidence?.offer?.snapshot) throw new ServiceOperationError("Use quote-scoped receipts and refund approvals; legacy collection changes are disabled", 409);
    if (input.status === "refunded") throw new ServiceOperationError("Use the evidence-backed refund workflow; a status edit is not a refund", 409);
    if (input.status === "verified" && (!input.evidenceReference?.trim() && !input.externalReference?.trim() && !collection.evidenceReference?.trim() && !collection.externalReference?.trim()))
      throw new ServiceOperationError("Manual verification requires settlement evidence/reference", 400);
    const paymentLocked = hasCommercialConfirmation(quote);
    await setAuditActor(tx, input.actorId, input.status);
    if (input.amount !== undefined && (!/^\d+(\.\d{1,2})?$/.test(input.amount) || Number(input.amount) <= 0))
      throw new ServiceOperationError("Actual received amount must be positive with at most two decimal places", 400);
    if (input.currency !== undefined && !/^[A-Z]{3}$/.test(input.currency))
      throw new ServiceOperationError("Received currency must be a three-letter uppercase code", 400);
    if (paymentLocked && (
      input.status !== collection.status ||
      (input.amount !== undefined && moneyMinor(input.amount) !== moneyMinor(collection.amount)) ||
      (input.currency !== undefined && input.currency !== collection.currency) ||
      (input.method !== undefined && input.method !== collection.method) ||
      (input.provider !== undefined && input.provider !== collection.provider) ||
      (input.externalReference !== undefined && input.externalReference !== collection.externalReference) ||
      (input.evidenceReference !== undefined && input.evidenceReference !== collection.evidenceReference) ||
      (input.deadline !== undefined && input.deadline.getTime() !== collection.deadline?.getTime())
    )) throw new ServiceOperationError("Confirmed payment evidence is immutable; use an approved finance correction workflow", 409);
    const repeatedOutcome = collection.status === input.status &&
      (input.amount === undefined || Number(input.amount) === Number(collection.amount)) &&
      (input.currency === undefined || input.currency === collection.currency) &&
      (input.method === undefined || input.method === collection.method) &&
      (input.provider === undefined || input.provider === collection.provider) &&
      (input.notes === undefined || input.notes === collection.notes) &&
      (input.externalReference === undefined || input.externalReference === collection.externalReference) &&
      (input.evidenceReference === undefined || input.evidenceReference === collection.evidenceReference) &&
      (input.deadline === undefined || input.deadline.getTime() === collection.deadline?.getTime());
    if (repeatedOutcome) {
      if (input.status === "verified" && !paymentLocked) await confirmCollectionTx(tx, serviceId, input.actorId, input.status, collection.status);
      return collection;
    }
    if (input.expiryBefore && (!collection.deadline || collection.deadline >= input.expiryBefore ||
        ![COLLECTION_STATUS.PENDING, COLLECTION_STATUS.AWAITING_VALIDATION].includes(collection.status as any))) {
      throw new ServiceOperationError("Collection no longer eligible for expiry", 409);
    }
    const terminal = [COLLECTION_STATUS.CANCELLED, COLLECTION_STATUS.REJECTED, COLLECTION_STATUS.EXPIRED, COLLECTION_STATUS.FAILED, COLLECTION_STATUS.REFUNDED].includes(input.status as any);
    if ([COLLECTION_STATUS.REJECTED, COLLECTION_STATUS.CANCELLED, COLLECTION_STATUS.REFUNDED].includes(input.status as any) && !input.notes?.trim()) throw new ServiceOperationError("A reason is required", 400);
    const [updated] = await tx.update(serviceCollections).set({
      status: input.status, method: input.method || collection.method, provider: input.provider ?? collection.provider,
      amount: input.amount ?? collection.amount, currency: input.currency ?? collection.currency,
      externalReference: input.externalReference ?? collection.externalReference, evidenceReference: input.evidenceReference ?? collection.evidenceReference,
      notes: input.notes ?? collection.notes, deadline: input.deadline || collection.deadline, actorId: input.actorId, submittedAt: input.status === COLLECTION_STATUS.AWAITING_VALIDATION ? new Date() : collection.submittedAt,
      rejectedAt: input.status === COLLECTION_STATUS.REJECTED ? new Date() : collection.rejectedAt,
      expiredAt: input.status === COLLECTION_STATUS.EXPIRED ? new Date() : collection.expiredAt,
      refundedAt: input.status === COLLECTION_STATUS.REFUNDED ? new Date() : collection.refundedAt,
      updatedAt: new Date(),
    }).where(eq(serviceCollections.id, collection.id)).returning();
    if (!paymentLocked && (input.status === COLLECTION_STATUS.VERIFIED || input.status === COLLECTION_STATUS.WAIVED || input.status === COLLECTION_STATUS.DEFERRED)) {
      await confirmCollectionTx(tx, serviceId, input.actorId, input.status, collection.status);
    } else if (collection.status !== input.status) {
      await tx.insert(serviceCollectionEvents).values({ collectionId: collection.id, fromStatus: collection.status, toStatus: input.status, method: input.method || collection.method, provider: input.provider, externalReference: input.externalReference, evidenceReference: input.evidenceReference, notes: input.notes, actorId: input.actorId });
    }
    if (terminal) {
      await releaseReservationsTx(tx, service);
      const recoverable = [COLLECTION_STATUS.CANCELLED, COLLECTION_STATUS.REJECTED, COLLECTION_STATUS.EXPIRED, COLLECTION_STATUS.FAILED, COLLECTION_STATUS.REFUNDED].includes(input.status as any);
      if (recoverable && normalizeServiceStage(service.stage) !== SERVICE_STAGE_V2.FINISHED) {
        const oldAssignmentId = service.assignmentId;
        if (oldAssignmentId) {
          await tx.update(dispatchAssignments).set({ status: "cancelled", updatedAt: new Date() }).where(and(eq(dispatchAssignments.id, oldAssignmentId), inArray(dispatchAssignments.status, ["proposed", "accepted"])));
          await tx.update(operationalServices).set({ stage: SERVICE_STAGE_V2.ON_HOLD, assignmentId: null, exceptionReason: `Collection ${input.status}: ${input.notes || "failure"}`, updatedAt: new Date() }).where(eq(operationalServices.id, serviceId));
          await tx.update(quotes).set({
            assignedMoverProfileId: null, partnerFinalizedAt: null, partnerSelectedAt: null,
            selectedBidId: null, partnerSelectionStatus: "pending",
            status: "dispatch_planning", updatedAt: new Date(),
          }).where(eq(quotes.id, service.quoteId));
          await logTimeline(tx, serviceId, input.actorId, "collection.recovery", {
            note: input.notes || `Collection ${input.status}`,
            metadata: { status: input.status, oldAssignmentId, reason: input.notes || null },
          });
          await tx.insert(quoteActivityLog).values({ quoteId: service.quoteId, actionType: "dispatch.collection_recovery", actorType: "admin", actorId: input.actorId, description: "Collection failure detached assignment for retry", metadata: { serviceId, status: input.status, oldAssignmentId, reason: input.notes || null } });
        } else {
          await tx.update(operationalServices).set({ stage: SERVICE_STAGE_V2.ON_HOLD, exceptionReason: `Collection ${input.status}: ${input.notes || "failure"}`, updatedAt: new Date() }).where(eq(operationalServices.id, serviceId));
        }
      }
    }
    await logTimeline(tx, serviceId, input.actorId, "collection.updated", { metadata: { status: input.status } });
    return updated;
  });
}

export async function expireCollections(now = new Date(), actorId = "system") {
  if (historicalCatchup.enabled) return 0;
  const rows = await db.select({ collection: serviceCollections }).from(serviceCollections).where(and(lt(serviceCollections.deadline, now), inArray(serviceCollections.status, [COLLECTION_STATUS.PENDING, COLLECTION_STATUS.AWAITING_VALIDATION]))).limit(100);
  let expired = 0;
  for (const row of rows) {
    try {
      await updateCollection(row.collection.serviceId, { status: COLLECTION_STATUS.EXPIRED, actorId, notes: "Payment deadline expired", expiryBefore: now });
      expired++;
    } catch (error) {
      if (!(error instanceof ServiceOperationError && error.status === 409)) throw error;
    }
  }
  return expired;
}

let expiryWorkerStarted = false;
let expiryWorkerRunning = false;
export function startCollectionExpiryWorker(intervalMs = 60_000) {
  if (migrationModeEnabled() || process.env.COLLECTION_EXPIRY_APPROVED !== "true") return;
  if (expiryWorkerStarted) return;
  expiryWorkerStarted = true;
  const tick = async () => {
    if (expiryWorkerRunning) return;
    expiryWorkerRunning = true;
    try {
      await (await import("./quoteFinance")).expireQuotePayments();
      await expireCollections(new Date(), "system");
      await (await import("./paidServiceConfirmation")).processServiceConfirmations();
    } catch { console.error("Payment expiry scan failed; will retry without changing payment authority"); }
    finally { expiryWorkerRunning = false; }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  void tick();
}

export async function setChecklist(serviceId: string, key: string, completed: boolean, actorId: string, note?: string, evidenceReference?: string) {
  if (!(SERVICE_CHECKLIST_KEYS as readonly string[]).includes(key)) throw new ServiceOperationError("Unknown checklist item");
  const value = evidenceReference ? `${note || ""}${note ? "\n" : ""}Evidence: ${evidenceReference}` : note || null;
  return db.insert(serviceChecklistItems).values({ serviceId, key, required: true, completed, completedBy: completed ? actorId : null, completedAt: completed ? new Date() : null, note: value }).onConflictDoUpdate({ target: [serviceChecklistItems.serviceId, serviceChecklistItems.key], set: { completed, completedBy: completed ? actorId : null, completedAt: completed ? new Date() : null, note: value, updatedAt: new Date() } }).returning().then(rows => rows[0]);
}

export async function getServiceDetail(serviceId: string) {
  const service = await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, serviceId) });
  if (!service) return null;
  const [collection, checklist, timeline, feedback, quote, assignment, offerRevisions, customerDecisions] = await Promise.all([
    db.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, serviceId) }),
    db.select().from(serviceChecklistItems).where(eq(serviceChecklistItems.serviceId, serviceId)).orderBy(serviceChecklistItems.key),
    db.select().from(serviceTimelineEvents).where(eq(serviceTimelineEvents.serviceId, serviceId)).orderBy(desc(serviceTimelineEvents.createdAt)),
    db.query.serviceFeedbackRequests.findFirst({ where: eq(serviceFeedbackRequests.serviceId, serviceId) }).catch(() => undefined),
    db.query.quotes.findFirst({ where: eq(quotes.id, service.quoteId) }),
    service.assignmentId ? db.query.dispatchAssignments.findFirst({ where: eq(dispatchAssignments.id, service.assignmentId) }) : Promise.resolve(undefined),
    db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, service.quoteId)).orderBy(desc(quoteOfferRevisions.version)),
    db.select().from(quoteCustomerDecisions).where(eq(quoteCustomerDecisions.quoteId, service.quoteId)).orderBy(desc(quoteCustomerDecisions.createdAt)),
  ]);
  const customer = service.customerId ? await db.query.users.findFirst({ where: eq(users.id, service.customerId) }) : undefined;
  const resources = assignment ? await db.select({ vehicle: partnerVehicles }).from(assignmentVehicles).innerJoin(partnerVehicles, eq(assignmentVehicles.vehicleId, partnerVehicles.id)).where(eq(assignmentVehicles.assignmentId, assignment.id)) : [];
  const personnel = assignment ? await db.select({ id: partnerCrews.id, name: partnerCrews.name, role: partnerCrews.role })
    .from(assignmentCrews).innerJoin(partnerCrews, eq(assignmentCrews.crewId, partnerCrews.id))
    .where(eq(assignmentCrews.assignmentId, assignment.id)) : [];
  const mover = assignment ? await db.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, assignment.moverProfileId),
    columns: { id: true, companyName: true } }) : null;
  // Optional evidence stores: an absent installation is reported as unavailable
  // rather than failing the service read or looking like an empty history.
  const { serviceConfirmationReadReady, serviceAdjustmentReadReady } = await import("./serviceDetailReadSchema");
  const [confirmationAvailable, adjustmentsAvailable] = await Promise.all([serviceConfirmationReadReady(), serviceAdjustmentReadReady()]);
  const unavailable = [...(confirmationAvailable ? [] : ["confirmation_evidence"]), ...(adjustmentsAvailable ? [] : ["price_adjustments"])];
  const confirmation = confirmationAvailable
    ? await db.query.serviceConfirmations.findFirst({ where: eq(serviceConfirmations.serviceId, serviceId) }) : undefined;
  const currentReservation = await (await import("./paidServiceReservations")).currentPaidReservation(db, service);
  const vehicleReservations = assignment ? await db.select().from(assignmentReservations)
    .where(eq(assignmentReservations.assignmentId, assignment.id)) : [];
  const personnelReservations = assignment ? await db.select().from(crewAssignmentReservations)
    .where(eq(crewAssignmentReservations.assignmentId, assignment.id)) : [];
  const sourcingAvailable = !quote?.sourcingRequired || await (await import("./sourcingReadSchema")).sourcingReadSchemaReady();
  const sourcing = quote?.sourcingRequired && sourcingAvailable
    ? await (await import("./quoteSourcing")).currentSourcing(db, service.quoteId) : null;
  const sourcingMover = sourcing ? await db.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, sourcing.moverProfileId),
    columns: { companyName: true } }) : null;
  const fulfillment = {
    sourcingAvailable,
    route: (service.snapshot as any)?.commercialTerms?.snapshot?.fulfillment?.mode === "deferred_mover"
      ? "manual" : sourcing?.method || quote?.finalReview?.sourcingRoute || null,
    commitment: sourcing ? { id: sourcing.id, moverProfileId: sourcing.moverProfileId, companyName: sourcingMover?.companyName || null, status: sourcing.status,
      startsAt: sourcing.startsAt, endsAt: sourcing.endsAt, timezone: sourcing.timezone, validUntil: sourcing.validUntil } : null,
    currentReservation, vehicleReservations, personnelReservations,
    originalReservation: confirmation?.reservation || null, originalReservationAvailable: confirmationAvailable,
  };
  let readiness = "incomplete";
  const paymentDeadline = collection?.deadline || null;
  // Legacy collections are retained for financial history, not service-stage
  // blockers. Payment is handled before handoff and through quote Finance.
  const alerts: string[] = [];
  const completion = await db.query.quoteServiceCompletions.findFirst({ where: eq(quoteServiceCompletions.serviceId, serviceId) });
  const preparation = await db.transaction(async tx => {
    const { readinessReport } = await import("./serviceExecution");
    return readinessReport(tx, service, quote);
  });
  const physicalCompletion = await db.query.servicePhysicalCompletions.findFirst({ where: eq(servicePhysicalCompletions.serviceId, serviceId) });
  const amendments = adjustmentsAvailable
    ? await (await import("./quoteAdjustments")).getQuoteAdjustments(service.quoteId)
    : { items: [], ledger: null, reconciliationRequired: false, pending: null, unavailable: true };
  readiness = preparation.ready ? "ready" : "incomplete";
  if (!preparation.ready && !physicalCompletion) alerts.push("Current Operations and Customer Care approvals required");
  // Time passing is not an administrative return to Operations. Retain the
  // explicit ready placement when only the operating window has elapsed, but
  // keep readiness false and departure guarded. Changed evidence still demotes.
  const readinessBlockers = [...preparation.teams.operations.blockers, ...preparation.teams.cx.blockers];
  const waitingPastWindow = preparation.operationsReview?.approved && preparation.handoffAvailable &&
    readinessBlockers.includes("expired_operating_window") &&
    readinessBlockers.every(blocker => blocker === "expired_operating_window");
  const displayedStage = service.stage === "ready_for_service" && preparation.preparationWorkflow && !preparation.ready &&
    !preparation.departedAt && !waitingPastWindow
    ? preparation.operationsReview?.submitted ? "operations_preparing" : "preparing" : service.stage;
  if (confirmation) {
    if (preparation.workingDetails?.allocation?.method !== "manual" && currentReservation.status === "pending_operations")
      alerts.push("Paid booking: Operations must resolve resource assignment");
    if (confirmation.status !== "provider_accepted") alerts.push(`Customer confirmation: ${confirmation.status}`);
  }
  // Legacy omissions and differences from the frozen agreement are reference
  // information. Real current-schedule blockers remain in preparation readiness.
  const currentAppointment = preparation.currentAppointment;
  const survey = await serviceSurveyProjection(serviceId);
  const queueFields = {
    quoteId: service.quoteId, quoteNumber: quote?.quoteNumber || (service.snapshot as any)?.quoteNumber || null,
    customerName: (service.snapshot as any)?.contact?.name || null,
    customerEmail: (service.snapshot as any)?.contact?.email || null,
    moveDate: (service.snapshot as any)?.moveDate || null,
  };
  return {
    actualTrucks: actualTrucksView(timeline), survey,
    preparation, currentAppointment, physicalCompletion, completion, amendments, unavailable,
    lifecycle: { ...serviceLifecycleForRecord({ ...service, stage: displayedStage }),
      operationsApproval: preparation.teams.operations.approval, cxApproval: preparation.teams.cx.approval },
    service: { ...service, survey, currentAppointment, fulfillment, unavailable, stage: displayedStage, lifecycle: serviceLifecycleForRecord({ ...service, stage: displayedStage }), ...queueFields, quote, customer, collection, checklist, assignment, mover, resources, personnel, readinessStatus: readiness, paymentDeadline, alerts },
    quote, customer, collection, checklist, assignment, resources, readinessStatus: readiness, paymentDeadline, alerts, timeline, feedback, offerRevisions, customerDecisions,
  };
}

/** Aggregate-only compatibility report; no allocation or history mutation. */
export async function serviceNumberCompatibility() {
  const result = await db.execute(sql`select count(*)::int as total,
    count(service_number)::int as numbered,
    count(*) filter (where service_number is null)::int as historical_unnumbered
    from operational_services`);
  const guard = await db.execute(sql`select exists(select 1 from pg_trigger
    where tgrelid = 'operational_services'::regclass and tgname = 'operational_service_number_guard'
    and tgenabled = 'O' and not tgisinternal) as installed,
    to_regclass('public.operational_service_number_seq') is not null as sequence_installed`);
  return { ...result.rows[0], ...guard.rows[0], automaticHistoricalAssignment: false };
}

export async function listOperationalServices(input: { quoteId?: string; view?: string; search?: string }) {
  const rows = await db.select().from(operationalServices)
    .where(input.quoteId ? eq(operationalServices.quoteId, input.quoteId) : undefined)
    .orderBy(desc(operationalServices.updatedAt));
  const details = await Promise.all(rows.map(row => getServiceDetail(row.id)));
  const now = new Date();
  return details.filter((detail): detail is NonNullable<typeof detail> => !!detail).filter(detail => {
    const stage = normalizeServiceStage(detail.service.stage);
    const appointment = detail.currentAppointment;
    const date = appointment.valid ? new Date(appointment.serviceStart) : null;
    const timezone = appointment.timezone;
    const today = date && timezone && isValidTimezone(timezone) && Number.isFinite(date.getTime())
      ? dayInZone(date, timezone) === dayInZone(now, timezone) : false;
    const view = input.view || "all";
    const matchView = view === "all"
      || (view === "upcoming" && !!date && date >= now)
      || (view === "today" && !!today)
      || (["preparing", "operations_preparing", "ready_for_service", "service_performed", "closed"].includes(view)
        ? view === detail.lifecycle.stage : view === stage);
    const text = JSON.stringify({ serviceNumber: detail.service.serviceNumber, snapshot: detail.service.snapshot, customer: detail.customer, quote: detail.quote }).toLowerCase();
    return matchView && (!input.search || text.includes(input.search.toLowerCase()));
  }).map(detail => detail.service);
}

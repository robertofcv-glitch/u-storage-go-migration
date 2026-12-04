import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { db, inQuoteCommercialTransaction } from "../db";
import { quotes, quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions, operationalServices, serviceCollections, adminPermissions,
   quoteAuditEvents, quoteBusinessActions, quoteStatusHistory, quoteCancellationAuthorizations, quoteActivityLog, users, userRoles, quoteAdditionalChargeReceipts, quoteServiceCompletions, quoteCancellations, servicePhysicalCompletions } from "@shared/schema";
import { getPlatformAdminAccess } from "../authMiddleware";
import { COMMERCIAL_STAGES, classifyHistoricalQuote, hasFullVerifiedPayment, transitionBlockedReason,
  type CommercialStage } from "@shared/quoteLifecycle";
import { commercialReadSchemaReady } from "./quoteReadSchema";
import { MANUAL_LOSS_REASONS } from "@shared/quoteFinance";
import { administrativelyAdvanced, administrativeWorkStage } from "@shared/quoteAdministrativeProgression";
import { manualLossCapability } from "../manualLossGuardInstall";
import type { ReopenReadiness, ReopenHold } from "@shared/quoteReopening";

export async function quoteReopeningReadiness(tx: any, quote: any): Promise<ReopenReadiness> {
  await requireCommercialCommandSetup(tx);
  const e = await commercialEvidence(tx, quote);
  const stage = classifyHistoricalQuote(quote, e).stage;
  const holds: ReopenHold[] = [];
  if (!["sent", "lost"].includes(stage) && !administrativelyAdvanced(quote)) holds.push({ code: "stage" });
  if (e.hasFundsOrUncertainty) holds.push({ code: "funds" });
  if (e.service || quote.commercialConfirmedAt || e.hasOutcomeEvidence) holds.push({ code: "service" });
  holds.push(...await (await import("./finalOffers")).finalOfferRetirementHolds(tx, quote));
  if (await (await import("./quoteSourcing")).sourcingRetirementBlocked(tx, quote)) holds.push({ code: "sourcing" });
  return { version: quote.commercialVersion, offerRevisionId: e.offer?.id || null, ready: holds.length === 0, holds };
}

export class QuoteLifecycleError extends Error {
  constructor(message: string, public status = 409, public details?: Record<string, unknown>) { super(message); }
}

async function requireCommercialCommandSetup(tx: any) {
  const setup = await tx.execute(sql`SELECT
    to_regclass('public.quote_business_actions') IS NOT NULL
    AND to_regclass('public.quote_audit_events') IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM (VALUES ('guard_quote_commercial'), ('quote_durable_audit')) required(name)
      WHERE NOT EXISTS (
        SELECT 1 FROM pg_trigger t WHERE t.tgrelid=to_regclass('public.quotes')
          AND t.tgname=required.name AND t.tgenabled='O' AND NOT t.tgisinternal
      )
    ) AS ready`);
  if (setup.rows[0]?.ready !== true)
    throw new QuoteLifecycleError("Review setup is incomplete. No changes were saved.", 503, {
      code: "COMMERCIAL_REVIEW_SETUP_REQUIRED",
    });
}

/** Shared read-only projection; never mutate or reconcile historical records. */
export async function commercialQuoteState(quote: any) {
  return (await commercialQuoteReadProjection(quote)).commercialState;
}

/** Workflow placement is separate from evidence readiness. Submitted records
 * without a formal stage start in Nueva even during an optional schema outage.
 * This is not evidence of no obligations; downstream commercial commands remain strict.
 */
export async function commercialQuoteReadProjection(quote: any, schemaReady?: boolean) {
   const needsEvidence = quote.commercialStage === "completed" || (!quote.isPartial && quote.commercialStage !== "draft" &&
     !COMMERCIAL_STAGES.includes(quote.commercialStage));
   let available = !needsEvidence;
   let evidence: any = { currentSend: false, fullyPaid: false, previouslyConfirmed: !!quote.commercialConfirmedAt };
   if (needsEvidence) {
     try {
       available = schemaReady ?? await commercialReadSchemaReady();
       if (available) evidence = await commercialEvidence(db, quote);
     } catch {
       // Optional verification is not the core workflow read. Never report its
       // absence as proof that financial or operational obligations do not exist.
       available = false;
     }
   }
  const classification = classifyHistoricalQuote(quote, evidence);
  return {
    commercialState: classification.stage,
    advancedWithoutSending: administrativelyAdvanced(quote) && quote.commercialStage !== "sent",
    commercialEvidenceUnavailable: needsEvidence && !available,
    commercialEvidenceConflict: classification.stage === "needs_review",
    commercialClassificationFallback: needsEvidence && !!classification.fallback,
  };
}

export async function commercialEvidence(tx: any, quote: any) {
  const [offer] = await tx.select().from(quoteOfferRevisions)
    .where(and(eq(quoteOfferRevisions.quoteId, quote.id), eq(quoteOfferRevisions.version, quote.priceProposalVersion)))
    .orderBy(desc(quoteOfferRevisions.version)).limit(1);
  const send = offer ? await tx.query.quoteCustomerDecisions.findFirst({ where: and(
    eq(quoteCustomerDecisions.quoteId, quote.id), eq(quoteCustomerDecisions.offerRevisionId, offer.id),
    inArray(quoteCustomerDecisions.decision, ["offer_sent", "offer_resent"]),
  ) }) : null;
  const service = await tx.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, quote.id) });
   const completion = await tx.query.quoteServiceCompletions.findFirst({
    where: eq(quoteServiceCompletions.quoteId, quote.id),
   });
   const cancellation = await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, quote.id) });
   const historicalSend = await tx.query.quoteCustomerDecisions.findFirst({ where: and(
     eq(quoteCustomerDecisions.quoteId, quote.id), inArray(quoteCustomerDecisions.decision, ["offer_sent", "offer_resent"]),
   ) });
   const frozenOffer = await tx.query.quoteOfferRevisions.findFirst({ where: and(
     eq(quoteOfferRevisions.quoteId, quote.id), sql`${quoteOfferRevisions.snapshot} is not null`,
   ) });
  const physical = completion ? await tx.query.servicePhysicalCompletions.findFirst({
    where: eq(servicePhysicalCompletions.serviceId, completion.serviceId),
  }) : null;
  const collection = service ? await tx.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, service.id) }) : null;
  const finalState = offer?.snapshot ? await tx.query.quoteFinalOfferStates.findFirst({
    where: eq(quoteFinalOfferStates.offerRevisionId, offer.id),
  }) : null;
  const ledger = await (await import("./quoteFinance")).quoteLedgerEvidence(tx, quote, offer);
  const additionalFunds = await tx.query.quoteAdditionalChargeReceipts.findFirst({ where: eq(quoteAdditionalChargeReceipts.quoteId, quote.id) });
  return {
    currentSend: !!send && !!offer && (!offer.snapshot || (!!finalState?.acceptedAt && !finalState.supersededAt &&
      finalState.providerEvidence?.offerRevisionId === offer.id && finalState.providerEvidence?.recipient === offer.snapshot.quote.contactEmail)) &&
      String(offer.amount) === String(quote.priceProposalAmount) && offer.currency === quote.priceProposalCurrency,
    fullyPaid: offer?.snapshot ? ledger.fullyPaid : !!offer && collection?.offerRevisionId === offer.id && hasFullVerifiedPayment(quote, collection),
    acceptanceFromPayment: ledger.acceptanceFromPayment,
    // A receipt awaiting validation, refunded/reversed money or a partially paid
    // legacy collection is not an unpaid opportunity that sales may discard.
    hasFundsOrUncertainty: !!additionalFunds || ledger.hasReversal || ledger.totals.hasFunds || (!!collection && (["verified", "awaiting_validation", "refunded", "deferred", "waived"].includes(collection.status) || !!collection.verifiedAt)),
    offer, collection, service, hasSentCommitment: !!historicalSend, hasFrozenOffer: !!frozenOffer,
    hasOutcomeEvidence: !!completion || !!cancellation,
    cancelled: cancellation?.status === "cancelled",
    previouslyConfirmed: !!quote.commercialConfirmedAt,
    successfulServiceCompletion: !!completion && !!physical && physical.quoteId === quote.id &&
      physical.actorId === completion.actorId && physical.evidenceReference === completion.evidenceReference &&
      +new Date(physical.completedAt) === +new Date(completion.completedAt) &&
      completion.serviceId === service?.id && !!quote.commercialConfirmedAt &&
      service?.stage === "service_performed" && !!service.finishedAt && !!service.completedAt && !!completion.actorId && !!completion.evidenceReference,
  };
}

export async function setAuditActor(tx: any, actorId: string | null, reason?: string) {
  await tx.execute(sql`select set_config('app.quote_actor', ${actorId || ""}, true),
    set_config('app.quote_reason', ${reason || ""}, true)`);
}

/** Review entry is not controlled reopening. A pre-entry frozen revision must
 * stay locked, even though the workflow now says under_review. Normal offers
 * prepared after an ordinary claim are not locked by this transition policy. */
export async function retainedReviewOfferLocked(tx: any, quote: any): Promise<boolean> {
  const claim = await tx.query.quoteActivityLog.findFirst({ where: and(
    eq(quoteActivityLog.quoteId, quote.id), eq(quoteActivityLog.actionType, "claim_to_review"),
  ), orderBy: desc(quoteActivityLog.createdAt) });
  const throughVersion = claim?.metadata?.retainedOfferThroughVersion;
  if (!Number.isSafeInteger(throughVersion)) return false;
  const retained = await tx.select().from(quoteOfferRevisions).where(and(
    eq(quoteOfferRevisions.quoteId, quote.id),
    sql`(${quoteOfferRevisions.version} <= ${throughVersion} OR coalesce(${quoteOfferRevisions.preparedAt}, ${quoteOfferRevisions.sentAt}) <=
      (select created_at from quote_activity_log where id = ${claim.id}))`,
    sql`${quoteOfferRevisions.snapshot} is not null`,
  ));
  for (const offer of retained) {
    const state = await tx.query.quoteFinalOfferStates.findFirst({
      where: eq(quoteFinalOfferStates.offerRevisionId, offer.id),
    });
    if (!state?.supersededAt) return true;
  }
  return false;
}

/** Called only inside the locked, readiness-validated operational perform command.
 * Physical performance and commercial closure commit or roll back together.
 * Feedback and execution receipts remain owned by the operational command.
 */
export async function closeQuoteFromPhysicalPerformanceTx(tx: any, quote: any, performance: any) {
  if (quote.commercialStage !== "confirmed" || !quote.commercialConfirmedAt ||
      performance.quoteId !== quote.id || !performance.evidenceReference?.trim())
    throw new QuoteLifecycleError("Successful completion requires the previously confirmed linked quote");
  if (await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, quote.id) }))
    throw new QuoteLifecycleError("Cancellation is pending; resolve it before completion");
  await setAuditActor(tx, performance.actorId, "successful_service_completion");
  const [completion] = await tx.insert(quoteServiceCompletions).values({
    quoteId: quote.id, serviceId: performance.serviceId, actorId: performance.actorId,
    completedAt: performance.completedAt, evidenceReference: performance.evidenceReference,
  }).returning();
  await tx.update(quotes).set({ commercialStage: "completed", workflowStatus: "completed", updatedAt: performance.completedAt })
    .where(eq(quotes.id, quote.id));
  await tx.insert(quoteStatusHistory).values({ quoteId: quote.id, fromStatus: "confirmed", toStatus: "completed",
    actorId: performance.actorId, actorType: "admin", note: "successful_service_completion" });
  await tx.insert(quoteActivityLog).values({ quoteId: quote.id, actorId: performance.actorId, actorType: "admin",
    actionType: "service.commercial_completed", description: "Linked service successfully completed",
    descriptionEs: "Servicio vinculado realizado exitosamente",
    metadata: { serviceId: performance.serviceId, completionId: completion.id, physicalCompletionId: performance.id } });
  return completion;
}

export async function applyCommercialStage(tx: any, quote: any, to: CommercialStage, actorId: string | null, reason?: string, startedLoss = false) {
  const evidence = await commercialEvidence(tx, quote);
  const from = classifyHistoricalQuote(quote, evidence).stage;
  // The dedicated loss path may bypass the submission prerequisite, not the
  // remaining funds/reason checks. This changes no persisted stage or evidence.
  const lossFrom = startedLoss && actorId && from === "draft" && to === "lost" ? "submitted_new" : from;
  const blocked = transitionBlockedReason(lossFrom, to, { ...evidence, reason });
  if (blocked) throw new QuoteLifecycleError(blocked);
  await setAuditActor(tx, actorId, reason);
  const [updated] = await tx.update(quotes).set({
    commercialStage: to,
    workflowStatus: to === "confirmed" ? "closed_won" : to === "lost" ? "closed_lost" : to,
    ...(["cancelled", "lost"].includes(to) ? { commercialClosedReason: reason } : {}),
    updatedAt: new Date(),
  }).where(and(eq(quotes.id, quote.id), eq(quotes.commercialVersion, quote.commercialVersion))).returning();
  if (!updated) throw new QuoteLifecycleError("Quote changed; reload before retrying");
  await tx.insert(quoteStatusHistory).values({ quoteId: quote.id, fromStatus: from, toStatus: to,
    actorType: actorId ? "admin" : "system", actorId, note: reason || null });
  return updated;
}

export async function eligibleQuoteOwners() {
  const candidates = await db.select({ id: users.id, fullName: users.fullName }).from(users).where(and(
    eq(users.isActive, true),
    sql`exists (select 1 from user_roles ur where ur.user_id = ${users.id}
      and ur.is_active = true and ur.role not in ('client', 'mover'))`,
  ));
  const eligible = await Promise.all(candidates.map(async user => {
    const roles = await db.select({ role: userRoles.role }).from(userRoles).where(and(
      eq(userRoles.userId, user.id), eq(userRoles.isActive, true)));
    // Eligibility may use any one complete policy. This is not actor authority
    // and never unions modules/actions from separate assigned roles.
    for (const { role } of roles) {
      const access = await getPlatformAdminAccess(user.id, role);
      if (access.activePlatformRole && (access.effectivePermissions.includes("*") ||
        access.effectivePermissions.includes("module:quotes") && access.effectivePermissions.includes("action:quotes:manage"))) return user;
    }
    return null;
  }));
  return eligible.filter((u): u is NonNullable<typeof u> => !!u);
}

export async function quoteCommand(input: {
  quoteId: string; actorId: string; expectedVersion: number; key: string;
  command: "transition" | "assign" | "claim_review" | "close_lost" | "reopen" | "cancel_paid" | "followup"; toStage?: CommercialStage; ownerId?: string | null; reason: string; authorizationId?: string;
  reasonCode?: string;
  offerRevisionId?: string;
  expectedOfferRevisionId?: string | null;
  acknowledgeWarnings?: boolean;
  channel?: "email" | "phone" | "sms" | "whatsapp"; evidenceReference?: string;
}, activeRole?: string | null) {
  const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  // Stage, owner and follow-up commands have their own bounded writer. Do not
  // release capture, payment, outbound or general application writes.
  return inQuoteCommercialTransaction(async tx => {
    // Replay is not a permission grant to an inactive or demoted operator.
    {
      const actor = await tx.query.users.findFirst({ where: eq(users.id, input.actorId) });
      const { resolvePlatformContext } = await import("../platformAccessPolicy");
      const { access } = await resolvePlatformContext(input.actorId, activeRole, tx);
      if (!actor?.isActive || !access.activePlatformRole || !(access.effectivePermissions.includes("*") ||
        (access.effectivePermissions.includes("module:quotes") && access.effectivePermissions.includes("action:quotes:manage"))))
        throw new QuoteLifecycleError("Active quote-management capability is required", 403);
      await requireCommercialCommandSetup(tx);
    }
    const withOwner = async (result: any) => input.command === "claim_review" ? { ...result, owner: await tx.query.users.findFirst({
      where: eq(users.id, result.followUpOwnerId), columns: { id: true, fullName: true, email: true },
    }) } : result;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + input.quoteId}, 0))`);
    // Replays still require the booking capability, not merely quote access.
    if (input.command === "transition" && input.toStage === "confirmed" && !input.acknowledgeWarnings)
      await (await import("./quoteFinance")).requireFinanceAuthority(input.actorId, "verify", tx);
    const previous = await tx.query.quoteBusinessActions.findFirst({ where: and(
      eq(quoteBusinessActions.quoteId, input.quoteId), eq(quoteBusinessActions.key, input.key),
    ) });
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new QuoteLifecycleError("Idempotency key already used for a different action");
      return withOwner(previous.result);
    }
    let quote = (await tx.select().from(quotes).where(eq(quotes.id, input.quoteId)).for("update"))[0];
    if (!quote) throw new QuoteLifecycleError("Quote not found", 404);
    const owner = quote.followUpOwnerId ? await tx.query.users.findFirst({ where: eq(users.id, quote.followUpOwnerId),
      columns: { id: true, fullName: true, email: true } }) : null;
    const conflict = () => new QuoteLifecycleError("Quote changed; reload before retrying", 409, {
      currentOwner: owner, commercialVersion: quote.commercialVersion, commercialStage: quote.commercialStage,
    });
    if (quote.commercialVersion !== input.expectedVersion) throw conflict();
    await setAuditActor(tx, input.actorId, input.reason);
    let result: any;
    let service: { id: string; serviceNumber: string | null } | undefined;
    if (input.command === "close_lost") {
      if (!(MANUAL_LOSS_REASONS as readonly string[]).includes(input.reasonCode || "") ||
          !input.reason?.trim() || input.reason.trim().length > 2000)
        throw new QuoteLifecycleError("A preset loss category and case-specific explanation are required", 400);
      if (input.acknowledgeWarnings) {
        const closed = await (await import("./quoteAdvisoryProgression")).recordAdvisoryOutcome(
          tx, quote, input.actorId, "lost", input.reason,
          "Cierre administrativo; los pagos, enlaces y obligaciones existentes se conservan para revisión.", input.reasonCode);
        result = closed.quote;
      } else {
       const capability = await manualLossCapability(tx);
       if (!capability.ready)
         throw new QuoteLifecycleError(capability.code === "LOSS_SETUP_REQUIRED"
           ? "Loss closure setup is incomplete. No changes were saved."
           : "Loss closure guards require repair. No changes were saved.", 503, { code: capability.code });
      await tx.execute(sql`select set_config('app.quote_manual_loss', ${quote.id}, true),
        set_config('app.quote_loss_explanation', ${input.reason.trim()}, true)`);
      const { closeLost } = await import("./quoteFinance");
      result = await closeLost(tx, quote, input.actorId, input.reasonCode!, input.reason.trim());
      }
    } else if (input.command === "followup") {
      if (!input.reason.trim() || !input.channel || !input.evidenceReference?.trim())
        throw new QuoteLifecycleError("Follow-up needs channel, outcome and contact evidence", 400);
      // Lifecycle-wide notes do not replace the revision-scoped, evidence-gated
      // attempts required by Finance to close an expired unpaid offer.
      await tx.insert(quoteActivityLog).values({
        quoteId: quote.id, actorId: input.actorId, actorType: "admin", actionType: "followup",
        description: `Follow-up (${input.channel}): ${input.reason.trim()}`,
        descriptionEs: `Seguimiento (${input.channel}): ${input.reason.trim()}`,
        metadata: { channel: input.channel, evidenceReference: input.evidenceReference.trim(), commercialStage: quote.commercialStage },
      });
      result = quote;
    } else if (input.command === "claim_review") {
      let classification = classifyHistoricalQuote(quote, {
        currentSend: false, fullyPaid: false, previouslyConfirmed: !!quote.commercialConfirmedAt,
      });
      if (classification.fallback) {
        // Preserve positively verified historical stages when evidence can be
        // read, but optional verification must never be required to claim Nueva.
        // A savepoint prevents a failed optional SELECT aborting the core write.
        try {
          classification = await tx.transaction(async optional =>
            classifyHistoricalQuote(quote, await commercialEvidence(optional, quote)));
        } catch { /* unresolved Nueva remains claimable; downstream checks stay strict */ }
      }
      if (quote.isPartial || classification.stage !== "submitted_new")
        throw new QuoteLifecycleError("Only a verified submitted New quote can be claimed for review", 409, {
          currentOwner: owner, commercialVersion: quote.commercialVersion, commercialStage: quote.commercialStage,
        });
      if (classification.fallback) {
        // Explicit command only: keep the legacy workflow/timestamps intact,
        // and never append a submission/conversion event.
        await tx.execute(sql`select set_config('app.quote_initialize_unresolved', ${quote.id}, true)`);
        const [initialized] = await tx.update(quotes).set({ commercialStage: "submitted_new" })
          .where(and(eq(quotes.id, quote.id), eq(quotes.commercialVersion, input.expectedVersion))).returning();
        if (!initialized) throw conflict();
        await tx.insert(quoteActivityLog).values({ quoteId: quote.id, actorId: input.actorId, actorType: "admin",
          actionType: "commercial.classification_initialized", description: "Unresolved workflow initialized for intake review",
          descriptionEs: "Flujo sin resolver inicializado para revisión de entrada",
          metadata: { originalCommercialStage: quote.commercialStage, originalWorkflowStatus: quote.workflowStatus,
            classification: "submitted_new", initializedVersion: initialized.commercialVersion, reason: classification.reason } });
        quote = initialized;
      }
      // One write preserves a complete before/after audit image.
      [result] = await tx.update(quotes).set({
        followUpOwnerId: input.actorId, commercialStage: "under_review", workflowStatus: "under_review", updatedAt: new Date(),
      }).where(and(eq(quotes.id, quote.id), eq(quotes.commercialVersion, quote.commercialVersion),
        eq(quotes.commercialStage, "submitted_new"), sql`${quotes.isPartial} is not true`)).returning();
      if (!result) throw conflict();
      await tx.insert(quoteStatusHistory).values({ quoteId: quote.id, fromStatus: "submitted_new", toStatus: "under_review",
        actorType: "admin", actorId: input.actorId, note: input.reason });
      await tx.insert(quoteActivityLog).values({ quoteId: quote.id, actorId: input.actorId, actorType: "admin",
        actionType: "claim_to_review", description: "Request claimed for review", descriptionEs: "Solicitud tomada para revisión",
        metadata: { previousOwnerId: quote.followUpOwnerId, followUpOwnerId: input.actorId, reason: input.reason,
           fromStage: "submitted_new", toStage: "under_review",
           retainedOfferThroughVersion: Number.isSafeInteger(quote.priceProposalVersion) ? quote.priceProposalVersion : 0 } });
    } else if (input.command === "assign") {
      if (input.ownerId && !(await eligibleQuoteOwners()).some(u => u.id === input.ownerId))
        throw new QuoteLifecycleError("Owner must be an active admin with quote access", 400);
      [result] = await tx.update(quotes).set({ followUpOwnerId: input.ownerId || null, updatedAt: new Date() })
        .where(eq(quotes.id, quote.id)).returning();
      if (quote.followUpOwnerId !== (input.ownerId || null)) {
        await tx.insert(quoteActivityLog).values({
          quoteId: quote.id, actorId: input.actorId, actorType: "admin", actionType: "follow_up_assigned",
          description: "Follow-up ownership changed",
          metadata: { previousOwnerId: quote.followUpOwnerId, followUpOwnerId: input.ownerId || null, reason: input.reason },
        });
      }
    } else if (input.command === "reopen") {
      const e = await commercialEvidence(tx, quote);
      if (input.offerRevisionId && input.offerRevisionId !== e.offer?.id) throw conflict();
      if (input.expectedOfferRevisionId !== undefined && input.expectedOfferRevisionId !== (e.offer?.id || null)) throw conflict();
      const stage = classifyHistoricalQuote(quote, e).stage;
      if (!["sent", "lost"].includes(stage) && !administrativelyAdvanced(quote)) throw new QuoteLifecycleError("Only unpaid sent or lost opportunities may be reopened; cancelled paid obligations cannot reopen");
      if (e.hasFundsOrUncertainty || e.service || quote.commercialConfirmedAt || e.hasOutcomeEvidence) throw new QuoteLifecycleError("Financial or operational obligations must be resolved before reopening");
      if (!input.reason.trim()) throw new QuoteLifecycleError("A reopening reason is required", 400);
      const reopenStage = quote.isPartial ? "draft" : "under_review";
      if (quote.isPartial) {
        const { startedQuoteLossGuardReady } = await import("../startedQuoteLossGuard");
        if (!await startedQuoteLossGuardReady(tx))
          throw new QuoteLifecycleError("Started loss closure setup is incomplete. No changes were saved.", 503, { code: "LOSS_SETUP_REQUIRED" });
        await tx.execute(sql`select set_config('app.quote_reopen_started', ${quote.id}, true)`);
      }
      const { supersedeFinalOffers } = await import("./finalOffers");
      await supersedeFinalOffers(tx, quote);
      // Active unaccepted sourcing is retired with the guarded loss helper; accepted terms or live
      // assignments stop the requote and need Operations reconciliation. Bid history is retained.
      const { retireUnacceptedSourcingForLoss, SourcingError } = await import("./quoteSourcing");
      try { await retireUnacceptedSourcingForLoss(tx, quote, input.actorId, "requote"); }
      catch (error) {
        if (error instanceof SourcingError) throw new QuoteLifecycleError(
          error.message.replace("before Lost", "before returning to review"), error.status);
        throw error;
      }
      [result] = await tx.update(quotes).set({
        commercialStage: reopenStage, workflowStatus: reopenStage,
        finalReview: { ...(quote.finalReview || {}), administrativeProgression: null, administrativeOutcome: null, manualSendConfirmationRequired: false },
        priceProposalVersion: sql`${quotes.priceProposalVersion} + 1`, priceProposalAmount: null,
        priceProposedAt: null, priceClientResponse: null, priceClientRespondedAt: null,
        quoteReviewVersion: sql`${quotes.quoteReviewVersion} + 1`, updatedAt: new Date(),
      }).where(eq(quotes.id, quote.id)).returning();
      await tx.insert(quoteStatusHistory).values({ quoteId: quote.id, fromStatus: stage, toStatus: reopenStage, actorType: "admin", actorId: input.actorId, note: input.reason });
      await tx.insert(quoteActivityLog).values({ quoteId: quote.id, actorId: input.actorId, actorType: "admin",
        actionType: "commercial.reopened", description: quote.isPartial ? "Unsubmitted opportunity reopened for capture" : "Unpaid opportunity reactivated for review",
        descriptionEs: quote.isPartial ? "Oportunidad sin enviar reabierta para completar captura" : "Oportunidad sin pagos reactivada para revisión",
        metadata: { previousState: stage, reason: input.reason, invalidatedOfferVersion: quote.priceProposalVersion } });
    } else if (input.command === "cancel_paid") {
      throw new QuoteLifecycleError("Use the policy-calculated cancellation and refund workflow");
    } else {
      if (!input.toStage) throw new QuoteLifecycleError("Target stage is required", 400);
      if (input.toStage === "under_review" && classifyHistoricalQuote(quote, await commercialEvidence(tx, quote)).stage === "submitted_new")
        throw new QuoteLifecycleError("Use claim-to-review to take responsibility and begin review atomically");
      if (input.toStage === "confirmed") {
        const { confirmBookingTx, confirmationBlocker, requireFinanceAuthority } = await import("./quoteFinance");
        let warning: string | null = null;
        if (input.acknowledgeWarnings) {
          try { warning = await tx.transaction((optional: any) => confirmationBlocker(optional, quote)); }
          catch { warning = "No se pudo verificar el pago o los requisitos. El avance no los acredita."; }
          if (!warning) {
            try { await requireFinanceAuthority(input.actorId, "verify", tx); }
            catch { warning = "Avance administrativo; la confirmación financiera se conserva por separado."; }
          }
        }
        let booking;
        if (input.acknowledgeWarnings) {
          if (!warning) {
            try { booking = await tx.transaction((optional: any) =>
              confirmBookingTx(optional, quote, input.actorId, input.offerRevisionId, input.reason)); }
            catch { warning = "La reserva financiera requiere revisión; el avance administrativo no acredita pago ni aceptación."; }
          }
          if (!booking) booking = await (await import("./quoteAdvisoryProgression")).recordAdvisoryOutcome(
            tx, quote, input.actorId, "confirmed", input.reason, warning!);
        } else booking = await confirmBookingTx(tx, quote, input.actorId, input.offerRevisionId, input.reason);
        result = booking.quote;
        service = booking.service ? { id: booking.service.id, serviceNumber: booking.service.serviceNumber } : undefined;
      } else {
        if (["lost", "cancelled", "completed"].includes(input.toStage)) throw new QuoteLifecycleError("Use the structured service completion, closure or payment verification workflow");
        result = await applyCommercialStage(tx, quote, input.toStage, input.actorId, input.reason);
      }
    }
    // Store only safe action results, never a customer/contact/payment-link snapshot.
    const response = { id: result.id, commercialStage: result.commercialStage, commercialVersion: result.commercialVersion, followUpOwnerId: result.followUpOwnerId,
      workQueueStage: administrativeWorkStage(result.commercialStage, result),
      ...(service ? { service } : {}) };
    await tx.insert(quoteBusinessActions).values({ quoteId: quote.id, key: input.key, fingerprint, result: response });
    return withOwner(response);
  });
}

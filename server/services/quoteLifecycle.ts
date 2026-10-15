import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { db } from "../db";
import { quotes, quoteOfferRevisions, quoteFinalOfferStates, quoteCustomerDecisions, operationalServices, serviceCollections, adminPermissions,
  quoteAuditEvents, quoteBusinessActions, quoteStatusHistory, quoteCancellationAuthorizations, users } from "@shared/schema";
import { getPlatformAdminAccess } from "../authMiddleware";
import { classifyHistoricalQuote, hasFullVerifiedPayment, transitionBlockedReason,
  type CommercialStage } from "@shared/quoteLifecycle";

export class QuoteLifecycleError extends Error {
  constructor(message: string, public status = 409) { super(message); }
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
  const collection = service ? await tx.query.serviceCollections.findFirst({ where: eq(serviceCollections.serviceId, service.id) }) : null;
  const finalState = offer?.snapshot ? await tx.query.quoteFinalOfferStates.findFirst({
    where: eq(quoteFinalOfferStates.offerRevisionId, offer.id),
  }) : null;
  return {
    currentSend: !!send && !!offer && (!offer.snapshot || (!!finalState?.acceptedAt && !finalState.supersededAt &&
      finalState.providerEvidence?.offerRevisionId === offer.id && finalState.providerEvidence?.recipient === offer.snapshot.quote.contactEmail)) &&
      String(offer.amount) === String(quote.priceProposalAmount) && offer.currency === quote.priceProposalCurrency,
    fullyPaid: !!offer && collection?.offerRevisionId === offer.id && hasFullVerifiedPayment(quote, collection),
    // A receipt awaiting validation, refunded/reversed money or a partially paid
    // legacy collection is not an unpaid opportunity that sales may discard.
    hasFundsOrUncertainty: !!collection && (["verified", "awaiting_validation", "refunded", "deferred", "waived"].includes(collection.status) || !!collection.verifiedAt),
    offer, collection, service,
  };
}

export async function setAuditActor(tx: any, actorId: string | null, reason?: string) {
  await tx.execute(sql`select set_config('app.quote_actor', ${actorId || ""}, true),
    set_config('app.quote_reason', ${reason || ""}, true)`);
}

export async function applyCommercialStage(tx: any, quote: any, to: CommercialStage, actorId: string | null, reason?: string) {
  const evidence = await commercialEvidence(tx, quote);
  const from = classifyHistoricalQuote(quote, evidence).stage;
  const blocked = transitionBlockedReason(from, to, { ...evidence, reason });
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
    const access = await getPlatformAdminAccess(user.id);
    const permissions = await db.query.adminPermissions.findFirst({ where: eq(adminPermissions.userId, user.id) });
    return access.activePlatformRole && (access.effectivePermissions.includes("*") ||
      (access.effectivePermissions.includes("module:quotes") && permissions?.canManageQuotes === true)) ? user : null;
  }));
  return eligible.filter((u): u is NonNullable<typeof u> => !!u);
}

export async function quoteCommand(input: {
  quoteId: string; actorId: string; expectedVersion: number; key: string;
  command: "transition" | "assign" | "reopen" | "cancel_paid"; toStage?: CommercialStage; ownerId?: string | null; reason: string; authorizationId?: string;
}) {
  const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"quote:" + input.quoteId}, 0))`);
    const previous = await tx.query.quoteBusinessActions.findFirst({ where: and(
      eq(quoteBusinessActions.quoteId, input.quoteId), eq(quoteBusinessActions.key, input.key),
    ) });
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new QuoteLifecycleError("Idempotency key already used for a different action");
      return previous.result;
    }
    const quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, input.quoteId) });
    if (!quote) throw new QuoteLifecycleError("Quote not found", 404);
    if (quote.commercialVersion !== input.expectedVersion) throw new QuoteLifecycleError("Quote changed; reload before retrying");
    await setAuditActor(tx, input.actorId, input.reason);
    let result: any;
    if (input.command === "assign") {
      if (input.ownerId && !(await eligibleQuoteOwners()).some(u => u.id === input.ownerId))
        throw new QuoteLifecycleError("Owner must be an active admin with quote access", 400);
      [result] = await tx.update(quotes).set({ followUpOwnerId: input.ownerId || null, updatedAt: new Date() })
        .where(eq(quotes.id, quote.id)).returning();
    } else if (input.command === "reopen") {
      const e = await commercialEvidence(tx, quote);
      const stage = classifyHistoricalQuote(quote, e).stage;
      if (!["sent", "lost", "cancelled"].includes(stage)) throw new QuoteLifecycleError("Only unpaid sent or closed opportunities may be reopened");
      if (e.hasFundsOrUncertainty || e.service) throw new QuoteLifecycleError("Financial or operational obligations must be resolved before reopening");
      if (!input.reason.trim()) throw new QuoteLifecycleError("A reopening reason is required", 400);
      const { supersedeFinalOffers } = await import("./finalOffers");
      await supersedeFinalOffers(tx, quote);
      [result] = await tx.update(quotes).set({
        commercialStage: "under_review", workflowStatus: "under_review",
        priceProposalVersion: sql`${quotes.priceProposalVersion} + 1`, priceProposalAmount: null,
        priceProposedAt: null, priceClientResponse: null, priceClientRespondedAt: null,
        quoteReviewVersion: sql`${quotes.quoteReviewVersion} + 1`, updatedAt: new Date(),
      }).where(eq(quotes.id, quote.id)).returning();
      await tx.insert(quoteStatusHistory).values({ quoteId: quote.id, fromStatus: stage, toStatus: "under_review", actorType: "admin", actorId: input.actorId, note: input.reason });
    } else if (input.command === "cancel_paid") {
      const access = await getPlatformAdminAccess(input.actorId);
      if (access.activePlatformRole !== "super_admin" || !access.effectivePermissions.includes("*"))
        throw new QuoteLifecycleError("Paid cancellation requires super-admin authorization", 403);
      const approval = input.authorizationId ? await tx.query.quoteCancellationAuthorizations.findFirst({
        where: eq(quoteCancellationAuthorizations.id, input.authorizationId),
      }) : null;
      const obligation = approval?.refundObligation as { status?: string } | undefined;
      if (!approval || approval.quoteId !== quote.id || approval.expectedVersion !== quote.commercialVersion ||
          approval.approvedBy !== input.actorId || approval.approvedAt > new Date() ||
          !approval.policyVersion.trim() || !approval.reasonCode.trim() ||
          !["pending_super_admin_review", "approved_pending_execution", "no_refund_due"].includes(obligation?.status || ""))
        throw new QuoteLifecycleError("A current policy-pinned cancellation approval and preserved refund obligation are required");
      if (quote.commercialStage !== "confirmed") throw new QuoteLifecycleError("Only a paid Confirmed quote may use this cancellation action");
      await tx.execute(sql`select set_config('app.quote_cancellation_authorization', ${approval.id}, true)`);
      [result] = await tx.update(quotes).set({ commercialStage: "cancelled", workflowStatus: "cancelled",
        commercialClosedReason: approval.reasonCode, updatedAt: new Date() }).where(eq(quotes.id, quote.id)).returning();
      await tx.insert(quoteStatusHistory).values({ quoteId: quote.id, fromStatus: "confirmed", toStatus: "cancelled",
        actorType: "admin", actorId: input.actorId, note: approval.reasonCode });
      await tx.insert(quoteAuditEvents).values({ quoteId: quote.id, eventType: "quote.paid_cancellation_authorized", actorId: input.actorId,
        actorType: "admin", ownerId: quote.followUpOwnerId, entityId: approval.id, revision: result.commercialVersion,
        reasonCode: approval.reasonCode, changes: { policyVersion: approval.policyVersion, refundObligationPreserved: true } });
    } else {
      if (!input.toStage) throw new QuoteLifecycleError("Target stage is required", 400);
      result = await applyCommercialStage(tx, quote, input.toStage, input.actorId, input.reason);
    }
    // Store only safe action results, never a customer/contact/payment-link snapshot.
    const response = { id: result.id, commercialStage: result.commercialStage, commercialVersion: result.commercialVersion, followUpOwnerId: result.followUpOwnerId };
    await tx.insert(quoteBusinessActions).values({ quoteId: quote.id, key: input.key, fingerprint, result: response });
    return response;
  });
}

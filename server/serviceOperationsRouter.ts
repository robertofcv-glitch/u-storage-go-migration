import { adjustmentCommand } from "./services/quoteAdjustments";
import { Router } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { FinalOfferError } from "./services/finalOffers";
import { getActiveUserId, getCallerUserId, getPlatformAdminAccess, requireAdmin, requireAdminPermission, requirePlatformPermission } from "./authMiddleware";
import { canAccessServiceRequest } from "@shared/serviceLifecycle";
import { operationalServices, quoteOfferRevisions, serviceCollections, SERVICE_STAGE, users } from "@shared/schema";
import {
  ServiceOperationError, expireCollections, getServiceDetail, listOperationalServices, handoffAcceptedQuote, serviceNumberCompatibility,
  recordCustomerDecision, recordOfferRevision, setChecklist, transitionQuoteStage, transitionService, updateCollection,
  reopenQuoteForInventoryRevision,
} from "./services/serviceOperations";
import { commercialEvidence, commercialQuoteReadProjection, eligibleQuoteOwners, quoteCommand, QuoteLifecycleError } from "./services/quoteLifecycle";
import { manualLossCapability } from "./manualLossGuardInstall";
import { COMMERCIAL_STAGES, classifyHistoricalQuote, transitionBlockedReason } from "@shared/quoteLifecycle";
import { salesStage } from "@shared/quoteSalesWorkspace";
import { administrativeWorkStage, administrativelyAdvanced } from "@shared/quoteAdministrativeProgression";
import { quotes, quoteAuditEvents, quoteCancellationAuthorizations, quoteServiceCompletions, quoteActivityLog, quoteFinanceEvents } from "@shared/schema";
import { MANUAL_LOSS_REASONS, LOST_REASONS } from "@shared/quoteFinance";
import { financeCommand, getQuoteFinance, confirmationBlocker, requireFinanceAuthority } from "./services/quoteFinance";
import { getSentQuoteFollowup, sentFollowupCommand } from "./services/sentQuoteFollowup";
import { additionalChargeCommand, manualPaymentRequest } from "./services/quoteAdditionalCharges";
import { quoteIntakeAvailability } from "./services/quoteIntakeAvailability";
import { assertDraftOpen, AssistedDraftError } from "./services/assistedDraftClosure";
import { getPaidHandoff, retryServiceConfirmation } from "./services/paidServiceConfirmation";
import { serviceCommand } from "./services/serviceExecution";
import { commercialReadSchemaReady } from "./services/quoteReadSchema";
import { requireQuoteViewing } from "./quoteViewingAccess";
import { quoteFeatureReadFailure } from "./quoteFeatureReadFailure";
import type { QuoteFeatureReadStage } from "./quoteReadContract";
import { logServiceOperationFailure, unexpectedServiceOperationFailure, serviceCommandFailure } from "./serviceOperationFailure";
import { sentFollowupSections } from "@shared/sentFollowupRead";
import { serviceInventoryChatInput, serviceInventoryConversation, previewServiceInventoryRange } from "./services/serviceInventory";
import { meteredQuoteBudget, sendQuoteBudgetError } from "./services/quoteAbuseBudgets";
import { privateHeaders, tokuCsrf } from "./tokuRouter";
import { isAdminImpersonating } from "./authMiddleware";
import { previewScheduledCorrection, executeScheduledCorrection } from "./services/scheduledClosureCorrection";
import { findActualTruckFleet, recordServiceActualTrucks } from "./services/serviceActualTrucks";

const admin = [requireAdmin, async (req: any, res: any, next: any) => {
  if (!req.path.startsWith("/admin/services")) {
    return requirePlatformPermission("module:quotes")(req, res, () => requireAdminPermission("canManageQuotes")(req, res, next));
  }
  try {
    const caller = getCallerUserId(req);
    if (!caller) return res.status(401).json({ message: "Authentication required" });
    const access = await getPlatformAdminAccess(caller, req.session?.activePlatformRole);
    if (!canAccessServiceRequest(access.effectivePermissions, req.method, req.path))
      return res.status(403).json({ message: "This action requires the corresponding service or finance capability" });
    req.platformAdminAccess = access;
    next();
  } catch {
    res.status(500).json({ message: "Server error during authorization" });
  }
}] as any;
const id = z.string().min(1);
const errors = (res: any, error: any, readStage?: QuoteFeatureReadStage) => {
  if (error instanceof z.ZodError || error instanceof ServiceOperationError || error instanceof QuoteLifecycleError || error instanceof FinalOfferError || error instanceof AssistedDraftError) {
    const status = error instanceof z.ZodError ? 400 : error.status;
    logServiceOperationFailure(error, status);
    return res.status(status).json({ message: error.message, ...(error instanceof QuoteLifecycleError ? error.details : {}) });
  }
  if (readStage) return quoteFeatureReadFailure(res, error, readStage);
  return unexpectedServiceOperationFailure(res, error);
};

export function registerServiceOperationsRouter() {
  const r = Router();
  const correctionActor = (req: any) => ({ id: getCallerUserId(req) || "",
    activeRole: req.session?.activePlatformRole, impersonating: isAdminImpersonating(req) });
  r.get("/admin/quotes/:quoteId/scheduled-correction", privateHeaders, requireAdmin, async (req, res) => {
    try { res.json(await previewScheduledCorrection(correctionActor(req), req.params.quoteId)); }
    catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/scheduled-correction", privateHeaders, tokuCsrf, requireAdmin, async (req, res) => {
    try {
      const input = z.object({ token: z.string().min(1).max(5000), reason: z.string().trim().min(1).max(2000),
        confirmation: z.string().max(150), permanentDeletion: z.literal(true) }).strict().parse(req.body);
      res.json(await executeScheduledCorrection(correctionActor(req), req.params.quoteId, input));
    } catch (e) { errors(res, e); }
  });
  r.get("/admin/quotes/:quoteId/paid-handoff", ...admin, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try { res.json(await getPaidHandoff(req.params.quoteId)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/paid-handoff/communication/retry", ...admin, async (req, res) => {
    try { res.json(await retryServiceConfirmation(req.params.quoteId)); } catch (e) { errors(res, e); }
  });
  r.get("/admin/quotes/:quoteId/intake-availability", ...admin, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      await assertDraftOpen(req.params.quoteId);
      res.json(await quoteIntakeAvailability(req.params.quoteId));
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/additional-charges", ...admin, async (req, res) => {
    try { res.json(await additionalChargeCommand(req.params.quoteId, req.body, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/price-adjustments", ...admin, async (req, res) => {
    try { res.json(await adjustmentCommand(req.params.quoteId, req.body, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.get("/additional-payment-requests/:token", async (req, res) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" });
    try {
      const payment = await manualPaymentRequest(req.params.token);
      const esc = (v: unknown) => String(v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
      res.type("html").send(`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>U-Storage Go</title>
        <style>body{font:16px/1.6 system-ui;background:#fbf9f6;color:#351d3d;margin:0;padding:24px}main{max-width:640px;margin:4vh auto;background:white;padding:24px;border:1px solid #d9d0df;border-radius:16px}h1{font-size:24px}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}small{display:block;color:#6d6075}</style><main>
        <small>U-Storage Go</small><h1>Cobro adicional / Additional payment request</h1>
        <p>${esc(payment.concept)}</p><p><b>${esc(payment.amount)} ${esc(payment.currency)}</b></p>
        <p>Saldo / Balance: ${esc(payment.balance)} ${esc(payment.currency)}</p>
        <p>Vence / Expires: ${esc(payment.expiresAt.toISOString())}</p>
        ${payment.available ? `<h2>Instrucciones / Instructions</h2><pre>${esc(payment.paymentInstructions)}</pre>` :
          "<p>Esta solicitud no acepta pagos. Consulta al equipo antes de transferir.<br>This request is not accepting payments. Contact the team before transferring.</p>"}
        <p>Esta página no realiza cargos ni verifica pagos. La oferta original no cambia.<br>This page does not charge a payment method or verify payment. The original offer remains unchanged.</p></main></html>`);
    } catch (e) { errors(res, e); }
  });
  r.get("/admin/quotes/:quoteId/finance", ...admin, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try { res.json(await getQuoteFinance(req.params.quoteId, getActiveUserId(req)!)); } catch (e) { errors(res, e, "quote-finance"); }
  });
  r.get("/admin/quotes/:quoteId/sent-followup", ...admin, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const section = z.enum(sentFollowupSections).optional().parse(req.query.section);
      res.json(await getSentQuoteFollowup(req.params.quoteId, getActiveUserId(req)!, section));
    } catch (e) { errors(res, e, "quote-sent-followup"); }
  });
  r.post("/admin/quotes/:quoteId/sent-followup", ...admin, async (req, res) => {
    try { res.json(await sentFollowupCommand(req.params.quoteId, req.body, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/finance", ...admin, async (req, res) => {
    try { res.json(await financeCommand(req.params.quoteId, req.body, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.get("/admin/quotes/eligible-owners", ...admin, async (_req, res) => {
    try { res.json({ teamMembers: await eligibleQuoteOwners() }); } catch (e) { errors(res, e); }
  });
  r.get("/admin/quotes/:quoteId/commercial", requireAdmin, requireQuoteViewing, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const quote = await db.query.quotes.findFirst({ where: eq(quotes.id, req.params.quoteId) });
      if (!quote) return res.status(404).json({ message: "Quote not found" });
      const owner = quote.followUpOwnerId ? await db.query.users.findFirst({ where: eq(users.id, quote.followUpOwnerId),
        columns: { id: true, fullName: true, email: true } }) : null;
      let lossSetup = await manualLossCapability(db);
      if (lossSetup.ready && quote.isPartial) {
        const { startedQuoteLossGuardReady } = await import("./startedQuoteLossGuard");
        if (!await startedQuoteLossGuardReady(db)) lossSetup = { ready: false, code: "LOSS_SETUP_REQUIRED" };
      }
      // `stage` stays the stored/evidence classification for guards and
      // finance. `workQueueStage` is the same team placement Sales uses.
      const placement = (stage: string) => ({ workQueueStage: salesStage({ ...quote, commercialState: stage }),
        administrativelyAdvanced: administrativelyAdvanced(quote),
        advancedWithoutSending: administrativelyAdvanced(quote) && quote.commercialStage !== "sent" });
      const core = async () => {
        const projection = await commercialQuoteReadProjection(quote, false);
        return res.json({
          ...projection, ...placement(projection.commercialState), commercialEvidenceUnavailable: true, stage: projection.commercialState, version: quote.commercialVersion,
          ownerId: quote.followUpOwnerId, owner, fullyPaid: null,
          transitions: [], safeguards: { evidenceUnavailable: true }, audit: [], lossSetup,
          intakeBlockedReason: null,
        });
      };
      try {
      if (!await commercialReadSchemaReady()) return core();
      const evidence = await commercialEvidence(db, quote);
      const classification = classifyHistoricalQuote(quote, evidence);
      const audit = await db.select().from(quoteAuditEvents).where(eq(quoteAuditEvents.quoteId, quote.id)).orderBy(desc(quoteAuditEvents.createdAt)).limit(100);
      const approval = await db.query.quoteCancellationAuthorizations.findFirst({ where: and(
        eq(quoteCancellationAuthorizations.quoteId, quote.id), eq(quoteCancellationAuthorizations.expectedVersion, quote.commercialVersion),
        eq(quoteCancellationAuthorizations.approvedBy, getActiveUserId(req)!),
      ) });
       const completion = await db.query.quoteServiceCompletions.findFirst({ where: eq(quoteServiceCompletions.quoteId, quote.id) });
       const closure = classification.stage === "lost" ? await db.query.quoteActivityLog.findFirst({
         where: and(eq(quoteActivityLog.quoteId, quote.id), eq(quoteActivityLog.actionType, "commercial.lost")),
         orderBy: desc(quoteActivityLog.createdAt),
       }) : null;
       const priorClosure = classification.stage === "lost" && !closure ? await db.query.quoteFinanceEvents.findFirst({
         where: and(eq(quoteFinanceEvents.quoteId, quote.id), eq(quoteFinanceEvents.type, "quote.lost")),
         orderBy: desc(quoteFinanceEvents.createdAt),
       }) : null;
        let bookingBlockedReason = await confirmationBlocker(db, quote);
        res.json({ ...classification, ...placement(classification.stage), completion, lossSetup,
          offerRevisionId: evidence.offer?.id || null,
          service: evidence.service ? { id: evidence.service.id, serviceNumber: evidence.service.serviceNumber } : null,
          lossClosure: closure ? {
         ...(closure.metadata as Record<string, unknown>), actorId: closure.actorId, createdAt: closure.createdAt,
       } : priorClosure && (LOST_REASONS as readonly string[]).includes(priorClosure.reason) ? {
         reasonCode: priorClosure.reason, explanation: (priorClosure.data as any)?.notes || "",
         actorId: priorClosure.actorId, createdAt: priorClosure.createdAt, offerRevisionId: priorClosure.entityId,
         previousState: (priorClosure.data as any)?.previousState || null,
       } : null, version: quote.commercialVersion, ownerId: quote.followUpOwnerId, owner,
        creatorId: quote.createdByAdminId, ownerAtSendId: quote.ownerAtSendId, ownerAtConfirmationId: quote.ownerAtConfirmationId,
        fullyPaid: evidence.fullyPaid,
         transitions: COMMERCIAL_STAGES.map(toStage => ({ toStage, blockedReason: toStage === "confirmed"
           ? bookingBlockedReason : transitionBlockedReason(classification.stage, toStage, { ...evidence, reason: "reason_required_on_submit" }) })),
        safeguards: {
          currentSend: evidence.currentSend,
          fullyPaid: evidence.fullyPaid,
          hasFundsOrUncertainty: evidence.hasFundsOrUncertainty,
          hasSentCommitment: evidence.hasSentCommitment,
          linkedService: !!evidence.service,
        },
        intakeBlockedReason: null,
        reopenBlockedReason: classification.stage === "cancelled" || quote.commercialConfirmedAt || evidence.hasOutcomeEvidence || evidence.hasFundsOrUncertainty || evidence.service
          ? "Financial or operational obligations must be resolved before reopening" : null,
        paidCancellationAuthorization: approval ? { id: approval.id, policyVersion: approval.policyVersion } : null,
        audit });
      } catch {
        // The quote, version and owner above are core reads and must succeed.
        // Optional commercial evidence failure does not disable intake ownership.
        return core();
      }
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/commercial", ...admin, async (req, res) => {
    try {
      const body = z.object({ command: z.enum(["transition", "assign", "claim_review", "close_lost", "reopen", "cancel_paid", "followup"]),
        expectedVersion: z.number().int().nonnegative(), key: z.string().min(8).max(150),
        toStage: z.enum(COMMERCIAL_STAGES).optional(), ownerId: z.string().min(1).nullable().optional(),
        authorizationId: z.string().min(1).optional(),
        offerRevisionId: id.optional(),
        expectedOfferRevisionId: id.nullable().optional(),
        acknowledgeWarnings: z.boolean().optional(),
        reasonCode: z.enum(MANUAL_LOSS_REASONS).optional(),
        channel: z.enum(["email", "phone", "sms", "whatsapp"]).optional(),
        evidenceReference: z.string().trim().min(1).max(2000).optional(),
        reason: z.string().trim().min(1).max(2000),
      }).strict().parse(req.body);
       res.json(await quoteCommand({ ...body, quoteId: req.params.quoteId, actorId: getActiveUserId(req)! },
         (req as any).platformAdminAccess?.activePlatformRole));
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/transition", ...admin, async (req, res) => {
    try {
      const body = z.object({
        toStage: z.string().trim().min(1),
        reason: z.string().max(2000).optional(),
        note: z.string().max(2000).optional(),
        expectedVersion: z.number().int().nonnegative(),
        key: z.string().min(8).max(150),
        offerRevisionId: id.optional(),
      }).parse(req.body);
      const aliases: Record<string, typeof COMMERCIAL_STAGES[number]> = { closed_won: "confirmed", closed_lost: "lost" };
      const target = aliases[body.toStage] || body.toStage;
      const toStage = z.enum(COMMERCIAL_STAGES).parse(target);
       if (toStage === "confirmed" && !(body.reason || body.note)?.trim())
         throw new QuoteLifecycleError("A confirmation reason is required", 400);
      res.json(await quoteCommand({ quoteId: req.params.quoteId, command: "transition", toStage,
        reason: body.reason || body.note || "manual_stage_change", actorId: getActiveUserId(req)!,
        expectedVersion: body.expectedVersion, key: body.key, offerRevisionId: body.offerRevisionId },
        (req as any).platformAdminAccess?.activePlatformRole));
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/reopen-inventory-revision", ...admin, async (req, res) => {
    try {
      const body = z.object({
        expectedReviewVersion: z.coerce.number().int().min(0),
        reason: z.string().trim().min(1).max(2000),
      }).strict().parse(req.body);
      const actorId = getActiveUserId(req) || null;
      const actor = actorId ? await db.query.users.findFirst({ where: eq(users.id, actorId) }) : null;
      res.json(await reopenQuoteForInventoryRevision({
        quoteId: req.params.quoteId,
        expectedReviewVersion: body.expectedReviewVersion,
        reason: body.reason,
        actorId,
        actorName: actor?.fullName || actor?.email || null,
      }));
    } catch (e) { errors(res, e); }
  });
  r.get("/admin/services", ...admin, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
    const stage = typeof req.query.stage === "string" ? req.query.stage : undefined;
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    const rows = await listOperationalServices({ quoteId: typeof req.query.quoteId === "string" ? req.query.quoteId : undefined, view: typeof req.query.view === "string" ? req.query.view : stage, search });
    res.json({ services: rows });
    } catch (e) { errors(res, e); }
  });
  r.get("/admin/services/numbering-compatibility", ...admin, async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try { res.json(await serviceNumberCompatibility()); } catch (e) { errors(res, e); }
  });
  r.get("/admin/services/:serviceId", ...admin, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try { const detail = await getServiceDetail(req.params.serviceId); if (!detail) return res.status(404).json({ message: "Service not found" }); res.json(detail); } catch (e) { errors(res, e); }
  });
  r.get("/admin/services/:serviceId/actual-trucks/fleet", privateHeaders, ...admin, async (req, res) => {
    try {
      res.json(await findActualTruckFleet(getCallerUserId(req)!, (req as any).platformAdminAccess?.activePlatformRole,
        typeof req.query.q === "string" ? req.query.q : ""));
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/services/:serviceId/actual-trucks", privateHeaders, tokuCsrf, ...admin, async (req, res) => {
    try {
      if (isAdminImpersonating(req)) return res.status(403).json({ message: "Leave impersonation before recording actual trucks" });
      res.json(await recordServiceActualTrucks(req.params.serviceId, req.body, getCallerUserId(req)!,
        (req as any).platformAdminAccess?.activePlatformRole));
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/services/:serviceId/commands/:command", ...admin, async (req, res) => {
    try {
      if (req.body.command && req.body.command !== req.params.command)
        throw new ServiceOperationError("Command path and payload differ", 400, "SERVICE_INVALID_INPUT");
      res.json(await serviceCommand(req.params.serviceId, { ...req.body, command: req.params.command },
        getCallerUserId(req)!, (req as any).platformAdminAccess?.activePlatformRole));
    } catch (e) { serviceCommandFailure(res, e); }
  });
  r.post("/admin/services/:serviceId/inventory/chat", privateHeaders, tokuCsrf, ...admin,
    (req: any, res: any, next: any) => {
      try { serviceInventoryChatInput.parse(req.body); next(); } catch (e) { errors(res, e); }
    }, meteredQuoteBudget("chat"), async (req, res) => {
    try {
      res.json(await serviceInventoryConversation(req.params.serviceId, req.body, getCallerUserId(req)!,
        (req as any).platformAdminAccess?.activePlatformRole));
    } catch (e) { if (!sendQuoteBudgetError(res, e)) errors(res, e); }
  });
  r.post("/admin/services/:serviceId/inventory/estimate", privateHeaders, tokuCsrf, ...admin, async (req, res) => {
    try {
      res.json(await previewServiceInventoryRange(req.params.serviceId, req.body, getCallerUserId(req)!,
        (req as any).platformAdminAccess?.activePlatformRole));
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/services/:serviceId/offer", ...admin, async (req, res) => {
    try {
      const detail = await getServiceDetail(req.params.serviceId);
      if (!detail) return res.status(404).json({ message: "Service not found" });
      const body = z.object({ amount: z.coerce.number().positive(), currency: z.string().length(3).optional(), terms: z.string().max(4000).optional(), paymentTerms: z.string().max(4000).optional(), deadline: z.coerce.date().nullable().optional(), note: z.string().max(2000).optional() }).parse(req.body);
      res.status(201).json(await recordOfferRevision({ ...body, quoteId: detail.service.quoteId, actorId: getActiveUserId(req)! }));
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/services/quotes/:quoteId/offers", ...admin, async (req, res) => {
    try {
      const body = z.object({ amount: z.coerce.number().positive(), currency: z.string().length(3).optional(), paymentTerms: z.string().max(4000).optional(), deadline: z.coerce.date().nullable().optional(), note: z.string().max(2000).optional() }).parse(req.body);
      res.status(201).json(await recordOfferRevision({ ...body, terms: body.paymentTerms, quoteId: req.params.quoteId, actorId: getActiveUserId(req)! }));
    } catch (e) { errors(res, e); }
  });
  r.get("/admin/quotes/:quoteId/offers", ...admin, async (req, res) => {
    try {
      const rows = await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, req.params.quoteId)).orderBy(desc(quoteOfferRevisions.version));
      res.json({ offers: rows });
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/services/:serviceId/decision", ...admin, async (req, res) => {
    try {
      const detail = await getServiceDetail(req.params.serviceId);
      if (!detail) return res.status(404).json({ message: "Service not found" });
      res.status(201).json(await recordCustomerDecision({ ...z.object({ decision: z.string(), note: z.string().max(2000).optional(), offerRevisionId: id.optional() }).parse(req.body), quoteId: detail.service.quoteId, actorId: getActiveUserId(req)! }));
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/services/:serviceId/bank-transfer", ...admin, async (req, res) => {
    try { res.json(await updateCollection(req.params.serviceId, { ...z.object({ amount: z.coerce.string().regex(/^\d+(\.\d{1,2})?$/), currency: z.string().regex(/^[A-Z]{3}$/), externalReference: z.string().max(200).optional(), evidenceReference: z.string().max(500).optional(), notes: z.string().max(2000).optional() }).parse(req.body), status: "awaiting_validation", method: "bank_transfer", actorId: getActiveUserId(req)! })); } catch (e) { errors(res, e); }
  });
  r.post("/admin/services/:serviceId/collections/bank-transfer", ...admin, async (req, res) => {
    try {
      const body = z.object({ amount: z.coerce.string().regex(/^\d+(\.\d{1,2})?$/), currency: z.string().regex(/^[A-Z]{3}$/), reference: z.string().max(200).optional(), evidenceReference: z.string().max(500).optional(), notes: z.string().max(2000).optional() }).parse(req.body);
      res.json(await updateCollection(req.params.serviceId, { amount: body.amount, currency: body.currency, status: "awaiting_validation", method: "bank_transfer", externalReference: body.reference, evidenceReference: body.evidenceReference, notes: body.notes, actorId: getActiveUserId(req)! }));
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/services/:serviceId/hosted-link", ...admin, async (req, res) => {
    try {
      const body = z.object({ provider: z.string().max(100), externalReference: z.string().max(500), deadline: z.coerce.date(), notes: z.string().max(2000).optional() }).parse(req.body);
      res.json(await updateCollection(req.params.serviceId, { ...body, status: "pending", method: "hosted_link", actorId: getActiveUserId(req)! }));
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/services/:serviceId/collection/:action", ...admin, async (req, res) => {
    try {
      const action = z.enum(["verify", "reject", "waive", "defer", "refund", "cancel"]).parse(req.params.action);
      const status = ({ verify: "verified", reject: "rejected", waive: "waived", defer: "deferred", refund: "refunded", cancel: "cancelled" } as any)[action];
      const body = z.object({ notes: z.string().max(2000).optional(), evidenceReference: z.string().max(500).optional(), externalReference: z.string().max(200).optional() }).parse(req.body);
      res.json(await updateCollection(req.params.serviceId, { ...body, status, actorId: getActiveUserId(req)! }));
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/services/:serviceId/collections/:collectionId/validate", ...admin, async (req, res) => {
    try {
      const body = z.object({ decision: z.enum(["verified", "rejected"]), reference: z.string().max(500).optional(), evidenceReference: z.string().max(500).optional(), notes: z.string().max(2000).optional(), reason: z.string().max(2000).optional() }).parse(req.body);
      res.json(await updateCollection(req.params.serviceId, { collectionId: req.params.collectionId, status: body.decision, externalReference: body.reference, evidenceReference: body.evidenceReference, notes: body.notes || body.reason, actorId: getActiveUserId(req)! }));
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/services/:serviceId/collections/:collectionId/outcome", ...admin, async (req, res) => {
    try {
      const body = z.object({ outcome: z.enum(["verified", "rejected", "expired", "cancelled", "refunded", "waived", "deferred", "failed"]), reference: z.string().max(500).optional(), evidenceReference: z.string().max(500).optional(), notes: z.string().max(2000).optional(), reason: z.string().max(2000).optional() }).parse(req.body);
      res.json(await updateCollection(req.params.serviceId, { collectionId: req.params.collectionId, status: body.outcome, externalReference: body.reference, evidenceReference: body.evidenceReference, notes: body.notes || body.reason, actorId: getActiveUserId(req)! }));
    } catch (e) { errors(res, e); }
  });
  r.patch("/admin/services/:serviceId/checklist/:key", ...admin, async (req, res) => {
    try { res.json(await setChecklist(req.params.serviceId, req.params.key, z.boolean().parse(req.body.completed), getActiveUserId(req)!, req.body.note || req.body.notes, req.body.evidenceReference)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/services/:serviceId/transition", ...admin, async (req, res) => {
    try {
      const body = z.object({ toStage: z.string(), expectedVersion: z.number().int().nonnegative().optional(),
        note: z.string().max(2000).optional(), notes: z.string().max(2000).optional(),
        reason: z.string().max(2000).optional(), overrideReason: z.string().max(2000).optional(),
        evidenceReference: z.string().max(500).optional() }).parse(req.body);
      res.json(await transitionService(req.params.serviceId, body.toStage, getCallerUserId(req)!,
        body.note || body.notes, body.reason || body.overrideReason, body.evidenceReference,
        (req as any).platformAdminAccess?.activePlatformRole, body.expectedVersion));
    } catch (e) { errors(res, e); }
  });
  r.get("/admin/services/:serviceId/timeline", ...admin, async (req, res) => {
    try { const detail = await getServiceDetail(req.params.serviceId); if (!detail) return res.status(404).json({ message: "Service not found" }); res.json({ timeline: detail.timeline }); } catch (e) { errors(res, e); }
  });
  r.post("/admin/services/expire", ...admin, async (req, res) => {
    try { res.json({ expired: await expireCollections(new Date(), getActiveUserId(req)! || "system") }); } catch (e) { errors(res, e); }
  });
  r.post("/admin/services/handoff/:quoteId", ...admin, async (req, res) => {
    try { res.status(201).json(await handoffAcceptedQuote(req.params.quoteId, getActiveUserId(req))); } catch (e) { errors(res, e); }
  });
  return r;
}

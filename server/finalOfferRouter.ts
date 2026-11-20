import { Router } from "express";
import { createHash } from "node:crypto";
import { z } from "zod";
import { and, eq, desc, inArray } from "drizzle-orm";
import { db } from "./db";
import { quotes, quoteFinalOfferStates, quoteOfferRevisions, quoteActivityLog, tokuLinks } from "@shared/schema";
import { requireAdmin, requireAdminPermission, requirePlatformPermission, requireClient, getActiveUserId } from "./authMiddleware";
import { FinalOfferError, lockFinalQuote, finalReviewContext, finalOfferRows, saveFinalReview, prepareFinalOffer, sendFinalOffer, reconcileFinalOffer, assertFinalOfferCurrent, assertFinalOfferContact, finalOfferMessage, finalOfferSubject, guidedStandardDefaults, currentGuidedPriceEvidence, guidedOfferCurrent } from "./services/finalOffers";
import { setAuditActor, quoteReopeningReadiness } from "./services/quoteLifecycle";
import { paymentWindow } from "./services/quoteFinance";
import { quoteCancellations, quotePriceAdjustments } from "@shared/schema";
import { reviewEstimateHistory, requestedAgreementSchedule } from "@shared/reviewPreparation";
import { offerPayment, outgoingOffer, outgoingPdf, paymentReadiness } from "./services/finalOfferPayments";
import { privateHeaders, tokuCsrf } from "./tokuRouter";
import { TokuError } from "./services/toku/adapter";
import { mailboxStatus } from "./services/supportMailboxControl";
import { finalOfferShare } from "@shared/finalOfferDelivery";
import { configuredAppointmentCity } from "./services/cityAppointments";
import { routeCityReview } from "./services/routeCityReview";
import { quoteFeatureReadFailure } from "./quoteFeatureReadFailure";
import { commercialReadSchemaReady } from "./services/quoteReadSchema";
import { reviewInventoryConversation } from "./services/reviewInventoryConversation";
import { meteredQuoteBudget, sendQuoteBudgetError } from "./services/quoteAbuseBudgets";
import { customerQuoteAdjustments } from "./services/customerQuoteAdjustments";
import { saveReviewCall } from "./services/finalOffers";
import { finalOfferDashboardUrl } from "./services/finalOffers";
import { reviewRouteEndpoints } from "@shared/reviewRouteEndpoints";
import { storage } from "./storage";
import { requireQuoteViewing } from "./quoteViewingAccess";
import { savedRouteIdentity } from "@shared/reviewDrivingRoute";
import { lookupReviewDrivingRoute } from "./services/reviewDrivingRoute";
import { distanceFailureStatus } from "./services/distanceService";
import rateLimit from "express-rate-limit";
import { finalOfferTestReadiness, sendFinalOfferTest, quoteTestPreviewHash, quoteTestFailure } from "./services/finalOfferTests";
import { publicFinalOfferSnapshot } from "@shared/finalOfferPresentation";

const admin = [requireAdmin, requirePlatformPermission("module:quotes"), requireAdminPermission("canManageQuotes")] as any;
const errors = (res: any, e: any) => res.status(e instanceof z.ZodError ? 400 : e.status || 500).json({
  fields: e instanceof z.ZodError ? [...new Set(e.issues.map(issue => issue.path.join(".")))] : e instanceof FinalOfferError ? e.fields : undefined,
  message: e instanceof z.ZodError ? e.issues.map(x => x.message).join("; ") : e instanceof FinalOfferError ? e.message : e instanceof TokuError ? `Payment operation unavailable: ${e.code}` : "Final offer operation failed; review durable send state before retrying",
});
export function registerFinalOfferRouter() {
  const r = Router();
  const routeLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ success: false, code: "RATE_LIMITED", distanceKm: null, durationMinutes: null }) });
  r.get("/admin/quotes/:quoteId/review-route", privateHeaders, requireAdmin,
    requirePlatformPermission("module:quotes"), requireQuoteViewing, routeLimit, async (req, res) => {
      try {
        // Never accept caller-supplied waypoints, even as query parameters.
        if (Object.keys(req.query).length) return res.status(400).json({ success: false, code: "INVALID_REQUEST" });
        const q = await db.query.quotes.findFirst({ where: eq(quotes.id, req.params.quoteId) });
        if (!q) return res.status(404).json({ success: false, code: "NOT_FOUND" });
        const branches = (await storage.getUstorageBranches()).map(branch => ({
          ...branch, address: branch.address || "", googlePlaceId: branch.googlePlaceId || "",
        }));
        const endpoints = reviewRouteEndpoints(q, branches);
        const endpointIdentity = savedRouteIdentity(q.fromAddress || "", q.toAddress || "", endpoints);
        const identity = { quoteId: q.id, endpointIdentity };
        const from = endpoints.from.branch?.address || q.fromAddress || "";
        const to = endpoints.to.branch?.address || q.toAddress || "";
        if (!from.trim() || !to.trim())
          return res.status(400).json({ ...identity, success: false, code: "INVALID_ADDRESS", distanceKm: null, durationMinutes: null });
        const result = await lookupReviewDrivingRoute(q.id, endpointIdentity, from, to);
        // Suppress an old route if a saved endpoint changed while Google was responding.
        const latest = await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) });
        const currentBranches = (await storage.getUstorageBranches()).map(branch => ({
          ...branch, address: branch.address || "", googlePlaceId: branch.googlePlaceId || "",
        }));
        if (!latest || savedRouteIdentity(latest.fromAddress || "", latest.toAddress || "",
          reviewRouteEndpoints(latest, currentBranches)) !== endpointIdentity)
          return res.status(409).json({ ...identity, success: false, code: "ROUTE_CHANGED", distanceKm: null, durationMinutes: null });
        if (!result.success) {
          const { error: _safeMessage, ...failure } = result;
          return res.status(distanceFailureStatus(result.code)).json({ ...identity, ...failure });
        }
        return res.json({ ...identity, ...result });
      } catch {
        return res.status(503).json({ success: false, code: "PROVIDER_UNAVAILABLE", distanceKm: null, durationMinutes: null });
      }
    });
  r.post("/admin/quotes/:quoteId/review-inventory/chat", privateHeaders, tokuCsrf, ...admin, meteredQuoteBudget("chat"), async (req, res) => {
    try { res.set("Cache-Control", "no-store").json(await reviewInventoryConversation(req.params.quoteId, req.body)); }
    catch (e) { if (!sendQuoteBudgetError(res, e)) errors(res, e); }
  });
  r.use(["/admin/quotes/:quoteId/final-review", "/admin/quotes/:quoteId/final-offers"], privateHeaders, tokuCsrf);
  r.get("/admin/quotes/:quoteId/reopening-readiness", privateHeaders, ...admin, async (req, res) => {
    try {
      res.json(await db.transaction(async tx => {
        const q = await lockFinalQuote(tx, req.params.quoteId);
        return quoteReopeningReadiness(tx, q);
      }));
    } catch (e) {
      if (e instanceof FinalOfferError) return errors(res, e);
      res.status(503).json({ message: "No se pudieron verificar los requisitos. Reintenta; no se modificó la cotización." });
    }
  });
  r.get("/admin/quotes/:quoteId/final-review", ...admin, async (req, res) => {
    try {
      const q = await db.query.quotes.findFirst({ where: eq(quotes.id, req.params.quoteId) });
      if (!q) return res.status(404).json({ message: "Quote not found" });
      if (!await commercialReadSchemaReady()) return res.json({
        availability: "setup_required", code: "QUOTE_REVIEW_SETUP_REQUIRED", readOnly: true,
        quoteReviewVersion: q.quoteReviewVersion,
      });
      const c = await finalReviewContext(db, q);
      const estimateHistory = reviewEstimateHistory(c.quote);
      if (c.estimateEvidence?.original) estimateHistory.original = c.estimateEvidence.original;
      if (c.estimateEvidence) estimateHistory.staleChanges = c.estimateEvidence.applicability.changes;
      const offers = (await finalOfferRows(db, q.id)).map(offer => ({
        ...offer, ...(offer.snapshot?.taxInclusiveTotal ? { guidedCurrent: guidedOfferCurrent(q, c, offer) } : {}),
      }));
      const sentOffer = offers.find(o => o.acceptedAt && !o.supersededAt);
      const routeCities = await routeCityReview(db, c.quote).catch(() => ({
        pickup: { issue: "unavailable" }, destination: { issue: "unavailable" }, classification: "unresolved" as const,
      }));
      res.json({ quoteReviewVersion: q.quoteReviewVersion, sourcingRequired: q.sourcingRequired, details: c.details, contactOutcome: q.finalReview?.contactOutcome || "",
        callSummary: q.finalReview?.callSummary || null,
        contact: { contactName: q.contactName, contactEmail: q.contactEmail, contactPhone: q.contactPhone },
        requestedSchedule: requestedAgreementSchedule(q,
          "timezone" in routeCities.pickup ? routeCities.pickup.timezone || "" : ""),
        routeCities,
        routeAddresses: { fromAddress: q.fromAddress, toAddress: q.toAddress,
          endpoints: reviewRouteEndpoints(q, (await storage.getUstorageBranches().catch(() => []))
            .map(branch => ({ ...branch, address: branch.address || "", googlePlaceId: branch.googlePlaceId || "" }))) },
        appointmentSetup: await (async () => {
          try {
            const draft = c.quote.finalReview?.preparationDraft;
            return { pickup: await configuredAppointmentCity(db, draft?.originCityId),
              destination: await configuredAppointmentCity(db, draft?.destinationCityId), needsReview: false };
          } catch (e) { return { needsReview: true, message: (e as Error).message }; }
        })(),
        ancillary: c.ancillary, checklist: c.checklist, checkEvidence: q.finalReview?.checks || {}, missing: c.missing, calculated: c.calculated,
        preparationDraft: q.finalReview?.preparationDraft || {},
        guidedPriceEvidence: currentGuidedPriceEvidence(q, c),
        standardDefaults: guidedStandardDefaults(q),
        calculationState: c.calculated ? "fresh" : q.finalReview?.calculation?.outcome === "succeeded" ? "stale" : "unknown",
         estimateInventoryEligible: c.estimateEvidence?.inventoryEligible,
         estimateApplicability: c.estimateEvidence?.applicability,
         displayedEstimate: c.estimateEvidence?.displayed,
        lastCalculation: q.finalReview?.calculation || null,
        // Legacy finalPrice is not evidence of an agreed exact offer.
        agreedPrice: { amount: sentOffer?.amount ?? null, currency: sentOffer?.currency ?? null },
        calculationHistory: await db.select({ id: quoteActivityLog.id, metadata: quoteActivityLog.metadata,
          createdAt: quoteActivityLog.createdAt, actorId: quoteActivityLog.actorId })
          .from(quoteActivityLog).where(and(eq(quoteActivityLog.quoteId, q.id),
            inArray(quoteActivityLog.actionType, ["quote.estimate_recalculated", "quote.estimate_recalculation_failed"])))
          .orderBy(desc(quoteActivityLog.createdAt)).limit(50),
        estimateHistory, offers,
        delivery: await (async () => {
          const m = await mailboxStatus();
          return { email: { ready: m.sendReady && m.transactionalPolicy === "allow" &&
            (!m.controlledRecipient || m.controlledRecipient === q.contactEmail),
            reason: m.reason },
             whatsapp: { ready: true, reason: "manual_handoff_only" } };
        })() });
    } catch (e) {
      if (e instanceof FinalOfferError || e instanceof TokuError || e instanceof z.ZodError) return errors(res, e);
      return quoteFeatureReadFailure(res, e, "quote-final-review");
    }
  });
  r.patch("/admin/quotes/:quoteId/final-review", ...admin, async (req, res) => {
    try { res.json(await saveFinalReview(req.params.quoteId, req.body, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/final-review/call", privateHeaders, tokuCsrf, ...admin, async (req, res) => {
    try { res.json(await saveReviewCall(req.params.quoteId, req.body, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/final-offers", ...admin, async (req, res) => {
    try {
      const offer = await prepareFinalOffer(req.params.quoteId, req.body, getActiveUserId(req)!);
      res.status(201).json((await finalOfferRows(db, req.params.quoteId)).find(o => o.id === offer.id));
    } catch (e) { errors(res, e); }
  });
  for (const command of ["request", "bind", "recover"] as const) {
    r.post(`/admin/quotes/:quoteId/final-offers/:offerId/payment/${command}`, ...admin, async (req, res) => {
      try {
        const b = z.object({ expectedVersion: z.number().int().positive() }).strict().parse(req.body);
        res.json(await offerPayment(req.params.quoteId, req.params.offerId, getActiveUserId(req)!, b.expectedVersion, command));
      } catch (e) { errors(res, e); }
    });
  }
   const share = async (req: any, res: any) => {
    try {
      const expected = req.method === "POST"
        ? z.object({ payloadHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(req.body).payloadHash : null;
      const payload = await db.transaction(async tx => {
      const q = await lockFinalQuote(tx, req.params.quoteId);
      const { offer, state } = await assertFinalOfferCurrent(tx, q, req.params.offerId);
      assertFinalOfferContact(q, offer);
      if (!["prepared", "accepted"].includes(state.deliveryState) || state.deactivationEvidence)
        throw new FinalOfferError("Prepara una revisión final y resuelve cualquier envío incierto antes de compartir por WhatsApp.");
      if (!(await paymentReadiness(tx, offer, state)).dispatchReady)
        throw new FinalOfferError("Revisa el bloqueo del enlace de pago existente antes de compartir.");
      const result = finalOfferShare(outgoingOffer(offer, state), new URL(finalOfferDashboardUrl(q.id)).origin, "es",
        { customerAccessAvailable: !!state.acceptedAt && state.deliveryState === "accepted" && q.commercialStage === "sent" });
      if (!result.recipient || !result.recipientName)
        throw new FinalOfferError("Falta un nombre o teléfono válido. Usa 10 dígitos para México o indica otro país con + y su código.");
      const payloadHash = createHash("sha256").update(JSON.stringify([offer.id, offer.version, result])).digest("hex");
      if (expected && expected !== payloadHash)
        throw new FinalOfferError("El contacto o mensaje cambió. Cierra y vuelve a revisar la previsualización; no se sustituirá el destino.");
      return { ...result, payloadHash };
      });
      res.json(payload);
    } catch (e) { errors(res, e); }
   };
   r.get("/admin/quotes/:quoteId/final-offers/:offerId/share", ...admin, share);
   r.post("/admin/quotes/:quoteId/final-offers/:offerId/share-check", ...admin, share);
   r.get("/admin/quotes/:quoteId/final-offers/:offerId/email-preview", ...admin, async (req, res) => {
    try {
      const q = await db.query.quotes.findFirst({ where: eq(quotes.id, req.params.quoteId) });
      if (!q) throw new FinalOfferError("Quote not found", 404);
      const { offer, state } = await assertFinalOfferCurrent(db, q, req.params.offerId);
      assertFinalOfferContact(q, offer);
      const readiness = await paymentReadiness(db, offer, state);
      const outgoing = outgoingOffer(offer, state);
      if (!readiness.dispatchReady) throw new FinalOfferError("Resuelve el bloqueo del enlace existente antes de enviar; no se sustituye por un envío sin enlace.");
      res.json({ html: finalOfferMessage(outgoing, "es"), subject: finalOfferSubject(outgoing),
        testPayloadHash: quoteTestPreviewHash(offer, state, getActiveUserId(req)!, (req as any).clerkVerifiedEmail?.trim().toLowerCase() || ""),
        recipient: offer.snapshot.quote.contactEmail, recipientName: offer.snapshot.quote.contactName, version: offer.version, language: "es",
        attachment: { filename: `Cotizacion_final_v${offer.version}.pdf`,
          url: `/api/admin/quotes/${q.id}/final-offers/${offer.id}/pdf?language=es`,
          sha256: createHash("sha256").update(Buffer.from(outgoingPdf(state, "es"), "base64")).digest("hex") },
        paymentLinkPending: !outgoing.paymentRequest?.hostedUrl, dispatchReady: readiness.dispatchReady });
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/final-offers/:offerId/send", ...admin, async (req, res) => {
    try {
       const b = z.object({ language: z.enum(["es", "en"]),
         recipientBinding: z.object({ name: z.string(), email: z.email(), phone: z.string() }).strict(),
       }).strict().parse(req.body);
       res.json(await sendFinalOffer(req.params.quoteId, req.params.offerId, getActiveUserId(req)!, b.language, undefined, b.recipientBinding));
    } catch (e) { errors(res, e); }
  });
  r.get("/admin/quotes/:quoteId/final-offers/:offerId/test-readiness", ...admin, async (req, res) => {
    try { res.json(await finalOfferTestReadiness(req.params.quoteId, req.params.offerId, {
      id: getActiveUserId(req)!, verifiedEmail: (req as any).clerkVerifiedEmail, role: (req as any).session?.activePlatformRole,
    })); } catch (e) {
      if (e instanceof FinalOfferError || e instanceof z.ZodError) return errors(res, e);
      const failure = quoteTestFailure(e);
      res.status(503).json({ code: "QUOTE_TEST_STATUS_UNAVAILABLE", supportReference: failure.supportReference,
        message: "No se pudo consultar el estado de la prueba. No repitas el envío; contacta soporte con la referencia." });
    }
  });
  r.post("/admin/quotes/:quoteId/final-offers/:offerId/test-send", ...admin, async (req, res) => {
    try {
      if (Object.keys(req.query).length) throw new FinalOfferError("La prueba no acepta destinatarios ni parámetros adicionales.", 400);
      res.json(await sendFinalOfferTest(req.params.quoteId, req.params.offerId, {
      id: getActiveUserId(req)!, verifiedEmail: (req as any).clerkVerifiedEmail, role: (req as any).session?.activePlatformRole,
    }, req.body)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/final-offers/:offerId/reconcile", ...admin, async (req, res) => {
    try { res.json(await reconcileFinalOffer(req.params.quoteId, req.params.offerId, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/final-offers/:offerId/deactivate", ...admin, async (req, res) => {
    try {
      const b = z.object({ evidence: z.string().trim().min(20).max(4000),
        expectedVersion: z.number().int().nonnegative().optional() }).strict().parse(req.body);
      await db.transaction(async tx => {
        const q = await lockFinalQuote(tx, req.params.quoteId);
        if (b.expectedVersion !== undefined && q.commercialVersion !== b.expectedVersion)
          throw new FinalOfferError("La cotización cambió. Actualiza los requisitos antes de registrar evidencia.");
        const o = await tx.query.quoteOfferRevisions.findFirst({ where: and(eq(quoteOfferRevisions.id, req.params.offerId), eq(quoteOfferRevisions.quoteId, q.id)) });
        const s = o && await tx.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) });
        const managed = o && await tx.query.tokuLinks.findFirst({ where: eq(tokuLinks.offerRevisionId, o.id) });
        if (!s || !(o?.paymentRequest?.hostedUrl || s.paymentBinding?.paymentRequest?.hostedUrl) || managed || s.supersededAt)
          throw new FinalOfferError("No hay un enlace externo vigente para conciliar.", 409);
        if (["sending", "review"].includes(s.deliveryState)) throw new FinalOfferError("Reconcile unresolved delivery first");
        if (s.deactivationEvidence === b.evidence) return;
        await setAuditActor(tx, getActiveUserId(req)!, "external_link_reconciled");
        await tx.update(quoteFinalOfferStates).set({ deactivationEvidence: b.evidence, updatedAt: new Date() }).where(eq(quoteFinalOfferStates.offerRevisionId, o.id));
        await tx.insert(quoteActivityLog).values({ quoteId: q.id, actorId: getActiveUserId(req)!, actorType: "admin",
          actionType: "quote.external_link_manual_reconciliation", description: "Admin recorded external-link deactivation/manual reconciliation; not automatic provider enforcement",
          metadata: { offerRevisionId: o.id, evidence: b.evidence } });
      });
      res.json({ recorded: true, providerEnforced: false });
    } catch (e) { errors(res, e); }
  });
  const owned = async (req: any) => {
    const q = await db.query.quotes.findFirst({ where: and(eq(quotes.id, req.params.quoteId), eq(quotes.userId, getActiveUserId(req)!)) });
    if (!q) throw new FinalOfferError("Quote not found", 404);
    return q;
  };
  r.get("/client/quotes/:quoteId/final-offer", requireClient, async (req, res) => {
    try {
      const q = await owned(req);
      const rows = await finalOfferRows(db, q.id);
      const revisions = rows.filter(x => x.acceptedAt).map(x => ({ id: x.id, version: x.version, amount: x.amount,
        currency: x.currency, superseded: !!x.supersededAt }));
      const o = rows.find(x => x.version === q.priceProposalVersion && x.snapshot && x.acceptedAt && !x.supersededAt);
      if (!o) return res.json({ offer: null, revisions });
      // Do not expose internal customer validation, staff IDs or link-verification notes.
       const { fingerprints, reviewVersion, deadlineOverride, renewalAuthorization, manualSourcingAuthorityId, ...snapshot } = o.snapshot;
       if (snapshot.pricingConsiderationsInternal && snapshot.pricingAgreement)
         snapshot.pricingAgreement = { ...snapshot.pricingAgreement, reason: "" };
       const { linkVerification, authorization, preparationHash, ...paymentRequest } = o.paymentRequest;
      const window = await paymentWindow(db, q.id, o.id);
      const cancellation = await db.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, q.id) });
      const rawState = await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) });
      const payable = q.commercialStage === "sent" && !!window && new Date() < window.expiresAt && !cancellation && !o.deactivationEvidence &&
        !!rawState && (await paymentReadiness(db, o, rawState)).ready;
      const priceAdjustments = await customerQuoteAdjustments(q.id);
      res.json({ revisions, offer: { id: o.id, version: o.version, priceAdjustments, amount: o.amount, currency: o.currency, deadline: window?.expiresAt || o.deadline,
        acceptedAt: o.acceptedAt, snapshot: o.snapshot.communicationVersion >= 5 ? publicFinalOfferSnapshot(o.snapshot) : snapshot,
        paymentRequest: { ...paymentRequest, ...(!payable ? { hostedUrl: undefined } : {}) },
        payable, expired: new Date(window?.expiresAt || o.deadline!) <= new Date(), timezone: window?.timezone || snapshot.serviceTimezone,
        cancellation: cancellation ? { status: cancellation.status, refundStatus: cancellation.refundStatus, refundAmount: cancellation.refundAmount } : null } });
    } catch (e) { errors(res, e); }
  });
  const adjustmentPdf = async (req: any, res: any, customer: boolean) => {
    try {
      const q = customer ? await owned(req) : await db.query.quotes.findFirst({ where: eq(quotes.id, req.params.quoteId) });
      if (!q) throw new FinalOfferError("Quote not found", 404);
      const a = await db.query.quotePriceAdjustments.findFirst({ where: and(eq(quotePriceAdjustments.id, req.params.adjustmentId),
        eq(quotePriceAdjustments.quoteId, q.id)) });
      if (!a?.preparedDocument || customer && !a.sentAt) throw new FinalOfferError("Adjustment document not available", 404);
      res.set({ "Content-Type": "application/pdf", "Cache-Control": "no-store", "Content-Disposition": `inline; filename="Ajuste_v${a.version}.pdf"` });
      res.send(Buffer.from((a.preparedDocument as any).pdf, "base64"));
    } catch (e) { errors(res, e); }
  };
  r.get("/admin/quotes/:quoteId/price-adjustments/:adjustmentId/pdf", ...admin, (req, res) => adjustmentPdf(req, res, false));
  r.get("/client/quotes/:quoteId/price-adjustments/:adjustmentId/pdf", requireClient, (req, res) => adjustmentPdf(req, res, true));
  const pdf = async (req: any, res: any, customer: boolean) => {
    try {
      const q = customer ? await owned(req) : await db.query.quotes.findFirst({ where: eq(quotes.id, req.params.quoteId) });
      if (!q) throw new FinalOfferError("Quote not found", 404);
      const historical = await db.query.quoteOfferRevisions.findFirst({ where: and(
        eq(quoteOfferRevisions.id, req.params.offerId), eq(quoteOfferRevisions.quoteId, q.id)) });
      const retained = historical && await db.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, historical.id) });
      const { offer, state } = historical && retained?.acceptedAt
        ? { offer: historical, state: retained }
        : await assertFinalOfferCurrent(db, q, req.params.offerId);
      if (customer && !state.acceptedAt) throw new FinalOfferError("Offer has not been sent");
      const language = req.query.language === "en" ? "en" : "es";
      if (!state.supersededAt && (offer.paymentRequest?.hostedUrl || state.paymentBinding) &&
        !(await paymentReadiness(db, offer, state)).ready) throw new FinalOfferError("Live payment artifact is unavailable while payment is blocked");
      const buffer = Buffer.from(outgoingPdf(state, language), "base64");
      res.set({ "Content-Type": "application/pdf", "Cache-Control": "no-store", "Content-Disposition": `inline; filename="Final_v${offer.version}.pdf"` });
      res.send(buffer);
    } catch (e) { errors(res, e); }
  };
  r.get("/admin/quotes/:quoteId/final-offers/:offerId/pdf", ...admin, (req, res) => pdf(req, res, false));
  r.get("/client/quotes/:quoteId/final-offers/:offerId/pdf", requireClient, (req, res) => pdf(req, res, true));
  r.get("/client/quotes/:quoteId/final-offers/:offerId/checkout", requireClient, async (req, res) => {
    try {
      await db.transaction(async tx => {
        await owned(req);
        const q = await lockFinalQuote(tx, req.params.quoteId);
        const { offer, state } = await assertFinalOfferCurrent(tx, q, req.params.offerId);
        const window = await paymentWindow(tx, q.id, offer.id);
        const cancellation = await tx.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, q.id) });
        if (!window || new Date() < window.sentAt || new Date() >= window.expiresAt || cancellation)
          throw new FinalOfferError("Offer is expired or cancellation is pending; request an updated quote");
        const outgoing = outgoingOffer(offer, state);
        if (!state.acceptedAt || !outgoing.paymentRequest?.hostedUrl || state.deactivationEvidence || q.commercialStage !== "sent" ||
          !(await paymentReadiness(tx, offer, state)).ready)
          throw new FinalOfferError("This payment request is no longer payable through this application");
        res.set("Cache-Control", "no-store").redirect(303, outgoing.paymentRequest.hostedUrl);
      });
    } catch (e) { errors(res, e); }
  });
  return r;
}

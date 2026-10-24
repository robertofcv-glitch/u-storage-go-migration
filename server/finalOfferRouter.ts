import { Router } from "express";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { quotes, quoteFinalOfferStates, quoteOfferRevisions, quoteActivityLog } from "@shared/schema";
import { requireAdmin, requireAdminPermission, requirePlatformPermission, requireClient, getActiveUserId } from "./authMiddleware";
import { FinalOfferError, lockFinalQuote, finalReviewContext, finalOfferRows, saveFinalReview, prepareFinalOffer, sendFinalOffer, reconcileFinalOffer, assertFinalOfferCurrent } from "./services/finalOffers";
import { setAuditActor } from "./services/quoteLifecycle";
import { paymentWindow } from "./services/quoteFinance";
import { quoteCancellations } from "@shared/schema";
import { reviewEstimateHistory } from "@shared/reviewPreparation";

const admin = [requireAdmin, requirePlatformPermission("module:quotes"), requireAdminPermission("canManageQuotes")] as any;
const errors = (res: any, e: any) => res.status(e instanceof z.ZodError ? 400 : e.status || 500).json({
  message: e instanceof z.ZodError ? e.issues.map(x => x.message).join("; ") : e instanceof FinalOfferError ? e.message : "Final offer operation failed; review durable send state before retrying",
});
export function registerFinalOfferRouter() {
  const r = Router();
  r.get("/admin/quotes/:quoteId/final-review", ...admin, async (req, res) => {
    try {
      const q = await db.query.quotes.findFirst({ where: eq(quotes.id, req.params.quoteId) });
      if (!q) return res.status(404).json({ message: "Quote not found" });
      const c = await finalReviewContext(db, q);
      res.json({ quoteReviewVersion: q.quoteReviewVersion, details: c.details, contactOutcome: q.finalReview?.contactOutcome || "",
        ancillary: c.ancillary, checklist: c.checklist, missing: c.missing, calculated: c.calculated,
        preparationDraft: q.finalReview?.preparationDraft || {},
        estimateHistory: reviewEstimateHistory(q), offers: await finalOfferRows(db, q.id) });
    } catch (e) { errors(res, e); }
  });
  r.patch("/admin/quotes/:quoteId/final-review", ...admin, async (req, res) => {
    try { res.json(await saveFinalReview(req.params.quoteId, req.body, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/final-offers", ...admin, async (req, res) => {
    try { res.status(201).json(await prepareFinalOffer(req.params.quoteId, req.body, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/final-offers/:offerId/send", ...admin, async (req, res) => {
    try {
      const b = z.object({ language: z.enum(["es", "en"]) }).strict().parse(req.body);
      res.json(await sendFinalOffer(req.params.quoteId, req.params.offerId, getActiveUserId(req)!, b.language));
    } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/final-offers/:offerId/reconcile", ...admin, async (req, res) => {
    try { res.json(await reconcileFinalOffer(req.params.quoteId, req.params.offerId, getActiveUserId(req)!)); } catch (e) { errors(res, e); }
  });
  r.post("/admin/quotes/:quoteId/final-offers/:offerId/deactivate", ...admin, async (req, res) => {
    try {
      const b = z.object({ evidence: z.string().trim().min(20).max(4000) }).strict().parse(req.body);
      await db.transaction(async tx => {
        const q = await lockFinalQuote(tx, req.params.quoteId);
        const o = await tx.query.quoteOfferRevisions.findFirst({ where: and(eq(quoteOfferRevisions.id, req.params.offerId), eq(quoteOfferRevisions.quoteId, q.id)) });
        const s = o && await tx.query.quoteFinalOfferStates.findFirst({ where: eq(quoteFinalOfferStates.offerRevisionId, o.id) });
        if (!s || !o?.paymentRequest?.hostedUrl) throw new FinalOfferError("External hosted payment request not found", 404);
        if (["sending", "review"].includes(s.deliveryState)) throw new FinalOfferError("Reconcile unresolved delivery first");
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
      const o = rows.find(x => x.version === q.priceProposalVersion && x.snapshot && x.acceptedAt && !x.supersededAt);
      if (!o) return res.json({ offer: null });
      // Do not expose internal customer validation, staff IDs or link-verification notes.
      const { fingerprints, reviewVersion, deadlineOverride, renewalAuthorization, ...snapshot } = o.snapshot;
      const { linkVerification, authorization, ...paymentRequest } = o.paymentRequest;
      const window = await paymentWindow(db, q.id, o.id);
      const cancellation = await db.query.quoteCancellations.findFirst({ where: eq(quoteCancellations.quoteId, q.id) });
      const payable = q.commercialStage === "sent" && !!window && new Date() < window.expiresAt && !cancellation && !o.deactivationEvidence;
      res.json({ offer: { id: o.id, version: o.version, amount: o.amount, currency: o.currency, deadline: window?.expiresAt || o.deadline,
        acceptedAt: o.acceptedAt, snapshot, paymentRequest: { ...paymentRequest, ...(!payable ? { hostedUrl: undefined } : {}) },
        payable, expired: new Date(window?.expiresAt || o.deadline!) <= new Date(), timezone: window?.timezone || snapshot.serviceTimezone,
        cancellation: cancellation ? { status: cancellation.status, refundStatus: cancellation.refundStatus, refundAmount: cancellation.refundAmount } : null } });
    } catch (e) { errors(res, e); }
  });
  const pdf = async (req: any, res: any, customer: boolean) => {
    try {
      const q = customer ? await owned(req) : await db.query.quotes.findFirst({ where: eq(quotes.id, req.params.quoteId) });
      if (!q) throw new FinalOfferError("Quote not found", 404);
      const { offer, state } = await assertFinalOfferCurrent(db, q, req.params.offerId);
      if (customer && !state.acceptedAt) throw new FinalOfferError("Offer has not been sent");
      const language = req.query.language === "en" ? "en" : "es";
      const buffer = Buffer.from(language === "en" ? state.pdfEn : state.pdfEs, "base64");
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
        if (!state.acceptedAt || !offer.paymentRequest?.hostedUrl || state.deactivationEvidence || q.commercialStage !== "sent")
          throw new FinalOfferError("This payment request is no longer payable through this application");
        res.set("Cache-Control", "no-store").redirect(303, offer.paymentRequest.hostedUrl);
      });
    } catch (e) { errors(res, e); }
  });
  return r;
}

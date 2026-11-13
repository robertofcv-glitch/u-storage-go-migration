import type { Request, Response, NextFunction } from "express";
import { getCallerUserId, getPlatformAdminAccess } from "./authMiddleware";
import { storage } from "./storage";
import { hasPlatformPermission } from "@shared/platformAdmin";
import { assertDraftOpen, AssistedDraftError, canAccessQuoteDraft } from "./services/assistedDraftClosure";
import { quoteAuditContext } from "./quoteAuditContext";
import { SALES_SECTIONS, sectionPermissionEvidence } from "@shared/sectionPermissions";

/** Preserve customer-owner reads; staff reads still require their active workspace. */
export async function requireQuoteOwnerOrViewing(req: Request, res: Response, next: NextFunction) {
  try {
    const actorId = getCallerUserId(req);
    if (!actorId) return res.status(401).json({ message: "Authentication required" });
    const user = await storage.getUser(actorId);
    if (!user?.isActive) return res.status(403).json({ message: "Active account required" });
    const quote = await storage.getQuote(req.params.quoteId || req.params.id);
    if (!quote) return res.status(404).json({ message: "Quote not found" });
    if (quote.userId === actorId) return next();
    return requireQuoteViewing(req, res, next);
  } catch {
    res.status(503).json({ message: "Quote access could not be verified" });
  }
}

/** Legacy customer PDF actions are not staff read actions. */
export async function requireQuoteOwnerOrManagement(req: Request, res: Response, next: NextFunction) {
  try {
    const actorId = getCallerUserId(req);
    if (!actorId) return res.status(401).json({ message: "Authentication required" });
    const user = await storage.getUser(actorId);
    if (!user?.isActive) return res.status(403).json({ message: "Active account required" });
    const quote = await storage.getQuote(req.params.id);
    if (!quote) return res.status(404).json({ message: "Quote not found" });
    if (quote.userId === actorId) return next();
    const access = await getPlatformAdminAccess(actorId, (req as any).session?.activePlatformRole);
    if (!hasPlatformPermission(access.effectivePermissions, SALES_SECTIONS.quotes))
      return res.status(403).json({ message: "This workspace role cannot manage quotes" });
    if (!(access.effectivePermissions.includes("*") || access.effectivePermissions.includes("action:quotes:manage")))
      return res.status(403).json({ message: "Quote management authority required" });
    quoteAuditContext.getStore()?.platformRequirements?.add("module:quotes");
    quoteAuditContext.getStore()?.platformRequirements?.add(sectionPermissionEvidence(access.effectivePermissions, SALES_SECTIONS.quotes));
    quoteAuditContext.getStore()?.platformRequirements?.add("action:quotes:manage");
    return next();
  } catch {
    res.status(503).json({ message: "Quote management authority could not be verified" });
  }
}

/** Read authority only. Never use this middleware to authorize a command. */
export async function requireQuoteViewing(req: Request, res: Response, next: NextFunction) {
  res.set("Cache-Control", "no-store");
  const actorId = getCallerUserId(req);
  if (!actorId) return res.status(401).json({ message: "Authentication required" });
  try {
    const user = await storage.getUser(actorId);
    if (!user || user.isActive !== true) return res.status(403).json({ message: "Active account required" });
    const access = await getPlatformAdminAccess(actorId, (req as any).session?.activePlatformRole);
    if (!hasPlatformPermission(access.effectivePermissions, SALES_SECTIONS.quotes))
      return res.status(403).json({ message: "This workspace role cannot view quotes" });
    const id = req.params.quoteId || req.params.id;
    if (id) {
      const quote = await storage.getQuote(id);
      if (!quote) return res.status(404).json({ message: "Quote not found" });
      if (quote.isPartial && !canAccessQuoteDraft(quote, {
        actorId, superadmin: access.effectivePermissions.includes("*"), sales: true,
      })) return res.status(403).json({ message: "Private draft access denied" });
      await assertDraftOpen(id);
    }
    (req as any).platformAdminAccess = access;
    next();
  } catch (error) {
    if (error instanceof AssistedDraftError)
      return res.status(error.status).json({ code: error.code, message: error.message });
    res.status(503).json({ code: "QUOTE_VIEW_UNAVAILABLE", message: "Quote viewing authority could not be verified. Please retry." });
  }
}

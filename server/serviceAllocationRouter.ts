import type { Router } from "express";
import { getActiveUserId, requireAdmin, requirePlatformPermission } from "./authMiddleware";
import { requireCompanyPermission } from "./companyAuthorization";
import { db } from "./db";
import { allocationView, serviceAllocationCommand } from "./services/serviceAllocation";
import { credentialProjection, decideCredential, operationsAuthority, requireAllocationSchema, savePersonnelPreferences } from "./services/personnelCredentials";
import { z } from "zod";
import { PLATFORM_CAPABILITIES } from "@shared/platformAdmin";
import { selectQuoteVehicles, quoteVehicleSelection } from "./services/quoteVehicleSelection";
import { getLibraryDocument, reviewLibraryDocument } from "./services/partnerDocuments";
import { sendPartnerDocumentFile } from "./partnerDocumentFile";
import { PersonnelError } from "./services/personnel";
import { serviceAssignmentAccess } from "./serviceAssignmentAccess";

export function registerServiceAllocationRoutes(r: Router, admin: any[], errors: (res: any, error: unknown) => any) {
  const serviceAdmin = [requireAdmin, requirePlatformPermission(PLATFORM_CAPABILITIES.SERVICE_READ)];
  const actor = (req: any) => ({ userId: getActiveUserId(req)!, activeRole: req.session?.activePlatformRole,
    companyId: req.company?.id, membershipId: req.companyMembership?.id });
  const handle = (fn: (req: any, res: any) => Promise<any>) => async (req: any, res: any) => {
    res.set("Cache-Control", "private, no-store");
    try { await fn(req, res); } catch (e) { errors(res, e); }
  };
  for (const isAdmin of [true, false]) {
    const base = `/${isAdmin ? "admin" : "partner"}/dispatch`;
    r.get(`${base}/assignments/:id/allocation`, ...(isAdmin ? serviceAdmin : [requireCompanyPermission("dispatch:manage")]),
      handle(async (req, res) => res.json(await db.transaction(tx => allocationView(tx, req.params.id, actor(req), isAdmin),
        { isolationLevel: "repeatable read" }))));
    r.post(`${base}/assignments/:id/allocation`, ...(isAdmin ? serviceAdmin : [requireCompanyPermission("dispatch:manage")]),
      handle(async (req, res) => res.json(await serviceAllocationCommand(req.params.id, req.body, actor(req), isAdmin))));
    r.get(`${base}/personnel/:id/credentials`, ...(isAdmin ? serviceAdmin : [requireCompanyPermission("fleet:manage")]),
      handle(async (req, res) => res.json(await db.transaction(async tx => {
        await requireAllocationSchema(tx);
        // A quote reader cannot inspect personnel review evidence.
        if (isAdmin) await operationsAuthority(tx, actor(req));
        const companyId = isAdmin ? z.string().min(1).parse(req.query.companyId) : req.company.id;
        return { ...await credentialProjection(tx, companyId, req.params.id), canReview: isAdmin };
      }, { isolationLevel: "repeatable read" }))));
  }
  r.patch("/partner/dispatch/personnel/:id/preferences", requireCompanyPermission("fleet:manage"),
    handle(async (req, res) => res.json(await savePersonnelPreferences(req.params.id, req.body, actor(req)))));
  r.post("/admin/dispatch/personnel/:id/credentials", ...serviceAdmin,
    handle(async (req, res) => res.json(await decideCredential(req.params.id, req.body, actor(req)))));
  const credentialFile = "/admin/dispatch/personnel/:id/credential-documents/:documentId";
  r.get(credentialFile + "/file", ...serviceAdmin, handle(async (req, res) => {
    await db.transaction(tx => operationsAuthority(tx, actor(req)));
    const companyId = z.string().min(1).parse(req.query.companyId);
    const document = await getLibraryDocument(req.params.documentId, undefined, true);
    if (document.scope !== "personnel" || document.crewId !== req.params.id || document.moverProfileId !== companyId)
      throw new PersonnelError("Documento no encontrado / Document not found", 404);
    sendPartnerDocumentFile(res, document, req.query.download === "1");
  }));
  r.put(credentialFile + "/review", ...serviceAdmin, handle(async (req, res) => {
    const { companyId, ...review } = z.object({ companyId: z.string().min(1), status: z.enum(["approved", "rejected", "changes_requested"]),
      reviewNote: z.string().optional() }).strict().parse(req.body);
    res.json(await reviewLibraryDocument(req.params.documentId, actor(req).userId, review,
      { companyId, crewId: req.params.id, activeRole: actor(req).activeRole }));
  }));
  r.get("/admin/dispatch/quotes/:quoteId/vehicle-selection", requireAdmin, serviceAssignmentAccess([requirePlatformPermission("module:quotes")], true),
    handle(async (req, res) => res.json(await quoteVehicleSelection(req.params.quoteId, actor(req),
      typeof req.query.companyId === "string" && req.query.companyId ? req.query.companyId : undefined))));
  r.post("/admin/dispatch/quotes/:quoteId/vehicle-selection", ...serviceAdmin,
    handle(async (req, res) => res.json(await selectQuoteVehicles(req.params.quoteId, req.body, actor(req)))));
}

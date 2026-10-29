import { Router, type Request, type Response, type NextFunction } from "express";
import { ZodError } from "zod";
import { getActiveUserId, getCallerUserId, isAdminImpersonating, requireAdmin, requirePlatformPermission } from "./authMiddleware";
import { canInspectWaivers, waiverAudit, onboardingProjection, onboardingQueue, scopedDocumentWaiver, setWaiverPolicy } from "./services/moverOnboarding";
import { MoverLifecycleError } from "./services/moverLifecycle";
import { requireCompanyPermission } from "./companyAuthorization";
import { db } from "./db";
import { partnerCrews } from "@shared/schema";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { logEvent, safeErrorMetadata } from "./privateLogging";
import {
  DocumentError, documentCatalogue, saveDocumentType, archiveDocumentType, installDocumentTemplates,
  documentVehicles, listLibrary, uploadLibraryDocument, getLibraryDocument, reviewLibraryDocument,
  libraryHistory, deletePrivateDocuments, safeDocumentName,
} from "./services/partnerDocuments";

export const partnerDocumentRouter = Router();
partnerDocumentRouter.use((_req, res, next) => { res.set("Cache-Control", "private, no-store"); next(); });
const admin = [requireAdmin, requirePlatformPermission("module:companies")];
const read = requireCompanyPermission("company:read");
const manage = requireCompanyPermission("company:manage");
const canPersonnel = (req: Request) => (req as any).companyPermissions?.includes("company:manage");
async function checkPersonnelDocument(req: Request) {
  const document = await getLibraryDocument(req.params.id, company(req));
  if (document.scope === "personnel" && !canPersonnel(req)) throw new DocumentError(404, "Document not found");
  return document;
}
const company = (req: Request) => (req as any).company.id as string;
const actor = (req: Request) => {
  const id = req.path.startsWith("/api/admin/") ? getCallerUserId(req) : getActiveUserId(req);
  if (!id) throw new DocumentError(401, "Authentication required");
  return id;
};
function expectedCompany(req: Request) {
  if (req.body?.expectedCompanyId !== undefined && req.body.expectedCompanyId !== company(req))
    throw new DocumentError(409, "Company changed. Reload before saving / La empresa cambió. Recarga antes de guardar");
}
const route = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => { void fn(req, res).catch(next); };

const waiverActor = (req: Request) => ({ userId: actor(req), role: (req as any).session?.activePlatformRole,
  impersonating: isAdminImpersonating(req) || !!(req as any).session?.impersonatedUser || !!(req as any).session?.originalAdminUser });
partnerDocumentRouter.get("/api/admin/mover-onboarding", ...admin, route(async (_req, res) => res.json(await onboardingQueue())));
partnerDocumentRouter.get("/api/admin/movers/:id/onboarding", ...admin, route(async (req, res) => {
  return res.json(await db.transaction(async tx => {
    const audit = await canInspectWaivers(waiverActor(req), tx);
    return onboardingProjection(req.params.id, tx, audit);
  }, { isolationLevel: "repeatable read" }));
}));
partnerDocumentRouter.get("/api/admin/movers/:id/document-waivers", ...admin, route(async (req, res) =>
  res.json(await waiverAudit(req.params.id, waiverActor(req)))));
partnerDocumentRouter.post("/api/admin/movers/:id/document-waivers", ...admin, route(async (req, res) =>
  res.status(201).json(await scopedDocumentWaiver(req.params.id, waiverActor(req), req.body))));
partnerDocumentRouter.put("/api/admin/document-types/:id/waiver-policy", ...admin, route(async (req, res) =>
  res.json(await setWaiverPolicy(req.params.id, waiverActor(req), req.body))));
partnerDocumentRouter.get("/api/admin/document-types", ...admin, route(async (_req, res) => res.json(await documentCatalogue())));
partnerDocumentRouter.post("/api/admin/document-types/templates", ...admin, route(async (req, res) => res.json(await installDocumentTemplates(actor(req)))));
partnerDocumentRouter.post("/api/admin/document-types", ...admin, route(async (req, res) => res.status(201).json(await saveDocumentType(null, req.body, actor(req)))));
partnerDocumentRouter.put("/api/admin/document-types/:id", ...admin, route(async (req, res) => res.json(await saveDocumentType(req.params.id, req.body, actor(req)))));
partnerDocumentRouter.delete("/api/admin/document-types/:id", ...admin, route(async (req, res) => res.json(await archiveDocumentType(req.params.id, actor(req)))));
partnerDocumentRouter.get("/api/mover/document-types", read, route(async (_req, res) => res.json(await documentCatalogue(true))));
partnerDocumentRouter.get("/api/mover/document-vehicles", read, route(async (req, res) => res.json(await documentVehicles(company(req)))));
partnerDocumentRouter.get("/api/mover/documents", read, route(async (req, res) => res.json(await listLibrary(company(req), false, canPersonnel(req)))));
partnerDocumentRouter.get("/api/mover/document-personnel", manage, route(async (req, res) =>
  res.json(await db.select({ id: partnerCrews.id, name: partnerCrews.name, isActive: partnerCrews.isActive }).from(partnerCrews).where(eq(partnerCrews.moverProfileId, company(req))))));
partnerDocumentRouter.post("/api/mover/documents", manage, route(async (req, res) => {
  expectedCompany(req);
  res.status(201).json(await uploadLibraryDocument(company(req), actor(req), req.body));
}));
partnerDocumentRouter.post("/api/mover/documents/:id/submit-copy", manage, route(async (req, res) => {
  expectedCompany(req);
  res.status(201).json(await uploadLibraryDocument(company(req), actor(req), req.body, req.params.id));
}));
partnerDocumentRouter.delete("/api/mover/documents/:id", manage, route(async (req, res) => {
  expectedCompany(req);
  await deletePrivateDocuments(req.params.id, company(req));
  res.json({ message: "Private versions deleted / Versiones privadas eliminadas" });
}));
partnerDocumentRouter.get("/api/admin/partner-documents", ...admin, route(async (_req, res) => res.json(await listLibrary(undefined, true))));
partnerDocumentRouter.get("/api/admin/movers/:moverId/documents", ...admin, route(async (req, res) => res.json(await listLibrary(req.params.moverId, true))));
partnerDocumentRouter.put("/api/admin/documents/:id/review", ...admin, route(async (req, res) =>
  res.json(await reviewLibraryDocument(req.params.id, actor(req), req.body))));
partnerDocumentRouter.get("/api/mover/documents/:id/history", read, route(async (req, res) => {
  await checkPersonnelDocument(req);
  res.json(await libraryHistory(req.params.id, company(req)));
}));
partnerDocumentRouter.get("/api/admin/documents/:id/history", ...admin, route(async (req, res) =>
  res.json(await libraryHistory(req.params.id, undefined, true))));

async function file(req: Request, res: Response, adminAccess: boolean) {
  const document = adminAccess ? await getLibraryDocument(req.params.id, undefined, true) : await checkPersonnelDocument(req);
  if (!document.fileData) throw new DocumentError(404, "Document file not found");
  const bytes = Buffer.from(document.fileData, "base64");
  // Old files remain downloadable, but unknown historical MIME is never rendered inline.
  const known = ["application/pdf", "image/jpeg", "image/png"].includes(document.fileType || "");
  const name = safeDocumentName(document.fileName);
  res.set({
    "Content-Type": known ? document.fileType! : "application/octet-stream",
    "Content-Length": String(bytes.length),
    "Content-Disposition": `${req.query.download === "1" || !known ? "attachment" : "inline"}; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'; frame-ancestors 'self'",
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  });
  res.send(bytes);
}
partnerDocumentRouter.get("/api/mover/documents/:id/file", read, route((req, res) => file(req, res, false)));
partnerDocumentRouter.get("/api/admin/documents/:id/file", ...admin, route((req, res) => file(req, res, true)));
partnerDocumentRouter.use((error: any, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(error);
  res.set("Cache-Control", "no-store");
  if (error instanceof DocumentError) return void res.status(error.status).json({ message: error.message });
  if (error instanceof MoverLifecycleError) return void res.status(error.status).json({ message: error.message });
  if (error instanceof ZodError) return void res.status(400).json({ message: "Invalid document fields / Campos inválidos", fields: error.issues.map(i => i.path.join(".")) });
  const code = safeErrorMetadata(error).code;
  if (code === "23505") return void res.status(409).json({ message: "Document type key already exists / Clave existente" });
  if (code === "25006") return void res.status(423).json({ code: "DOCUMENT_READ_ONLY",
    message: "Document changes are paused on this read-only database connection. Ask the platform operator to review write authorization for this environment; saving the profile does not enable uploads. / Los cambios de documentos están pausados en esta conexión de solo lectura. Solicita revisar la autorización de escritura de este entorno; guardar el perfil no habilita las cargas." });
  // The matched route is authored by this router; never log URL parameters,
  // query strings, filenames, document IDs or user-supplied operation names.
  const stage = req.method === "GET" && req.route?.path === "/api/admin/document-types"
    ? "document-catalogue" : req.method === "GET" && [
      "/api/admin/partner-documents", "/api/admin/movers/:moverId/documents",
    ].includes(req.route?.path) ? "document-review-library" : "document-operation";
  const supportReference = randomUUID();
  const schemaUnavailable = code === "42703" || code === "42P01";
  logEvent("partner.document_operation_failed", {
    error, stage, supportReference, status: schemaUnavailable ? 503 : 500, result: "failed",
  }, "error");
  if (schemaUnavailable) {
    return void res.status(503).json({
      code: "DOCUMENT_SCHEMA_UNAVAILABLE", supportReference,
      message: "The document library needs database preparation. Ask support to verify the reviewed document prerequisites for this environment, then retry. / La biblioteca requiere preparación de base de datos. Solicita verificar los requisitos de documentos de este entorno y reintenta.",
    });
  }
  res.status(500).json({ code: "DOCUMENT_OPERATION_UNAVAILABLE", supportReference,
    message: "Document operation failed. Use the support reference for review. / No se pudo completar la operación. Usa la referencia de soporte para revisión." });
});

import { Router, type Request, type Response, type NextFunction } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { getCallerUserId, getPlatformAdminAccess, isAdminImpersonating, requireAdmin } from "./authMiddleware";
import { privateHeaders, tokuCsrf } from "./tokuRouter";
import { canUseServiceSurvey } from "@shared/serviceSurvey";
import { quoteAuditContext } from "./quoteAuditContext";
import {
  SurveyError, readSurveyConfig, publishSurvey, readServiceSurvey, createSurveyInvitation, prepareSurveyWhatsApp,
  revokeSurveyInvitation, captureHistoricalSurvey, readPublicSurvey, submitPublicSurvey,
} from "./services/serviceSurveys";
import { requestSurveyEmail } from "./services/serviceSurveyDelivery";

const permissions = (p: readonly string[]) => Object.fromEntries(
  (["view", "send", "configure", "historical"] as const).map(action => [action, canUseServiceSurvey(p, action)]));
function surveyAccess(action: "view" | "send" | "configure" | "historical") {
  return async (req: Request, res: Response, next: NextFunction) => {
    const actorId = getCallerUserId(req);
    if (!actorId) return res.status(401).json({ message: "Inicia sesión." });
    try {
      const access = await getPlatformAdminAccess(actorId, (req as any).session?.activePlatformRole);
      if (!canUseServiceSurvey(access.effectivePermissions, action)) return res.status(403).json({ message: "Tu rol no permite esta acción de encuestas." });
      if (req.method !== "GET" && isAdminImpersonating(req)) return res.status(403).json({ message: "Sal de la suplantación antes de cambiar encuestas." });
      (req as any).surveyPermissions = permissions(access.effectivePermissions);
      const audit = quoteAuditContext.getStore();
      if (!access.effectivePermissions.includes("*")) {
        const requirement = action === "configure" ? "action:ratings:manage" :
          action === "historical" ? "capability:services:cx_close" :
          access.effectivePermissions.find(p => ["capability:services:cx_prepare", "capability:services:cx_close", ...(action === "view" ? ["module:ratings"] : [])].includes(p));
        if (requirement) audit?.platformRequirements?.add(requirement);
        if (action === "configure") audit?.platformRequirements?.add("module:ratings");
      }
      next();
    } catch { res.status(503).json({ message: "No se pudo verificar el permiso de encuestas." }); }
  };
}
const bounded = (req: Request, res: Response, next: NextFunction) =>
  Buffer.byteLength(JSON.stringify(req.body ?? {})) > 40_000 ? res.status(413).json({ message: "Respuestas demasiado extensas." }) : next();
function failure(res: Response, error: unknown) {
  if (error instanceof SurveyError) return res.status(error.status).json({ message: error.message });
  if (error instanceof z.ZodError) return res.status(400).json({ message: "Revisa los datos de la encuesta." });
  return res.status(503).json({ message: "Encuestas no disponibles. Actualiza o revisa la preparación de la aplicación." });
}
export function serviceSurveyRouter() {
  const r = Router();
  const reads = rateLimit({ windowMs: 15 * 60_000, limit: 180, standardHeaders: "draft-7", legacyHeaders: false, message: { message: "Demasiadas solicitudes. Intenta más tarde." } });
  const writes = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false, message: { message: "Demasiados intentos. Intenta más tarde." } });
  r.use("/service-surveys/public", privateHeaders, reads);
  r.get("/service-surveys/public/:token", async (req, res) => {
    try { res.json(await readPublicSurvey(req.params.token)); } catch { res.status(503).json({ state: "unavailable" }); }
  });
  r.post("/service-surveys/public/:token", writes, bounded, async (req, res) => {
    try { res.json(await submitPublicSurvey(req.params.token, req.body)); } catch (e) { failure(res, e); }
  });
  r.get("/admin/service-surveys/config", privateHeaders, requireAdmin, surveyAccess("configure"), async (req, res) => {
    try { res.json({ ...await readSurveyConfig(), permissions: (req as any).surveyPermissions }); } catch (e) { failure(res, e); }
  });
  r.post("/admin/service-surveys/config", privateHeaders, tokuCsrf, requireAdmin, surveyAccess("configure"), bounded, async (req, res) => {
    try { res.json(await publishSurvey(req.body, getCallerUserId(req)!)); } catch (e) { failure(res, e); }
  });
  r.get("/admin/services/:serviceId/survey", privateHeaders, requireAdmin, surveyAccess("view"), async (req, res) => {
    try { res.json({ ...await readServiceSurvey(req.params.serviceId), permissions: (req as any).surveyPermissions }); } catch (e) { failure(res, e); }
  });
  for (const [path, action, handler] of [
    ["invite", "send", (id: string, body: unknown, actor: string) => createSurveyInvitation(id, actor)],
    ["whatsapp", "send", (id: string, body: unknown, actor: string) => prepareSurveyWhatsApp(id, actor)],
    ["email", "send", requestSurveyEmail],
    ["revoke", "send", (id: string, body: unknown, actor: string) => revokeSurveyInvitation(id, actor)],
    ["historical", "historical", captureHistoricalSurvey],
  ] as const) {
    r.post(`/admin/services/:serviceId/survey/${path}`, privateHeaders, tokuCsrf, requireAdmin, surveyAccess(action), bounded, async (req, res) => {
      try { res.json(await handler(req.params.serviceId, req.body, getCallerUserId(req)!)); } catch (e) { failure(res, e); }
    });
  }
  return r;
}

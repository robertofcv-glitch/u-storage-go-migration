import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "./authMiddleware";
import { requireCommunicationAccess } from "./communicationAuthorization";
import { storage } from "./storage";
import { EMAIL_DELIVERY_PATHS } from "@shared/emailDeliveryInventory";
import { allEditorial, saveEditorial, editorialKeys, editorialSchema, EDITORIAL_PREFIX } from "./services/communicationEditorial";
import { preQuoteEmailAvailability } from "./services/preQuoteNotifications";
import { communicationPreviews } from "./services/communicationPreviews";

export function communicationWorkspaceRouter() {
  const router = Router();
  router.use(["/admin/communication-workspace", "/admin/communication-editorial", "/admin/communication-previews"],
    requireAdmin, requireCommunicationAccess("content"));
  router.get("/admin/communication-workspace", async (_req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const [templates, triggers, editorial, status] = await Promise.all([
        storage.getAllEmailTemplates(), storage.getAllEmailTriggers(), allEditorial(), preQuoteEmailAvailability(),
      ]);
      res.json({ paths: EMAIL_DELIVERY_PATHS, templates: templates.filter(t => !t.templateKey.startsWith(EDITORIAL_PREFIX)),
        triggers: triggers.map(trigger => ({ ...trigger, executable: false, dispatcher: null })),
        editorial, availability: { ready: status.state === "ready", reason: status.reason } });
    } catch { res.status(503).json({ message: "No se pudo verificar el espacio de comunicaciones." }); }
  });
  router.put("/admin/communication-editorial/:key", async (req, res) => {
    try {
      const key = z.enum(editorialKeys).parse(req.params.key);
      res.json(await saveEditorial(key, req.body));
    } catch (error: any) { res.status(400).json({ message: error.message }); }
  });
  router.all("/admin/communication-previews", async (req, res) => {
    if (!["GET", "POST"].includes(req.method)) return res.sendStatus(405);
    res.set("Cache-Control", "private, no-store");
    try {
      const input = req.method === "GET" ? req.query : req.body;
      const editorial = await allEditorial();
      if (input.editorial !== undefined) {
        const proposed = z.partialRecord(z.enum(editorialKeys), editorialSchema).parse(input.editorial);
        Object.assign(editorial, proposed);
      }
      res.json(communicationPreviews(input.language === "en" ? "en" : "es", input.content === "minimal" ? "minimal" : "full", editorial));
    } catch (error: any) { res.status(400).json({ message: error.message }); }
  });
  // No runtime consumes catalog trigger bindings. Preserve rows without presenting
  // a saved preference as installed dispatch authority.
  router.use("/admin/email-triggers", requireAdmin, requireCommunicationAccess("content"), (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    res.status(409).json({ message: "Estos disparadores almacenados no tienen un ejecutor. Configuración no operativa; usa las acciones del flujo existente." });
  });
  return router;
}

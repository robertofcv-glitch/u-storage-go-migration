import { Router, type Request } from "express";
import { z } from "zod";
import { requireAuth, getCallerUserId, isAdminImpersonating } from "../authMiddleware";
import { logEvent } from "../privateLogging";
import { adminDeletionService, type AdminDeletionService, type DeletionActor } from "./service";
import { deletionSchemaReady } from "./schema";
import { DeletionError } from "./policy";

const routeParams = z.object({
  kind: z.enum(["quotes", "users", "companies"]), id: z.string().min(1).max(128),
});
const deleteBody = z.object({
  previewToken: z.string().min(1).max(2048),
  confirmation: z.string().min(1).max(512),
  reason: z.string().trim().min(3).max(240),
}).strict();
const actor = (req: Request): DeletionActor => ({
  id: getCallerUserId(req) || "", activeRole: (req as any).session?.activePlatformRole,
  impersonating: isAdminImpersonating(req),
});
export function registerAdminDeletionRouter(service: AdminDeletionService = adminDeletionService) {
  const router = Router();
  router.use("/admin/deletion-capabilities", requireAuth);
  router.use("/admin/deletions", requireAuth);
  router.get("/admin/deletion-capabilities", async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const authorized = await service.authorized(actor(req));
      res.json({ canDelete: authorized && deletionSchemaReady(),
        reason: !authorized ? "superadmin_required" : !deletionSchemaReady() ? "deletion_schema_not_ready" : "ready" });
    } catch (error) {
      logEvent("admin.deletion_failed", { error }, "error");
      res.status(503).json({ canDelete: false, reason: "unavailable" });
    }
  });
  const failure = (res: any, error: unknown) => {
    logEvent("admin.deletion_failed", { error }, "warn");
    res.status(error instanceof DeletionError ? error.status : 503).json({
      code: error instanceof DeletionError ? error.code : "DELETION_UNAVAILABLE",
      message: "Deletion was not completed. Refresh the preview and review the current restrictions.",
    });
  };
  router.get("/admin/deletions/:kind/:id", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const params = routeParams.safeParse(req.params);
    if (!params.success) return res.status(400).json({ code: "INVALID_DELETION_TARGET" });
    try { res.json(await service.preview(actor(req), params.data.kind, params.data.id)); }
    catch (error) { failure(res, error); }
  });
  router.delete("/admin/deletions/:kind/:id", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const params = routeParams.safeParse(req.params), body = deleteBody.safeParse(req.body);
    if (!params.success || !body.success) return res.status(400).json({ code: "INVALID_DELETION_REQUEST" });
    try { res.json(await service.remove(actor(req), params.data.kind, params.data.id, body.data)); }
    catch (error) { failure(res, error); }
  });
  return router;
}

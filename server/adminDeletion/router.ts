import { Router, type Request } from "express";
import { z } from "zod";
import { requireAuth, getCallerUserId, isAdminImpersonating } from "../authMiddleware";
import { logEvent } from "../privateLogging";
import { adminDeletionService, type AdminDeletionService, type DeletionActor } from "./service";
import { deletionSchemaReady } from "./schema";
import { DeletionError, classifyDeletionDatabaseError, deletionDatabaseGuardName } from "./policy";
import type { DeletionKind } from "@shared/adminDeletion";

const routeParams = z.object({
  kind: z.enum(["quotes", "users", "companies"]), id: z.string().min(1).max(128),
});
const deleteBody = z.object({
  previewToken: z.string().min(1).max(2048),
  confirmation: z.string().min(1).max(512),
  reason: z.string().trim().min(3).max(240),
  mode: z.enum(["ordinary", "production_test"]).optional(),
  testNoRealMoney: z.boolean().optional(),
  productionAcknowledged: z.boolean().optional(),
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
  const failure = (res: any, error: unknown, kind: DeletionKind) => {
    logEvent("admin.deletion_failed", { error, deletionGuard: deletionDatabaseGuardName(error) }, "warn");
    // User deletion may have crossed an external identity boundary before a
    // database failure. Keep its existing uncertain/recovery classification.
    const databaseGuard = kind === "quotes" ? classifyDeletionDatabaseError(error) : undefined;
    res.status(error instanceof DeletionError ? error.status : databaseGuard ? 409 : 503).json({
      code: error instanceof DeletionError ? error.code : databaseGuard || "DELETION_UNAVAILABLE",
      message: "Deletion was not completed. Refresh the preview and review the current restrictions.",
    });
  };
  router.get("/admin/deletions/:kind/:id", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const params = routeParams.safeParse(req.params);
    if (!params.success) return res.status(400).json({ code: "INVALID_DELETION_TARGET" });
    const mode = z.enum(["ordinary", "production_test"]).safeParse(req.query.mode || "ordinary");
    if (!mode.success) return res.status(400).json({ code: "INVALID_DELETION_MODE" });
    try { res.json(await service.preview(actor(req), params.data.kind, params.data.id, mode.data)); }
    catch (error) { failure(res, error, params.data.kind); }
  });
  router.delete("/admin/deletions/:kind/:id", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const params = routeParams.safeParse(req.params), body = deleteBody.safeParse(req.body);
    if (!params.success || !body.success) return res.status(400).json({ code: "INVALID_DELETION_REQUEST" });
    try { res.json(await service.remove(actor(req), params.data.kind, params.data.id, body.data)); }
    catch (error) { failure(res, error, params.data.kind); }
  });
  return router;
}

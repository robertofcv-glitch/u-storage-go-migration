import { Router } from "express";
import { z } from "zod";
import { getCallerUserId, isAdminImpersonating, requireAdmin, requirePlatformPermission } from "./authMiddleware";
import { MoverQualityError, readMoverActivity, readMoverQuality, saveMoverIncident } from "./services/moverQuality";
import { logEvent } from "./privateLogging";

export function registerMoverQualityRouter() {
  const r = Router();
  const base = "/admin/operations/partners/:id";
  r.use([base + "/quality", base + "/incidents", base + "/activity"], (_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" }); next();
  }, requireAdmin, requirePlatformPermission("module:companies"));
  const actor = (req: any) => ({ userId: getCallerUserId(req)!, role: req.session?.activePlatformRole,
    impersonating: isAdminImpersonating(req) || !!req.session?.impersonatedUser || !!req.session?.originalAdminUser });
  const handle = (fn: (req: any) => Promise<any>) => async (req: any, res: any) => {
    try { res.json(await fn(req)); }
    catch (e) {
      if (e instanceof MoverQualityError) return res.status(e.status).json({ message: e.message });
      if (e instanceof z.ZodError) return res.status(400).json({ message: "Invalid internal incident request" });
      logEvent("partner.quality_operation_failed", { error: e }, "error");
      res.status(500).json({ message: "Mover quality operation unavailable" });
    }
  };
  r.get(base + "/quality", handle(req => readMoverQuality(req.params.id, actor(req))));
  r.get(base + "/activity", handle(req => readMoverActivity(req.params.id, actor(req))));
  r.get(base + "/activity/:source/:eventId", handle(async req => {
    const view = await readMoverActivity(req.params.id, actor(req));
    const event = view.activity.find(e => e.source === req.params.source && e.sourceId === req.params.eventId);
    if (!event) throw new MoverQualityError("Source record not found", 404);
    return event;
  }));
  r.post(base + "/incidents", handle(req => saveMoverIncident(req.params.id, null, req.body, actor(req))));
  r.patch(base + "/incidents/:incidentId", handle(req => saveMoverIncident(req.params.id, req.params.incidentId, req.body, actor(req))));
  return r;
}

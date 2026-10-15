import { Router } from "express";
import { requireAdmin, requirePlatformPermission } from "./authMiddleware";
import { funnelFiltersSchema, getQuoteFunnel } from "./services/quoteFunnel";

export function registerQuoteFunnelRouter() {
  const r = Router();
  r.get("/admin/analytics/quote-funnel", requireAdmin, requirePlatformPermission("module:analytics"), async (req, res) => {
    res.set("Cache-Control", "no-store");
    const parsed = funnelFiltersSchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: "Invalid funnel filters", issues: parsed.error.issues });
    try { res.json(await getQuoteFunnel(parsed.data)); }
    catch { res.status(503).json({ message: "Quote funnel report unavailable; no data was changed" }); }
  });
  return r;
}

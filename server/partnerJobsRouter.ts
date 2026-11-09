import { CompanyCommandError } from "./companyCommandAuthority";
import { Router } from "express";
import { z } from "zod";
import { getActiveUserId, getCallerUserId, requireAuth, requireAdmin } from "./authMiddleware";
import { requireCompanyPermission } from "./companyAuthorization";
import { PartnerJobError, partnerJobList, partnerJobDetail, partnerJobCommand,
  partnerJobUpload, partnerJobEvidence, type PartnerJobActor } from "./services/partnerJobs";
import { moverWork } from "./services/moverWork";
import { SourcingError } from "./services/quoteSourcing";

export function registerPartnerJobsRouter() {
  const r = Router();
  r.use(["/partner/work", "/partner/services", "/admin/services/:serviceId/partner-workspace"], (_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
    next();
  });
  const actor = (req: any, internal = false): PartnerJobActor => ({
    userId: internal ? getCallerUserId(req)! : getActiveUserId(req)!,
    companyId: req.company?.id, membershipId: req.companyMembership?.id,
    internal, adminRole: req.session?.activePlatformRole,
  });
  const error = (res: any, e: unknown) => {
    if (e instanceof PartnerJobError || e instanceof SourcingError || e instanceof CompanyCommandError) return res.status(e.status).json({ message: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ message: "Invalid partner service request" });
    // Never log notes, attachment bytes, customer snapshots or raw SQL errors.
    console.error("Partner service request failed");
    return res.status(500).json({ message: "Partner service operation failed" });
  };
  r.get("/partner/work", requireAuth, requireCompanyPermission("company:read"), async (req: any, res) => {
    try { res.json(await moverWork(req.company.id)); } catch (e) { error(res, e); }
  });
  r.get("/partner/services", requireAuth, requireCompanyPermission("company:read"), async (req, res) => {
    try { res.json(await partnerJobList(actor(req), z.enum(["active", "history"]).default("active").parse(req.query.view))); }
    catch (e) { error(res, e); }
  });
  r.get("/partner/services/:serviceId", requireAuth, requireCompanyPermission("company:read"), async (req, res) => {
    try { res.json(await partnerJobDetail(req.params.serviceId, actor(req))); } catch (e) { error(res, e); }
  });
  r.post("/partner/services/:serviceId/commands", requireAuth, requireCompanyPermission("dispatch:manage"), async (req, res) => {
    try { res.json(await partnerJobCommand(req.params.serviceId, req.body, actor(req))); } catch (e) { error(res, e); }
  });
  r.post("/partner/services/:serviceId/evidence", requireAuth, requireCompanyPermission("dispatch:manage"), async (req, res) => {
    try { res.json(await partnerJobUpload(req.params.serviceId, req.body, actor(req))); } catch (e) { error(res, e); }
  });
  for (const internal of [false, true]) {
    const base = internal ? "/admin/services/:serviceId/partner-workspace" : "/partner/services/:serviceId";
    const auth = internal ? [requireAdmin] : [requireAuth, requireCompanyPermission("company:read")];
    if (internal) {
      r.get(base, ...auth, async (req, res) => {
        try { res.json(await partnerJobDetail(req.params.serviceId, actor(req, true))); } catch (e) { error(res, e); }
      });
      r.post(base + "/commands", ...auth, async (req, res) => {
        try { res.json(await partnerJobCommand(req.params.serviceId, req.body, actor(req, true))); } catch (e) { error(res, e); }
      });
    }
    r.get(base + "/evidence/:evidenceId", ...auth, async (req, res) => {
      try {
        const file = await partnerJobEvidence(req.params.serviceId, req.params.evidenceId, actor(req, internal));
        res.set({ "Content-Type": "image/jpeg", "Content-Disposition": `attachment; filename="${file.fileName}"`,
          "Content-Security-Policy": "default-src 'none'; sandbox" });
        res.send(file.bytes);
      } catch (e) { error(res, e); }
    });
  }
  return r;
}

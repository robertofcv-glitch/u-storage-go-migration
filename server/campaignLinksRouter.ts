import { Router, type Response } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { buildCampaignUrl, campaignNoteSchema, campaignSearchSchema, createCampaignLinkSchema } from "@shared/campaignLinks";
import { marketingCampaignLinks as links } from "@shared/campaignLinkSchema";
import { db } from "./db";
import { getCallerUserId, requireAdmin, requirePlatformPermission } from "./authMiddleware";

const pageSize = 25;
const visible = {
  id: links.id, landingPath: links.landingPath, utmSource: links.utmSource,
  utmMedium: links.utmMedium, utmCampaign: links.utmCampaign, utmContent: links.utmContent,
  url: links.url, note: links.note,
};

function unavailable(res: Response) {
  // Database errors can include parameters and row data. Do not log or return them.
  return res.status(503).json({ code: "CAMPAIGN_LIBRARY_UNAVAILABLE", message: "Campaign link storage is unavailable." });
}

function invalid(res: Response) {
  return res.status(400).json({ code: "INVALID_CAMPAIGN_LINK", message: "Check the campaign link fields." });
}

export function campaignLinksRouter() {
  const router = Router();
  router.use((_req, res, next) => { res.set("Cache-Control", "private, no-store"); next(); });
  // The campaign library is a shared tool for Marketing, not a report or
  // approval workflow. Keep the active-role module on the DB audit context.
  router.use(requireAdmin, requirePlatformPermission("module:marketing", { moduleOnly: true }));

  // Use a body for search so private note excerpts never enter browser history,
  // request URLs, or URL-based telemetry. This route never writes.
  router.post("/search", async (req, res) => {
    const parsed = campaignSearchSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    const { before, query } = parsed.data;
    try {
      const rows = await db.select(visible).from(links).where(and(
        query ? sql`(strpos(lower(${links.utmCampaign}), lower(${query})) > 0
          or strpos(lower(${links.utmSource}), lower(${query})) > 0
          or strpos(lower(${links.note}), lower(${query})) > 0)` : undefined,
        before ? sql`(${links.createdAt}, ${links.id}) <
          (select created_at, id from ${links} where id = ${before}::uuid)` : undefined,
      )).orderBy(desc(links.createdAt), desc(links.id)).limit(pageSize + 1);
      res.json({ links: rows.slice(0, pageSize), next: rows[pageSize] ? rows[pageSize - 1].id : null });
    } catch { unavailable(res); }
  });

  router.post("/", async (req, res) => {
    const parsed = createCampaignLinkSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    const { note, ...tags } = parsed.data;
    const actor = getCallerUserId(req)!; // Established by both guards above.
    try {
      const [saved] = await db.insert(links).values({
        ...tags, utmContent: tags.utmContent || null, url: buildCampaignUrl(tags), note,
        createdBy: actor, updatedBy: actor,
      }).returning(visible);
      res.status(201).json(saved);
    } catch { unavailable(res); }
  });

  router.patch("/:id/note", async (req, res) => {
    const parsed = campaignNoteSchema.safeParse(req.body);
    const id = z.string().uuid().safeParse(req.params.id);
    if (!parsed.success || !id.success) return invalid(res);
    try {
      const [saved] = await db.update(links).set({
        note: parsed.data.note, updatedBy: getCallerUserId(req)!, updatedAt: sql`now()`,
      }).where(eq(links.id, id.data)).returning(visible);
      if (!saved) return res.status(404).json({ code: "CAMPAIGN_LINK_NOT_FOUND", message: "Campaign link not found." });
      res.json(saved);
    } catch { unavailable(res); }
  });
  return router;
}

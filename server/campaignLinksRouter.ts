import { Router, type Response } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { buildCampaignUrl, campaignNoteSchema, campaignSearchSchema, createCampaignLinkSchema,
  externalCampaignLinkSchema, externalCampaignTags, linkSignature } from "@shared/campaignLinks";
import { aggregateCampaignReport, campaignReportSchema, campaignBounds } from "@shared/campaignReport";
import { marketingCampaignLinks as links } from "@shared/campaignLinkSchema";
import { db } from "./db";
import { getCallerUserId, requireAdmin, requirePlatformPermission } from "./authMiddleware";

const pageSize = 25;
const visible = {
  id: links.id, landingPath: links.landingPath, utmSource: links.utmSource,
  utmMedium: links.utmMedium, utmCampaign: links.utmCampaign, utmContent: links.utmContent,
  url: links.url, note: links.note,
  origin: links.origin, name: links.name, partner: links.partner, placement: links.placement, utmTerm: links.utmTerm,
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
  router.post("/report", async (req, res) => {
    const parsed = campaignReportSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    try {
      const range = parsed.data, { start, until } = campaignBounds(range);
      const library = await db.select(visible).from(links).limit(10001);
      // A partial report must never masquerade as complete.
      if (library.length > 10000) return res.status(422).json({ code: "RANGE_TOO_LARGE" });
      const state = await db.execute(sql`SELECT
        EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND
          table_name='marketing_page_views' AND column_name='campaign_evidence') AND
        EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND
          table_name='quotes' AND column_name='campaign_evidence') AS ready`);
      if (!state.rows[0]?.ready) return unavailable(res);
      const scope = range.environment === "legacy"
        ? sql`(source_type IS NULL OR source_type NOT LIKE 'website:v1:%')`
        : sql`source_type LIKE ${`website:v1:${range.environment}:%`}`;
      const views = await db.execute(sql`SELECT id, created_at AS "createdAt",
        to_jsonb(v)->'campaign_evidence' AS evidence, to_jsonb(v)->>'contact_event' AS event
        FROM marketing_page_views v WHERE ${scope} AND created_at >= ${new Date(start)}
        AND created_at <= now() LIMIT 200001`);
      const outcomes = await db.execute(sql`SELECT id, is_partial AS "isPartial",
        quote_origin AS "quoteOrigin", commercial_stage AS "commercialStage",
        final_review AS "finalReview", to_jsonb(q)->'campaign_evidence' AS evidence
        FROM quotes q WHERE (created_at >= ${new Date(start)} AND created_at < ${new Date(until)})
        OR ((to_jsonb(q)->'campaign_evidence'->'session'->>'startedAt')::numeric >= ${start}
          AND (to_jsonb(q)->'campaign_evidence'->'session'->>'startedAt')::numeric < ${until})
        LIMIT 200001`);
      const contacts = await db.execute(sql`SELECT id, created_at AS "createdAt", evidence,event
        FROM campaign_contact_events WHERE environment=${range.environment}
        AND created_at >= ${new Date(start)} AND created_at<=now() LIMIT 200001`);
      if (views.rows.length > 200000 || outcomes.rows.length > 200000 || contacts.rows.length > 200000)
        return res.status(422).json({ code: "RANGE_TOO_LARGE" });
      // Quote evidence hashes are environment-separated. Unjoined recorded
      // outcomes cannot be assigned to another environment's session.
      const quotes = outcomes.rows.filter((q: any) => q.evidence?.environment
        ? q.evidence.environment === range.environment
        : range.environment === (process.env.REPLIT_DEPLOYMENT === "1" ? "published" : "preview"));
      return res.json(aggregateCampaignReport(library, [...views.rows, ...contacts.rows] as any, quotes as any, range));
    } catch (error) {
      if (error instanceof Error && error.message === "INVALID_RANGE") return invalid(res);
      return unavailable(res);
    }
  });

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
          or strpos(lower(${links.name}), lower(${query})) > 0
          or strpos(lower(${links.partner}), lower(${query})) > 0
          or strpos(lower(${links.placement}), lower(${query})) > 0
          or strpos(lower(${links.note}), lower(${query})) > 0)` : undefined,
        before ? sql`(${links.createdAt}, ${links.id}) <
          (select created_at, id from ${links} where id = ${before}::uuid)` : undefined,
      )).orderBy(desc(links.createdAt), desc(links.id)).limit(pageSize + 1);
      res.json({ links: rows.slice(0, pageSize), next: rows[pageSize] ? rows[pageSize - 1].id : null });
    } catch { unavailable(res); }
  });

  router.post(["/", "/u-storage"], async (req, res) => {
    const external = req.body?.origin === "external";
    const parsed = external ? externalCampaignLinkSchema.safeParse(req.body) : createCampaignLinkSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res);
    const data = parsed.data;
    const tags = "url" in data ? externalCampaignTags(data.url)! : data;
    const signature = linkSignature(tags);
    const actor = getCallerUserId(req)!; // Established by both guards above.
    try {
      const saved = await db.transaction(async tx => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${signature},0))`);
        // Existing legacy registrations have no signature. Compare without
        // rewriting their saved URL, notes or dimensions.
        const previous = await tx.select(visible).from(links).limit(10001);
        if (previous.length > 10000) throw new Error("Library too large");
        const matches = previous.filter(item => linkSignature({
          ...item, landingPath: item.landingPath as typeof tags.landingPath,
          utmContent: item.utmContent || "", utmTerm: item.utmTerm || "",
        }) === signature);
        if (matches.length) {
          if (matches.length === 1 && matches[0].name === data.name &&
            matches[0].partner === data.partner && matches[0].placement === data.placement &&
            matches[0].url === ("url" in data ? data.url : buildCampaignUrl(tags))) return matches[0];
          throw Object.assign(new Error("Ambiguous campaign registration"), { conflict: true });
        }
        const [row] = await tx.insert(links).values({
          ...tags, utmContent: tags.utmContent || null, utmTerm: tags.utmTerm || null,
          origin: data.origin, name: data.name, partner: data.partner, placement: data.placement,
          signature, url: "url" in data ? data.url : buildCampaignUrl(tags), note: data.note,
          createdBy: actor, updatedBy: actor,
        }).returning(visible);
        return row;
      });
      return res.status(201).json(saved);
    } catch (error) {
      if ((error as { conflict?: boolean }).conflict)
        return res.status(409).json({ code: "AMBIGUOUS_CAMPAIGN_LINK",
          message: "This destination and UTM combination is already registered. Use distinct public tags for a new placement." });
      return unavailable(res);
    }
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

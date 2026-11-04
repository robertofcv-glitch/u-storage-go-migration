import express, { type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { createHash } from "node:crypto";
import { and, asc, eq, gte, lt, sql } from "drizzle-orm";
import { db } from "./db";
import { marketingPageViews } from "@shared/schema";
import { aggregateWebsite, safeWebsiteView, websiteRange, type WebsiteEnvironment } from "@shared/websiteAnalytics";

// Only server deployment context can mark traffic published, never headers/body/hostname.
export function websiteEnvironment(): WebsiteEnvironment {
  return process.env.REPLIT_DEPLOYMENT === "1" ? "published" : "preview";
}
export const websiteTrackingLimit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false });
export const websiteTrackingBodyParser = express.json({ limit: "4kb" });
export function websiteOwnHosts(req: Request): string[] {
  // Host is used only to suppress self-referrals, never to assert production scope.
  return [req.hostname, "rukumove.com", "www.rukumove.com"];
}
export async function collectWebsiteView(req: Request, res: Response) {
  if (req.get("DNT") === "1" || req.get("Sec-GPC") === "1") return res.status(200).json({ success: false, excluded: true });
  const view = safeWebsiteView(req.body, websiteOwnHosts(req));
  if (!view) return res.status(400).json({ success: false, code: "INVALID_PAGE_VIEW" });
  const environment = websiteEnvironment();
  const sessionId = view.sessionId ? createHash("sha256").update(`website:v1:${environment}:${view.sessionId}`).digest("hex") : null;
  try {
    await db.transaction(async tx => {
      // Serialize first-touch creation for simultaneous SPA requests in the same recorded session.
      if (sessionId) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${sessionId}))`);
      const [first] = sessionId ? await tx.select({
        sourceType: marketingPageViews.sourceType, utmSource: marketingPageViews.utmSource,
        utmMedium: marketingPageViews.utmMedium, utmCampaign: marketingPageViews.utmCampaign,
        referrerUrl: marketingPageViews.referrerUrl,
      }).from(marketingPageViews).where(eq(marketingPageViews.sessionId, sessionId))
        .orderBy(asc(marketingPageViews.createdAt)).limit(1) : [];
      await tx.insert(marketingPageViews).values({
        pagePath: view.pagePath, locale: view.locale, sessionId,
        sourceType: first?.sourceType || `website:v1:${environment}:${view.channel}`,
        utmSource: first ? first.utmSource : view.utmSource,
        utmMedium: first ? first.utmMedium : view.utmMedium,
        utmCampaign: first ? first.utmCampaign : view.utmCampaign,
        referrerUrl: first ? first.referrerUrl : view.referrerUrl,
        // Identity, title, UA, location, click identifiers and free text never cross this boundary.
      });
    });
    return res.status(201).json({ success: true });
  } catch {
    // Telemetry must not disrupt the visitor; no raw payload/error logging.
    return res.status(200).json({ success: false });
  }
}
function missingStorage(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return [e?.code, e?.cause?.code].some(code => code === "42P01" || code === "42703");
}
export async function websiteAnalyticsReport(req: Request, res: Response) {
  let range;
  try { range = websiteRange(req.query); }
  catch { return res.status(400).json({ code: "INVALID_RANGE" }); }
  const start = new Date(`${range.startDate}T00:00:00Z`);
  const until = new Date(Date.parse(`${range.endDate}T00:00:00Z`) + 86400000);
  const scope = range.environment === "legacy"
    ? sql`(${marketingPageViews.sourceType} is null or ${marketingPageViews.sourceType} not like 'website:v1:%')`
    : sql`${marketingPageViews.sourceType} like ${`website:v1:${range.environment}:%`}`;
  try {
    // Select no identities, raw titles or session values into the public response.
    const rows = await db.select({
      pagePath: marketingPageViews.pagePath, createdAt: marketingPageViews.createdAt,
      sessionId: marketingPageViews.sessionId, sourceType: marketingPageViews.sourceType,
      utmSource: marketingPageViews.utmSource, utmMedium: marketingPageViews.utmMedium,
      utmCampaign: marketingPageViews.utmCampaign, referrerUrl: marketingPageViews.referrerUrl,
    }).from(marketingPageViews).where(and(scope, gte(marketingPageViews.createdAt, start), lt(marketingPageViews.createdAt, until))).limit(200001);
    if (rows.length > 200000) return res.status(422).json({ code: "RANGE_TOO_LARGE" });
    const [coverage] = await db.select({ first: sql<Date | null>`min(${marketingPageViews.createdAt})` })
      .from(marketingPageViews).where(and(scope,
        sql`${marketingPageViews.pagePath} ~ '^(/|/QR/?|/qr/?|/about/?|/quote/?|/blog(/[a-zA-Z0-9-]{1,100})?/?|/mover/?|/embed/u-storage/?|/iframe/?|/u-storage/?|/mudanza/reserva/?)$'`));
    res.set("Cache-Control", "private, no-store");
    return res.json(aggregateWebsite(rows, range, coverage?.first ? new Date(coverage.first).toISOString() : null, websiteOwnHosts(req)));
  } catch (error) {
    return res.status(missingStorage(error) ? 503 : 500).json({
      code: missingStorage(error) ? "ANALYTICS_STORAGE_UNAVAILABLE" : "ANALYTICS_REQUEST_FAILED",
    });
  }
}

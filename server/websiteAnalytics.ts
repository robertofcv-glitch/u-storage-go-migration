import express, { type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { and, gte, lt, sql } from "drizzle-orm";
import { db, persistWebsitePageView } from "./db";
import { recordWebsiteCollectionCommit, recordWebsiteCollectionFailure, websiteCollectionStatus } from "./websiteCollectionStatus";
import { marketingPageViews } from "@shared/schema";
import { aggregateWebsite, safeWebsiteView, websiteRange, WEBSITE_OWN_HOSTS, type WebsiteEnvironment } from "@shared/websiteAnalytics";

// Only server deployment context can mark traffic published, never headers/body/hostname.
export function websiteEnvironment(): Exclude<WebsiteEnvironment, "legacy"> {
  return process.env.REPLIT_DEPLOYMENT === "1" ? "published" : "preview";
}
export const websiteTrackingLimit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false });
export const websiteTrackingBodyParser = express.json({ limit: "4kb" });
export function websiteOwnHosts(req: Request): string[] {
  // Host is used only to suppress self-referrals, never to assert production scope.
  return [req.hostname, ...WEBSITE_OWN_HOSTS];
}
export async function collectWebsiteView(req: Request, res: Response) {
  if (req.get("DNT") === "1" || req.get("Sec-GPC") === "1") return res.status(200).json({ success: false, excluded: true });
  const view = safeWebsiteView(req.body, websiteOwnHosts(req));
  if (!view) return res.status(400).json({ success: false, code: "INVALID_PAGE_VIEW" });
  try {
    // Persist the original bounded input: revalidation inside the private command
    // preserves paid click-marker classification without accepting stored fields.
    await persistWebsitePageView(req.body, websiteOwnHosts(req));
    if (!req.body?.contactEvent) recordWebsiteCollectionCommit();
    return res.status(201).json({ success: true });
  } catch (error) {
    recordWebsiteCollectionFailure(error);
    // Telemetry must not disrupt the visitor; no raw payload/error logging.
    return res.status(503).json({ success: false, code: "COLLECTION_UNAVAILABLE" });
  }
}
function missingStorage(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return [e?.code, e?.cause?.code].some(code => code === "42P01" || code === "42703");
}
// Mounted under the same Marketing module guard as the report. Kept separate
// so missing report storage cannot hide the on/off switch or safe diagnosis.
export async function websiteAnalyticsCollection(_req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  return res.json(await websiteCollectionStatus(websiteEnvironment()));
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
    return res.json({ ...aggregateWebsite(rows, range, coverage?.first ? new Date(coverage.first).toISOString() : null, websiteOwnHosts(req)),
      collection: await websiteCollectionStatus(websiteEnvironment()) });
  } catch (error) {
    return res.status(missingStorage(error) ? 503 : 500).json({
      code: missingStorage(error) ? "ANALYTICS_STORAGE_UNAVAILABLE" : "ANALYTICS_REQUEST_FAILED",
    });
  }
}

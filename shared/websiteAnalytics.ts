import { makeAcquisitionTouch, acquisitionTag, publicLandingPath, referringHost } from "./quoteAttribution";

// Safe campaign arrivals may use a fixed access page, but this does not opt
// authentication/account screens into general page-view measurement.
function measurementPath(value: unknown) {
  const path = publicLandingPath(value);
  if (path && !/^\/(?:quote-access|sign-in|sign-up|login|reset-password|staff-access|account|mover\/onboarding)\/?$/.test(path)) return path;
}

export const WEBSITE_TIMEZONE = "UTC";
export const WEBSITE_SESSION_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export type WebsiteEnvironment = "published" | "preview" | "legacy";
// The site's own published domains. Moving between them is never an outside
// referral. Matching ignores case and a leading "www.".
export const WEBSITE_OWN_HOSTS = ["u-storage-go.com.mx", "www.u-storage-go.com.mx", "u-storage-go-V2.replit.app"] as const;
export type WebsiteCollectionFailure = "disabled" | "storage-unavailable" | "read-only" |
  "permission-denied" | "connection-unavailable" | "write-failed";
export interface WebsiteCollectionStatus {
  diagnostics?: {
    /** Plain switch: on unless WEBSITE_TELEMETRY_DISABLED is set to true. */
    collection: "enabled" | "disabled";
    inspection: "read-only";
    storage: "checks-passed" | "unavailable";
    reason: WebsiteCollectionFailure | null;
    writeVerification: "not-attempted";
  };
  environment: "preview" | "published";
  state: "unverified" | "unavailable" | "recording" | "disabled";
  reason: WebsiteCollectionFailure | null;
  checkedAt: string;
  processStartedAt: string;
  lastCommittedAt: string | null;
  lastFailureAt: string | null;
  lastFailure: WebsiteCollectionFailure | null;
  scope: "current-process";
  historicalCompleteness: "unknown";
}
export interface WebsiteRange { startDate: string; endDate: string; environment: WebsiteEnvironment }
export interface WebsiteReport extends WebsiteRange {
  collection?: WebsiteCollectionStatus;
  timezone: string;
  totalViews: number;
  recordedSessions: number;
  viewsPerSession: number | null;
  viewsWithoutSession: number;
  firstRecordedAt: string | null;
  daily: { date: string; views: number; sessions: number }[];
  sources: { source: string; channel: string; views: number; share: number }[];
  pages: { path: string; views: number }[];
  referrers: { domain: string; views: number }[];
  campaigns: { source: string; medium: string; campaign: string; views: number }[];
}
export function websiteRange(query: Record<string, unknown>, now = new Date()): WebsiteRange {
  const today = now.toISOString().slice(0, 10);
  const endDate = query.endDate ?? today;
  const startDate = query.startDate ?? new Date(Date.parse(`${today}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10);
  const valid = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
  if (!valid(startDate) || !valid(endDate) || startDate > endDate || endDate > today ||
      (Date.parse(endDate) - Date.parse(startDate)) / 86400000 >= 366) throw new Error("INVALID_RANGE");
  const environment = query.environment ?? "published";
  if (typeof environment !== "string" || !["published", "preview", "legacy"].includes(environment)) throw new Error("INVALID_RANGE");
  return { startDate, endDate, environment: environment as WebsiteEnvironment };
}
export function externalDomain(value: unknown, ownHosts: string[] = []): string | undefined {
  const host = referringHost(value);
  if (!host || host.split(".").some(part => part.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(part)) ||
      /(?:^|\.)localhost$/.test(host) || /^\d+(?:\.\d+){3}$/.test(host) ||
      ownHosts.some(own => referringHost(own) === host)) return;
  return host;
}
export function websiteCampaignTag(value: unknown) {
  return acquisitionTag(value);
}
export function websiteAcquisition(input: Record<string, unknown>, ownHosts: string[] = []) {
  const host = externalDomain(input.referrerUrl, ownHosts);
  const utmSource = websiteCampaignTag(input.utmSource), utmMedium = websiteCampaignTag(input.utmMedium),
    utmCampaign = websiteCampaignTag(input.utmCampaign), utmContent = websiteCampaignTag(input.utmContent),
    utmTerm = websiteCampaignTag(input.utmTerm);
  const touch = makeAcquisitionTouch({ capturedAt: Date.now(), landingPage: input.pagePath,
    referringHost: host, utmSource, utmMedium, utmCampaign,
    paidMarker: input.paidMarker === "google" ? "google" : undefined });
  let source = touch?.source || "direct_unknown", channel: string = touch?.channel || "direct_unknown";
  const ai = ["chatgpt.com", "chat.openai.com", "claude.ai", "perplexity.ai", "copilot.microsoft.com", "gemini.google.com"]
    .find(domain => host === domain || host?.endsWith(`.${domain}`));
  if (touch?.channel !== "qr") {
    if (utmMedium?.toLowerCase() === "email") { source = utmSource || "unknown"; channel = "email"; }
    else if (ai && !utmSource) { source = ai; channel = "ai"; }
    else if (channel === "referral") source = host || "unknown";
    else if (channel === "tagged") source = utmSource || "unknown";
  }
  return { source, channel, utmSource, utmMedium, utmCampaign, utmContent, utmTerm, referrerUrl: host };
}
export function safeWebsiteView(input: unknown, ownHosts: string[] = []) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  // Reject capability/query-bearing paths, rather than silently recording their public prefix.
  if (typeof raw.pagePath !== "string" || /[?#%\\]/.test(raw.pagePath)) return null;
  const pagePath = measurementPath(raw.pagePath);
  if (!pagePath) return null;
  const acquisition = websiteAcquisition({ ...raw, pagePath }, ownHosts);
  const sessionId = typeof raw.sessionId === "string" && WEBSITE_SESSION_PATTERN.test(raw.sessionId) ? raw.sessionId.toLowerCase() : undefined;
  return { pagePath, locale: raw.locale === "en" ? "en" : "es", sessionId, ...acquisition };
}
export interface WebsiteRow {
  pagePath: string; createdAt: Date | string; sessionId?: string | null; sourceType?: string | null;
  utmSource?: string | null; utmMedium?: string | null; utmCampaign?: string | null; referrerUrl?: string | null;
}
export function aggregateWebsite(rows: WebsiteRow[], range: WebsiteRange, firstRecordedAt: string | null, ownHosts: string[] = []): WebsiteReport {
  const daily = new Map<string, { views: number; sessions: Set<string> }>();
  for (let day = Date.parse(range.startDate); day <= Date.parse(range.endDate); day += 86400000)
    daily.set(new Date(day).toISOString().slice(0, 10), { views: 0, sessions: new Set() });
  const sessions = new Set<string>(), pages = new Map<string, number>(), referrers = new Map<string, number>();
  const sources = new Map<string, { source: string; channel: string; views: number }>();
  const campaigns = new Map<string, { source: string; medium: string; campaign: string; views: number }>();
  let totalViews = 0, viewsWithoutSession = 0;
  for (const row of rows) {
    const env = row.sourceType?.match(/^website:v1:(published|preview):/)?.[1] || "legacy";
    const date = new Date(row.createdAt).toISOString().slice(0, 10), day = daily.get(date);
    const path = measurementPath(row.pagePath);
    if (env !== range.environment || !day || !path || /[?#%\\]/.test(row.pagePath)) continue;
    // The viewed page is not a new acquisition: /QR may be reached by ordinary
    // navigation after an earlier session entry. Only legacy rows lack that evidence.
    const a = websiteAcquisition({ ...row, pagePath: env === "legacy" ? path : "/" }, ownHosts);
    const recordedChannel = row.sourceType?.match(/^website:v1:(?:published|preview):([a-z_]+)$/)?.[1];
    if (recordedChannel && ["organic_search", "paid_search", "organic_social", "paid_social", "qr", "tagged", "email", "ai", "referral", "direct_unknown"].includes(recordedChannel)) {
      a.channel = recordedChannel;
      if (recordedChannel === "qr") a.source = "qr";
      if (recordedChannel === "paid_search" && a.source === "direct_unknown") a.source = "google";
    }
    totalViews++; day.views++;
    if (row.sessionId) { sessions.add(row.sessionId); day.sessions.add(row.sessionId); } else viewsWithoutSession++;
    pages.set(path, (pages.get(path) || 0) + 1);
    if (a.referrerUrl) referrers.set(a.referrerUrl, (referrers.get(a.referrerUrl) || 0) + 1);
    const key = JSON.stringify([a.source, a.channel]);
    const entry = sources.get(key) || { source: a.source, channel: a.channel, views: 0 };
    entry.views++; sources.set(key, entry);
    const campaign = { source: a.utmSource || "unknown", medium: a.utmMedium || "unknown", campaign: a.utmCampaign || "unknown" };
    const ck = JSON.stringify(campaign), ce = campaigns.get(ck) || { ...campaign, views: 0 };
    ce.views++; campaigns.set(ck, ce);
  }
  return { ...range, timezone: WEBSITE_TIMEZONE, totalViews, recordedSessions: sessions.size,
    viewsWithoutSession, viewsPerSession: sessions.size ? (totalViews - viewsWithoutSession) / sessions.size : null, firstRecordedAt,
    daily: [...daily].map(([date, d]) => ({ date, views: d.views, sessions: d.sessions.size })),
    sources: [...sources.values()].sort((a,b) => b.views-a.views).map(s => ({ ...s, share: s.views / totalViews * 100 })),
    pages: [...pages].map(([path, views]) => ({ path, views })).sort((a,b) => b.views-a.views),
    referrers: [...referrers].map(([domain, views]) => ({ domain, views })).sort((a,b) => b.views-a.views),
    campaigns: [...campaigns.values()].sort((a,b) => b.views-a.views) };
}

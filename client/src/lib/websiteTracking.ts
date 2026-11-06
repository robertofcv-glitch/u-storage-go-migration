import { safeWebsiteView, WEBSITE_OWN_HOSTS, WEBSITE_SESSION_PATTERN } from "@shared/websiteAnalytics";
import { publicLandingPath } from "@shared/quoteAttribution";

const KEY = "ruku_website_session_v1";
export type WebsiteSubmission = "recorded" | "excluded" | "unavailable";
// Bounded document-local outcome only, without visitor details. Never retry an
// ambiguous write automatically: the server may have committed before disconnect.
let lastSubmission: WebsiteSubmission | null = null;
export function websiteSubmissionStatus() { return lastSubmission; }
export async function submitWebsitePageView(path: string, locale: string): Promise<WebsiteSubmission> {
  try {
    const payload = websiteTrackingPayload(path, locale);
    if (!payload) return lastSubmission = "excluded";
    const response = await fetch("/api/track/pageview", {
      method: "POST", headers: { "Content-Type": "application/json" }, credentials: "omit",
      body: JSON.stringify(payload), signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return lastSubmission = "unavailable";
    const result = await response.json();
    return lastSubmission = result.success === true ? "recorded" : result.excluded === true ? "excluded" : "unavailable";
  } catch { return lastSubmission = "unavailable"; }
}
let memory: { id: string; acquisition: Record<string, unknown> } | undefined;
export function websiteTrackingOptOut() {
  return navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}
/** Tab-scoped acquisition, deliberately independent of the quote's 30-day attribution. */
export function websiteTrackingPayload(path: string, locale: string) {
  if (websiteTrackingOptOut()) return null;
  const pagePath = publicLandingPath(path);
  if (!pagePath || /[?#%\\]/.test(path) || [...new URLSearchParams(window.location.search).keys()]
    .some(key => /token|password|secret|email|code|quote.?id|draft|payment|receipt|signature|session|access.?key/i.test(key))) return null;
  if (!memory) {
    try {
      const stored = sessionStorage.getItem(KEY);
      if (stored && stored.length < 4000) {
        const parsed = JSON.parse(stored);
        if (WEBSITE_SESSION_PATTERN.test(parsed.id) && parsed.acquisition && typeof parsed.acquisition === "object") {
          const a = safeWebsiteView({ ...parsed.acquisition, pagePath }, [window.location.hostname, ...WEBSITE_OWN_HOSTS]);
          if (a) memory = { id: parsed.id, acquisition: { utmSource: a.utmSource, utmMedium: a.utmMedium,
            utmCampaign: a.utmCampaign, referrerUrl: a.referrerUrl,
            paidMarker: parsed.acquisition.paidMarker === "google" ? "google" : undefined } };
        }
      }
    } catch { /* Continue with a document-local session when storage is blocked. */ }
  }
  if (!memory) {
    const params = new URLSearchParams(window.location.search);
    let referrerUrl: string | undefined;
    try { if (new URL(document.referrer).hostname !== window.location.hostname) referrerUrl = document.referrer; } catch { /* Direct/unknown. */ }
    const safe = safeWebsiteView({
      pagePath, referrerUrl, utmSource: params.get("utm_source"), utmMedium: params.get("utm_medium"),
      utmCampaign: params.get("utm_campaign"),
      paidMarker: params.has("gclid") || params.has("gbraid") || params.has("wbraid") ? "google" : undefined,
    }, [window.location.hostname, ...WEBSITE_OWN_HOSTS]);
    memory = { id: crypto.randomUUID(), acquisition: {
      utmSource: safe?.utmSource, utmMedium: safe?.utmMedium, utmCampaign: safe?.utmCampaign,
      referrerUrl: safe?.referrerUrl,
      paidMarker: safe?.channel === "paid_search" && safe.source === "google" ? "google" : undefined,
    } };
    try { sessionStorage.setItem(KEY, JSON.stringify(memory)); } catch { /* Memory-only. */ }
  }
  return { pagePath, locale, sessionId: memory.id, ...memory.acquisition };
}

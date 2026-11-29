import { publicLandingPath } from "@shared/quoteAttribution";
import { getQuoteAttribution } from "./attribution";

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
export async function submitWebsiteContactEvent(event: "whatsapp" | "phone" | "email", locale: string) {
  try {
    const payload = websiteTrackingPayload(window.location.pathname, locale);
    if (!payload) return;
    await fetch("/api/track/pageview", { method: "POST", credentials: "omit", keepalive: true,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, contactEvent: event }),
      signal: AbortSignal.timeout(5000) });
  } catch { /* Contact navigation never waits for optional measurement. */ }
}
export function websiteTrackingOptOut() {
  return navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}
/** The same session as quoting; the separate 30-day commercial history is not used. */
export function websiteTrackingPayload(path: string, locale: string) {
  if (websiteTrackingOptOut()) return null;
  const pagePath = publicLandingPath(path);
  if (!pagePath || /[?#%\\]/.test(path) || [...new URLSearchParams(window.location.search).keys()]
    .some(key => /token|password|secret|email|code|quote.?id|draft|payment|receipt|signature|session|access.?key/i.test(key))) return null;
  const evidence = getQuoteAttribution()?.campaignEvidence;
  if (evidence?.status !== "recorded") return null;
  const touch = evidence.session.first;
  return { pagePath, locale, sessionId: evidence.session.id, utmSource: touch.utmSource,
    utmMedium: touch.utmMedium, utmCampaign: touch.utmCampaign, utmContent: touch.utmContent,
    utmTerm: touch.utmTerm, referrerUrl: touch.referringHost, paidMarker: touch.paidMarker,
    campaignEvidence: evidence };
}

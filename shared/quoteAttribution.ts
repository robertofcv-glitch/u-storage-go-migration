/** First-party, client-supplied evidence, never verified advertising performance. */
export const ATTRIBUTION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export interface AcquisitionTouch {
  capturedAt: number;
  source: string;
  /** App classification, never an explicit campaign value. Optional on old evidence. */
  classification?: string;
  channel: "organic_search" | "paid_search" | "organic_social" | "paid_social" | "referral" | "qr" | "tagged" | "direct_unknown";
  basis: "tags" | "referral" | "qr_route" | "direct_unknown";
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  landingPage: string;
  referringHost?: string;
  qrId?: string;
  qrPlacement?: string;
  paidMarker?: "google" | "social";
}
export interface QuoteAcquisition {
  version: 1;
  first: AcquisitionTouch;
  latest?: AcquisitionTouch;
}
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
export function marketingText(value: unknown, max = 120): string | undefined {
  if (typeof value !== "string") return;
  const text = value.trim();
  // No URLs, credentials, query payloads, email addresses or JWTs in tag values.
  if (!text || text.length > max || !/^[\p{L}\p{N} ._-]+$/u.test(text) ||
      /bearer|password|secret|token|eyJ[\w-]+\./i.test(text)) return;
  return text;
}
export function acquisitionTag(value: unknown): string | undefined {
  const tag = marketingText(value);
  if (!tag || ["direct_unknown", "unknown", "none"].includes(tag.toLowerCase()) ||
    /\d{7,}|(?:\d[ ._-]*){7,}|[a-f0-9]{8}-[a-f0-9-]{27,}/i.test(tag) ||
    /(?:^|[ ._-])(?:api[-_ ]?key|access[-_ ]?key|credential|sk[-_](?:live|test)|pk[-_](?:live|test)|ghp_|xox[baprs]-)/i.test(tag)) return;
  return tag;
}
/** Allowlisted public paths only. Never retain a query, fragment or opaque capability. */
export function publicLandingPath(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048 || !value.startsWith("/") || value.startsWith("//")) return;
  const path = value.split(/[?#]/)[0];
  if (/^\/qr\/?$/i.test(path)) return "/QR";
  if (/^\/(?:quote|quote-access|about|blog|mover|mover\/onboarding|embed\/u-storage|iframe|u-storage|mudanza\/reserva|presentation|pitch\/slide4|encuesta|sign-in|sign-up|login|reset-password|staff-access|account)\/?$/.test(path) || path === "/") return path;
  if (/^\/blog\/[a-z0-9-]{1,100}\/?$/i.test(path)) return path;
}
export function referringHost(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048) return;
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return;
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host.length <= 253 && /^[a-z0-9.-]+$/.test(host) && host.includes(".")) return host;
  } catch { /* Optional evidence must never break capture. */ }
}
function network(value: string): string | undefined {
  if (/^(?:google|(?:[a-z0-9-]+\.)*google\.(?:com|[a-z]{2}|com\.[a-z]{2}|co\.[a-z]{2}))$/.test(value)) return "google";
  for (const [source, domain] of [["instagram", "instagram.com"], ["facebook", "facebook.com"], ["linkedin", "linkedin.com"], ["tiktok", "tiktok.com"], ["youtube", "youtube.com"], ["pinterest", "pinterest.com"], ["x", "twitter.com"], ["x", "x.com"]]) {
    if (value === source || value === domain || value.endsWith(`.${domain}`)) return source;
  }
  if (["bing", "bing.com", "duckduckgo", "duckduckgo.com"].includes(value)) return value.split(".")[0];
  if (["reddit.com", "snapchat.com", "threads.net", "threads.com", "whatsapp.com", "t.me", "telegram.org"]
    .some(domain => value === domain || value.endsWith(`.${domain}`)) ||
    ["reddit", "snapchat", "threads", "whatsapp", "telegram", "other_social"].includes(value)) return "other_social";
}
export function makeAcquisitionTouch(input: unknown, now = Date.now()): AcquisitionTouch | undefined {
  const raw = object(input);
  const landingPage = publicLandingPath(raw.landingPage);
  const capturedAt = raw.capturedAt;
  if (!landingPage || typeof capturedAt !== "number" || !Number.isFinite(capturedAt) ||
      capturedAt > now + 60_000 || capturedAt < now - ATTRIBUTION_WINDOW_MS) return;
  const tags: Partial<AcquisitionTouch> = {};
  for (const key of ["utmSource", "utmMedium", "utmCampaign", "utmTerm", "utmContent"] as const) {
    const value = acquisitionTag(raw[key]);
    if (value) tags[key] = value;
  }
  const host = referringHost(raw.referringHost);
  const qrId = marketingText(raw.qrId, 80), qrPlacement = marketingText(raw.qrPlacement, 80);
  const paidMarker = raw.paidMarker === "google" || raw.paidMarker === "social" ? raw.paidMarker : undefined;
  const hasTags = Object.keys(tags).length > 0 || !!paidMarker;
  const qr = landingPage === "/QR" || !!qrId || !!qrPlacement || tags.utmMedium?.toLowerCase() === "qr";
  const medium = tags.utmMedium?.toLowerCase();
  const source = network(tags.utmSource?.toLowerCase() || "") ||
    (paidMarker === "google" ? "google" : undefined) ||
    (!tags.utmSource && host ? network(host) : undefined);
  const paid = (paidMarker === "google" && source === "google") ||
    (paidMarker === "social" && !!source && !["google", "bing", "duckduckgo"].includes(source)) ||
    /^(cpc|ppc|paid|paid_search|paid_social|display|cpm)$/.test(medium || "");
  let channel: AcquisitionTouch["channel"] = "direct_unknown";
  let normalizedSource = "direct_unknown";
  if (qr) { channel = "qr"; normalizedSource = "qr"; }
  else if (source) {
    normalizedSource = source;
    const search = ["google", "bing", "duckduckgo"].includes(source);
    channel = search ? paid ? "paid_search" : "organic_search" : paid ? "paid_social" : "organic_social";
  } else if (hasTags) { normalizedSource = tags.utmSource ? "tagged_other" : "direct_unknown"; channel = "tagged"; }
  else if (host) { normalizedSource = "referral"; channel = "referral"; }
  return {
    capturedAt, source: tags.utmSource?.toLowerCase() || normalizedSource,
    classification: normalizedSource, channel,
    basis: qr ? "qr_route" : hasTags ? "tags" : host ? "referral" : "direct_unknown",
    ...tags, landingPage, ...(host ? { referringHost: host } : {}),
    ...(qrId ? { qrId } : {}), ...(qrPlacement ? { qrPlacement } : {}),
    ...(paidMarker ? { paidMarker } : {}),
  };
}
export function sanitizeAcquisition(input: unknown, now = Date.now()): QuoteAcquisition | null {
  const raw = object(input);
  if (raw.version !== 1) return null;
  const first = makeAcquisitionTouch(raw.first, now);
  if (!first) return null;
  const latest = makeAcquisitionTouch(raw.latest, now);
  return { version: 1, first, ...(latest && latest.basis !== "direct_unknown" && latest.capturedAt >= first.capturedAt ? { latest } : {}) };
}
/** Saved first is immutable; direct/older autosaves cannot displace a referral. */
export function mergeQuoteAcquisition(saved: QuoteAcquisition | null | undefined, incoming: unknown, frozen = false, now = Date.now()): QuoteAcquisition | null {
  if (frozen) return saved || null;
  const next = sanitizeAcquisition(incoming, now);
  if (!saved) return next;
  const candidate = next?.latest || (next?.first.basis !== "direct_unknown" ? next?.first : undefined);
  const previous = saved.latest || saved.first;
  return candidate && candidate.capturedAt > previous.capturedAt
    ? { ...saved, latest: candidate } : saved;
}
export function primaryAcquisition(value: QuoteAcquisition): AcquisitionTouch {
  return value.latest || value.first;
}
/** Legacy fields are a single complete projection, never a reconstructed history. */
export function acquisitionProjection(value: QuoteAcquisition) {
  const touch = primaryAcquisition(value);
  return {
    utmSource: touch.utmSource || null, utmMedium: touch.utmMedium || null,
    utmCampaign: touch.utmCampaign || null, utmTerm: touch.utmTerm || null,
    utmContent: touch.utmContent || null, landingPage: touch.landingPage,
    referrerUrl: touch.referringHost || null,
  };
}
export function quotePrimarySource(quote: { acquisition?: QuoteAcquisition | null; utmSource?: string | null }): string {
  return quote.acquisition ? primaryAcquisition(quote.acquisition).source : quote.utmSource || "unknown";
}

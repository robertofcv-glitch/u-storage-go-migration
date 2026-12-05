import {
  acquisitionProjection, makeAcquisitionTouch, marketingText, mergeQuoteAcquisition,
  publicLandingPath, referringHost, sanitizeAcquisition, ATTRIBUTION_WINDOW_MS, type QuoteAcquisition,
} from "@shared/quoteAttribution";
import { clearCampaignSession, getCampaignEvidence, recordCampaignArrival } from "./campaignSession";
import { WEBSITE_OWN_HOSTS } from "@shared/websiteAnalytics";
import type { CampaignEvidence } from "@shared/campaignAttribution";

const ATTRIBUTION_KEY = "ruku_attribution_v2";
export interface AttributionData {
  partner?: string;
  acquisition?: QuoteAcquisition;
  campaignEvidence?: CampaignEvidence;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmTerm?: string | null;
  utmContent?: string | null;
  landingPage?: string;
  referrerUrl?: string | null;
  capturedAt: number;
}
let memory: AttributionData | null = null;
let lastArrival = "";
let documentArrivalCaptured = false;
function optedOut() {
  return navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}
function write(value: AttributionData) {
  memory = value;
  try { localStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(value)); } catch { /* Memory-only capture. */ }
}
function legacyPartner(): string | undefined {
  // Preserve partner continuity, but never promote mixed legacy UTM fields to history.
  try {
    const stored = localStorage.getItem("ruku_attribution");
    if (!stored || stored.length > 10_000) return;
    const old = JSON.parse(stored);
    const age = Date.now() - old?.capturedAt;
    if (Number.isFinite(age) && age >= 0 && age <= ATTRIBUTION_WINDOW_MS) return marketingText(old?.partner, 80);
  } catch { /* Optional legacy compatibility. */ }
}
export function getAttribution(): AttributionData | null {
  if (optedOut()) return null;
  let raw = memory;
  try {
    const stored = localStorage.getItem(ATTRIBUTION_KEY);
    if (stored && stored.length < 10_000) raw = JSON.parse(stored);
  } catch { /* Storage can be denied or corrupted. */ }
  if (!raw) return null;
  const acquisition = sanitizeAcquisition(raw.acquisition);
  if (!acquisition) return null;
  return { partner: marketingText(raw.partner, 80), acquisition,
    ...acquisitionProjection(acquisition), capturedAt: acquisition.first.capturedAt };
}
function capture(params: Record<string, unknown>, landingPage: string, referrer: string, qualifying = true) {
  if (optedOut() || !publicLandingPath(landingPage)) return;
  const existing = getAttribution();
  const pick = (snake: string, camel: string) => params[snake] ?? params[camel];
  const touch = makeAcquisitionTouch({
    capturedAt: Date.now(), landingPage,
    referringHost: referringHost(referrer),
    utmSource: pick("utm_source", "utmSource"), utmMedium: pick("utm_medium", "utmMedium"),
    utmCampaign: pick("utm_campaign", "utmCampaign"), utmTerm: pick("utm_term", "utmTerm"),
    utmContent: pick("utm_content", "utmContent"),
    qrId: pick("qr_id", "qrId"), qrPlacement: pick("qr_placement", "qrPlacement"),
    // Only presence leaves the capture boundary; raw click identifiers are discarded.
    paidMarker: params.gclid || params.gbraid || params.wbraid || params.googleClick === true ? "google" : undefined,
  });
  if (!touch) return;
  recordCampaignArrival(touch, qualifying);
  const acquisition = mergeQuoteAcquisition(existing?.acquisition, {
    version: 1, first: touch, ...(touch.basis !== "direct_unknown" ? { latest: touch } : {}),
  });
  if (!acquisition) return;
  write({ partner: marketingText(params.partner, 80) || existing?.partner || legacyPartner(),
    acquisition, ...acquisitionProjection(acquisition), capturedAt: acquisition.first.capturedAt });
}
/** Runs on public document entry and SPA routes before the quote wizard mounts. */
export function captureAttribution(allowEmbeddedFallback = false): void {
  const path = publicLandingPath(window.location.pathname);
  if (!path) { documentArrivalCaptured = true; return; }
  let params = Object.fromEntries(new URLSearchParams(window.location.search));
  // Give a trusted host's handshake the first opportunity to describe arrival.
  // Untagged iframe referrers otherwise identify the host, not its visitor source.
  if (!allowEmbeddedFallback && window.self && window.self !== window.top &&
      !Object.keys(params).some(key => /^(utm_|qr_|gclid$|gbraid$|wbraid$)/.test(key))) return;
  const key = window.location.pathname + window.location.search;
  const existing = getAttribution();
  if (lastArrival === key && existing && getCampaignEvidence().status === "recorded") return;
  lastArrival = key;
  let referrer = "";
  let internal = documentArrivalCaptured;
  const navigationType = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type;
  if (!documentArrivalCaptured) {
    documentArrivalCaptured = true;
    try {
      const url = new URL(document.referrer);
      internal = url.origin === window.location.origin || url.hostname === window.location.hostname ||
        WEBSITE_OWN_HOSTS.some(host => referringHost(host) === referringHost(url.hostname));
      if (!internal) referrer = document.referrer;
    } catch { /* Hidden referrer is direct/unknown. */ }
  }
  if (navigationType === "reload" || navigationType === "back_forward") internal = true;
  // Tags carried on internal links or sign-in returns are not a fresh acquisition.
  if (internal && path !== "/QR") {
    if (existing) {
      const partner = marketingText(params.partner, 80);
      if (partner) write({ ...existing, partner });
      capture({}, path, "", false);
      return;
    }
    params = {};
  }
  capture(params, path, referrer, !internal);
}
export function getQuoteAttribution(): AttributionData | null {
  // A denied/missing host handshake still records honest browser evidence.
  captureAttribution(true);
  const attribution = getAttribution();
  return { ...attribution, campaignEvidence: getCampaignEvidence(), capturedAt: attribution?.capturedAt || Date.now() };
}
/** Refresh the current evidence at final submission, including resumed sessions. */
export function getQuoteSubmissionAttribution() {
  const value = getQuoteAttribution();
  return { acquisition: value?.acquisition, campaignEvidence: value?.campaignEvidence };
}
/** Only call after checking both MessageEvent source and its exact trusted origin. */
export function mergeAttributionParams(params: Record<string, unknown>): void {
  if (!params || typeof params !== "object" || Array.isArray(params)) return;
  capture(params, publicLandingPath(params.landingPage) || window.location.pathname, typeof params.referringHost === "string" ? params.referringHost : "");
  documentArrivalCaptured = true;
  lastArrival = window.location.pathname + window.location.search;
}
export function updateAttributionPartner(partner: string): void {
  const existing = getAttribution();
  if (existing) write({ ...existing, partner: marketingText(partner, 80) });
}
export function clearAttribution(): void {
  clearCampaignSession();
  memory = null;
  lastArrival = "";
  documentArrivalCaptured = false;
  try { localStorage.removeItem(ATTRIBUTION_KEY); localStorage.removeItem("ruku_attribution"); } catch { /* Optional. */ }
}

import { CAMPAIGN_SESSION_IDLE_MS, sanitizeCampaignSession, type CampaignSession, type CampaignEvidence } from "@shared/campaignAttribution";
import type { AcquisitionTouch } from "@shared/quoteAttribution";

const KEY = "ruku_campaign_session_v1";
let memory: CampaignSession | null = null;
export function campaignOptOut() {
  return navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}
function read(): CampaignSession | null {
  if (campaignOptOut()) return null;
  try {
    const stored = sessionStorage.getItem(KEY);
    if (stored && stored.length < 8000) memory = sanitizeCampaignSession(JSON.parse(stored));
  } catch { /* Storage refusal is document-local, not a public-flow failure. */ }
  if (memory && Date.now() - memory.activeAt >= CAMPAIGN_SESSION_IDLE_MS) memory = null;
  return memory;
}
function write(session: CampaignSession) {
  memory = session;
  try { sessionStorage.setItem(KEY, JSON.stringify(session)); } catch { /* Memory only. */ }
}
export function recordCampaignArrival(touch: AcquisitionTouch, qualifying: boolean) {
  if (campaignOptOut()) return;
  const current = read();
  if (!current) write({ version: 1, id: crypto.randomUUID(), startedAt: touch.capturedAt,
    activeAt: Date.now(), first: touch, last: touch });
  else write({ ...current, activeAt: Date.now(), ...(qualifying &&
    (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type !== "reload" &&
    touch.basis !== "direct_unknown" &&
    touch.capturedAt > current.last.capturedAt ? { last: touch } : {}) });
}
export function refreshCampaignActivity() {
  const current = read();
  if (current) write({ ...current, activeAt: Date.now() });
}
export function clearCampaignSession() {
  memory = null;
  try { sessionStorage.removeItem(KEY); } catch { /* Optional storage. */ }
}
export function getCampaignEvidence(): CampaignEvidence {
  if (campaignOptOut()) return { status: "excluded" };
  const session = read();
  if (!session) return { status: "unavailable" };
  const active = { ...session, activeAt: Date.now() };
  write(active);
  return { status: "recorded", session: active };
}

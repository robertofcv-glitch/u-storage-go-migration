import { makeAcquisitionTouch, type AcquisitionTouch } from "./quoteAttribution";

export const CAMPAIGN_SESSION_IDLE_MS = 30 * 60_000;
export const CAMPAIGN_SESSION_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export interface CampaignSession {
  version: 1;
  id: string;
  startedAt: number;
  activeAt: number;
  first: AcquisitionTouch;
  last: AcquisitionTouch;
}
export type CampaignEvidence = ({ status: "recorded"; session: CampaignSession; draftSession?: CampaignSession } |
  { status: "unavailable" | "excluded" | "assisted" }) & { environment?: "published" | "preview" };

/** Explicit allowlist; never trust client link IDs, channel labels or arbitrary JSON. */
export function sanitizeCampaignSession(input: unknown, now = Date.now()): CampaignSession | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const raw = input as CampaignSession;
  if (raw.version !== 1 || typeof raw.id !== "string" || !CAMPAIGN_SESSION_PATTERN.test(raw.id) ||
      !Number.isFinite(raw.startedAt) || !Number.isFinite(raw.activeAt) ||
      raw.activeAt < raw.startedAt || raw.activeAt > now + 60_000 ||
      raw.activeAt < now - CAMPAIGN_SESSION_IDLE_MS) return null;
  const first = makeAcquisitionTouch(raw.first, now), last = makeAcquisitionTouch(raw.last, now);
  if (!first || !last || first.capturedAt !== raw.startedAt ||
      last.capturedAt < first.capturedAt || last.capturedAt > raw.activeAt) return null;
  return { version: 1, id: raw.id.toLowerCase(), startedAt: raw.startedAt, activeAt: raw.activeAt, first, last };
}
export function campaignEvidence(input: unknown, now = Date.now()): CampaignEvidence {
  const raw = input as CampaignEvidence | undefined;
  if (raw?.status === "excluded") return { status: "excluded" };
  const session = raw?.status === "recorded" ? sanitizeCampaignSession(raw.session, now) : null;
  return session ? { status: "recorded", session } : { status: "unavailable" };
}
/** Full normalized destination and all five tags; no private campaign metadata. */
export function campaignSignature(touch: Pick<AcquisitionTouch, "landingPage" | "utmSource" | "utmMedium" | "utmCampaign" | "utmContent" | "utmTerm">) {
  return JSON.stringify([touch.landingPage.replace(/\/$/, "") || "/", ...[
    touch.utmSource, touch.utmMedium, touch.utmCampaign, touch.utmContent, touch.utmTerm,
  ].map(value => value?.trim().toLowerCase() || "")]);
}

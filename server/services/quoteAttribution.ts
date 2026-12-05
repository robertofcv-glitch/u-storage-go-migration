import {
  acquisitionProjection, acquisitionTag, mergeQuoteAcquisition, publicLandingPath,
  referringHost, type QuoteAcquisition,
} from "@shared/quoteAttribution";
import { quoteAcquisitionReady } from "./quoteAcquisitionMetadata";
import { db } from "../db";
import type { Quote } from "@shared/schema";
import { campaignEvidence } from "@shared/campaignAttribution";

/** Used only inside serialized public draft saves/finalization. Not staff credit. */
export async function quoteAcquisitionUpdate(
  saved: { acquisition?: QuoteAcquisition | null; isPartial?: boolean | null; utmSource?: string | null } | null,
  body: Record<string, unknown>,
  database: Pick<typeof db, "execute"> = db,
): Promise<Partial<Pick<Quote, "acquisition" | "utmSource" | "utmMedium" |
  "utmCampaign" | "utmTerm" | "utmContent" | "landingPage" | "referrerUrl" | "campaignEvidence">>> {
  if (saved && !saved.isPartial) return {};
  // Existing records without detailed evidence predate this capture (or opted
  // out). Never fabricate a first arrival by backfilling them on resume.
  if (saved && !saved.acquisition) return {};
  const session = { campaignEvidence: campaignEvidence(body.campaignEvidence) };
  const acquisition = mergeQuoteAcquisition(saved?.acquisition, body.acquisition);
  if (acquisition) {
    if (await quoteAcquisitionReady(database)) return { ...session, acquisition, ...acquisitionProjection(acquisition) };
    // Before the optional rollout, retain the existing bounded first-arrival
    // fields. Never claim a detailed history was persisted or replace it on
    // autosaves. Readers expose acquisitionAvailable=false.
    return saved ? session : { ...session, ...acquisitionProjection(acquisition) };
  }
  // Older clients retain bounded flat evidence, explicitly not a touch history.
  // Never overwrite legacy campaigns from successive autosaves.
  if (saved) return session;
  return {
    ...session,
    utmSource: acquisitionTag(body.utmSource) || null,
    utmMedium: acquisitionTag(body.utmMedium) || null,
    utmCampaign: acquisitionTag(body.utmCampaign) || null,
    utmTerm: acquisitionTag(body.utmTerm) || null,
    utmContent: acquisitionTag(body.utmContent) || null,
    landingPage: publicLandingPath(body.landingPage) || null,
    referrerUrl: referringHost(body.referrerUrl) || null,
  };
}

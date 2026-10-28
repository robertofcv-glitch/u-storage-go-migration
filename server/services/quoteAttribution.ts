import {
  acquisitionProjection, marketingText, mergeQuoteAcquisition, publicLandingPath,
  referringHost, type QuoteAcquisition,
} from "@shared/quoteAttribution";
import { quoteAcquisitionReady } from "./quoteAcquisitionMetadata";
import { db } from "../db";
import type { Quote } from "@shared/schema";

/** Used only inside serialized public draft saves/finalization. Not staff credit. */
export async function quoteAcquisitionUpdate(
  saved: { acquisition?: QuoteAcquisition | null; isPartial?: boolean | null; utmSource?: string | null } | null,
  body: Record<string, unknown>,
  database: Pick<typeof db, "execute"> = db,
): Promise<Partial<Pick<Quote, "acquisition" | "utmSource" | "utmMedium" |
  "utmCampaign" | "utmTerm" | "utmContent" | "landingPage" | "referrerUrl">>> {
  if (saved && !saved.isPartial) return {};
  const acquisition = mergeQuoteAcquisition(saved?.acquisition, body.acquisition);
  if (acquisition) {
    if (await quoteAcquisitionReady(database)) return { acquisition, ...acquisitionProjection(acquisition) };
    // Before the optional rollout, retain the existing bounded first-arrival
    // fields. Never claim a detailed history was persisted or replace it on
    // autosaves. Readers expose acquisitionAvailable=false.
    return saved ? {} : acquisitionProjection(acquisition);
  }
  // Older clients retain bounded flat evidence, explicitly not a touch history.
  // Never overwrite legacy campaigns from successive autosaves.
  if (saved) return {};
  return {
    utmSource: marketingText(body.utmSource) || null,
    utmMedium: marketingText(body.utmMedium) || null,
    utmCampaign: marketingText(body.utmCampaign) || null,
    utmTerm: marketingText(body.utmTerm) || null,
    utmContent: marketingText(body.utmContent) || null,
    landingPage: publicLandingPath(body.landingPage) || null,
    referrerUrl: referringHost(body.referrerUrl) || null,
  };
}

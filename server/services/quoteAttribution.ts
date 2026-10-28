import {
  acquisitionProjection, marketingText, mergeQuoteAcquisition, publicLandingPath,
  referringHost, type QuoteAcquisition,
} from "@shared/quoteAttribution";

/** Used only inside serialized public draft saves/finalization. Not staff credit. */
export function quoteAcquisitionUpdate(
  saved: { acquisition?: QuoteAcquisition | null; isPartial?: boolean | null; utmSource?: string | null } | null,
  body: Record<string, unknown>,
) {
  if (saved && !saved.isPartial) return {};
  const acquisition = mergeQuoteAcquisition(saved?.acquisition, body.acquisition);
  if (acquisition) return { acquisition, ...acquisitionProjection(acquisition) };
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

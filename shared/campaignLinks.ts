import { z } from "zod";
import { websiteCampaignTag } from "./websiteAnalytics";

// Verified published primary domain, independent of the request/preview host.
export const CAMPAIGN_ORIGIN = "https://u-storage-go.com.mx";
export const CAMPAIGN_PAGE = "/admin/dashboard/campaign-links";
export const CAMPAIGN_API = "/api/admin/campaign-links";
export const CAMPAIGN_NOTE_LIMIT = 500;
export const CAMPAIGN_DESTINATIONS = ["/", "/quote", "/about", "/blog", "/mover", "/QR"] as const;

const tag = z.string().trim().max(120).refine(value =>
  websiteCampaignTag(value) === value &&
  !/(?:^|[ ._-])(?:api[-_ ]?key|access[-_ ]?key|credential|sk[-_](?:live|test)|pk[-_](?:live|test)|ghp_|xox[baprs]-)/i.test(value) &&
  !/(?:\d[ ._-]*){7,}/.test(value));

export const campaignTagsSchema = z.object({
  landingPath: z.enum(CAMPAIGN_DESTINATIONS),
  utmSource: tag,
  utmMedium: tag,
  utmCampaign: tag,
  utmContent: z.string().trim().pipe(z.union([z.literal(""), tag])).optional(),
}).strict();

const note = z.string().max(CAMPAIGN_NOTE_LIMIT)
  .refine(value => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))
  .transform(value => value.trim());
export const campaignNoteSchema = z.object({ note }).strict();
export const createCampaignLinkSchema = campaignTagsSchema.extend({ note: note.default("") }).strict();
export const campaignSearchSchema = z.object({
  query: z.string().trim().max(CAMPAIGN_NOTE_LIMIT).refine(value => !value.includes("\0")).default(""),
  before: z.string().uuid().optional(),
}).strict();

export type CampaignTags = z.infer<typeof campaignTagsSchema>;
export type CampaignLink = Omit<CampaignTags, "landingPath" | "utmContent"> & {
  id: string; landingPath: string; utmContent: string | null; url: string; note: string;
};
export type CampaignLinkPage = { links: CampaignLink[]; next: string | null };

export function buildCampaignUrl(tags: CampaignTags) {
  const url = new URL(CAMPAIGN_ORIGIN);
  url.pathname = tags.landingPath;
  url.searchParams.set("utm_source", tags.utmSource);
  url.searchParams.set("utm_medium", tags.utmMedium);
  url.searchParams.set("utm_campaign", tags.utmCampaign);
  if (tags.utmContent) url.searchParams.set("utm_content", tags.utmContent);
  return url.href;
}

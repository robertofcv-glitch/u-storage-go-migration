import { z } from "zod";
import { websiteCampaignTag } from "./websiteAnalytics";
import { campaignSignature } from "./campaignAttribution";

// Verified published primary domain, independent of the request/preview host.
export const CAMPAIGN_ORIGIN = "https://u-storage-go.com.mx";
export const CAMPAIGN_PAGE = "/admin/dashboard/campaign-links";
export const CAMPAIGN_API = "/api/admin/campaign-links";
export const CAMPAIGN_NOTE_LIMIT = 500;
export const CAMPAIGN_DESTINATIONS = ["/", "/quote", "/about", "/blog", "/mover", "/QR"] as const;

const tag = z.string().trim().toLowerCase().max(120).refine(value =>
  websiteCampaignTag(value) === value &&
  !/(?:^|[ ._-])(?:api[-_ ]?key|access[-_ ]?key|credential|sk[-_](?:live|test)|pk[-_](?:live|test)|ghp_|xox[baprs]-)/i.test(value) &&
  !/(?:\d[ ._-]*){7,}/.test(value));

export const campaignTagsSchema = z.object({
  landingPath: z.enum(CAMPAIGN_DESTINATIONS),
  utmSource: tag,
  utmMedium: tag,
  utmCampaign: tag,
  utmContent: z.string().trim().pipe(z.union([z.literal(""), tag])).optional(),
  utmTerm: z.string().trim().pipe(z.union([z.literal(""), tag])).optional(),
}).strict();

const note = z.string().max(CAMPAIGN_NOTE_LIMIT)
  .refine(value => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))
  .transform(value => value.trim());
export const campaignNoteSchema = z.object({ note }).strict();
const metadata = {
  name: z.string().trim().min(1).max(120),
  partner: z.string().trim().max(120).default(""),
  placement: z.string().trim().min(1).max(120),
};
export const createCampaignLinkSchema = campaignTagsSchema.extend({
  note: note.default(""), origin: z.literal("generated").default("generated"),
  name: z.string().trim().max(120).default(""), partner: metadata.partner,
  placement: z.string().trim().max(120).default(""),
}).strict();
export function externalCampaignTags(value: string): CampaignTags | null {
  try {
    const url = new URL(value);
    if (url.origin !== CAMPAIGN_ORIGIN || url.username || url.password || url.hash ||
        [...url.searchParams.keys()].some(key => !["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].includes(key)) ||
        [...url.searchParams.keys()].some(key => url.searchParams.getAll(key).length !== 1)) return null;
    const parsed = campaignTagsSchema.safeParse({ landingPath: url.pathname,
      utmSource: url.searchParams.get("utm_source"), utmMedium: url.searchParams.get("utm_medium"),
      utmCampaign: url.searchParams.get("utm_campaign"), utmContent: url.searchParams.get("utm_content") || "",
      utmTerm: url.searchParams.get("utm_term") || "" });
    return parsed.success ? parsed.data : null;
  } catch { return null; }
}
export const externalCampaignLinkSchema = z.object({
  ...metadata, partner: z.string().trim().min(1).max(120), origin: z.literal("external"),
  url: z.string().max(8192).refine(value => value === value.trim() && !!externalCampaignTags(value)),
  note: note.default(""),
}).strict();
export function linkSignature(tags: CampaignTags) {
  return campaignSignature({ landingPage: tags.landingPath, ...tags });
}
export const campaignSearchSchema = z.object({
  query: z.string().trim().max(CAMPAIGN_NOTE_LIMIT).refine(value => !value.includes("\0")).default(""),
  before: z.string().uuid().optional(),
}).strict();

export type CampaignTags = z.infer<typeof campaignTagsSchema>;
export type CampaignLink = Omit<CampaignTags, "landingPath" | "utmContent" | "utmTerm"> & {
  id: string; landingPath: string; utmContent: string | null; url: string; note: string;
  utmTerm?: string | null;
  origin?: string; name?: string; partner?: string; placement?: string;
};
export type CampaignLinkPage = { links: CampaignLink[]; next: string | null };

export function buildCampaignUrl(tags: CampaignTags) {
  const url = new URL(CAMPAIGN_ORIGIN);
  url.pathname = tags.landingPath;
  url.searchParams.set("utm_source", tags.utmSource);
  url.searchParams.set("utm_medium", tags.utmMedium);
  url.searchParams.set("utm_campaign", tags.utmCampaign);
  if (tags.utmContent) url.searchParams.set("utm_content", tags.utmContent);
  if (tags.utmTerm) url.searchParams.set("utm_term", tags.utmTerm);
  return url.href;
}

/** Approved exact URLs. Registration remains an explicit Marketing action. */
export const USTORAGE_CAMPAIGNS = [
  { name: "Confirmación de reserva", placement: "Página de confirmación de reserva", origin: "external",
    url: "https://u-storage-go.com.mx/?utm_source=u-storage.com.mx&utm_medium=referral&utm_campaign=reserva&utm_content=gracias" },
  { name: "Correo de confirmación", placement: "Correo de confirmación de reserva", origin: "external",
    url: "https://u-storage-go.com.mx/?utm_source=u-storage.com.mx&utm_medium=email&utm_campaign=reserva&utm_content=correo_confirmacion" },
  { name: "Mudanzas", placement: "Página Mudanzas de U-Storage", origin: "generated",
    url: "https://u-storage-go.com.mx/?utm_source=u-storage.com.mx&utm_medium=referral&utm_campaign=reserva&utm_content=mudanzas" },
  { name: "Servicios", placement: "Menú Servicios de U-Storage", origin: "generated",
    url: "https://u-storage-go.com.mx/?utm_source=u-storage.com.mx&utm_medium=referral&utm_campaign=reserva&utm_content=menu_servicios" },
] as const;

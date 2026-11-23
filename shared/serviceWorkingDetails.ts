import { z } from "zod";
import { DIMENSION_LIMITS, dimensionValue } from "./catalogDimensions";

const text = z.string().max(4000);
const short = z.string().max(500);
const dimension = (limit: number) => z.union([z.string().max(40), z.number().finite(), z.null()]).optional()
  .refine(value => value == null || value === "" || dimensionValue(value) !== null && Number(value) <= limit, "Invalid measured dimension");
export const serviceWorkingSchemas = {
  contact: z.object({ name: short, email: short.refine(value => !value || z.string().email().safeParse(value).success, "Invalid email"), phone: short }).strict(),
  route: z.object({
    fromAddress: text, toAddress: text, fromPlaceId: short, toPlaceId: short, fromBranchId: short, toBranchId: short,
    originAccess: text, destinationAccess: text,
  }).strict(),
  inventory: z.object({ items: z.array(z.object({
    id: short, quoteId: short.optional(), itemName: z.string().trim().min(1).max(500),
    category: short.nullable(), room: short.nullable(), quantity: z.number().int().positive().max(100000),
    notes: text.nullable().optional(), measuredLengthM: dimension(DIMENSION_LIMITS.item.lengthM),
    measuredWidthM: dimension(DIMENSION_LIMITS.item.widthM), measuredHeightM: dimension(DIMENSION_LIMITS.item.heightM),
  })).max(2000) }).strict(),
  price: z.object({
    serviceStart: short.refine(value => !value || /(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value)), "Use a timezone-aware appointment"),
    timezone: short.refine(value => { try { if (value) new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; } }, "Invalid timezone"),
    proposedTotal: z.string().regex(/^(?:|\d{1,9}(?:\.\d{1,2})?)$/), currency: z.string().regex(/^[A-Z]{3}$/),
  }).strict(),
  allocation: z.object({ method: z.enum(["manual", "platform", "undecided"]), note: text }).strict(),
  delivery: z.object({ note: text }).strict(),
};
export const SERVICE_WORKING_SECTIONS = ["contact", "route", "inventory", "price", "allocation", "delivery"] as const;
export type ServiceWorkingSection = typeof SERVICE_WORKING_SECTIONS[number];
export type ServiceWorkingValues = { [K in ServiceWorkingSection]: z.infer<typeof serviceWorkingSchemas[K]> };
export type ServiceWorkingDetails = ServiceWorkingValues & {
  reviews: Partial<Record<ServiceWorkingSection, { actorId: string; at: string; activeRole: string }>>;
};
const str = (value: unknown) => typeof value === "string" ? value : "";

/** An explicitly editable operational copy, never a replacement for frozen commercial terms. */
export function initialServiceWorkingDetails(service: any, quote: any): ServiceWorkingDetails {
  const snapshot = service.snapshot || {};
  const agreement = snapshot.commercialTerms?.snapshot || {};
  const contact = snapshot.contact || {};
  const route = snapshot.addresses || {};
  const savedQuote = agreement.quote || {};
  const list = snapshot.inventory?.items || snapshot.inventory || agreement.inventory?.items || agreement.inventory || quote.inventoryItems || [];
  return {
    contact: { name: str(contact.name || quote.contactName), email: str(contact.email || quote.contactEmail), phone: str(contact.phone || quote.contactPhone) },
    route: { fromAddress: str(route.from || quote.fromAddress), toAddress: str(route.to || quote.toAddress),
      fromPlaceId: str(savedQuote.fromPlaceId || quote.fromPlaceId), toPlaceId: str(savedQuote.toPlaceId || quote.toPlaceId),
      fromBranchId: str(savedQuote.fromBranchId || quote.fromBranchId), toBranchId: str(savedQuote.toBranchId || quote.toBranchId),
      originAccess: str(snapshot.details?.originAccess || agreement.details?.originAccess),
      destinationAccess: str(snapshot.details?.destinationAccess || agreement.details?.destinationAccess) },
    inventory: { items: (Array.isArray(list) ? list : []).map((item: any, index: number) => ({
      id: String(item.id || `service-item-${index}`), quoteId: service.quoteId, itemName: str(item.itemName || item.name) || "Artículo",
      category: item.category ?? null, room: item.room ?? null, quantity: Number(item.quantity) > 0 ? Number(item.quantity) : 1,
      notes: item.notes ?? null, ...Object.fromEntries(["measuredLengthM", "measuredWidthM", "measuredHeightM"]
        .filter(key => item[key] != null).map(key => [key, item[key]])),
    })) },
    price: { serviceStart: str(Object.hasOwn(agreement, "agreedServiceStart") ? agreement.agreedServiceStart : snapshot.serviceStart),
      timezone: str(Object.hasOwn(agreement, "serviceTimezone") ? agreement.serviceTimezone : snapshot.timezone),
      proposedTotal: str(snapshot.commercialTerms?.amount || snapshot.price?.amount), currency: str(snapshot.commercialTerms?.currency || snapshot.price?.currency) || "MXN" },
    allocation: { method: snapshot.fulfillment?.mode === "manual" || snapshot.fulfillmentMode === "manual" ? "manual" : service.assignmentId ? "platform" : "undecided", note: "" },
    delivery: { note: "" }, reviews: {},
  };
}

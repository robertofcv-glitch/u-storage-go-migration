import { z } from "zod";
import { DIMENSION_LIMITS, dimensionValue } from "./catalogDimensions";
import { reviewRouteEndpoints } from "./reviewRouteEndpoints";
import { explicitInstant, formatAppointment } from "./cityTime";
import { isValidTimezone } from "./timezone";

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
  appointment: z.object({
    serviceStart: short.refine(value => explicitInstant(value), "Use a timezone-aware appointment"),
    timezone: short.refine(value => isValidTimezone(value), "Invalid timezone"),
    city: short, cityId: short,
  }).strict(),
  price: z.object({
    serviceStart: short.refine(value => explicitInstant(value), "Use a timezone-aware appointment").optional(),
    timezone: short.refine(value => isValidTimezone(value), "Invalid timezone").optional(),
    proposedTotal: z.string().regex(/^(?:|\d{1,9}(?:\.\d{1,2})?)$/), currency: z.string().regex(/^[A-Z]{3}$/),
  }).strict(),
  allocation: z.object({ method: z.enum(["manual", "platform", "undecided"]), note: text }).strict(),
  delivery: z.object({ note: text }).strict(),
};
export const SERVICE_WORKING_SECTIONS = ["contact", "route", "inventory", "appointment", "allocation", "price", "delivery"] as const;
export type ServiceWorkingSection = typeof SERVICE_WORKING_SECTIONS[number];
export type ServiceWorkingValues = { [K in ServiceWorkingSection]: z.infer<typeof serviceWorkingSchemas[K]> };
export type ServiceWorkingDetails = ServiceWorkingValues & {
  preparationWorkflow?: import("./servicePreparationWorkflow").PreparationWorkflow;
  reviews: Partial<Record<ServiceWorkingSection, { actorId: string; at: string; activeRole: string }>>;
  preparationCompletion?: { actorId: string; activeRole: string; at: string; fingerprint: string; invalidatedAt?: string };
};
export const SERVICE_REVIEW_SECTIONS = ["contact", "route", "inventory", "appointment", "allocation", "price"] as const;
const str = (value: unknown) => typeof value === "string" ? value : "";

/** Only confirmation-time evidence can supply legacy branch associations. */
export function acceptedServiceRouteEndpoints(service: any) {
  const snapshot = service.snapshot || {};
  const savedQuote = snapshot.commercialTerms?.snapshot?.quote || {};
  const frozen = {
    ...snapshot.storage,
    ...(Object.hasOwn(snapshot, "serviceMode") ? { serviceMode: snapshot.serviceMode } : {}),
    ...(Object.hasOwn(snapshot, "moveContext") ? { moveContext: snapshot.moveContext } : {}),
    ...savedQuote,
    finalReview: { endpointIdentities: {
      ...snapshot.endpointIdentities,
      ...savedQuote.finalReview?.endpointIdentities,
      ...Object.fromEntries(["fromBranchId", "toBranchId", "fromPlaceId", "toPlaceId"]
        .filter(key => Object.hasOwn(savedQuote, key)).map(key => [key, savedQuote[key]])),
    } },
  };
  return reviewRouteEndpoints(frozen);
}

/** An explicitly editable operational copy, never a replacement for frozen commercial terms. */
export function initialServiceWorkingDetails(service: any, quote: any): ServiceWorkingDetails {
  const snapshot = service.snapshot || {};
  const agreement = snapshot.commercialTerms?.snapshot || {};
  const contact = snapshot.contact || {};
  const route = snapshot.addresses || {};
  const savedQuote = agreement.quote || {};
  const pickup = agreement.appointmentContext?.pickup || snapshot.appointmentContext?.pickup || {};
  const appointment = {
    serviceStart: str(Object.hasOwn(agreement, "agreedServiceStart") ? agreement.agreedServiceStart : snapshot.serviceStart),
    timezone: str(Object.hasOwn(agreement, "serviceTimezone") ? agreement.serviceTimezone : snapshot.timezone) || str(pickup.timezone),
    city: str(pickup.city || pickup.cityName),
    cityId: str(pickup.cityId),
  };
  const endpoints = acceptedServiceRouteEndpoints(service);
  const routeAddress = (side: "from" | "to") => {
    if (Object.hasOwn(savedQuote, `${side}Address`)) return str(savedQuote[`${side}Address`]);
    if (Object.hasOwn(route, side)) return str(route[side]);
    return str(quote[`${side}Address`]);
  };
  const endpointIdentity = (side: "from" | "to", kind: "PlaceId" | "BranchId") => {
    const key = `${side}${kind}`;
    // Explicit missing identities in the accepted record are not permission to
    // attach a branch/address selected in a later commercial revision.
    if (Object.hasOwn(savedQuote, key)) return str(savedQuote[key]);
    const saved = savedQuote.finalReview?.endpointIdentities || {};
    if (Object.hasOwn(saved, key)) return str(saved[key]);
    if (Object.hasOwn(snapshot.endpointIdentities || {}, key)) return str(snapshot.endpointIdentities[key]);
    const endpoint = endpoints[side];
    return kind === "BranchId" ? str(endpoint.branchId) : str(endpoint.placeId || endpoint.branch?.googlePlaceId);
  };
  const list = snapshot.inventory?.items || snapshot.inventory || agreement.inventory?.items || agreement.inventory || quote.inventoryItems || [];
  return {
    contact: { name: str(contact.name || quote.contactName), email: str(contact.email || quote.contactEmail), phone: str(contact.phone || quote.contactPhone) },
    route: { fromAddress: routeAddress("from"), toAddress: routeAddress("to"),
      fromPlaceId: endpointIdentity("from", "PlaceId"), toPlaceId: endpointIdentity("to", "PlaceId"),
      fromBranchId: endpointIdentity("from", "BranchId"), toBranchId: endpointIdentity("to", "BranchId"),
      originAccess: str(snapshot.details?.originAccess || agreement.details?.originAccess),
      destinationAccess: str(snapshot.details?.destinationAccess || agreement.details?.destinationAccess) },
    inventory: { items: (Array.isArray(list) ? list : []).map((item: any, index: number) => ({
      id: String(item.id || `service-item-${index}`), quoteId: service.quoteId, itemName: str(item.itemName || item.name) || "Artículo",
      category: item.category ?? null, room: item.room ?? null, quantity: Number(item.quantity) > 0 ? Number(item.quantity) : 1,
      notes: item.notes ?? null, ...Object.fromEntries(["measuredLengthM", "measuredWidthM", "measuredHeightM"]
        .filter(key => item[key] != null).map(key => [key, item[key]])),
    })) },
    appointment,
    price: { serviceStart: appointment.serviceStart, timezone: appointment.timezone,
      proposedTotal: str(snapshot.commercialTerms?.amount || snapshot.price?.amount), currency: str(snapshot.commercialTerms?.currency || snapshot.price?.currency) || "MXN" },
    allocation: { method: snapshot.fulfillment?.mode === "manual" || snapshot.fulfillmentMode === "manual" ? "manual" : service.assignmentId ? "platform" : "undecided", note: "" },
    delivery: { note: "" }, reviews: {},
  };
}

/**
 * Old preparation records kept scheduling and money together. Normalize in
 * memory, without a backfill, and retain price date aliases for older clients.
 * Once appointment exists, it alone is authoritative for the working schedule.
 */
export function normalizeServiceWorkingDetails(service: any, quote: any, stored?: Partial<ServiceWorkingDetails> | null): ServiceWorkingDetails {
  const initial = initialServiceWorkingDetails(service, quote);
  if (!stored) return initial;
  const appointment = stored.appointment
    ? { ...initial.appointment, ...stored.appointment }
    : { ...initial.appointment,
      ...(typeof stored.price?.serviceStart === "string" ? { serviceStart: stored.price.serviceStart } : {}),
      ...(typeof stored.price?.timezone === "string" ? { timezone: stored.price.timezone } : {}) };
  const reviews = { ...stored.reviews };
  const route = { ...initial.route, ...stored.route };
  // Older route shapes omitted selector fields. Keep frozen identity only when
  // that endpoint has not been replaced. Own empty/null selectors are clears.
  for (const side of ["from", "to"] as const) {
    const addressKey = `${side}Address` as const;
    const placeKey = `${side}PlaceId` as const;
    const branchKey = `${side}BranchId` as const;
    const saved: Partial<ServiceWorkingDetails["route"]> = stored.route || {};
    const changedAddress = Object.hasOwn(saved, addressKey) && saved[addressKey] !== initial.route[addressKey];
    const changedPlace = Object.hasOwn(saved, placeKey) && saved[placeKey] !== initial.route[placeKey];
    const changedBranch = Object.hasOwn(saved, branchKey) && saved[branchKey] !== initial.route[branchKey];
    route[branchKey] = Object.hasOwn(saved, branchKey) ? str(saved[branchKey])
      : changedAddress || changedPlace ? "" : initial.route[branchKey];
    route[placeKey] = Object.hasOwn(saved, placeKey) ? str(saved[placeKey])
      : changedAddress || changedBranch ? "" : initial.route[placeKey];
  }
  // The old combined confirmation covered both scheduling and price.
  if (!stored.appointment && reviews.price) reviews.appointment = { ...reviews.price };
  return { ...initial, ...stored, route, appointment,
    price: { ...initial.price, ...stored.price, serviceStart: appointment.serviceStart, timezone: appointment.timezone },
    reviews };
}

/** Current saved authority, not the greatest service date or the last edit time.
 * Unavailable working storage is not evidence that no override was saved. */
export function effectiveServiceAppointment(service: any, stored?: Partial<ServiceWorkingDetails> | null, available = true) {
  const snapshot = service.snapshot || {};
  const source = !available ? "unavailable" : stored?.appointment ? "working_appointment"
    : typeof stored?.price?.serviceStart === "string" ? "working_price"
    : Object.hasOwn(snapshot.commercialTerms?.snapshot || {}, "agreedServiceStart") ? "accepted_offer" : "service_snapshot";
  const appointment = available ? normalizeServiceWorkingDetails(service, {}, stored).appointment
    : { serviceStart: "", timezone: "", city: "", cityId: "" };
  return { ...appointment, source, available,
    valid: available && explicitInstant(appointment.serviceStart) && isValidTimezone(appointment.timezone) };
}

export function currentServiceAppointment(service: any): ReturnType<typeof effectiveServiceAppointment> {
  return service.currentAppointment || service.preparation?.currentAppointment ||
    effectiveServiceAppointment(service, service.preparation?.workingDetails, service.preparation?.workspaceAvailable !== false);
}

export function serviceAppointmentLabel(service: any, language: "es" | "en") {
  const appointment = currentServiceAppointment(service);
  if (!appointment.available) return language === "es" ? "Cita actual no disponible" : "Current appointment unavailable";
  if (!appointment.serviceStart) return language === "es" ? "Cita no registrada" : "Appointment not recorded";
  return formatAppointment(appointment.serviceStart, appointment, language);
}

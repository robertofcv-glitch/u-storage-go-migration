import { formatAppointment } from "./cityTime";
import { formatAmount } from "./numberPresentation";
import { paymentPolicyText } from "./quoteFinance";
import { historicalQuotationWarning, historicalCustomerNotice } from "./historicalQuotation";

/** Public commercial projection only; never spread review/calculation evidence. */
export function finalOfferPresentation(offer: any) {
  const s = offer.snapshot || {};
  const q = s.quote || {};
  const pickup = s.appointmentContext?.pickup || { timezone: s.serviceTimezone };
  const date = (value: any) => value && pickup.timezone ? formatAppointment(value, pickup, "es") : "—";
  return {
    version: 1 as const,
    reference: q.quoteNumber || "",
    revision: offer.version,
    customerName: q.contactName || "",
    total: formatAmount(offer.amount, "es"),
    currency: offer.currency,
    serviceDate: date(s.agreedServiceStart),
    validUntil: date(offer.deadline),
    fromAddress: q.fromAddress || "",
    toAddress: q.toAddress || "",
    scope: [
      ...(s.inventory || []).map((item: any) => `${item.itemName} · ${item.quantity}`),
      ...[...(s.services || []), ...(s.addOns || [])].map((item: any) => item.nameEs).filter(Boolean),
      ...[s.details?.originAccess && `Acceso en origen: ${s.details.originAccess}`,
        s.details?.destinationAccess && `Acceso en destino: ${s.details.destinationAccess}`,
        s.details?.specialRequirements].filter(Boolean),
    ] as string[],
    conditions: [
      ...(s.dateCatchup ? [historicalCustomerNotice.es] : []),
      ...(s.historicalService ? [historicalQuotationWarning.es,
        "Registro histórico: la vigencia de esta revisión se cuenta desde su preparación actual, no desde la fecha pasada del servicio."] : []),
      paymentPolicyText("es"),
      ...(s.contractMode !== "common_policy" ? [s.terms, s.exclusions].filter(Boolean) : []),
      ...(s.fulfillment?.mode === "deferred_mover"
        ? ["Mover pendiente de asignación. Flota y personal no reservados; término no acordado."] : []),
    ] as string[],
    // Optional immutable server-generated PNG. Never expose provider URLs/keys.
    routeImage: (s.routeImage?.state === "ready" && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(s.routeImage.dataUrl)
      ? s.routeImage.dataUrl : null) as string | null,
    routeImageAttribution: s.routeImage?.state === "ready" ? s.routeImage.attribution as string : "",
    routeImageHash: s.routeImage?.state === "ready" ? s.routeImage.sha256 as string : "",
    routeImageNotice: "Imagen de ruta no disponible. Consulta las direcciones de origen y destino.",
  };
}

/** Reuse a frozen presentation when available, never today's quote/profile. */
export function frozenFinalOfferPresentation(offer: any): ReturnType<typeof finalOfferPresentation> {
  return offer.snapshot?.presentation?.version === 1 ? offer.snapshot.presentation : finalOfferPresentation(offer);
}

export type RecipientBinding = { name: string; email: string; phone: string };
export function finalOfferRecipient(quote: any): RecipientBinding {
  return { name: quote?.contactName || "", email: quote?.contactEmail || "", phone: quote?.contactPhone || "" };
}

/** New public APIs use an allowlist rather than trying to redact internal data. */
export function publicFinalOfferSnapshot(snapshot: any) {
  const pick = (source: any, keys: string[]) => Object.fromEntries(keys
    .filter(key => source?.[key] !== undefined).map(key => [key, source[key]]));
  return {
    ...pick(snapshot, ["communicationVersion", "presentation", "taxInclusiveTotal", "contractMode",
      "subtotal", "taxes", "fees", "terms", "exclusions", "policyVersion", "paymentPolicy",
      "agreedServiceStart", "serviceTimezone", "fulfillment", "ancillaryBreakdown", "details"]),
    quote: pick(snapshot.quote, ["quoteNumber", "contactName", "contactEmail", "contactPhone", "fromAddress", "toAddress",
      "moveDate", "homeSize", "serviceMode", "storageOption", "storageMoveType", "storageContractStatus", "storageRentalIntent",
      "storageBranchName", "storageBranchAddress", "storageSizeLabel", "storageSizeM2", "storageExistingAreaM2", "storageExistingHeightM"]),
    inventory: (snapshot.inventory || []).map((item: any) => pick(item, ["itemName", "quantity", "room", "category", "notes"])),
    services: (snapshot.services || []).map((item: any) => pick(item, ["name", "nameEs"])),
    addOns: (snapshot.addOns || []).map((item: any) => pick(item, ["name", "nameEs"])),
    appointmentContext: {
      pickup: pick(snapshot.appointmentContext?.pickup, ["city", "timezone", "local", "disambiguation"]),
      destination: pick(snapshot.appointmentContext?.destination, ["city", "timezone"]),
      deliveryAppointment: null,
    },
  };
}

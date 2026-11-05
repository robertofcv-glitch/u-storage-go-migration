import { renderPreQuoteReceiptPreview } from "./preQuoteNotifications";
import { renderFinalOfferPreview, finalOfferSubject, finalOfferText } from "./finalOffers";
import { renderConfirmationPreview } from "./paidServiceConfirmation";
import type { Editorial, EditorialKey } from "./communicationEditorial";

/** Fixed, visibly synthetic fixtures. Never read quotes/customers for previews. */
export function communicationPreviews(language: "es" | "en" = "es", content: "full" | "minimal" = "full",
  editorial: Partial<Record<EditorialKey, Editorial>> = {}) {
  const full = content === "full";
  const quote: any = {
    id: "DEMO-2035", quoteNumber: "DEMO-2035", contactName: "Cliente de ejemplo",
    contactEmail: "cliente@example.test", fromAddress: "Origen de ejemplo", toAddress: "Destino de ejemplo",
    contactPhone: full ? "+52 5500000000" : null,
    moveAvailabilityStart: full ? "2035-02-01" : null, moveAvailabilityEnd: full ? "2035-02-02" : null,
    preferredMoveDates: full ? ["2035-02-01"] : [],
    clientNotes: full ? "Notas de ejemplo: proteger objetos frágiles." : null,
  };
  const details = full ? {
    inventory: [{ itemName: "Silla de ejemplo", quantity: 3 }],
    services: [{ name: "Packing", nameEs: "Empaque", items: [{ name: "Small box", nameEs: "Caja chica", quantity: 4 }] }],
  } : {};
  const receipt = renderPreQuoteReceiptPreview(quote, "email", language, details, editorial["quote.pre_quote_received"]);
  const offer = {
    quoteId: quote.id, version: 2, amount: "1160.00", currency: "MXN", deadline: "2035-01-30T18:00:00Z",
    snapshot: { quote, editorial: editorial.reviewed_final_quote, agreedServiceStart: "2035-02-01T15:00:00Z", serviceTimezone: "America/Mexico_City",
      terms: language === "es" ? "Términos de ejemplo de esta revisión." : "Synthetic terms for this revision.",
      exclusions: language === "es" ? "No incluye renta de bodega." : "Storage rental is not included." },
    paymentRequest: { instructions: language === "es" ? "Sigue las instrucciones autorizadas e incluye el folio y la revisión." : "Follow the authorized instructions and include the reference and revision.",
      ...(full ? { hostedUrl: "https://example.test/pago" } : {}) },
  };
  const final = renderFinalOfferPreview(offer, language);
  const paid = renderConfirmationPreview({
    editorial: editorial.paid_service_confirmation,
    quoteNumber: quote.quoteNumber, serviceId: "DEMO-SERVICIO", offerRevisionId: "DEMO-REVISION", offerVersion: 2,
    amount: offer.amount, currency: offer.currency, origin: quote.fromAddress, destination: quote.toAddress,
    serviceStart: offer.snapshot.agreedServiceStart, timezone: offer.snapshot.serviceTimezone,
    ...(full ? { inventory: details.inventory, services: details.services, clientNotes: quote.clientNotes,
      details: { originAccess: "Acceso de ejemplo", destinationAccess: "Acceso de ejemplo",
        agreedHours: "09:00–13:00", specialRequirements: "Sin maniobras adicionales" } } : {}),
  }, { status: "pending" } as any, language);
  return { synthetic: true, language, deliveryLanguage: "es", content, previews: [
    { key: "quote.pre_quote_received", title: "Pre-cotización recibida", purpose: "Solicitud enviada correctamente; no confirma precio, pago, reserva ni cita.", channel: "email",
      subject: receipt.subject, html: receipt.html, text: receipt.text },
    { key: "reviewed_final_quote", title: "Cotización final revisada", purpose: "Envío autorizado de una revisión aprobada, con el PDF almacenado de esa misma versión.", channel: "email",
      subject: finalOfferSubject(offer, language), html: final, text: finalOfferText(final) },
    { key: "paid_service_confirmation", title: "Confirmación de servicio pagado", purpose: "Pago completo verificado y servicio creado; no garantiza recursos asignados.", channel: "email",
      ...paid },
  ] };
}

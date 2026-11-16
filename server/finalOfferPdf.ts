import { requestedDayLabel } from "@shared/quoteDateDisplay";
import { historicalQuotationWarning, historicalCustomerNotice } from "@shared/historicalQuotation";
import { separatePaymentLinkText } from "@shared/finalOfferDelivery";
import { formatQuantity, formatAmount } from "@shared/numberPresentation";
import PDFDocument from "pdfkit";
import { EMAIL_LOGO_PATH } from "./services/emailPresentation";
import { getStorageMoveContext } from "@shared/storageMoveContext";
import path from "node:path";
import { paymentPolicyText } from "@shared/quoteFinance";
import { PLATFORM_PHONE } from "@shared/platformContact";
import { formatAppointment } from "@shared/cityTime";
import { requireSpanish } from "./services/communicationLanguage";
import { finalOfferPdfV6 } from "./finalOfferPdfV6";

/** No live quote/catalog reads: the customer gets exactly the approved revision. */
export async function finalOfferPdf(offer: any, language: "es" | "en"): Promise<Buffer> {
  if (offer.snapshot?.communicationVersion === 6) return finalOfferPdfV6(offer, language);
  return finalOfferPdfLegacy(offer, language);
}

/** Immutable compatibility renderer for every revision prepared before v6. */
async function finalOfferPdfLegacy(offer: any, language: "es" | "en"): Promise<Buffer> {
  const s = offer.snapshot;
  const es = language === "es";
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 50, info: {
      Title: `${s.quote.quoteNumber || s.quote.id} v${offer.version}`,
      CreationDate: new Date(offer.preparedAt),
    } });
    doc.registerFont("Body", path.resolve("client/public/brand/v1/fonts/montserrat-regular.ttf"));
    doc.font("Body").fontSize(10).fillColor("#24152E");
    const chunks: Buffer[] = [];
    doc.on("data", x => chunks.push(x));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const line = (label: string, value: any) => doc.text(`${label}: ${value ?? (es ? "No declarado" : "Not declared")}`, { width: 510 }).moveDown(0.5);
    doc.image(EMAIL_LOGO_PATH, 50, 40, { width: 180 });
    doc.y = 110;
    doc.fontSize(18).fillColor("#4E2069").text(es ? "Cotización final" : "Final quote").moveDown();
    doc.fillColor("#24152E");
    doc.fontSize(10);
    line(es ? "Versión" : "Version", `${s.quote.quoteNumber || s.quote.id} / v${offer.version}`);
    line(es ? "Preparada" : "Prepared", new Date(offer.preparedAt).toISOString());
    if (s.dateCatchup) line(es ? "Actualización histórica" : "Historical update", historicalCustomerNotice[language]);
    if (s.historicalService) {
      line(es ? "Fecha histórica" : "Historical date", historicalQuotationWarning[language]);
      line(es ? "Vigencia del registro histórico" : "Historical record validity", es
        ? "Contada desde la preparación actual, no desde la fecha pasada del servicio."
        : "Counted from current preparation, not from the past service date.");
    }
    line(es ? "Etapa al preparar" : "Stage when prepared", es ? "En revisión" : "In review");
    line(es ? "Estado actual" : "Current status", es
      ? "Consulta tu cotización en línea para conocer la etapa y el pago actuales. Este PDF conserva la oferta preparada y no acredita pago ni confirmación."
      : "View your quote online for the current stage and payment status. This PDF preserves the prepared offer and is not payment or confirmation evidence.");
    line(es ? "Vence (hora local del origen)" : "Expires (origin-local time)", formatAppointment(offer.deadline, s.appointmentContext?.pickup || { timezone: s.serviceTimezone }, language));
    if (s.paymentPolicy) {
      line(es ? "Zona horaria del servicio" : "Service timezone", s.serviceTimezone);
      if (s.fulfillment?.mode === "deferred_mover")
        line(es ? "Asignación" : "Allocation", es
          ? "Mover pendiente. Flota y personal no reservados; término no acordado."
          : "Mover pending. Fleet and personnel not reserved; end time not agreed.");
      line(es ? "Recolección acordada (hora local del origen)" : "Agreed pickup (origin-local time)", formatAppointment(s.agreedServiceStart, s.appointmentContext?.pickup || { timezone: s.serviceTimezone }, language));
      if (s.appointmentContext?.destination) {
        line(es ? "Zona de entrega" : "Delivery timezone", `${s.appointmentContext.destination.city} · ${s.appointmentContext.destination.timezone}`);
        line(es ? "Cita de entrega" : "Delivery appointment", es ? "No acordada; la duración no es una cita de entrega" : "Not agreed; duration is not a delivery appointment");
      }
      line(es ? "Política comercial aprobada" : "Approved commercial policy", paymentPolicyText(language));
      if (s.deadlineOverride) line(es ? "Excepción autorizada de vigencia" : "Authorized validity exception", formatAppointment(offer.deadline, s.appointmentContext?.pickup || { timezone: s.serviceTimezone }, language));
    }
    line(es ? "Cliente" : "Customer", s.quote.contactName);
    line(es ? "Correo" : "Email", s.quote.contactEmail);
    line(es ? "Teléfono" : "Phone", s.quote.contactPhone);
    line(es ? "Origen" : "Origin", s.quote.fromAddress);
    line(es ? "Acceso origen (piso, elevador, estacionamiento)" : "Origin access (floor, elevator, parking)", s.details.originAccess);
    line(es ? "Destino" : "Destination", s.quote.toAddress);
    line(es ? "Acceso destino (piso, elevador, estacionamiento)" : "Destination access (floor, elevator, parking)", s.details.destinationAccess);
    line(es ? "Día solicitado (no es cita)" : "Requested day (not an appointment)", requestedDayLabel(s.quote, es ? "es" : "en"));
    line(es ? "Horario acordado" : "Agreed hours", s.details.agreedHours);
    line(es ? "Disponibilidad" : "Availability", `${s.quote.moveAvailabilityStart || "—"} / ${s.quote.moveAvailabilityEnd || "—"}`);
    line(es ? "Fechas en orden de preferencia" : "Ranked dates", s.quote.preferredMoveDates?.join(", ") || "—");
    line(es ? "Fechas bloqueadas" : "Blocked dates", s.quote.blockedMoveDates?.join(", ") || "—");
    const moveContext = getStorageMoveContext(s.quote);
    line(es ? "Tipo de servicio" : "Service type", es ? moveContext.labels.serviceEs : moveContext.labels.serviceEn);
    line(es ? "Bodega" : "Storage branch", s.quote.storageBranchName || s.quote.storageOption || "—");
    if (s.quote.storageExistingAreaM2 != null || s.quote.storageExistingHeightM != null)
      line(es ? "Bodega existente (área × altura estimada)" : "Existing unit (area × estimated height)",
        `${formatQuantity(s.quote.storageExistingAreaM2, language)} m² × ${formatQuantity(s.quote.storageExistingHeightM, language)} m`);
    line(es ? "Requisitos especiales" : "Special requirements", s.details.specialRequirements);
    line(es ? "Notas del cliente" : "Customer notes", s.quote.clientNotes || "—");
    doc.moveDown().text(es ? "Inventario y cantidades" : "Inventory and quantities").moveDown();
    for (const item of s.inventory)
      line(item.itemName, `${formatQuantity(item.quantity, language)} · ${item.room || "—"} · ${item.category || "—"} · ${item.notes || ""}`);
    line(es ? "Servicios" : "Services", s.services.map((x: any) => es ? requireSpanish(x.nameEs, "nombre del servicio") : x.name).join(", ") || "—");
    line(es ? "Adicionales" : "Add-ons", s.addOns.map((x: any) => es ? requireSpanish(x.nameEs, "nombre del adicional") : x.name).join(", ") || "—");
    if (s.ancillaryBreakdown) {
      line(s.taxInclusiveTotal ? (es ? "Servicio" : "Service") : (es ? "Subtotal base" : "Base subtotal"), `${formatAmount(s.ancillaryBreakdown.baseSubtotal, language)} ${offer.currency}`);
      for (const item of s.ancillaryBreakdown.lines) {
        line(es ? requireSpanish(item.nameEs, "nombre del adicional") : item.name, `${formatAmount(item.amount, language)} ${item.currency}`);
        if (item.pricingMode === "percentage")
          line(`${formatQuantity(item.percentageRate, language)}%`, `${s.taxInclusiveTotal ? (es ? "Base del servicio" : "Service base") : (es ? "Base antes de impuestos y adicionales" : "Base before taxes and extras")}: ${formatAmount(item.percentageBase, language)} ${item.currency}`);
        for (const entry of item.itemLines || [])
          line(`  ${es ? requireSpanish(entry.nameEs, "nombre del artículo") : entry.name} × ${formatQuantity(entry.quantity, language)}`,
            `${formatAmount(entry.unitPrice, language)} ${item.currency} → ${formatAmount(entry.amount, language)} ${item.currency}`);
      }
      line(es ? "Total de adicionales (incluido en subtotal)" : "Add-on total (included in subtotal)", `${formatAmount(s.ancillaryBreakdown.addOnTotal, language)} ${offer.currency}`);
    }
    if (s.pricingAgreement && !s.taxInclusiveTotal) {
      line(es ? "Base comercial antes del ajuste" : "Commercial base before adjustment", `${formatAmount(s.pricingAgreement.baseAmount, language)} ${offer.currency}`);
      line(es ? "Ajuste acordado de maniobras" : "Agreed maneuver adjustment", `${formatAmount(s.pricingAgreement.maneuverAdjustment, language)} ${offer.currency}`);
      line(es ? "Justificación del ajuste" : "Adjustment reason", s.pricingAgreement.reason);
    }
    line(es ? "Requisitos incluidos" : "Included requirements", [
      s.quote.needsInsurance && (es ? "Seguro" : "Insurance"), s.quote.needsPacking && (es ? "Empaque" : "Packing"),
      s.quote.needsUnpacking && (es ? "Desempaque" : "Unpacking"), s.quote.needsBox && (es ? "Cajas" : "Boxes"),
    ].filter(Boolean).join(", ") || "—");
    if (s.taxInclusiveTotal) {
      if (!s.ancillaryBreakdown) line(es ? "Servicio" : "Service", `${formatAmount(offer.amount, language)} ${offer.currency}`);
      if (s.pricingAgreement?.reason && !s.pricingConsiderationsInternal) line(es ? "Explicación del precio" : "Price explanation", s.pricingAgreement.reason);
      line(es ? "Total final · impuestos incluidos" : "Final total · taxes included", `${formatAmount(offer.amount, language)} ${offer.currency}`);
    } else for (const [label, value] of [
      [es ? "Subtotal" : "Subtotal", s.subtotal], [es ? "Impuestos" : "Taxes", s.taxes],
      [es ? "Cargos" : "Fees", s.fees], [es ? "Total final" : "Final total", offer.amount],
    ]) line(label, `${formatAmount(value, language)} ${offer.currency}`);
    if (s.contractMode !== "common_policy") {
      line(es ? "Exclusiones" : "Exclusions", s.exclusions);
      line(es ? "Términos aprobados" : "Approved terms", s.terms);
    }
    line(es ? "Versión de política" : "Policy version", s.policyVersion);
    line(es ? "Confirmación" : "Confirmation", es
      ? "Se requiere pago verificado del 100% del total en la moneda cotizada. Aceptación y comprobantes no confirman el servicio."
      : "Verified payment of 100% of the total in the quoted currency is required. Acceptance and receipt uploads do not confirm the service.");
    line(es ? "Pago" : "Payment", offer.paymentRequest.hostedUrl ? offer.paymentRequest.instructions : separatePaymentLinkText(language));
    if (offer.paymentRequest.hostedUrl) line(es ? "Enlace de pago de esta revisión" : "This revision's payment link", offer.paymentRequest.hostedUrl);
    line(es ? "Teléfono U-Storage Go" : "U-Storage Go phone", PLATFORM_PHONE);
    if (offer.paymentRequest.hostedUrl) doc.text(offer.paymentRequest.method === "toku_bound"
      ? es ? "Verifica versión, importe y vigencia. La plataforma comprueba la disponibilidad del enlace antes de continuar al proveedor."
        : "Check revision, amount and expiry. The platform checks link availability before continuing to the provider."
      : es ? "Verifica versión, importe y vigencia antes de pagar. Un enlace externo no es controlado por esta aplicación."
        : "Check version, amount and expiry before paying. External links are not enforced by this application.");
    doc.end();
  });
}

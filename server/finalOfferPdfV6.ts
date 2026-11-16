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

const INK = "#34243B";
const PLUM = "#4E2069";
const ORANGE = "#FF6C00";
const MUTED = "#766B7B";
const PALE = "#F4EFF7";
const RULE = "#D9D0DF";
const TRUCK_IMAGE_PATH = path.resolve("server/assets/qr-truck-cartoon.png");

type Language = "es" | "en";

/** Branded, paginated rendering for newly prepared v6 evidence only. */
export async function finalOfferPdfV6(offer: any, language: Language): Promise<Buffer> {
  const s = offer.snapshot;
  const es = language === "es";
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "LETTER",
      margins: { top: 88, bottom: 58, left: 52, right: 52 },
      bufferPages: true,
      info: {
        Title: `${s.quote.quoteNumber || s.quote.id} v${offer.version}`,
        CreationDate: new Date(offer.preparedAt),
        Author: "U-Storage Go",
        Subject: es ? "Cotización final" : "Final quotation",
      },
    });
    doc.registerFont("Regular", path.resolve("client/public/brand/v1/fonts/montserrat-regular.ttf"));
    doc.registerFont("SemiBold", path.resolve("client/public/brand/v1/fonts/montserrat-semibold.ttf"));
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const pageHeader = () => {
      doc.image(EMAIL_LOGO_PATH, 52, 27, { width: 142 });
      doc.image(TRUCK_IMAGE_PATH, 449, 5, { width: 103 });
      doc.moveTo(52, 80).lineTo(560, 80).lineWidth(1).strokeColor(RULE).stroke();
    };
    pageHeader();
    doc.on("pageAdded", pageHeader);

    const section = (title: string, minSpace = 42) => {
      if (doc.y + minSpace > doc.page.height - 105) doc.addPage();
      doc.moveDown(0.8);
      doc.font("SemiBold").fontSize(11).fillColor(PLUM).text(title.toLocaleUpperCase(es ? "es-MX" : "en-US"), 52, doc.y, { characterSpacing: 0.65 });
      doc.moveDown(0.35);
      doc.moveTo(52, doc.y).lineTo(560, doc.y).lineWidth(0.7).strokeColor(RULE).stroke();
      doc.moveDown(0.35);
    };
    const field = (label: string, value: unknown, opts: { prominent?: boolean; blank?: string } = {}) => {
      const printable = value == null || value === "" ? (opts.blank ?? (es ? "No declarado" : "Not declared")) : String(value);
      const valueFont = opts.prominent ? "SemiBold" : "Regular";
      const valueSize = opts.prominent ? 10 : 9;
      const labelHeight = doc.font("Regular").fontSize(8).heightOfString(label, { width: 148 });
      const valueHeight = doc.font(valueFont).fontSize(valueSize).heightOfString(printable, { width: 354, lineGap: 2 });
      const estimatedHeight = Math.max(labelHeight, valueHeight) + 14;
      if (doc.y + estimatedHeight > doc.page.height - 105) doc.addPage();
      const y = doc.y;
      doc.font("Regular").fontSize(8).fillColor(MUTED).text(label, 52, y, { width: 148 });
      doc.font(valueFont).fontSize(valueSize)
        .fillColor(opts.prominent ? PLUM : INK).text(printable, 206, y, { width: 354, lineGap: 2 });
      doc.y = Math.max(y + labelHeight, doc.y) + 6;
    };
    const money = (value: any, currency = offer.currency) => `${formatAmount(value, language)} ${currency}`;
    const appointment = (value: any, context = s.appointmentContext?.pickup || { timezone: s.serviceTimezone }) =>
      formatAppointment(value, context, language);

    doc.font("SemiBold").fontSize(23).fillColor(PLUM).text(es ? "Cotización final" : "Final quotation");
    doc.moveDown(0.12);
    doc.font("Regular").fontSize(9).fillColor(MUTED)
      .text(`${s.quote.quoteNumber || s.quote.id}  ·  ${es ? "Revisión" : "Revision"} ${offer.version}`);
    doc.moveDown(0.75);
    doc.roundedRect(52, doc.y, 508, 83, 7).fill(PALE);
    const totalY = doc.y + 13;
    doc.rect(52, doc.y, 4, 83).fill(ORANGE);
    doc.font("Regular").fontSize(8).fillColor(MUTED)
      .text(s.taxInclusiveTotal ? (es ? "TOTAL FINAL · IMPUESTOS INCLUIDOS" : "FINAL TOTAL · TAXES INCLUDED") : (es ? "TOTAL FINAL" : "FINAL TOTAL"), 69, totalY, { width: 465 });
    doc.font("SemiBold").fontSize(22).fillColor(PLUM)
      .text(money(offer.amount), 69, totalY + 16, { width: 465 });
    doc.font("Regular").fontSize(8).fillColor(MUTED)
      .text(`${es ? "Preparada" : "Prepared"}: ${appointment(offer.preparedAt)}`, 69, totalY + 51, { width: 465 });
    doc.y = totalY + 83;

    section(es ? "Cliente y ruta" : "Customer and route", 300);
    field(es ? "Cliente" : "Customer", s.quote.contactName);
    field(es ? "Correo" : "Email", s.quote.contactEmail);
    field(es ? "Teléfono" : "Phone", s.quote.contactPhone);
    field(es ? "Origen" : "Origin", s.quote.fromAddress);
    field(es ? "Acceso origen (piso, elevador, estacionamiento)" : "Origin access (floor, elevator, parking)", s.details.originAccess);
    field(es ? "Destino" : "Destination", s.quote.toAddress);
    field(es ? "Acceso destino (piso, elevador, estacionamiento)" : "Destination access (floor, elevator, parking)", s.details.destinationAccess);
    field(es ? "Día solicitado (no es cita)" : "Requested day (not an appointment)", requestedDayLabel(s.quote, language));
    field(es ? "Horario acordado" : "Agreed hours", s.details.agreedHours);
    field(es ? "Disponibilidad" : "Availability", `${s.quote.moveAvailabilityStart || "—"} / ${s.quote.moveAvailabilityEnd || "—"}`);
    field(es ? "Fechas en orden de preferencia" : "Ranked dates", s.quote.preferredMoveDates?.join(", ") || "—");
    field(es ? "Fechas bloqueadas" : "Blocked dates", s.quote.blockedMoveDates?.join(", ") || "—");
    const moveContext = getStorageMoveContext(s.quote);
    field(es ? "Tipo de servicio" : "Service type", es ? moveContext.labels.serviceEs : moveContext.labels.serviceEn);
    field(es ? "Bodega" : "Storage branch", s.quote.storageBranchName || s.quote.storageOption || "—");
    if (s.quote.storageExistingAreaM2 != null || s.quote.storageExistingHeightM != null) {
      field(es ? "Bodega existente (área × altura estimada)" : "Existing unit (area × estimated height)",
        `${formatQuantity(s.quote.storageExistingAreaM2, language)} m² × ${formatQuantity(s.quote.storageExistingHeightM, language)} m`);
    }
    field(es ? "Requisitos especiales" : "Special requirements", s.details.specialRequirements);
    field(es ? "Notas del cliente" : "Customer notes", s.quote.clientNotes || "—");

    section(es ? "Estado y vigencia" : "Status and validity");
    field(es ? "Etapa al preparar" : "Stage when prepared", es ? "En revisión" : "In review");
    field(es ? "Estado actual" : "Current status", es
      ? "Consulta tu cotización en línea para conocer la etapa y el pago actuales. Este PDF conserva la oferta preparada y no acredita pago ni confirmación."
      : "View your quote online for the current stage and payment status. This PDF preserves the prepared offer and is not payment or confirmation evidence.");
    field(es ? "Vence (hora local del origen)" : "Expires (origin-local time)", appointment(offer.deadline));
    if (s.dateCatchup) field(es ? "Actualización histórica" : "Historical update", historicalCustomerNotice[language]);
    if (s.historicalService) {
      field(es ? "Fecha histórica" : "Historical date", historicalQuotationWarning[language]);
      field(es ? "Vigencia del registro histórico" : "Historical record validity", es
        ? "Contada desde la preparación actual, no desde la fecha pasada del servicio."
        : "Counted from current preparation, not from the past service date.");
    }
    if (s.paymentPolicy) {
      field(es ? "Zona horaria del servicio" : "Service timezone", s.serviceTimezone);
      if (s.fulfillment?.mode === "deferred_mover") field(es ? "Asignación" : "Allocation", es
        ? "Mover pendiente. Flota y personal no reservados; término no acordado."
        : "Mover pending. Fleet and personnel not reserved; end time not agreed.");
      field(es ? "Recolección acordada (hora local del origen)" : "Agreed pickup (origin-local time)", appointment(s.agreedServiceStart));
      if (s.appointmentContext?.destination) {
        field(es ? "Zona de entrega" : "Delivery timezone", `${s.appointmentContext.destination.city} · ${s.appointmentContext.destination.timezone}`);
        field(es ? "Cita de entrega" : "Delivery appointment", es ? "No acordada; la duración no es una cita de entrega" : "Not agreed; duration is not a delivery appointment");
      }
      if (s.deadlineOverride) field(es ? "Excepción autorizada de vigencia" : "Authorized validity exception", appointment(offer.deadline));
    }

    section(es ? "Inventario y cantidades" : "Inventory and quantities");
    for (const item of s.inventory) {
      field(item.itemName, `${formatQuantity(item.quantity, language)} · ${item.room || "—"} · ${item.category || "—"} · ${item.notes || ""}`);
    }
    field(es ? "Servicios" : "Services", s.services.map((x: any) => es ? requireSpanish(x.nameEs, "nombre del servicio") : x.name).join(", ") || "—");
    field(es ? "Adicionales" : "Add-ons", s.addOns.map((x: any) => es ? requireSpanish(x.nameEs, "nombre del adicional") : x.name).join(", ") || "—");
    if (s.ancillaryBreakdown) {
      field(s.taxInclusiveTotal ? (es ? "Servicio" : "Service") : (es ? "Subtotal base" : "Base subtotal"), money(s.ancillaryBreakdown.baseSubtotal));
      for (const item of s.ancillaryBreakdown.lines) {
        field(es ? requireSpanish(item.nameEs, "nombre del adicional") : item.name, money(item.amount, item.currency));
        if (item.pricingMode === "percentage") {
          field(`${formatQuantity(item.percentageRate, language)}%`, `${s.taxInclusiveTotal ? (es ? "Base del servicio" : "Service base") : (es ? "Base antes de impuestos y adicionales" : "Base before taxes and extras")}: ${money(item.percentageBase, item.currency)}`);
        }
        for (const entry of item.itemLines || []) {
          field(`  ${es ? requireSpanish(entry.nameEs, "nombre del artículo") : entry.name} × ${formatQuantity(entry.quantity, language)}`,
            `${money(entry.unitPrice, item.currency)} → ${money(entry.amount, item.currency)}`);
        }
      }
      field(es ? "Total de adicionales (incluido en subtotal)" : "Add-on total (included in subtotal)", money(s.ancillaryBreakdown.addOnTotal));
    }
    if (s.pricingAgreement && !s.taxInclusiveTotal) {
      field(es ? "Base comercial antes del ajuste" : "Commercial base before adjustment", money(s.pricingAgreement.baseAmount));
      field(es ? "Ajuste acordado de maniobras" : "Agreed maneuver adjustment", money(s.pricingAgreement.maneuverAdjustment));
      field(es ? "Justificación del ajuste" : "Adjustment reason", s.pricingAgreement.reason);
    }
    field(es ? "Requisitos incluidos" : "Included requirements", [
      s.quote.needsInsurance && (es ? "Seguro" : "Insurance"), s.quote.needsPacking && (es ? "Empaque" : "Packing"),
      s.quote.needsUnpacking && (es ? "Desempaque" : "Unpacking"), s.quote.needsBox && (es ? "Cajas" : "Boxes"),
    ].filter(Boolean).join(", ") || "—");

    section(es ? "Desglose y condiciones comerciales" : "Breakdown and commercial terms");
    if (s.taxInclusiveTotal) {
      if (!s.ancillaryBreakdown) field(es ? "Servicio" : "Service", money(offer.amount));
      if (s.pricingAgreement?.reason && !s.pricingConsiderationsInternal) field(es ? "Explicación del precio" : "Price explanation", s.pricingAgreement.reason);
      field(es ? "Total final · impuestos incluidos" : "Final total · taxes included", money(offer.amount), { prominent: true });
    } else {
      for (const [label, amount] of [
        [es ? "Subtotal" : "Subtotal", s.subtotal], [es ? "Impuestos" : "Taxes", s.taxes],
        [es ? "Cargos" : "Fees", s.fees], [es ? "Total final" : "Final total", offer.amount],
      ]) field(label, money(amount), { prominent: label === (es ? "Total final" : "Final total") });
    }
    if (s.contractMode !== "common_policy") {
      field(es ? "Exclusiones" : "Exclusions", s.exclusions);
      field(es ? "Términos aprobados" : "Approved terms", s.terms);
    }
    if (s.paymentPolicy) field(es ? "Política comercial aprobada" : "Approved commercial policy", paymentPolicyText(language));
    field(es ? "Versión de política" : "Policy version", s.policyVersion);
    field(es ? "Confirmación" : "Confirmation", es
      ? "Se requiere pago verificado del 100% del total en la moneda cotizada. Aceptación y comprobantes no confirman el servicio."
      : "Verified payment of 100% of the total in the quoted currency is required. Acceptance and receipt uploads do not confirm the service.");

    section(es ? "Pago y contacto" : "Payment and contact", 180);
    field(es ? "Pago" : "Payment", offer.paymentRequest.hostedUrl ? offer.paymentRequest.instructions : separatePaymentLinkText(language));
    if (offer.paymentRequest.hostedUrl) {
      field(es ? "Enlace de pago de esta revisión" : "This revision's payment link", offer.paymentRequest.hostedUrl);
      field(es ? "Información importante" : "Important information", offer.paymentRequest.method === "toku_bound"
        ? es ? "Verifica versión, importe y vigencia. La plataforma comprueba la disponibilidad del enlace antes de continuar al proveedor."
          : "Check revision, amount and expiry. The platform checks link availability before continuing to the provider."
        : es ? "Verifica versión, importe y vigencia antes de pagar. Un enlace externo no es controlado por esta aplicación."
          : "Check version, amount and expiry before paying. External links are not enforced by this application.");
    }
    field(es ? "Teléfono U-Storage Go" : "U-Storage Go phone", PLATFORM_PHONE);

    const range = doc.bufferedPageRange();
    for (let index = range.start; index < range.start + range.count; index++) {
      doc.switchToPage(index);
      // Keep footer text inside PDFKit's content box so buffered rendering
      // cannot create extra pages while decorating completed pages.
      const bottom = doc.page.height - 80;
      doc.moveTo(52, bottom - 12).lineTo(560, bottom - 12).lineWidth(0.6).strokeColor(RULE).stroke();
      doc.font("Regular").fontSize(7).fillColor(MUTED)
        .text(es ? "U-STORAGE GO  ·  PROPUESTA DE SERVICIO" : "U-STORAGE GO  ·  SERVICE PROPOSAL", 52, bottom, { width: 360 });
      doc.text(`${es ? "Página" : "Page"} ${index + 1} / ${range.count}`, 420, bottom, { width: 140, align: "right" });
    }
    doc.end();
  });
}

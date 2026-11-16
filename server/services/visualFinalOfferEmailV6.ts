import { readFileSync } from "node:fs";
import path from "node:path";
import { separatePaymentLinkText } from "@shared/finalOfferDelivery";
import { formatQuantity, formatAmount } from "@shared/numberPresentation";
import { historicalQuotationWarning, historicalCustomerNotice } from "@shared/historicalQuotation";
import { getStorageMoveContext } from "@shared/storageMoveContext";
import { paymentPolicyText } from "@shared/quoteFinance";
import { PLATFORM_PHONE } from "@shared/platformContact";
import { requestedDayLabel } from "@shared/quoteDateDisplay";
import { formatAppointment } from "@shared/cityTime";
import { emailFrame, emailButton, escapeEmail } from "./emailPresentation";
import { editorialText } from "./communicationEditorial";
import { requireSpanish } from "./communicationLanguage";

const PLUM = "#4E2069";
const INK = "#34243B";
const MUTED = "#766B7B";
const PALE = "#F4EFF7";
const ORANGE = "#FF6C00";
const TRUCK_IMAGE = `data:image/png;base64,${readFileSync(path.resolve("server/assets/qr-truck-cartoon.png")).toString("base64")}`;

function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value || /[\u0000-\u0020"'<>\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Spanish-only, escaped customer communication for newly prepared v6 offers. */
export function visualFinalOfferEmailV6(offer: any): string {
  const s = offer.snapshot || {};
  const q = s.quote || {};
  const payment = offer.paymentRequest || {};
  const t = (value: unknown) => escapeEmail(value).replace(/\n/g, "<br>");
  const para = (label: string, value: unknown) =>
    `<tr><td style="padding:8px 10px 2px;color:${MUTED};font-size:12px;line-height:1.45">${t(label)}</td></tr><tr><td style="padding:0 10px 10px;color:${INK};font-size:14px;line-height:1.55;overflow-wrap:anywhere;word-break:break-word">${t(value == null || value === "" ? "No declarado" : value)}</td></tr>`;
  const section = (heading: string, content: string) => `
    <h2 style="margin:28px 0 10px;color:${PLUM};font-size:17px;line-height:1.3">${t(heading)}</h2>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;table-layout:fixed;border-collapse:collapse;background:${PALE};border-radius:8px">${content}</table>`;
  const list = (items: Array<[string, unknown]>) => items.map(([label, value]) => para(label, value)).join("");
  const serviceDate = s.agreedServiceStart && s.serviceTimezone
    ? formatAppointment(s.agreedServiceStart, s.appointmentContext?.pickup || { timezone: s.serviceTimezone }, "es") : "—";
  const validUntil = offer.deadline && s.serviceTimezone
    ? formatAppointment(offer.deadline, s.appointmentContext?.pickup || { timezone: s.serviceTimezone }, "es") : "—";
  const intro = editorialText(s.editorial, "es", "intro");
  const closing = editorialText(s.editorial, "es", "closing");
  const move = getStorageMoveContext(q);
  const route = s.routeImage?.state === "ready" && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(s.routeImage.dataUrl || "")
    ? `<img data-final-offer-route="${t(s.routeImage.sha256)}" src="${s.routeImage.dataUrl}" width="560" alt="Trayecto vial de A a B. Las direcciones aparecen arriba." style="display:block;width:100%;max-width:560px;height:auto;border:0"><p style="margin:8px 0;font-size:12px;color:${MUTED}">${t(s.routeImage.attribution)} · <a href="https://www.openstreetmap.org/copyright" style="color:${PLUM}">Licencia de datos</a></p>`
    : `<p style="margin:8px 0;font-size:13px;color:${MUTED}">Imagen de ruta no disponible. Consulta las direcciones de origen y destino.</p>`;
  const inv = (s.inventory || []).map((item: any) => [item.itemName, `${formatQuantity(item.quantity, "es")} · ${item.room || "—"} · ${item.category || "—"} · ${item.notes || ""}`] as [string, unknown]);
  const services = (s.services || []).map((x: any) => requireSpanish(x.nameEs, "nombre del servicio")).join(", ") || "—";
  const addOns = (s.addOns || []).map((x: any) => requireSpanish(x.nameEs, "nombre del adicional")).join(", ") || "—";
  const requirements = [
    q.needsInsurance && "Seguro", q.needsPacking && "Empaque", q.needsUnpacking && "Desempaque", q.needsBox && "Cajas",
  ].filter(Boolean).join(", ") || "—";
  const commercial: Array<[string, unknown]> = [];
  if (s.ancillaryBreakdown) {
    commercial.push([s.taxInclusiveTotal ? "Servicio" : "Subtotal base", `${formatAmount(s.ancillaryBreakdown.baseSubtotal, "es")} ${offer.currency}`]);
    for (const item of s.ancillaryBreakdown.lines || []) {
      commercial.push([requireSpanish(item.nameEs, "nombre del adicional"), `${formatAmount(item.amount, "es")} ${item.currency}`]);
      if (item.pricingMode === "percentage") commercial.push([`${formatQuantity(item.percentageRate, "es")}%`, `${s.taxInclusiveTotal ? "Base del servicio" : "Base antes de impuestos y adicionales"}: ${formatAmount(item.percentageBase, "es")} ${item.currency}`]);
      for (const entry of item.itemLines || []) commercial.push([`${requireSpanish(entry.nameEs, "nombre del artículo")} × ${formatQuantity(entry.quantity, "es")}`, `${formatAmount(entry.unitPrice, "es")} ${item.currency} → ${formatAmount(entry.amount, "es")} ${item.currency}`]);
    }
    commercial.push(["Total de adicionales (incluido en subtotal)", `${formatAmount(s.ancillaryBreakdown.addOnTotal, "es")} ${offer.currency}`]);
  }
  if (s.pricingAgreement && !s.taxInclusiveTotal) {
    commercial.push(["Base comercial antes del ajuste", `${formatAmount(s.pricingAgreement.baseAmount, "es")} ${offer.currency}`]);
    commercial.push(["Ajuste acordado de maniobras", `${formatAmount(s.pricingAgreement.maneuverAdjustment, "es")} ${offer.currency}`]);
    commercial.push(["Justificación del ajuste", s.pricingAgreement.reason]);
  }
  commercial.push(["Requisitos incluidos", requirements]);
  if (s.taxInclusiveTotal) {
    if (!s.ancillaryBreakdown) commercial.push(["Servicio", `${formatAmount(offer.amount, "es")} ${offer.currency}`]);
    if (s.pricingAgreement?.reason && !s.pricingConsiderationsInternal) commercial.push(["Explicación del precio", s.pricingAgreement.reason]);
    commercial.push(["Total final · impuestos incluidos", `${formatAmount(offer.amount, "es")} ${offer.currency}`]);
  } else {
    commercial.push(["Subtotal", `${formatAmount(s.subtotal, "es")} ${offer.currency}`], ["Impuestos", `${formatAmount(s.taxes, "es")} ${offer.currency}`],
      ["Cargos", `${formatAmount(s.fees, "es")} ${offer.currency}`], ["Total final", `${formatAmount(offer.amount, "es")} ${offer.currency}`]);
  }
  if (s.contractMode !== "common_policy") {
    commercial.push(["Exclusiones", s.exclusions], ["Términos aprobados", s.terms]);
    requireSpanish(s.terms, "términos");
    requireSpanish(s.exclusions, "exclusiones");
  }
  commercial.push(["Versión de política", s.policyVersion], ["Confirmación",
    "Se requiere pago verificado del 100% del total en la moneda cotizada. Aceptación y comprobantes no confirman el servicio."]);

  const conditions: Array<[string, unknown]> = [];
  if (s.dateCatchup) conditions.push(["Actualización histórica", historicalCustomerNotice.es]);
  if (s.historicalService) conditions.push(["Fecha histórica", historicalQuotationWarning.es],
    ["Vigencia del registro histórico", "Contada desde la preparación actual, no desde la fecha pasada del servicio."]);
  if (s.fulfillment?.mode === "deferred_mover") conditions.push(["Asignación",
    "Mover pendiente de asignación. Flota y personal no reservados; término no acordado."]);
  if (s.paymentPolicy) {
    conditions.push(["Zona horaria del servicio", s.serviceTimezone],
      ["Política comercial aprobada", paymentPolicyText("es")]);
    if (s.appointmentContext?.destination) conditions.push(["Zona de entrega",
      `${s.appointmentContext.destination.city} · ${s.appointmentContext.destination.timezone}`],
      ["Cita de entrega", "No acordada; la duración no es una cita de entrega"]);
  }
  if (s.deadlineOverride) conditions.push(["Excepción autorizada de vigencia", validUntil]);
  if (s.contractMode !== "common_policy") conditions.push(["Exclusiones y términos", [s.exclusions, s.terms].filter(Boolean).join("\n")]);

  const hostedUrl = safeHttpsUrl(payment.hostedUrl);
  if (payment.hostedUrl != null && !hostedUrl)
    throw new Error("El enlace de pago HTTPS de esta revisión no es válido.");
  const paymentContent = hostedUrl
    ? `${para("Instrucciones", payment.instructions || "Verifica la revisión, el importe y la vigencia antes de pagar.")}<tr><td style="padding:6px 10px 10px">${emailButton(hostedUrl, "Abrir pago")}</td></tr>${para("Enlace de pago de esta revisión", hostedUrl)}`
    : para("Pago", separatePaymentLinkText("es"));
  if (hostedUrl && payment.instructions) requireSpanish(payment.instructions, "instrucciones de pago");

  const requested = requestedDayLabel(q, "es");
  const accessUrl = safeHttpsUrl(s.customerDashboardUrl);
  if (s.customerDashboardUrl != null && !accessUrl)
    throw new Error("El enlace HTTPS de la cotización no es válido.");
  const dashboard = accessUrl
    ? `<p style="margin:22px 0 8px">${emailButton(accessUrl, "Abrir mi cotización")}</p><p style="margin:0 0 16px;color:${MUTED};font-size:12px;overflow-wrap:anywhere">Acceso seguro: inicia sesión y verifica el correo autorizado de tu cotización. Conocer el folio no otorga acceso.</p><p style="margin:0 0 16px;color:${MUTED};font-size:12px;overflow-wrap:anywhere">${t(accessUrl)}</p>`
    : "";

  return emailFrame(`
    <p style="margin:0 0 10px;color:${MUTED};font-size:13px">PROPUESTA · REVISIÓN ${t(offer.version)}</p>
    <p style="margin:0 0 8px">Hola ${t(q.contactName)},</p>
    <h1 style="margin:0 0 12px;color:${PLUM};font-size:28px;line-height:1.2">Tu cotización final</h1>
    ${intro ? `<p style="margin:0 0 16px;overflow-wrap:anywhere">${t(intro)}</p>` : ""}
    <p style="margin:0 0 18px;color:${MUTED};font-size:14px">Folio ${t(q.quoteNumber || offer.quoteId || "—")} · Revisión ${t(offer.version)}</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;table-layout:fixed"><tr><td align="right" style="padding:0 2px 2px">
      <img data-final-offer-truck="usg-go-v6" src="${TRUCK_IMAGE}" width="112" alt="Camioneta ilustrada de U-Storage Go" style="display:block;width:112px;max-width:40%;height:auto;border:0;margin-left:auto">
      <p style="margin:2px 0 8px;color:${MUTED};font-size:11px;line-height:1.4">Ilustración decorativa; para esta revisión utiliza el enlace de pago indicado abajo.</p>
    </td></tr></table>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;table-layout:fixed;background:${PALE};border-left:4px solid ${ORANGE};border-collapse:collapse"><tr><td style="padding:17px 18px">
      <p style="margin:0 0 5px;color:${MUTED};font-size:12px">${s.taxInclusiveTotal ? "Total final · impuestos incluidos" : "Total final"}</p>
      <p style="margin:0;color:${PLUM};font-size:27px;line-height:1.25;font-weight:700;overflow-wrap:anywhere">${t(formatAmount(offer.amount, "es"))} ${t(offer.currency)}</p>
      <p style="margin:12px 0 0;font-size:13px;line-height:1.55">${t(`Servicio · hora local del origen: ${serviceDate}`)}<br>${t(`Vigencia · hora local del origen: ${validUntil}`)}</p>
    </td></tr></table>
    ${section("Ruta y servicio", list([
      ["Cliente", q.contactName], ["Correo", q.contactEmail], ["Teléfono", q.contactPhone],
      ["Origen", q.fromAddress], ["Acceso origen (piso, elevador, estacionamiento)", s.details?.originAccess],
      ["Destino", q.toAddress], ["Acceso destino (piso, elevador, estacionamiento)", s.details?.destinationAccess],
      ["Tipo de servicio", move.labels.serviceEs], ["Bodega", q.storageBranchName || q.storageOption || "—"],
      ["Dirección de bodega", q.storageBranchAddress], ["Tamaño de bodega", q.storageSizeLabel],
      ["Área de bodega", q.storageSizeM2 == null ? "" : `${formatQuantity(q.storageSizeM2, "es")} m²`],
      ["Bodega existente (área × altura estimada)", q.storageExistingAreaM2 == null && q.storageExistingHeightM == null
        ? "" : `${formatQuantity(q.storageExistingAreaM2, "es")} m² × ${formatQuantity(q.storageExistingHeightM, "es")} m`],
      ["Día solicitado (no es cita)", requested], ["Horario acordado", s.details?.agreedHours],
      ["Disponibilidad", `${q.moveAvailabilityStart || "—"} / ${q.moveAvailabilityEnd || "—"}`],
      ["Fechas en orden de preferencia", (q.preferredMoveDates || []).join(", ") || "—"],
      ["Fechas bloqueadas", (q.blockedMoveDates || []).join(", ") || "—"],
      ["Requisitos especiales", s.details?.specialRequirements], ["Notas del cliente", q.clientNotes || "—"],
      ["Horario acordado de recolección (hora local del origen)", serviceDate],
    ]))}${route}
    ${section("Alcance e inventario", list([...inv, ["Servicios", services], ["Adicionales", addOns]]))}
    ${section("Precio, impuestos y condiciones", list([
      ...commercial,
      ...(s.paymentPolicy ? [["Política de pago", paymentPolicyText("es")] as [string, unknown]] : []),
      ...conditions,
    ]))}
    ${section("Pago", paymentContent)}
    <p style="margin:18px 0 8px;color:${INK};font-size:14px">Esta cotización no acredita pago ni confirma el servicio. El PDF adjunto conserva el alcance y las condiciones de esta revisión.</p>
    ${dashboard}
    ${closing ? `<p style="margin:18px 0 0">${t(closing)}</p>` : `<p style="margin:18px 0 0">Gracias por confiar en U-Storage Go. Estamos para ayudarte.</p>`}
    <p style="margin:18px 0 0;color:${MUTED};font-size:13px">Atención: ${PLATFORM_PHONE}</p>
  `, "es").replace('<body style="', '<body style="overflow-wrap:anywhere;word-break:break-word;');
}

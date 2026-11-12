import { separatePaymentLinkText } from "@shared/finalOfferDelivery";
import { paymentPolicyText } from "@shared/quoteFinance";
import { formatAppointment } from "@shared/cityTime";
import { editorialText } from "./communicationEditorial";
import { requireSpanish } from "./communicationLanguage";
import { emailFrame, emailButton, escapeEmail as escape } from "./emailPresentation";

/** Preserve renderer bytes for existing durable send identities (versions 1–3).
 * Presentation changes for new quotations belong in a new communication version. */
export function legacyFinalOfferEmail(o: any, language: "es" | "en") {
  const es = language === "es";
  if (es) {
    requireSpanish(o.snapshot.terms, "términos");
    requireSpanish(o.snapshot.exclusions, "exclusiones");
    if (o.paymentRequest.hostedUrl && o.paymentRequest.instructions) requireSpanish(o.paymentRequest.instructions, "instrucciones de pago");
  }
  const quote = o.snapshot.quote || {};
  const scopeUnits = Array.isArray(o.snapshot.inventory)
    ? o.snapshot.inventory.reduce((sum: number, item: any) => sum + (Number(item.quantity) || 0), 0) : null;
  const scopeServices = [...(o.snapshot.services || []), ...(o.snapshot.addOns || [])]
    .map((item: any) => es ? item.nameEs || item.name : item.name || item.nameEs).filter(Boolean).join(", ");
  const pickup = o.snapshot.appointmentContext?.pickup || { timezone: o.snapshot.serviceTimezone };
  const reference = quote.quoteNumber || o.quoteId;
  const nl = (value: unknown) => escape(value).replace(/\n/g, "<br>");
  const intro = editorialText(o.snapshot.editorial, language, "intro");
  const closing = editorialText(o.snapshot.editorial, language, "closing");
  const guided = o.snapshot.communicationVersion >= 3;
  return emailFrame(`${intro ? `<p>${nl(intro)}</p>` : ""}<h1 style="margin:0 0 8px;color:#4E2069;font-size:26px;line-height:1.2">${es ? "Tu cotización final" : "Your final quote"}</h1>
    <p style="margin:0 0 22px;color:#62576A">${es ? "Revisa los datos acordados antes de responder." : "Review the agreed details before replying."}</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:0 0 22px;background:#F4EFF7;border-left:4px solid #FF6C00">
      <tr><td style="padding:18px 20px">
        <div style="color:#62576A;font-size:13px;letter-spacing:.04em;text-transform:uppercase">${o.snapshot.taxInclusiveTotal
          ? (es ? "Total final · impuestos incluidos" : "Final total · taxes included")
          : (es ? "Importe exacto · referencia · revisión" : "Exact amount · reference · revision")}</div>
        <div style="margin-top:5px;color:#4E2069;font-size:25px;font-weight:700">${escape(o.amount)} ${escape(o.currency)}</div>
        <div style="margin-top:4px;color:#24152E">${es ? "Referencia" : "Reference"}: <strong>${escape(reference)}</strong> &nbsp;·&nbsp; ${es ? "Revisión" : "Revision"}: <strong>v${escape(o.version)}</strong></div>
      </td></tr>
    </table>
    <h2 style="margin:0 0 8px;color:#4E2069;font-size:17px">${es ? "Ruta y servicio acordados" : "Agreed route and service"}</h2>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-bottom:20px">
      <tr><td style="padding:7px 0;color:#62576A;width:34%;vertical-align:top">${es ? "Origen" : "Origin"}</td><td style="padding:7px 0;color:#24152E">${escape(quote.fromAddress)}</td></tr>
      <tr><td style="padding:7px 0;color:#62576A;vertical-align:top">${es ? "Destino" : "Destination"}</td><td style="padding:7px 0;color:#24152E">${escape(quote.toAddress)}</td></tr>
      ${guided ? `<tr><td style="padding:7px 0;color:#62576A;vertical-align:top">${es ? "Bodega" : "Storage"}</td><td style="padding:7px 0;color:#24152E">${escape(quote.storageBranchName || (es ? "No aplica" : "Not applicable"))}${quote.storageBranchAddress ? ` · ${escape(quote.storageBranchAddress)}` : ""}${quote.storageSizeLabel ? ` · ${escape(quote.storageSizeLabel)}` : ""}${quote.storageSizeM2 ? ` · ${escape(quote.storageSizeM2)} m²` : ""}${quote.storageExistingAreaM2 ? ` · ${escape(quote.storageExistingAreaM2)} m² × ${escape(quote.storageExistingHeightM || "—")} m` : ""}</td></tr>` : ""}
      <tr><td style="padding:7px 0;color:#62576A;vertical-align:top">${es ? "Servicio · hora local del origen" : "Service · origin local time"}</td><td style="padding:7px 0;color:#24152E">${escape(formatAppointment(o.snapshot.agreedServiceStart, pickup, language))}</td></tr>
      ${o.snapshot.fulfillment?.mode === "deferred_mover" ? `<tr><td colspan="2" style="padding:7px 0;color:#62576A">${es ? "Mover pendiente de asignación. Flota y personal no reservados; hora de término no acordada." : "Mover assignment pending. Fleet and personnel are not reserved; service end time is not agreed."}</td></tr>` : ""}
      <tr><td style="padding:7px 0;color:#62576A;vertical-align:top">${es ? "Vigencia · hora local del origen" : "Valid until · origin local time"}</td><td style="padding:7px 0;color:#24152E">${escape(formatAppointment(o.deadline, pickup, language))}</td></tr>
    </table>
    <p style="margin:0 0 20px;padding:12px 14px;border:1px solid #D9D0DF;border-radius:8px;color:#4E2069">${escape(paymentPolicyText(language))}</p>
    <h2 style="margin:0 0 6px;color:#4E2069;font-size:17px">${es ? "Alcance de esta revisión" : "This revision's scope"}</h2>
    <p style="margin:0 0 18px">${scopeUnits === null
      ? (es ? "Consulta el inventario y el alcance acordados en el PDF de esta revisión." : "See this revision's PDF for the agreed inventory and scope.")
      : `${escape(scopeUnits)} ${es ? "unidades de inventario; detalle completo en el PDF adjunto." : "inventory units; complete detail in the attached PDF."}`}
      ${scopeServices ? `<br>${es ? "Servicios y complementos" : "Services and add-ons"}: ${escape(scopeServices)}` : ""}
      ${guided ? `<br>${es ? "Recursos estimados, no reservados" : "Estimated resources, not reserved"}: ${escape(o.snapshot.calculationSummary?.truckCount ?? "—")} ${es ? "camiones" : "trucks"} · ${escape(o.snapshot.calculationSummary?.loaders ?? quote.requiredCrewCount ?? "—")} ${es ? "cargadores" : "loaders"} · ${escape(o.snapshot.calculationSummary?.hours ?? "—")} h · ${escape(o.snapshot.calculationSummary?.volumeM3 ?? quote.requiredVehicleVolumeM3 ?? "—")} m³ · ${escape(o.snapshot.calculationSummary?.weightKg ?? quote.requiredVehicleWeightKg ?? "—")} kg
        ${(o.snapshot.ancillaryBreakdown?.lines || []).map((line: any) => `<br>${escape(es ? line.nameEs || line.name : line.name)}: ${(line.itemLines || []).map((item: any) => `${escape(item.quantity)} × ${escape(es ? item.nameEs || item.name : item.name)}`).join("; ") || escape(line.quantity || 1)}`).join("")}` : ""}
      ${o.snapshot.details?.specialRequirements ? `<br>${es ? "Requisitos acordados" : "Agreed requirements"}: ${nl(o.snapshot.details.specialRequirements)}` : ""}</p>
    <h2 style="margin:0 0 6px;color:#4E2069;font-size:17px">${es ? "Términos aprobados" : "Approved terms"}</h2>
    <p style="margin:0 0 18px">${nl(o.snapshot.terms)}</p>
    <h2 style="margin:0 0 6px;color:#4E2069;font-size:17px">${es ? "Exclusiones" : "Exclusions"}</h2>
    <p style="margin:0 0 18px">${nl(o.snapshot.exclusions)}</p>
    <p style="margin:0 0 12px">${es ? "El pago verificado del 100% en la moneda cotizada es necesario para confirmar. Responder con aceptación o enviar un comprobante no confirma el servicio." : "Verified payment of 100% in the quoted currency is required to confirm. Replying with acceptance or sending a receipt does not confirm the service."}</p>
    <p style="margin:0 0 12px">${nl(o.paymentRequest.hostedUrl ? o.paymentRequest.instructions : separatePaymentLinkText(language))}</p>
    ${o.paymentRequest.hostedUrl ? `<p style="margin:0 0 18px">${emailButton(o.paymentRequest.hostedUrl, es ? "Abrir enlace de pago" : "Open payment link")}</p>` : ""}
    ${guided ? `<p>${emailButton(o.snapshot.customerDashboardUrl, es ? "Abrir mi cotización" : "Open my quote")}</p><p style="font-size:13px">${es ? "Requiere iniciar sesión como cliente autorizado. Contacto de esta revisión" : "Authorized customer sign-in required. This revision's contact"}: ${escape(quote.contactName)} · ${escape(quote.contactEmail)} · ${escape(quote.contactPhone)}</p>` : ""}
    <p style="margin:0 0 12px">${es ? "Responde a este correo para dejar constancia de tu aceptación de esta revisión; la aceptación no sustituye el pago verificado." : "Reply to this email to record your acceptance of this revision; acceptance does not replace verified payment."}</p>
    <p style="margin:0;padding-top:14px;border-top:1px solid #D9D0DF;color:#62576A;font-size:14px">${es
      ? `El PDF adjunto corresponde a la referencia ${escape(reference)}, revisión v${escape(o.version)}. Es el documento de esta oferta y conserva el mismo importe, alcance, horario, términos y exclusiones. Consulta ese PDF y verifica la vigencia antes de proceder.`
      : `The attached PDF is for reference ${escape(reference)}, revision v${escape(o.version)}. It is the document for this offer and preserves the same amount, scope, timing, terms and exclusions. Consult that PDF and check its validity before proceeding.`}</p>${closing ? `<p>${nl(closing)}</p>` : ""}`, language);
}

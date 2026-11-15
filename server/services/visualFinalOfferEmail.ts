import { frozenFinalOfferPresentation } from "@shared/finalOfferPresentation";
import { separatePaymentLinkText } from "@shared/finalOfferDelivery";
import { emailFrame, emailButton, escapeEmail } from "./emailPresentation";
import { editorialText } from "./communicationEditorial";

/** Version 5 only. Older revisions retain their exact renderer. No network IO. */
export function visualFinalOfferEmail(offer: any) {
  const p = frozenFinalOfferPresentation(offer);
  const s = offer.snapshot;
  const text = (value: unknown) => escapeEmail(value).replace(/\n/g, "<br>");
  const section = (title: string, content: string) =>
    `<h2 style="margin:24px 0 10px;color:#4E2069;font-size:20px;line-height:1.3">${title}</h2>${content}`;
  const paragraph = (value: unknown) => `<p style="margin:0 0 12px;overflow-wrap:anywhere;word-break:break-word">${text(value)}</p>`;
  const list = (items: string[]) => items.map(paragraph).join("");
  const button = (url: string, label: string) => emailButton(url, label)
    .replace('style="', 'style="max-width:100%;box-sizing:border-box;');
  const intro = editorialText(s.editorial, "es", "intro");
  const closing = editorialText(s.editorial, "es", "closing");
  return emailFrame(`
    <p style="margin:0 0 12px">Hola ${text(p.customerName)},</p>
    <h1 style="margin:0 0 12px;color:#4E2069;font-size:28px;line-height:1.2">Tu cotización final</h1>
    ${intro ? paragraph(intro) : ""}
    ${paragraph(`Folio ${p.reference} · Revisión ${p.revision}`)}
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;table-layout:fixed;background:#F4EFF7;border-left:4px solid #FF6C00"><tr><td style="padding:18px">
      <p style="margin:0 0 8px;font-size:14px">${s.taxInclusiveTotal ? "Total final · impuestos incluidos" : "Total final"}</p>
      <p style="margin:0 0 16px;font-size:28px;font-weight:700;line-height:1.25;color:#4E2069;overflow-wrap:anywhere;word-break:break-word">${text(p.total)} ${text(p.currency)}</p>
      ${paragraph(`Servicio · hora local del origen: ${p.serviceDate}`)}
      ${paragraph(`Vigencia · hora local del origen: ${p.validUntil}`)}
    </td></tr></table>
    ${section("Tu ruta", `${paragraph(`A · Origen: ${p.fromAddress}`)}${paragraph(`B · Destino: ${p.toAddress}`)}
      ${p.routeImage ? `<img data-final-offer-route="${escapeEmail(p.routeImageHash)}" src="${p.routeImage}" width="560" alt="Trayecto vial de A a B. Las direcciones aparecen arriba." style="display:block;width:100%;max-width:560px;height:auto;border:0"><p style="margin:8px 0;font-size:12px;line-height:1.5">${text(p.routeImageAttribution)} · <a href="https://www.openstreetmap.org/copyright">Licencia de datos</a> · <a href="https://www.geoapify.com/">Geoapify</a></p>`
        : `<p style="margin:12px 0;font-size:14px;color:#62576A">${text(p.routeImageNotice)}</p>`}`)}
    ${section("Alcance del servicio", list(p.scope))}
    ${section("Condiciones", list(p.conditions))}
    ${paragraph("Esta cotización no acredita pago ni confirma el servicio. El PDF adjunto conserva el alcance y las condiciones de esta revisión.")}
    <p style="margin:24px 0 12px">${button(s.customerDashboardUrl, "Abrir cotización")}</p>
    ${paragraph(s.customerDashboardUrl)}
    ${paragraph("Acceso seguro: inicia sesión y verifica el correo autorizado de tu cotización. Conocer el folio no otorga acceso.")}
    ${section("Pago", offer.paymentRequest?.hostedUrl
      ? `${paragraph(offer.paymentRequest.instructions)}${button(offer.paymentRequest.hostedUrl, "Abrir pago")}${paragraph(offer.paymentRequest.hostedUrl)}`
      : paragraph(separatePaymentLinkText("es")))}
    ${closing ? paragraph(closing) : paragraph("Gracias por confiar en U-Storage Go. Estamos para ayudarte.")}
  `, "es").replace('<body style="', '<body style="overflow-wrap:anywhere;word-break:break-word;');
}

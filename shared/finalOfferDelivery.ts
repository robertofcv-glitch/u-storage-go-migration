import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import { formatAmount } from "./numberPresentation";

export const separatePaymentLinkText = (language: "es" | "en") => language === "es"
  ? "El enlace de pago se proporcionará por separado. Esta cotización no acredita pago ni confirma el servicio."
  : "The payment link will be provided separately. This quotation is not proof of payment or service confirmation.";
/** Local ten-digit numbers default to Mexico. Explicit country codes stay exact. */
export function whatsappRecipient(raw: string): string | null {
  const text = raw.trim();
  if (!/^(?:\+|00)?[\d\s().-]+$/.test(text)) return null;
  const digits = text.replace(/^(?:\+|00)/, "").replace(/\D/g, "");
  const explicit = /^(?:\+|00)/.test(text);
  if (!explicit && digits.length !== 10 && !(digits.length === 12 && digits.startsWith("52"))) return null;
  const international = "+" + (!explicit && digits.length === 10 ? "52" : "") + digits;
  const parsed = parsePhoneNumberFromString(international);
  // No implicit corrections such as dropping a trunk prefix or obsolete 521.
  return parsed?.isValid() && parsed.number === international ? international.slice(1) : null;
}

export function finalOfferShare(o: any, origin: string, language: "es" | "en",
  options: { customerAccessAvailable?: boolean } = {}) {
  const recipient = whatsappRecipient(o.snapshot.quote.contactPhone || "");
  const base = new URL(origin);
  if (base.protocol !== "https:" || base.username || base.password || base.pathname !== "/" || base.search || base.hash)
    throw new Error("Se requiere un origen HTTPS autorizado.");
  const reference = o.snapshot.quote.quoteNumber;
  if (!reference) throw new Error("Falta el folio público de la cotización.");
  const quoteUrl = `${base.origin}/quote-access?reference=${encodeURIComponent(reference)}`;
  const recipientName = o.snapshot.quote.contactName || "";
  const paymentUrl = o.paymentRequest?.hostedUrl;
  if (paymentUrl) {
    const url = new URL(paymentUrl);
    if (url.protocol !== "https:" || url.username || url.password ||
      !url.hostname.includes(".") || /[\s<>"']/.test(paymentUrl) ||
      /(^|\.)(localhost|local|internal)$/.test(url.hostname) || /^[\d.:]+$/.test(url.hostname))
      throw new Error("El enlace de pago debe ser HTTPS público y autorizado.");
  }
  const access = options.customerAccessAvailable === false
    ? "Consulta el detalle en el PDF de tu cotización."
    : `Consulta la oferta mediante acceso seguro: ${quoteUrl}`;
  const payment = paymentUrl
    ? `Enlace de pago: ${paymentUrl}\nEsta cotización y el enlace no acreditan pago ni confirman el servicio.`
    : separatePaymentLinkText("es");
  const legacyTerms = o.snapshot.contractMode !== "common_policy" && o.snapshot.terms
    ? `\n\nTérminos de esta revisión: ${o.snapshot.terms}` : "";
  const message = `Hola ${recipientName}, te compartimos tu cotización final ${reference} · v${o.version} de U-Storage Go.\nTotal: ${formatAmount(o.amount, "es")} ${o.currency}\n\n${access}\n\n${payment}${legacyTerms}`;
  return { message, recipient, recipientName, displayPhone: recipient ? `+${recipient}` : null,
    waUrl: recipient && recipientName ? `https://wa.me/${recipient}?text=${encodeURIComponent(message)}` : null,
    state: "manual_handoff", sentByApplication: false };
}

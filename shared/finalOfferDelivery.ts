import { parsePhoneNumberFromString } from "libphonenumber-js/max";

export const separatePaymentLinkText = (language: "es" | "en") => language === "es"
  ? "El enlace de pago se proporcionará por separado. Esta cotización no acredita pago ni confirma el servicio."
  : "The payment link will be provided separately. This quotation is not proof of payment or service confirmation.";
/** Explicit international numbers only. Never infer a customer's country. */
export function whatsappRecipient(raw: string): string | null {
  const text = raw.trim();
  if (!/^(?:\+|00)[\d\s().-]+$/.test(text)) return null;
  const international = "+" + text.replace(/^(?:\+|00)/, "").replace(/\D/g, "");
  const parsed = parsePhoneNumberFromString(international);
  // No implicit corrections such as dropping a trunk prefix or obsolete 521.
  return parsed?.isValid() && parsed.number === international ? international.slice(1) : null;
}

export function finalOfferShare(o: any, origin: string, language: "es" | "en") {
  const recipient = whatsappRecipient(o.snapshot.quote.contactPhone || "");
  const base = new URL(origin);
  if (base.protocol !== "https:" || base.username || base.password || base.pathname !== "/" || base.search || base.hash)
    throw new Error("Se requiere un origen HTTPS autorizado.");
  const reference = o.snapshot.quote.quoteNumber;
  if (!reference) throw new Error("Falta el folio público de la cotización.");
  const quoteUrl = `${base.origin}/quote-access?reference=${encodeURIComponent(reference)}`;
  const recipientName = o.snapshot.quote.contactName || "";
  const message = `Hola ${recipientName}, te compartimos tu cotización final ${reference} · v${o.version} de U-Storage Go. Consulta la oferta mediante acceso seguro: ${quoteUrl}`;
  return { message, recipient, recipientName, displayPhone: recipient ? `+${recipient}` : null,
    waUrl: recipient && recipientName ? `https://wa.me/${recipient}?text=${encodeURIComponent(message)}` : null,
    state: "manual_handoff", sentByApplication: false };
}

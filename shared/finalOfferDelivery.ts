import { formatAmount } from "./numberPresentation";
/** Mexico is the platform's default country; reject ambiguous foreign local numbers. */
export function whatsappRecipient(raw: string): string | null {
  const text = raw.trim().replace(/^whatsapp:/i, "");
  if (!/^\+?[\d\s().-]+$/.test(text)) return null;
  let digits = text.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 13 && digits.startsWith("521")) digits = "52" + digits.slice(3);
  if (digits.length === 10 && !text.startsWith("+")) digits = "52" + digits;
  return /^[1-9]\d{7,14}$/.test(digits) && (text.startsWith("+") || digits.startsWith("52")) ? digits : null;
}

export function finalOfferShare(o: any, origin: string, language: "es" | "en") {
  const es = language === "es";
  const recipient = whatsappRecipient(o.snapshot.quote.contactPhone || "");
  const quoteUrl = o.snapshot.customerDashboardUrl || `${origin}/dashboard/quotes/${encodeURIComponent(o.quoteId)}`;
  const message = `${es ? "Cotización final" : "Final quote"} ${o.snapshot.quote.quoteNumber || o.quoteId} · v${o.version}
${formatAmount(o.amount, language)} ${o.currency}
${es ? "Vence" : "Expires"}: ${new Date(o.deadline).toISOString()}
${o.snapshot.quote.fromAddress || "—"} → ${o.snapshot.quote.toAddress || "—"}
${es ? "Servicio" : "Service"}: ${o.snapshot.agreedServiceStart || "—"} · ${o.snapshot.serviceTimezone || "—"}
${es ? "Cotización y PDF (requiere acceso del cliente)" : "Quote and PDF (customer sign-in required)"}: ${quoteUrl}
${o.paymentRequest.hostedUrl ? `${es ? "Pago" : "Payment"}: ${o.paymentRequest.hostedUrl}` : ""}`;
  return { message, recipient, waUrl: recipient ? `https://wa.me/${recipient}?text=${encodeURIComponent(message)}` : null,
    state: "manual_handoff", sentByApplication: false };
}

import { deliveryLanguage, requireSpanish } from "./communicationLanguage";
import { escapeEmail } from "./emailPresentation";
import { applyUStorageGoEmailBrand } from "../emailService";
import { safeMailText } from "./supportInboxMime";

export const syntheticTemplateValues: Record<string, string> = {
  userName: "Cliente de ejemplo", userEmail: "cliente@example.test", fullName: "Cliente de ejemplo",
  quoteNumber: "DEMO-2035", originCity: "Origen de ejemplo", destinationCity: "Destino de ejemplo",
  moveDate: "2035-02-01", companyName: "Mover de ejemplo", bidAmount: "1160.00 MXN",
  dashboardLink: "https://example.test/cotizacion", resetLink: "https://example.test/restablecer",
  passwordSetupLink: "https://example.test/acceso", reviewLink: "https://example.test/opinion",
  ratingLink: "https://example.test/opinion", clientName: "Cliente de ejemplo",
  partnerName: "Mover de ejemplo", status: "En revisión", statusMessage: "Información de ejemplo",
  bidDeadline: "2035-01-30", estimatedVolume: "12 m³", newStatus: "En revisión",
  fromAddress: "Origen de ejemplo", toAddress: "Destino de ejemplo", expiryHours: "1",
  setupLink: "https://example.test/acceso",
};
/** Single-pass substitution: user data cannot introduce HTML or new tokens. */
export function composeCatalogEmail(template: any, values: Record<string, string>, requested?: unknown,
  preview = false) {
  if (template.templateKey?.startsWith("system_editorial."))
    throw new Error("El contenido editorial solo se compone desde su flujo comercial.");
  const language = preview && requested === "en" ? "en" : deliveryLanguage(requested);
  const subjectSource = language === "es" ? requireSpanish(template.subjectEs, "asunto") : template.subjectEn;
  const htmlSource = language === "es" ? requireSpanish(template.bodyHtmlEs, "cuerpo") : template.bodyHtmlEn;
  const textSource = language === "es" ? template.bodyTextEs : template.bodyTextEn;
  if (!preview) {
    for (const source of [subjectSource, htmlSource, textSource]) {
      for (const match of String(source || "").matchAll(/\{\{(\w+)\}\}/g)) {
        if (!Object.hasOwn(values, match[1])) throw new Error(`Falta el valor requerido: ${match[1]}. No se enviará contenido incompleto.`);
      }
    }
  }
  const replace = (source: string, html = false) => source.replace(/\{\{(\w+)\}\}/g, (token, key) =>
    Object.hasOwn(values, key) ? html ? escapeEmail(values[key]) : values[key] : token);
  const subject = replace(subjectSource || "").replace(/[\r\n]/g, " ");
  const body = applyUStorageGoEmailBrand(replace(htmlSource || "", true));
  return { subject, body, text: textSource ? replace(textSource) : safeMailText(body), language };
}

export const PRE_QUOTE_EVENT = "quote.pre_quote_received";
export const preQuoteTemplates = [
  {
    channel: "email" as const,
    subjectEs: "Recibimos tu pre-cotización {{reference}} | U-Storage Go",
    subjectEn: "We received your pre-quote {{reference}} | U-Storage Go",
    bodyEs: "Hola {{name}},\n\nRecibimos tu pre-cotización. Nuestro equipo revisará los detalles y se pondrá en contacto contigo.\n\nFolio: {{reference}}\n{{contact}}{{route}}{{dates}}{{inventory}}{{services}}{{notes}}\nEsta confirmación no es una cotización final ni confirma un precio, una mudanza, una reserva de bodega, un pago o una cita.\n\nSi necesitas corregir algún dato, responde a este correo e incluye tu folio.\n\nU-Storage Go",
    bodyEn: "Hello {{name}},\n\nWe received your pre-quote. Our team will review the details and contact you.\n\nReference: {{reference}}\n{{contact}}{{route}}{{dates}}{{inventory}}{{services}}{{notes}}\nThis acknowledgement is not a final quote and does not confirm a price, a move, a storage reservation or a payment.\n\nTo correct any information, reply to this email and include your reference.\n\nU-Storage Go",
  },
  {
    channel: "whatsapp" as const,
    subjectEs: "Confirmación de pre-cotización",
    subjectEn: "Pre-quote confirmation",
    bodyEs: "Hola {{name}}, recibimos tu pre-cotización {{reference}} en U-Storage Go. Nuestro equipo revisará tu solicitud y se pondrá en contacto contigo. Esto no confirma un precio final, una mudanza, una reserva de bodega o un pago.",
    bodyEn: "Hello {{name}}, U-Storage Go received your pre-quote {{reference}}. Our team will review your request and contact you. This does not confirm a final price, a move, a storage reservation or a payment.",
  },
];

/** Public display projection only: never pass prices, internal notes or storage metadata. */
export type PreQuoteReceiptDetails = {
  inventory?: Array<{ itemName: string; quantity: number | null }>;
  services?: Array<{ name: string; nameEs?: string | null; items?: Array<{
    name: string; nameEs?: string | null; quantity: number;
  }> }>;
};

/** Describes optional sections in the system-managed template preview. */
export const preQuotePreviewSections = {
  es: {
    contact: "Contacto: {{customerName}} · {{email}} · {{phone}}\n",
    route: "Origen: {{origin}}\nDestino: {{destination}}\n",
    dates: "Disponibilidad solicitada (sin confirmar): {{start}} — {{end}}\nFechas preferidas (sin confirmar): {{preferredDates}}\n",
    inventory: "\nInventario solicitado:\n- {{itemName}} × {{quantity}}\n",
    services: "\nServicios adicionales solicitados:\n- {{serviceName}} · {{itemName}} × {{quantity}}\n",
    notes: "\nNotas del cliente:\n{{customerNotes}}\n",
  },
  en: {
    contact: "Contact: {{customerName}} · {{email}} · {{phone}}\n",
    route: "Origin: {{origin}}\nDestination: {{destination}}\n",
    dates: "Requested availability (not confirmed): {{start}} — {{end}}\nPreferred dates (not confirmed): {{preferredDates}}\n",
    inventory: "\nRequested inventory:\n- {{itemName}} × {{quantity}}\n",
    services: "\nRequested additional services:\n- {{serviceName}} · {{itemName}} × {{quantity}}\n",
    notes: "\nCustomer notes:\n{{customerNotes}}\n",
  },
};

export function preQuoteTemplatePreview(body: string, language: "es" | "en") {
  const sections = preQuotePreviewSections[language];
  return body.replace(/\{\{(\w+)\}\}/g, (token, key) => sections[key as keyof typeof sections] ?? token);
}

export type PreQuoteAutomationStatus = {
  event: string;
  schemaReady: boolean;
  email: { state: "ready" | "paused"; reason: string };
  whatsapp: { state: "not_configured"; reason: string };
  templates: typeof preQuoteTemplates;
  counts: Record<string, number>;
  sender: string;
};

export const PRE_QUOTE_EVENT = "quote.pre_quote_received";
export const preQuoteTemplates = [
  {
    channel: "email" as const,
    subjectEs: "Recibimos tu pre-cotización {{reference}} | U-Storage Go",
    subjectEn: "We received your pre-quote {{reference}} | U-Storage Go",
    bodyEs: "Hola {{name}},\n\nRecibimos tu solicitud de pre-cotización. Nuestro equipo revisará los detalles y se pondrá en contacto contigo.\n\nFolio: {{reference}}\nOrigen: {{origin}}\nDestino: {{destination}}\nDisponibilidad: {{start}} — {{end}}\n\nEsta confirmación no es una cotización final ni confirma una mudanza, una reserva de bodega o un pago.\n\nSi necesitas corregir algún dato, responde a este correo e incluye tu folio.\n\nU-Storage Go",
    bodyEn: "Hello {{name}},\n\nWe received your pre-quote request. Our team will review the details and contact you.\n\nReference: {{reference}}\nOrigin: {{origin}}\nDestination: {{destination}}\nAvailability: {{start}} — {{end}}\n\nThis acknowledgement is not a final quote and does not confirm a move, a storage reservation or a payment.\n\nTo correct any information, reply to this email and include your reference.\n\nU-Storage Go",
  },
  {
    channel: "whatsapp" as const,
    subjectEs: "Confirmación de pre-cotización",
    subjectEn: "Pre-quote confirmation",
    bodyEs: "Hola {{name}}, recibimos tu pre-cotización {{reference}} en U-Storage Go. Nuestro equipo revisará tu solicitud y se pondrá en contacto contigo. Esto no confirma un precio final, una mudanza, una reserva de bodega o un pago.",
    bodyEn: "Hello {{name}}, U-Storage Go received your pre-quote {{reference}}. Our team will review your request and contact you. This does not confirm a final price, a move, a storage reservation or a payment.",
  },
];

export type PreQuoteAutomationStatus = {
  event: string;
  schemaReady: boolean;
  email: { state: "ready" | "paused"; reason: string };
  whatsapp: { state: "not_configured"; reason: string };
  templates: typeof preQuoteTemplates;
  counts: Record<string, number>;
  sender: string;
};

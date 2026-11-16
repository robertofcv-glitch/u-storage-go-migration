/**
 * Temporary owner-approved catch-up policy for commercial/service date checks.
 * Restore strict date checks by disabling this single switch after backfill.
 * This never grants permissions, verifies money or renews provider links.
 */
export const historicalCatchup = { enabled: true };

export function elapsedDateBlocks(value: Date | string, now = new Date()): boolean {
  return !historicalCatchup.enabled && (value instanceof Date ? value.getTime() : Date.parse(value)) <= now.getTime();
}

export const historicalCatchupWarning = {
  es: "Modo de actualización histórica activo: las fechas pasadas o vencidas muestran advertencias y no bloquean por sí solas el proceso comercial ni el servicio. Los cambios y envíos se registran ahora; no acreditan ejecución, pago ni aceptación del cliente. Los enlaces de pago conservan sus protecciones.",
  en: "Historical catch-up mode is active: past or elapsed dates show warnings and do not by themselves block commercial or service updates. Changes and sends are recorded now; they do not establish execution, payment or customer acceptance. Payment-link protections remain in place.",
};

export const historicalCustomerNotice = {
  es: "Cotización emitida durante una actualización de registros históricos. La fecha del servicio o la vigencia de referencia pueden ser anteriores al envío actual. Este documento no acredita ejecución, pago ni aceptación del cliente y no reactiva enlaces de pago vencidos.",
  en: "Quotation issued during a historical record update. The service date or reference validity may precede the current send. This document does not establish execution, payment or customer acceptance and does not reactivate expired payment links.",
};

/** A past appointment is not proof of execution, payment or customer acceptance. */
export function pastServiceDate(value: unknown, now = Date.now()): boolean {
  if (!(typeof value === "string" || value instanceof Date)) return false;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) && time <= now;
}

export const historicalQuotationWarning = {
  es: "La fecha del servicio ya pasó. Puedes enviar esta cotización para actualizar el registro histórico. El envío se registra con la fecha actual y no acredita servicio realizado, pago ni aceptación del cliente.",
  en: "The service date is in the past. You can send this quotation to update the historical record. Sending is recorded with today's date and does not establish service completion, payment or customer acceptance.",
};

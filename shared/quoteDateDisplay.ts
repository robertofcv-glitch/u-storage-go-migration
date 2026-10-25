import { formatAppointment, formatCalendarDate } from "./cityTime";

/** Safe public/partner projection: never spread arbitrary offer/service JSON. */
export function appointmentDisplay(snapshot: any) {
  const text = (value: unknown) => typeof value === "string" ? value : null;
  const zone = text(snapshot?.serviceTimezone || snapshot?.timezone);
  const destination = snapshot?.appointmentContext?.destination;
  return {
    needsReview: !!(zone && snapshot?.appointmentContext?.pickup?.timezone && zone !== snapshot.appointmentContext.pickup.timezone),
    agreedServiceStart: text(snapshot?.agreedServiceStart || snapshot?.serviceStart),
    serviceTimezone: zone,
    appointmentContext: {
      pickup: { city: text(snapshot?.appointmentContext?.pickup?.city), timezone: text(snapshot?.appointmentContext?.pickup?.timezone) || zone },
      destination: destination ? { city: text(destination.city), timezone: text(destination.timezone) } : null,
      deliveryAppointment: null,
    },
  };
}
export type AppointmentDisplay = ReturnType<typeof appointmentDisplay>;

/** Calendar-day compatibility only. A timestamp is not an agreed appointment. */
export function requestedDayLabel(quote: {
  moveDate?: string | Date | null; moveAvailabilityStart?: string | null;
  moveAvailabilityEnd?: string | null; preferredMoveDates?: string[];
}, language: "es" | "en" = "es"): string {
  const start = quote.moveAvailabilityStart;
  if (start) return `${formatCalendarDate(start, language)}${quote.moveAvailabilityEnd && quote.moveAvailabilityEnd !== start ? ` – ${formatCalendarDate(quote.moveAvailabilityEnd, language)}` : ""}`;
  const raw = quote.moveDate instanceof Date ? quote.moveDate.toISOString() : quote.moveDate;
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return formatCalendarDate(raw, language);
  // Verified old intake stored a requested day as midnight UTC, not an appointment.
  if (raw && /^\d{4}-\d{2}-\d{2}T00:00:00(?:\.000)?Z$/.test(raw)) return formatCalendarDate(raw.slice(0, 10), language);
  // Existing timestamps without calendar evidence must not become appointments.
  return language === "es" ? "Fecha solicitada pendiente de revisión" : "Requested date needs review";
}

export function pickupLabel(snapshot: any, language: "es" | "en" = "es"): string {
  if (!snapshot?.agreedServiceStart && !snapshot?.serviceStart)
    return language === "es" ? "Cita pendiente de revisión" : "Appointment needs review";
  return formatAppointment(snapshot?.agreedServiceStart || snapshot?.serviceStart,
    snapshot?.appointmentContext?.pickup || { timezone: snapshot?.serviceTimezone || snapshot?.timezone }, language);
}

export function intervalLabel(start: string, end: string, timezone: string | null | undefined, language: "es" | "en" = "es"): string {
  return `${formatAppointment(start, { timezone }, language)} – ${formatAppointment(end, { timezone }, language)}`;
}

export function quoteDateLabel(quote: Parameters<typeof requestedDayLabel>[0] & { appointment?: any }, language: "es" | "en" = "es") {
  if (quote.appointment?.needsReview) return language === "es" ? "Cita pendiente de revisión" : "Appointment needs review";
  return quote.appointment?.agreedServiceStart ? pickupLabel(quote.appointment, language) : requestedDayLabel(quote, language);
}

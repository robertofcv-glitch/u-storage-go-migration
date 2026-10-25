import { pickupLabel, appointmentDisplay } from "@shared/quoteDateDisplay";
import { formatAppointment } from "@shared/cityTime";

/** Only frozen agreed evidence is an appointment; estimates are never arrival promises. */
export function AppointmentSummary({ snapshot, lang }: { snapshot: any; lang: "es" | "en" }) {
  if (snapshot?.needsReview || appointmentDisplay(snapshot).needsReview) return <p role="alert">{lang === "es" ? "La evidencia de zona horaria requiere revisión; no se modificó la cita." : "Timezone evidence needs review; the appointment has not been changed."}</p>;
  const destination = snapshot?.appointmentContext?.destination;
  const delivery = snapshot?.appointmentContext?.deliveryAppointment;
  const originZone = snapshot?.appointmentContext?.pickup?.timezone || snapshot?.serviceTimezone || snapshot?.timezone;
  return <div className="space-y-1 text-sm" aria-label={lang === "es" ? "Citas locales acordadas" : "Agreed local appointments"}>
    <p><strong>{lang === "es" ? "Recolección · hora local del origen" : "Pickup · origin-local time"}:</strong> {pickupLabel(snapshot, lang)}</p>
    {delivery ? <p><strong>{lang === "es" ? "Entrega · hora local del destino" : "Delivery · destination-local time"}:</strong> {formatAppointment(delivery.instant, destination || {}, lang)}</p> :
      <p>{lang === "es" ? "Entrega: sin cita acordada; la duración es una estimación." : "Delivery: no agreed appointment; duration is an estimate."}
        {destination && destination.timezone !== originZone ? ` ${destination.city} · ${destination.timezone}` : ""}</p>}
  </div>;
}

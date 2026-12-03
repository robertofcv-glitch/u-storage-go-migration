import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { normalizeServiceWorkingDetails } from "@shared/serviceWorkingDetails";
import { formatAppointment } from "@shared/cityTime";
import { formatQuantity } from "@shared/numberPresentation";

/** Reference-only saved operational scope; never writes or replaces the frozen agreement. */
export function ServiceSavedScope({ service, lang }: { service: any; lang: "es" | "en" }) {
  const t = (es: string, en: string) => lang === "es" ? es : en;
  const missing = t("No registrado", "Not recorded");
  const working = normalizeServiceWorkingDetails(service, service.quote || {}, service.preparation?.workingDetails);
  const field = (label: string, value: unknown) => <div>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="whitespace-pre-wrap break-words text-sm">{value == null || value === "" ? missing : String(value)}</dd>
  </div>;
  const appointment = working.appointment;
  return <section id="service-current-scope" data-testid="service-saved-scope" className="min-w-0 space-y-4">
    <Card><CardHeader>
      <CardTitle><h2>{t("1. Datos actuales del servicio", "1. Current service information")}</h2></CardTitle>
      <p className="text-sm text-muted-foreground">{t("Información operativa guardada. El acuerdo comercial original se conserva por separado más abajo.", "Saved operational information. The original commercial agreement is preserved separately below.")}</p>
    </CardHeader><CardContent className="space-y-5">
      <div><h3 className="mb-2 font-semibold">{t("Contacto y cita", "Contact and appointment")}</h3>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {field(t("Cliente", "Customer"), working.contact.name)}
          {field(t("Correo", "Email"), working.contact.email)}
          {field(t("Teléfono", "Phone"), working.contact.phone)}
          {field(t("Fecha y hora operativa", "Working appointment"), appointment.serviceStart && appointment.timezone
            ? formatAppointment(appointment.serviceStart, { timezone: appointment.timezone }, lang) : appointment.serviceStart)}
          {field(t("Ciudad", "City"), appointment.city)}
          {field(t("Zona horaria", "Time zone"), appointment.timezone)}
        </dl>
      </div>
      <div><h3 className="mb-2 font-semibold">{t("Ruta y accesos", "Route and access")}</h3>
        <dl className="grid gap-3 sm:grid-cols-2">
          {field(t("Origen", "Origin"), working.route.fromAddress)}
          {field(t("Destino", "Destination"), working.route.toAddress)}
          {field(t("Acceso de origen", "Origin access"), working.route.originAccess)}
          {field(t("Acceso de destino", "Destination access"), working.route.destinationAccess)}
        </dl>
      </div>
      <div><h3 className="mb-2 font-semibold">{t("Asignación y notas guardadas", "Saved assignment and notes")}</h3>
        <dl className="grid gap-3 sm:grid-cols-2">
          {field(t("Método de asignación", "Allocation method"), working.allocation.method === "manual"
            ? t("Asignación manual", "Manual allocation") : working.allocation.method === "platform" ? t("Plataforma", "Platform") : t("Por definir", "Undecided"))}
          {field(t("Nota de asignación", "Allocation note"), working.allocation.note)}
          {field(t("Notas para la entrega", "Handoff notes"), working.delivery.note)}
          {field(t("Notas del cliente", "Customer notes"), service.snapshot?.clientNotes || service.quote?.clientNotes)}
        </dl>
      </div>
    </CardContent></Card>
    <Card><CardHeader><CardTitle>{t("Inventario operativo guardado", "Saved operational inventory")}</CardTitle></CardHeader>
      <CardContent>{working.inventory.items.length ? <ul className="divide-y">
        {working.inventory.items.map((item, index) => <li key={item.id || index} className="space-y-1 py-3 text-sm">
          <p className="font-medium">{formatQuantity(item.quantity, lang)} × {item.itemName}</p>
          <p className="text-muted-foreground">{[item.room, item.category].filter(Boolean).join(" · ") || missing}</p>
          {item.notes && <p className="whitespace-pre-wrap">{item.notes}</p>}
          {[item.measuredLengthM, item.measuredWidthM, item.measuredHeightM].some(v => v != null) &&
            <p>{t("Largo × ancho × alto (m)", "Length × width × height (m)")}: {[item.measuredLengthM, item.measuredWidthM, item.measuredHeightM]
              .map(v => v == null ? missing : formatQuantity(v, lang)).join(" × ")}</p>}
        </li>)}
      </ul> : <p className="text-sm text-muted-foreground">{t("Sin inventario operativo guardado.", "No saved operational inventory.")}</p>}</CardContent>
    </Card>
  </section>;
}

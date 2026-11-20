import { useQuery } from "@tanstack/react-query";
import { formatQuantity } from "@shared/numberPresentation";
import { Button } from "@/components/ui/button";
import { describeSizeBlocker, type SizeFitBlocker } from "@shared/vehicleFit";

/** Displaced Nueva evidence remains read-only in All details, never on stage entry. */
export function IntakeOperationalDetails({ quoteId, quote, lang, section = "all" }: { quoteId: string; quote: any; lang: "es" | "en"; section?: "all" | "measurements" | "availability" }) {
  const tr = (es: string, en: string) => lang === "es" ? es : en;
  const pending = tr("Pendiente", "Pending");
  const measure = (value: unknown, unit: string) => value == null ? pending : `${formatQuantity(value, lang)} ${unit}`;
  const availability = useQuery({
    queryKey: [`/api/admin/quotes/${quoteId}/intake-availability`],
    enabled: section !== "measurements",
    queryFn: async () => {
      const res = await fetch(`/api/admin/quotes/${quoteId}/intake-availability`, { credentials: "include" });
      if (!res.ok) throw new Error("Availability unavailable");
      return res.json();
    },
  });
  const labels: Record<string, string> = {
    available: tr("Disponible", "Available"), unavailable: tr("No disponible", "Unavailable"),
    unknown: tr("Sin verificar", "Unverified"), suitable: tr("Adecuado", "Suitable"),
    insufficient: tr("Capacidad insuficiente", "Insufficient capacity"),
    missing_or_invalid_dates: tr("Faltan fechas válidas para consultar.", "Valid requested dates are missing."),
    all_dates_blocked: tr("Todas las fechas están bloqueadas.", "All dates are blocked."),
    city_timezone_review: tr("Revisar ciudad de origen y zona horaria.", "Review origin city and timezone."),
  };
  return <div className="space-y-4 [overflow-wrap:anywhere]" data-testid="intake-operational-details">
    {section !== "availability" && <section className="rounded-xl border bg-white p-4">
      <h3 className="font-semibold">{tr("Mediciones del inventario", "Inventory measurements")}</h3>
      <p className="text-xs text-muted-foreground">{tr("Estimaciones por categoría, no mediciones físicas.", "Category estimates, not physical measurements.")} · {quote.inventoryLoad?.basis === "saved" ? tr("Instantánea guardada", "Saved snapshot") : quote.inventoryLoad?.basis === "current" || section === "all" ? tr("Configuración actual", "Current configuration") : tr("Fuente no documentada", "Source not documented")}</p>
      {(quote.inventoryItems || []).map((item: any, index: number) => {
        const row = quote.inventoryLoad?.rows?.find((r: any) => r.index === index);
        return <div key={item.id || index} className="border-t py-2 text-sm">
          <p className="font-medium">{item.itemName}{section === "all" && <> · {item.quantity ?? pending} · {item.category || pending} · {item.room || pending}</>}</p>
          <p>{tr("Volumen", "Volume")}: {measure(row?.unitVolumeM3, "m³")} × {row?.quantity ?? pending} = {measure(row?.volumeM3, "m³")} · {tr("Peso", "Weight")}: {measure(row?.unitWeightKg, "kg")} × {row?.quantity ?? pending} = {measure(row?.weightKg, "kg")}</p>
          {section === "all" && item.notes && <p className="whitespace-pre-wrap">{item.notes}</p>}
        </div>;
      })}
      <p className="mt-2 text-xs">{tr("Requisitos operativos registrados", "Recorded operational requirements")}: {measure(quote.requiredVehicleVolumeM3, "m³")} · {measure(quote.requiredVehicleWeightKg, "kg")} · {tr("Cuadrilla", "Crew")}: {quote.requiredCrewCount ?? pending}</p>
      {section === "all" && <p className="mt-2 text-xs text-muted-foreground">{tr("Pendiente de confirmar con el cliente: accesos, fecha y horario final; completar datos o mediciones ausentes.", "Still to confirm with the customer: access, final date and timing; complete missing contact details or measurements.")}</p>}
    </section>}
    {section !== "measurements" && <section className="rounded-xl border bg-white p-4" data-testid="intake-availability">
      <div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{tr("Coincidencias de disponibilidad", "Availability candidates")}</h3><Button variant="outline" size="sm" onClick={() => availability.refetch()} disabled={availability.isFetching}>{tr("Actualizar", "Refresh")}</Button></div>
      <p className="text-xs text-muted-foreground">{tr("Ventanas consultadas, no cobertura del rango completo. Solo lectura; no confirma reserva, asignación ni contacto con un Mover. La capacidad no valida ruta, cuadrilla ni accesos.", "Checked windows, not full-range coverage. Read-only; no booking, assignment or Mover contact is confirmed. Capacity does not validate route, crew or access.")}</p>
      {availability.isLoading ? <p>{tr("Cargando…", "Loading…")}</p> : availability.isError ? <p role="alert">{tr("No se pudo consultar la disponibilidad.", "Availability could not be loaded.")}<Button variant="link" onClick={() => availability.refetch()}>{tr("Reintentar", "Retry")}</Button></p> :
        availability.data?.status !== "results" ? <p className="mt-2 text-sm">{tr("Sin resultados verificables.", "No verified results.")} {labels[availability.data?.reason]}</p> :
          (availability.data.windows || []).map((window: any) => <div key={`${window.date}-${window.startsAt}`} className="mt-3 border-t pt-2 text-sm">
            <p className="font-medium">{window.date} · {window.startsAt} – {window.endsAt} {window.preferred && tr("Preferida", "Preferred")}</p>
            {!window.candidates?.length && <p>{tr("Sin candidatos.", "No candidates.")}</p>}
            {(window.candidates || []).map((candidate: any, i: number) => <div key={i} className="mt-2 rounded bg-muted p-2">
              <p>{candidate.partnerName} · {candidate.vehicleName}</p>
              <p>{labels[candidate.availability]} · {labels[candidate.suitability]} · {measure(candidate.capacityM3, "m³")} / {measure(candidate.capacityKg, "kg")}</p>
              {candidate.sizeFit === "not_fit" && <p className="text-orange-900" data-testid="intake-size-not-fit">{tr("Vehículo demasiado pequeño", "Vehicle too small")}: {(candidate.sizeBlockers || []).map((b: SizeFitBlocker) => describeSizeBlocker(b, lang)).join("; ")}</p>}
              {candidate.sizeFit === "unknown" && <p className="text-xs" data-testid="intake-size-unknown">{tr("Medidas sin confirmar", "Dimensions not confirmed")}</p>}
              {candidate.sizeFit === "fit" && <p className="text-xs" data-testid="intake-size-fit">{tr("Artículos grandes caben", "Oversized items fit")}</p>}
              <p className="text-xs">{candidate.evidenceUpdatedAt || tr("Antigüedad de evidencia desconocida", "Evidence freshness unknown")}</p>
            </div>)}
          </div>)}
      {availability.data?.checkedAt && <p className="mt-2 text-xs">{tr("Consulta", "Checked")}: {availability.data.checkedAt} · {availability.data.timezone}{availability.data.truncated && ` · ${tr("Resultados limitados", "Results truncated")}`}</p>}
    </section>}
  </div>;
}

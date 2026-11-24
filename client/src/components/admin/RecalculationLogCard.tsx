import type { RecalculationLog } from "@shared/calculationLogs";
import { formatQuantity } from "@shared/numberPresentation";

export function RecalculationLogCard({ log, language }: { log: RecalculationLog; language: string }) {
  const es = language.startsWith("es");
  const label = (spanish: string, english: string) => es ? spanish : english;
  const unknown = label("No registrado", "Not recorded");
  const quantity = (value: number | null, unit = "") => value === null ? unknown : `${formatQuantity(value, language)}${unit}`;
  const money = (range: RecalculationLog["estimate"]) => range
    ? `${new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(range.low)} – ${new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(range.high)} ${range.currency}` : unknown;
  return <details className="rounded-lg border bg-card p-4" data-testid={`calc-log-${log.id}`}>
    <summary className="cursor-pointer space-y-1">
      <span className="mr-2 font-semibold">{log.quoteNumber || label("Cotización sin número", "Unnumbered quote")}</span>
      <span className={log.failed ? "text-red-700" : "text-purple-800"}>
        {log.failed ? label("Recálculo fallido", "Recalculation failed") : label("Recálculo", "Recalculation")}
      </span>
      <span className="block text-sm text-muted-foreground">{new Date(log.createdAt).toLocaleString(language)} · {log.actorName || log.actorId || label("Autor no registrado", "Actor not recorded")}</span>
      <span className="block text-sm">{log.failed ? label("No se generó un nuevo resultado.", "No new result was produced.") : money(log.estimate)}</span>
    </summary>
    <div className="mt-4 min-w-0 space-y-3 border-t pt-3 text-sm">
      <dl className="grid gap-3 sm:grid-cols-3">
        <div><dt>{label("Artículos", "Items")}</dt><dd>{quantity(log.itemCount)}</dd></div>
        <div><dt>{label("Peso", "Weight")}</dt><dd>{quantity(log.weightKg, " kg")}</dd></div>
        <div><dt>{label("Volumen", "Volume")}</dt><dd>{quantity(log.volumeM3, " m³")}</dd></div>
        <div><dt>{label("Camión recomendado", "Recommended truck")}</dt><dd>{log.truck || unknown}</dd></div>
        <div><dt>{label("Cantidad de camiones", "Truck count")}</dt><dd>{quantity(log.truckCount)}</dd></div>
        <div><dt>{label("Rango anterior", "Previous range")}</dt><dd>{money(log.previous)}</dd></div>
      </dl>
      <p className="break-words">{label("Origen", "Origin")}: {log.origin || unknown}</p>
      <p className="break-words">{label("Destino", "Destination")}: {log.destination || unknown}</p>
      <p className="text-xs text-muted-foreground">{label(
        "Evidencia guardada al recalcular. No modifica el precio acordado ni una oferta enviada.",
        "Evidence saved at recalculation time. It changes neither the agreed price nor a sent offer.")}</p>
      <a className="inline-block font-medium text-primary underline" href={`/admin/dashboard/quotes/${log.quoteId}`}>
        {label("Abrir cotización", "Open quote")}
      </a>
    </div>
  </details>;
}

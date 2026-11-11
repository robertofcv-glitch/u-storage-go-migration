import { formatQuantity } from "@shared/numberPresentation";
import { reviewInventorySummary, type ReviewInventorySource } from "@shared/reviewInventorySummary";

type Props = { quote?: ReviewInventorySource; lang: "es" | "en" };

const copy = (lang: Props["lang"], es: string, en: string) => lang === "es" ? es : en;

function Metric({ label, value, note, testId }: {
  label: string;
  value: string;
  note: string;
  testId: string;
}) {
  return (
    <div data-testid={testId} className="min-w-0 rounded-lg bg-[#f8f4f7] px-3 py-2.5">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-[#796d7d]">{label}</dt>
      <dd className="mt-1 break-words text-sm font-semibold tabular-nums text-[#34233d]">{value}</dd>
      <p className="mt-0.5 break-words text-[11px] leading-snug text-[#796d7d]">{note}</p>
    </div>
  );
}

const fitTone = {
  green: "border-emerald-200 bg-emerald-50 text-emerald-950",
  yellow: "border-amber-200 bg-amber-50 text-amber-950",
  red: "border-rose-200 bg-rose-50 text-rose-950",
} as const;

export function ReviewInventorySummary({ quote, lang }: Props) {
  const summary = reviewInventorySummary(quote);
  const number = (value: number | null) =>
    value === null ? copy(lang, "Pendiente", "Pending") : formatQuantity(value, lang);

  const articlesNote = summary.articles === null
    ? copy(lang, "Cantidad pendiente de registro", "Quantity not yet recorded")
    : summary.articlesPartial
      ? copy(lang, "Parcial · hay cantidades sin registrar", "Partial · some quantities are unrecorded")
      : copy(lang, "Cantidad registrada", "Recorded quantity");
  const measurementNote = (value: { value: number | null; complete: boolean }) =>
    value.value === null
      ? copy(lang, "Estimación pendiente", "Estimate pending")
      : value.complete
        ? copy(lang, "Estimación · cobertura completa", "Estimate · complete coverage")
        : copy(lang, "Estimación parcial · cobertura incompleta", "Partial estimate · incomplete coverage");

  const destination = summary.destination;
  const fitText = !destination || destination.status === "unknown"
    ? copy(lang, "No se puede evaluar con los datos guardados", "Cannot assess from saved details")
    : destination.reason === "above_capacity"
      ? copy(lang, "Espacio estimado insuficiente", "Estimated space is too small")
      : destination.reason === "near_capacity"
        ? copy(lang, "Cerca de la capacidad estimada", "Near estimated capacity")
        : copy(lang, "Cabe según la estimación", "Fits by estimate");

  const reasonText = (reason: string) => {
    const reasons: Record<string, [string, string]> = {
      missing_area: ["Falta el área", "Area not recorded"],
      missing_height: ["Falta la altura estimada", "Estimated height not recorded"],
      missing_inventory: ["Falta el volumen del inventario", "Inventory volume unavailable"],
      missing_capacity: ["No se pudo calcular la capacidad", "Capacity could not be calculated"],
      above_capacity: ["El volumen supera la capacidad estimada", "Volume exceeds estimated capacity"],
      near_capacity: ["El volumen está cerca de la capacidad estimada", "Volume is near estimated capacity"],
      within: ["Dentro de la capacidad estimada", "Within estimated capacity"],
    };
    const localized = reasons[reason];
    return localized ? copy(lang, localized[0], localized[1]) : reason.replaceAll("_", " ");
  };

  return (
    <section
      data-testid="review-inventory-summary"
      className="min-w-0 space-y-3 [overflow-wrap:anywhere]"
      aria-label={copy(lang, "Resumen del inventario", "Inventory summary")}
    >
      <dl className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3">
        <Metric
          testId="review-inventory-articles"
          label={copy(lang, "Artículos", "Items")}
          value={number(summary.articles)}
          note={articlesNote}
        />
        <Metric
          testId="review-inventory-weight"
          label={copy(lang, "Peso total (kg)", "Total weight (kg)")}
          value={number(summary.weight.value)}
          note={measurementNote(summary.weight)}
        />
        <Metric
          testId="review-inventory-volume"
          label={copy(lang, "Volumen total (m³)", "Total volume (m³)")}
          value={number(summary.volume.value)}
          note={measurementNote(summary.volume)}
        />
      </dl>

      {destination && (
        <div
          data-testid="review-inventory-fit"
          data-reason={destination.reason}
          className={`min-w-0 rounded-lg border p-3 ${fitTone[destination.tone]}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wide opacity-75">
                {copy(lang, "Destino de bodega", "Storage destination")}
              </p>
              <p className="mt-0.5 text-sm font-semibold">
                {destination.existing
                  ? copy(lang, "Bodega existente", "Existing unit")
                  : copy(lang, "Tamaño seleccionado", "Selected unit")}
              </p>
            </div>
            <p className="text-sm font-semibold">{fitText}</p>
          </div>

          {(destination.branchName || destination.code || destination.areaM2 !== null ||
            destination.heightM !== null || destination.capacityM3 !== null) && (
            <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 border-t border-current/15 pt-2 text-xs">
              {destination.branchName && <div>
                <dt className="inline opacity-75">{copy(lang, "Sucursal", "Branch")}: </dt>
                <dd className="inline font-semibold">{destination.branchName}</dd>
              </div>}
              {destination.code && <div>
                <dt className="inline opacity-75">{copy(lang, "Código", "Code")}: </dt>
                <dd className="inline font-semibold">{destination.code}</dd>
              </div>}
              {destination.areaM2 !== null && <div>
                <dt className="inline opacity-75">{copy(lang, "Área", "Area")}: </dt>
                <dd className="inline font-semibold tabular-nums">{formatQuantity(destination.areaM2, lang)} m²</dd>
              </div>}
              {destination.heightM !== null && <div>
                <dt className="inline opacity-75">{copy(lang, "Altura estimada", "Estimated height")}: </dt>
                <dd className="inline font-semibold tabular-nums">{formatQuantity(destination.heightM, lang)} m</dd>
              </div>}
              {destination.capacityM3 !== null && <div>
                <dt className="inline opacity-75">{copy(lang, "Capacidad estimada", "Estimated capacity")}: </dt>
                <dd className="inline font-semibold tabular-nums">{formatQuantity(destination.capacityM3, lang)} m³</dd>
              </div>}
            </dl>
          )}
          <p className="mt-2 text-[11px] leading-snug opacity-80">
            {reasonText(destination.reason)}.{" "}
            {copy(
              lang,
              "Es una referencia, no una garantía de acomodo. No descuenta espacio ocupado, distribución ni pasillos.",
              "This is advisory, not a fit guarantee. Occupied space, layout and aisles are not deducted.",
            )}
          </p>
        </div>
      )}
    </section>
  );
}

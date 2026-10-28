import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  assessExistingStorage,
  normalizeReportedStorageSizes,
  positiveStorageMeasurement,
} from "@shared/existingStorageAssessment";

type StorageOption = { usableSizeM2?: unknown; heightM?: unknown; capacityM3?: unknown };
type Props = {
  isSpanish: boolean;
  area: string;
  height: string;
  volume: number | null;
  options: StorageOption[];
  loading: boolean;
  onChange: (area: string, height: string) => void;
  onRetry: () => void;
  readOnly?: boolean;
  assistedMode?: boolean;
  failed?: boolean;
};

const tones = {
  green: {
    shell: "border-emerald-300 bg-emerald-50 text-emerald-950",
    icon: "bg-emerald-100 text-emerald-800",
    badge: "border-emerald-300 bg-emerald-100 text-emerald-900",
  },
  yellow: {
    shell: "border-amber-300 bg-amber-50 text-amber-950",
    icon: "bg-amber-100 text-amber-800",
    badge: "border-amber-300 bg-amber-100 text-amber-900",
  },
  red: {
    shell: "border-rose-300 bg-rose-50 text-rose-950",
    icon: "bg-rose-100 text-rose-800",
    badge: "border-rose-300 bg-rose-100 text-rose-900",
  },
} as const;

function ResultMark({ tone }: { tone: "green" | "yellow" | "red" }) {
  if (tone === "green") {
    return <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="m5 12 4 4L19 6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  }
  if (tone === "red") {
    return <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 8v5m0 4h.01M10.3 3.9 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3l-7.5-13a2 2 0 0 0-3.4 0Z" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  }
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 8v5m0 4h.01M10.3 3.9 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3l-7.5-13a2 2 0 0 0-3.4 0Z" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

export function ExistingStorageAssessment({
  isSpanish: es,
  area,
  height,
  volume,
  options,
  loading,
  onChange,
  onRetry,
  readOnly,
  assistedMode = true,
  failed = false,
}: Props) {
  const result = assessExistingStorage(area, height, volume, "into_storage");
  const formatter = new Intl.NumberFormat(es ? "es-MX" : "en-US", { maximumFractionDigits: 8 });
  const sizes = useMemo(() => normalizeReportedStorageSizes(options), [options]);
  const [selectedVariant, setSelectedVariant] = useState<string | null>(null);
  const areaValue = positiveStorageMeasurement(area);
  const heightValue = positiveStorageMeasurement(height);
  const invalid = areaValue === null || heightValue === null;
  const number = (value: number | null) => value === null ? (es ? "No disponible" : "Unavailable") : `${formatter.format(value)} m³`;
  const copy = {
    title: assistedMode
      ? (es ? "Bodega existente del cliente" : "Customer’s existing unit")
      : (es ? "Tu bodega actual" : "Your current unit"),
    source: assistedMode
      ? (es
        ? "Consulta de tamaños de esta sucursal; el listado puede ser parcial. La altura viene del listado o se calcula como capacidad ÷ área; puedes editarla. Confirma las medidas con el cliente. No confirma su unidad ni disponibilidad."
        : "Branch size check; listings may be partial. Height comes from the listing or is calculated as capacity ÷ area; it can be edited. Confirm measurements with the customer. This does not confirm their unit or availability.")
      : (es
        ? "La consulta de esta sucursal puede ser parcial. La altura viene del listado o se calcula como capacidad ÷ área; puedes editarla. Confirma que las medidas correspondan a tu bodega. Esto no confirma disponibilidad."
        : "This branch’s listing may be partial. Height comes from the listing or is calculated as capacity ÷ area; it can be edited. Confirm these measurements match your unit. Availability is not confirmed."),
    loading: es ? "Consultando tamaños…" : "Checking reported sizes…",
    failed: assistedMode
      ? (es ? "No se pudieron consultar tamaños. Puedes capturar las medidas confirmadas con el cliente." : "Reported sizes could not be retrieved. You can enter measurements confirmed with the customer.")
      : (es ? "No se pudieron consultar tamaños. Puedes capturar las medidas confirmadas de tu bodega." : "Reported sizes could not be retrieved. You can enter measurements confirmed for your unit."),
    empty: assistedMode
      ? (es ? "No hay tamaños verificables en esta consulta. Captura las medidas con el cliente." : "No verifiable sizes were returned. Record measurements with the customer.")
      : (es ? "No hay tamaños verificables en esta consulta. Captura las medidas de tu bodega." : "No verifiable sizes were returned. Enter measurements for your unit."),
    retry: es ? "Reintentar consulta" : "Retry size check",
    area: es ? "Área de la bodega (m²)" : "Unit area (m²)",
    height: es ? "Altura útil estimada (m)" : "Estimated usable height (m)",
    validation: es ? "Captura área y altura como números finitos mayores que cero. Puedes modificar los valores del listado." : "Enter area and height as finite numbers greater than zero. Listing values can be edited.",
    result: es ? "Comparación orientativa" : "Directional comparison",
    inventory: es ? "Volumen estimado del inventario" : "Estimated inventory volume",
    capacity: es ? "Capacidad estimada de bodega" : "Estimated unit capacity",
    next: es ? "Siguiente paso" : "Next step",
  };

  const summary = result.reason === "missing_area"
    ? (es ? "Falta confirmar el área de la bodega." : "The unit area still needs confirmation.")
    : result.reason === "missing_height"
      ? (es ? "Falta una altura útil estimada para comparar volúmenes." : "An estimated usable height is needed to compare volumes.")
      : result.reason === "missing_inventory"
        ? (es ? "Falta el volumen estimado del inventario." : "The estimated inventory volume is unavailable.")
        : result.reason === "missing_capacity"
          ? (es ? "No se pudo calcular una capacidad finita; revisa las medidas." : "A finite capacity could not be calculated; review the measurements.")
          : result.reason === "near_capacity"
          ? (es ? "El volumen está cerca de la capacidad estimada." : "Volume is close to the estimated capacity.")
          : result.reason === "low_inventory"
            ? (es ? "El volumen es bajo frente a la capacidad estimada; confirma que el inventario esté completo." : "Volume is low against estimated capacity; confirm the inventory is complete.")
            : result.reason === "above_capacity"
              ? (es ? "El inventario supera la capacidad estimada." : "Inventory exceeds the estimated capacity.")
              : (es ? "El volumen está dentro de la capacidad estimada." : "Volume is within the estimated capacity.");

  const nextStep = result.reason === "missing_area"
    ? (assistedMode
      ? (es ? "Confirma el área con el cliente; no se infiere una medida faltante." : "Confirm the area with the customer; no missing measurement is inferred.")
      : (es ? "Confirma el área de tu bodega para poder comparar volúmenes." : "Confirm your unit’s area before comparing volumes."))
    : result.reason === "missing_height"
      ? (assistedMode
        ? (es ? "Pregunta la altura útil aproximada. El área conocida se conserva, pero aún no se estima capacidad." : "Ask for an approximate usable height. Known area is retained, but capacity is not estimated yet.")
        : (es ? "Confirma la altura útil aproximada de tu bodega; aún no se estima capacidad." : "Confirm your unit’s approximate usable height; capacity is not estimated yet."))
      : result.reason === "missing_inventory"
        ? (assistedMode
          ? (es ? "Revisa los artículos del inventario para obtener su volumen estimado." : "Review the inventory items to obtain an estimated volume.")
          : (es ? "Completa la lista de artículos para obtener el volumen estimado de tu inventario." : "Complete your item list to calculate its estimated volume."))
        : result.reason === "missing_capacity"
          ? (assistedMode
            ? (es ? "Verifica que el área y la altura sean correctas y que su producto sea finito." : "Check that area and height are correct and their product is finite.")
            : (es ? "Revisa el área y la altura capturadas para que pueda calcularse una capacidad." : "Review the entered area and height so a capacity can be calculated."))
          : result.reason === "near_capacity"
          ? (assistedMode
            ? (es ? "Verifica espacio ya ocupado, accesos, forma y posibilidad de apilar; la referencia de 85% es solo una guía." : "Check occupied space, access, shape and stacking; the 85% reference is guidance only.")
            : (es ? "Revisa el espacio ya ocupado, los accesos y la posibilidad de apilar. La referencia de 85% es solo una guía." : "Review occupied space, access and stacking options. The 85% reference is guidance only."))
          : result.reason === "low_inventory"
            ? (assistedMode
              ? (es ? "Confirma si faltan artículos o si la bodega está parcialmente vacía." : "Confirm whether items are missing or the unit is partly empty.")
              : (es ? "Revisa si falta algún artículo o si tu bodega está parcialmente vacía." : "Check whether any items are missing or your unit is partly empty."))
            : result.reason === "above_capacity"
              ? (assistedMode
                ? (es ? "Revisa medidas e inventario con el cliente y conversa sobre alternativas; no se reserva otra bodega automáticamente." : "Review measurements and inventory with the customer and discuss alternatives; no other unit is reserved automatically.")
                : (es ? "Revisa las medidas y los artículos guardados; considera alternativas si el volumen supera el espacio útil." : "Review your measurements and stored items; consider alternatives if volume exceeds usable space."))
              : (assistedMode
                ? (es ? "Confirma espacio útil, distribución y artículos ya guardados. La comparación no garantiza que todo quepa." : "Confirm usable space, layout and items already stored. This comparison does not guarantee everything will fit.")
                : (es ? "Revisa el espacio útil, la distribución y los artículos ya guardados. Esta comparación no garantiza que todo quepa." : "Review usable space, layout and items already stored. This comparison does not guarantee everything will fit."));

  const variantLabel = (option: { usableSizeM2: number; heightM: number | null; capacityM3: number | null }) => {
    const areaText = `${formatter.format(option.usableSizeM2)} m²`;
    if (option.heightM !== null && option.capacityM3 !== null) return `${areaText} · ${formatter.format(option.heightM)} m · ${formatter.format(option.capacityM3)} m³`;
    if (option.heightM !== null) return `${areaText} · ${formatter.format(option.heightM)} m`;
    if (option.capacityM3 !== null) return `${areaText} · ${formatter.format(option.capacityM3)} m³`;
    return `${areaText} · ${es ? "altura no indicada" : "height not listed"}`;
  };

  return (
    <section className="space-y-3 rounded-xl border border-[#4E2069]/20 bg-[#F7F1FA] p-3 sm:p-4" data-testid="existing-storage-assessment">
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#E9DDF0] text-[#4E2069]">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 10.5 12 4l9 6.5V21H3V10.5Z" strokeLinejoin="round" /><path d="M8 21v-7h8v7M7 10h.01M12 10h.01M17 10h.01" strokeLinecap="round" /></svg>
        </span>
        <div>
          <h3 className="font-semibold text-[#35213F]">{copy.title}</h3>
          {!readOnly && <p className="mt-1 text-sm leading-relaxed text-[#514659]">{copy.source}</p>}
        </div>
      </div>

      {!readOnly && <>
        {sizes.length > 0 && <div className="flex flex-wrap gap-2" aria-label={es ? "Tamaños reportados" : "Reported sizes"}>
          {sizes.map((option, index) => {
            const matches = areaValue === option.usableSizeM2 && heightValue === option.heightM;
            const key = JSON.stringify(option);
            const selected = matches && (selectedVariant === key || (selectedVariant === null
              && sizes.filter(size => size.usableSizeM2 === areaValue && size.heightM === heightValue).length === 1));
            const label = variantLabel(option);
            return <Button key={`${option.usableSizeM2}-${option.heightM}-${option.capacityM3}`} type="button" variant="outline" size="sm"
              className="h-auto min-h-9 whitespace-normal text-left" aria-pressed={selected}
              aria-label={`${label}${option.heightM === null && option.capacityM3 === null ? `, ${es ? "sin altura reportada" : "no height reported"}` : ""}`}
              data-testid={`existing-storage-size-${index}`}
              onClick={() => { setSelectedVariant(key); onChange(String(option.usableSizeM2), option.heightM === null ? "" : String(option.heightM)); }}>
              {label}
            </Button>;
          })}
        </div>}
        {loading ? <p role="status" className="text-sm text-[#514659]">{copy.loading}</p>
          : failed ? <p role="alert" className="text-sm text-rose-800">{copy.failed}</p>
            : sizes.length === 0 ? <p className="text-sm text-[#514659]">{copy.empty}</p> : null}
        <Button type="button" variant="ghost" size="sm" disabled={loading} onClick={onRetry}>{copy.retry}</Button>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm font-medium" htmlFor="existing-storage-area">{copy.area}
            <Input id="existing-storage-area" inputMode="decimal" value={area} aria-invalid={areaValue === null}
              aria-describedby="existing-storage-validation" onChange={event => onChange(event.target.value, height)} />
          </label>
          <label className="space-y-1 text-sm font-medium" htmlFor="existing-storage-height">{copy.height}
            <Input id="existing-storage-height" inputMode="decimal" value={height} aria-invalid={heightValue === null}
              aria-describedby="existing-storage-validation" onChange={event => onChange(area, event.target.value)} />
          </label>
        </div>
        <p id="existing-storage-validation" className={`text-sm ${invalid ? "text-rose-800" : "text-[#514659]"}`}>{copy.validation}</p>
      </>}

      {readOnly && <p className="text-sm text-[#514659]">
        {areaValue !== null ? `${formatter.format(areaValue)} m²` : (es ? "Área no registrada" : "Area not recorded")}
        {" · "}
        {heightValue !== null ? `${formatter.format(heightValue)} m ${es ? "de altura estimada" : "estimated height"}` : (es ? "Altura estimada no registrada" : "Estimated height not recorded")}
      </p>}

      <p className="text-xs leading-relaxed text-[#514659]">{es
        ? "Capacidad orientativa = área × altura estimada. No descuenta pasillos, huecos ni espacio ocupado; no es capacidad comercial ni garantiza acomodo físico."
        : "Directional capacity = area × estimated height. Aisles, gaps and occupied space are not deducted; this is not commercial capacity and does not guarantee physical fit."}</p>

      <div className={`grid gap-3 rounded-lg border p-3 sm:p-4 ${tones[result.tone].shell}`} data-testid="existing-storage-result" data-tone={result.tone} aria-live="polite" aria-atomic="true">
        <div className="flex items-start gap-3">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${tones[result.tone].icon}`}><ResultMark tone={result.tone} /></span>
          <div className="min-w-0">
            <h4 className="font-semibold">{copy.result}</h4>
            <p role="status" data-testid="existing-storage-fit" className="mt-1 text-sm font-medium">{summary}</p>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-current/15 pt-3 text-sm">
          <div><dt className="text-current/75">{copy.inventory}</dt><dd className="mt-0.5 font-semibold tabular-nums">{number(result.inventoryM3)}</dd></div>
          <div><dt className="text-current/75">{copy.capacity}</dt><dd className="mt-0.5 font-semibold tabular-nums">{number(result.capacityM3)}</dd></div>
        </dl>
        <div className="border-t border-current/15 pt-3">
          <p className="text-xs font-semibold uppercase tracking-wide">{copy.next}</p>
          <p data-testid="existing-storage-recommendation" className="mt-1 text-sm leading-relaxed">{nextStep}</p>
        </div>
        <p className="text-xs leading-relaxed">{es
          ? "Puedes continuar con la cotización de mudanza aunque esta estimación requiera revisión; no crea una intención de renta."
          : "You can continue with the moving quote even when this estimate needs review; it does not create rental intent."}</p>
        {assistedMode && <p className="text-xs leading-relaxed text-current/80">{es
          ? "Comparación para orientar la conversación con el cliente; confirme las medidas y el inventario."
          : "A conversation aid for the salesperson and customer; confirm measurements and inventory together."}</p>}
      </div>
    </section>
  );
}

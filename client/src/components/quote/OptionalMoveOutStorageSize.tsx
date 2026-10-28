import { useMemo, useState } from "react";
import { assessExistingStorage, normalizeReportedStorageSizes, positiveStorageMeasurement } from "@shared/existingStorageAssessment";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type StorageOption = { usableSizeM2?: unknown; heightM?: unknown; capacityM3?: unknown };
type Props = {
  isSpanish: boolean;
  optedIn: boolean;
  onOptInChange: (value: boolean) => void;
  area: string;
  height: string;
  onChange: (area: string, height: string) => void;
  inventoryVolume: number | null;
  options: StorageOption[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  readOnly?: boolean;
  assistedMode?: boolean;
};

const tones = {
  green: "border-emerald-300 bg-emerald-50 text-emerald-950",
  yellow: "border-amber-300 bg-amber-50 text-amber-950",
  red: "border-rose-300 bg-rose-50 text-rose-950",
} as const;

function ResultMark({ tone }: { tone: "green" | "yellow" | "red" }) {
  return tone === "green"
    ? <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="m5 12 4 4L19 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    : <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M12 8v5m0 4h.01M10.3 3.9 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3l-7.5-13a2 2 0 0 0-3.4 0Z" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

export function OptionalMoveOutStorageSize({
  isSpanish: es,
  optedIn,
  onOptInChange,
  area,
  height,
  onChange,
  inventoryVolume,
  options,
  loading,
  failed,
  onRetry,
  readOnly,
  assistedMode = false,
}: Props) {
  const formatter = new Intl.NumberFormat(es ? "es-MX" : "en-US", { maximumFractionDigits: 8 });
  const sizes = useMemo(() => normalizeReportedStorageSizes(options), [options]);
  const [selectedVariant, setSelectedVariant] = useState<string | null>(null);
  const areaValue = positiveStorageMeasurement(area);
  const heightValue = positiveStorageMeasurement(height);
  const areaInvalid = area.trim() !== "" && areaValue === null;
  const heightInvalid = height.trim() !== "" && heightValue === null;
  const result = assessExistingStorage(area, height, inventoryVolume, "out_of_storage");
  if (readOnly && !optedIn) return null;
  const formatVolume = (value: number | null) => value === null ? (es ? "No disponible" : "Unavailable") : `${formatter.format(value)} m³`;
  const copy = {
    prompt: assistedMode
      ? (es ? "¿El cliente conoce el tamaño de su bodega de origen?" : "Does the customer know their origin unit's size?")
      : (es ? "¿Quieres indicar el tamaño de tu bodega de origen?" : "Would you like to share your origin unit's size?"),
    help: assistedMode
      ? (es ? "Opcional. Confirma las medidas con el cliente para revisar su inventario de salida; pueden continuar sin este dato." : "Optional. Confirm measurements with the customer to review their moving inventory; the quote can continue without them.")
      : (es ? "Opcional. Ayuda a revisar tu inventario de salida; puedes continuar sin este dato." : "Optional. It helps review your moving inventory; you can continue without it."),
    yes: es ? "Sí, indicar tamaño" : "Yes, enter a size",
    no: es ? "Omitir este dato" : "Skip this information",
    sources: es
      ? "La consulta de tamaños de esta sucursal puede ser parcial. Elige una referencia o captura medidas confirmadas; no confirma la bodega ni disponibilidad. La altura reportada o calculada como capacidad ÷ área es editable."
      : "This branch's reported sizes may be partial. Choose a reference or enter confirmed measurements; this does not confirm the unit or its availability. Listed height, or height calculated as capacity ÷ area, is editable.",
    failed: es ? "No se pudieron consultar tamaños. Aún puedes capturar medidas confirmadas." : "Reported sizes could not be retrieved. You can still enter confirmed measurements.",
    loading: es ? "Consultando tamaños…" : "Checking reported sizes…",
    empty: es ? "No hay tamaños verificables en esta consulta. Puedes capturar medidas manualmente." : "No verifiable sizes were returned. You can enter measurements manually.",
    retry: es ? "Reintentar consulta" : "Retry size check",
    area: es ? "Área reportada (m²)" : "Reported area (m²)",
    height: es ? "Altura útil estimada (m), opcional" : "Estimated usable height (m), optional",
    validation: es ? "Si capturas un valor, debe ser un número mayor que cero. Área y altura pueden quedar vacías." : "Any entered value must be a number greater than zero. Area and height can be left blank.",
    heading: es ? "Revisión del inventario de salida" : "Move-out inventory review",
    inventory: es ? "Volumen estimado del inventario" : "Estimated inventory volume",
    capacity: es ? "Capacidad estimada de bodega" : "Estimated unit capacity",
  };

  const title = result.reason === "missing_area"
    ? (es ? "Falta confirmar el área de la bodega." : "The unit area still needs confirmation.")
    : result.reason === "missing_height"
      ? (es ? "Falta una altura estimada para comparar volúmenes." : "An estimated height is needed to compare volumes.")
      : result.reason === "missing_inventory"
        ? (es ? "Falta el volumen estimado del inventario." : "The estimated inventory volume is unavailable.")
        : result.reason === "missing_capacity"
          ? (es ? "No se pudo calcular una capacidad finita; revisa las medidas." : "A finite capacity could not be calculated; review the measurements.")
        : result.reason === "low_inventory"
          ? (es ? "El inventario declarado es bajo frente a la capacidad estimada." : "Declared inventory is low against the estimated capacity.")
          : result.reason === "above_capacity"
            ? (es ? "El volumen declarado supera la capacidad estimada." : "Declared volume is above the estimated capacity.")
            : result.reason === "near_capacity"
              ? (es ? "El inventario está cerca de la capacidad estimada." : "Inventory is close to the estimated capacity.")
              : (es ? "El volumen declarado está dentro de la capacidad estimada." : "Declared volume is within the estimated capacity.");

  const recommendation = result.reason === "missing_area"
    ? (es ? "Pregunta el área aproximada a la persona que conoce la bodega; no se infiere el dato." : "Ask the person familiar with the unit for its approximate area; do not infer the value.")
    : result.reason === "missing_height"
      ? (es ? "Si la conoces, confirma la altura útil aproximada. Revisa que las medidas estén en la cotización antes de guardarla." : "If known, confirm approximate usable height. Check that the measurements are in the quote before saving it.")
      : result.reason === "missing_inventory"
        ? (es ? "Revisen la lista de artículos; sin inventario estimado no se puede hacer esta comparación." : "Review the item list; without an estimated inventory, this comparison is unavailable.")
        : result.reason === "missing_capacity"
          ? (es ? "Verifica que el área y la altura sean correctas y que su producto sea finito." : "Check that area and height are correct and their product is finite.")
        : result.reason === "low_inventory"
          ? (es ? "Confirma si la bodega está parcialmente vacía, si solo se traslada parte del contenido o si faltan artículos por incluir; no se asume que esté llena. Menos de 25% es solo una guía de revisión, no una regla de capacidad." : "Confirm whether the unit is partly empty, only some contents are moving, or items are missing; do not assume it is full. Below 25% is review guidance only, not a capacity rule.")
          : result.reason === "above_capacity"
            ? (es ? "Revisa si el inventario y las medidas son correctos. Esta señal no infla el tamaño del camión." : "Review whether inventory and measurements are correct. This signal does not increase truck size.")
            : result.reason === "near_capacity"
              ? (es ? "Confirma que todos los artículos estén incluidos y revisa espacio ocupado. La referencia del 85% es solo una guía." : "Confirm all items are included and review occupied space. The 85% reference is guidance only.")
              : (es ? "Confirma si la bodega está parcialmente vacía y que el inventario incluya todo lo que se trasladará." : "Confirm whether the unit is partly empty and that inventory includes everything being moved.");

  const variantLabel = (option: { usableSizeM2: number; heightM: number | null; capacityM3: number | null }) => {
    const areaText = `${formatter.format(option.usableSizeM2)} m²`;
    if (option.heightM !== null && option.capacityM3 !== null) return `${areaText} · ${formatter.format(option.heightM)} m · ${formatter.format(option.capacityM3)} m³`;
    if (option.heightM !== null) return `${areaText} · ${formatter.format(option.heightM)} m`;
    if (option.capacityM3 !== null) return `${areaText} · ${formatter.format(option.capacityM3)} m³`;
    return `${areaText} · ${es ? "altura no indicada" : "height not listed"}`;
  };

  return (
    <section className="space-y-3 rounded-xl border border-[#4E2069]/20 bg-[#F7F1FA] p-3 sm:p-4" data-testid="optional-moveout-size">
      {!readOnly && <>
        <div>
          <h3 className="font-semibold text-[#35213F]">{copy.prompt}</h3>
          <p className="mt-1 text-sm leading-relaxed text-[#514659]">{copy.help}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant={optedIn ? "default" : "outline"} aria-pressed={optedIn} data-testid="moveout-size-opt-in" onClick={() => onOptInChange(true)}>{copy.yes}</Button>
          <Button type="button" variant={!optedIn ? "secondary" : "ghost"} aria-pressed={!optedIn} onClick={() => onOptInChange(false)}>{copy.no}</Button>
        </div>
      </>}

      {optedIn && <>
        {!readOnly && <>
          <p className="text-sm leading-relaxed text-[#514659]">{copy.sources}</p>
          {sizes.length > 0 && <div className="flex flex-wrap gap-2" aria-label={es ? "Tamaños reportados" : "Reported sizes"}>
            {sizes.map((option, index) => {
              const key = JSON.stringify(option);
              const matches = areaValue === option.usableSizeM2 && heightValue === option.heightM;
              const selected = matches && (selectedVariant === key || (selectedVariant === null
                && sizes.filter(size => size.usableSizeM2 === areaValue && size.heightM === heightValue).length === 1));
              const label = variantLabel(option);
              return <Button key={`${option.usableSizeM2}-${option.heightM}-${option.capacityM3}`} type="button" variant="outline" size="sm"
                className="h-auto min-h-9 whitespace-normal text-left" aria-pressed={selected}
                aria-label={`${label}${option.heightM === null && option.capacityM3 === null ? `, ${es ? "sin altura reportada" : "no height reported"}` : ""}`}
                data-testid={`moveout-size-option-${index}`}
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
            <label className="space-y-1 text-sm font-medium" htmlFor="moveout-size-area">{copy.area}
              <Input id="moveout-size-area" data-testid="moveout-size-area" inputMode="decimal" value={area}
                aria-invalid={areaInvalid} aria-describedby="moveout-size-validation"
                onChange={event => onChange(event.target.value, height)} />
            </label>
            <label className="space-y-1 text-sm font-medium" htmlFor="moveout-size-height">{copy.height}
              <Input id="moveout-size-height" data-testid="moveout-size-height" inputMode="decimal" value={height}
                aria-invalid={heightInvalid} aria-describedby="moveout-size-validation"
                onChange={event => onChange(area, event.target.value)} />
            </label>
          </div>
          <p id="moveout-size-validation" className={`text-sm ${areaInvalid || heightInvalid ? "text-rose-800" : "text-[#514659]"}`}>{copy.validation}</p>
        </>}

        {readOnly && <p className="text-sm text-[#514659]">
          {areaValue !== null ? `${formatter.format(areaValue)} m²` : (es ? "Área no registrada" : "Area not recorded")}
          {" · "}
          {heightValue !== null ? `${formatter.format(heightValue)} m ${es ? "de altura estimada" : "estimated height"}` : (es ? "Altura estimada no registrada" : "Estimated height not recorded")}
        </p>}

        <div className={`space-y-3 rounded-lg border p-3 sm:p-4 ${tones[result.tone]}`} data-testid="moveout-size-comparison" data-tone={result.tone} aria-live="polite" aria-atomic="true">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/60"><ResultMark tone={result.tone} /></span>
            <div>
              <h4 className="font-semibold">{copy.heading}</h4>
              <p role="status" className="mt-1 text-sm font-medium">{title}</p>
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-current/15 pt-3 text-sm">
            <div><dt className="text-current/75">{copy.inventory}</dt><dd className="mt-0.5 font-semibold tabular-nums">{formatVolume(result.inventoryM3)}</dd></div>
            <div><dt className="text-current/75">{copy.capacity}</dt><dd className="mt-0.5 font-semibold tabular-nums">{formatVolume(result.capacityM3)}</dd></div>
          </dl>
          <p className="border-t border-current/15 pt-3 text-sm leading-relaxed">{recommendation}</p>
          <p className="text-xs leading-relaxed text-current/80">{es
            ? "Se compara el inventario declarado con área × altura estimada, sin descontar pasillos ni huecos; no se evalúa un destino ni se garantiza acomodo. La bodega puede estar parcialmente vacía o se puede trasladar solo parte del contenido."
            : "Declared inventory is compared with area × estimated height, without subtracting aisles or gaps; this does not assess a destination or guarantee packing. The unit may be partly empty or only some contents may be moving."}</p>
          {assistedMode && <p className="text-xs font-medium leading-relaxed">{es
            ? "Confirma inventario y medidas con el cliente. El camión se define por el inventario y sus estimaciones de peso y volumen, no por el tamaño de la bodega."
            : "Confirm inventory and measurements with the customer. Truck choice is based on inventory and its estimated weight and volume, not unit size."}</p>}
        </div>
        {!assistedMode && <p className="text-sm leading-relaxed text-[#514659]">{es
          ? "La comparación es orientativa; el tamaño del camión se determina por los artículos y sus estimaciones de peso y volumen."
          : "This comparison is directional; truck size is determined by the items and their estimated weight and volume."}</p>}
      </>}
    </section>
  );
}

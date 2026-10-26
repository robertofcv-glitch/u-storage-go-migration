import { assessExistingStorage, positiveStorageMeasurement } from "@shared/existingStorageAssessment";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Props = {
  isSpanish: boolean;
  optedIn: boolean;
  onOptInChange: (value: boolean) => void;
  area: string;
  height: string;
  onChange: (area: string, height: string) => void;
  inventoryVolume: number | null;
  options: Array<{ usableSizeM2?: unknown; heightM?: unknown; capacityM3?: unknown }>;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  readOnly?: boolean;
};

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
}: Props) {
  if (readOnly && !optedIn) return null;

  const formatter = new Intl.NumberFormat(es ? "es-MX" : "en-US", { maximumFractionDigits: 2 });
  const sizes = options
    .map(option => ({
      area: positiveStorageMeasurement(option.usableSizeM2),
      height: positiveStorageMeasurement(option.heightM),
      capacity: positiveStorageMeasurement(option.capacityM3),
    }))
    .filter((option, index, all) => option.area !== null
      && all.findIndex(other => other.area === option.area) === index);
  const areaValue = positiveStorageMeasurement(area);
  const heightValue = positiveStorageMeasurement(height);
  const areaInvalid = area.trim() !== "" && areaValue === null;
  const heightInvalid = height.trim() !== "" && heightValue === null;
  const result = assessExistingStorage(area, height, inventoryVolume);

  const copy = {
    prompt: es ? "¿Quieres indicarnos el tamaño de tu bodega de origen?" : "Would you like to share your origin unit's size?",
    promptHelp: es
      ? "Opcional. Este dato ayuda a revisar el volumen para la mudanza de salida; puedes continuar sin él."
      : "Optional. This can help review volume for the move-out; you can continue without it.",
    yes: es ? "Sí, conozco el tamaño" : "Yes, I know the size",
    no: es ? "Continuar sin este dato" : "Continue without this information",
    sources: es
      ? "Estos tamaños provienen del listado de U-Storage para esta sucursal. La lista puede ser parcial; selecciona el que corresponda a tu bodega o captura otra medida. No confirma disponibilidad."
      : "These sizes come from U-Storage's listing for this branch. The list may be partial; choose the one matching your unit or enter another size. Availability is not confirmed.",
    failed: es
      ? "No se pudieron consultar los tamaños de la sucursal. Puedes capturar el área manualmente."
      : "Branch sizes could not be retrieved. You can enter the area manually.",
    loading: es ? "Consultando tamaños de la sucursal…" : "Checking branch sizes…",
    empty: es
      ? "No se encontraron tamaños verificables en esta consulta. Puedes capturar el área manualmente."
      : "No verifiable sizes were found in this check. You can enter the area manually.",
    retry: es ? "Reintentar consulta" : "Retry size check",
    areaLabel: es ? "Área de la bodega (m²)" : "Unit area (m²)",
    heightLabel: es ? "Altura estimada (m), opcional" : "Estimated height (m), optional",
    validation: es
      ? "Si capturas un valor, debe ser un número finito mayor que cero. El área puede quedar vacía; la altura es opcional."
      : "Any entered value must be a finite number greater than zero. Area may be left blank; height is optional.",
    volumeTitle: es ? "Revisión de volumen para la mudanza" : "Move-out volume review",
    inventoryLabel: es ? "Volumen estimado del inventario" : "Estimated inventory volume",
    unitLabel: es ? "Volumen estimado de la bodega" : "Estimated unit volume",
    unknown: es
      ? "No hay suficientes medidas para comparar. Si solo conoces el área, queda registrada; la altura es opcional y se necesita para estimar volumen."
      : "There are not enough measurements to compare. If you only know the area, it is recorded; height is optional and needed to estimate volume.",
    greater: es
      ? "El volumen del inventario supera esta estimación. Revisa tu inventario y las medidas de tu bodega para ayudarnos a elegir el camión adecuado. Puedes continuar con tu cotización."
      : "Inventory volume is above this estimate. Review your inventory and unit measurements to help us choose the right truck. You can continue with your quote.",
    within: es
      ? "El volumen del inventario está dentro de esta estimación. Revisa que el inventario incluya todo lo que vas a trasladar; esto no garantiza el acomodo físico."
      : "Inventory volume is within this estimate. Check that your inventory includes everything you are moving; this does not guarantee physical fit.",
    assumption: es
      ? "La estimación usa área × altura, sin descontar pasillos, huecos ni espacio ocupado. Esta comparación es solo una señal para revisar la mudanza de salida, no una garantía de capacidad."
      : "The estimate uses area × height, without subtracting aisles, gaps, or occupied space. This comparison is only a prompt to review the move-out, not a capacity guarantee.",
    truck: es
      ? "El tamaño de la bodega no determina el camión; la selección del camión se basa en el inventario y sus estimaciones de peso y volumen."
      : "Unit size does not determine the truck; truck selection is based on inventory and its weight and volume estimates.",
  };

  return (
    <section className="space-y-3 rounded-lg border border-[#4E2069]/25 bg-[#F7F1FA] p-4" data-testid="optional-moveout-size">
      {!readOnly && (
        <>
          <div>
            <h3 className="font-semibold">{copy.prompt}</h3>
            <p className="mt-1 text-sm leading-relaxed">{copy.promptHelp}</p>
          </div>
          {!optedIn ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" aria-pressed={false} data-testid="moveout-size-opt-in" onClick={() => onOptInChange(true)}>
                {copy.yes}
              </Button>
              <Button type="button" variant="ghost" aria-pressed={true} onClick={() => onOptInChange(false)}>
                {copy.no}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" aria-pressed={true} data-testid="moveout-size-opt-in" onClick={() => onOptInChange(true)}>
                {copy.yes}
              </Button>
              <Button type="button" variant="ghost" aria-pressed={false} onClick={() => onOptInChange(false)}>
                {copy.no}
              </Button>
            </div>
          )}
        </>
      )}

      {optedIn && (
        <>
          {!readOnly && (
            <>
              <p className="text-sm leading-relaxed">{copy.sources}</p>
              {sizes.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {sizes.map((option, index) => (
                    <Button
                      key={option.area}
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-pressed={areaValue === option.area}
                      data-testid={`moveout-size-option-${index}`}
                      onClick={() => {
                        const selectedHeight = option.height ?? (option.capacity && option.area ? option.capacity / option.area : null);
                        onChange(String(option.area), selectedHeight !== null && Number.isFinite(selectedHeight) && selectedHeight > 0 ? String(selectedHeight) : "");
                      }}
                    >
                      {formatter.format(option.area!)} m²
                    </Button>
                  ))}
                </div>
              )}
              {loading ? <p role="status" className="text-sm">{copy.loading}</p> : failed ? (
                <p role="alert" className="text-sm">{copy.failed}</p>
              ) : sizes.length === 0 ? (
                <p className="text-sm">{copy.empty}</p>
              ) : null}
              <Button type="button" variant="ghost" size="sm" disabled={loading} onClick={onRetry}>{copy.retry}</Button>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-sm font-medium" htmlFor="moveout-size-area">
                  {copy.areaLabel}
                  <Input
                    id="moveout-size-area"
                    data-testid="moveout-size-area"
                    inputMode="decimal"
                    value={area}
                    aria-invalid={areaInvalid}
                    aria-describedby="moveout-size-validation"
                    onChange={event => onChange(event.target.value, height)}
                  />
                </label>
                <label className="space-y-1 text-sm font-medium" htmlFor="moveout-size-height">
                  {copy.heightLabel}
                  <Input
                    id="moveout-size-height"
                    data-testid="moveout-size-height"
                    inputMode="decimal"
                    value={height}
                    aria-invalid={heightInvalid}
                    aria-describedby="moveout-size-validation"
                    onChange={event => onChange(area, event.target.value)}
                  />
                </label>
              </div>
              <p id="moveout-size-validation" className={`text-sm ${areaInvalid || heightInvalid ? "text-red-700" : "text-slate-600"}`}>
                {copy.validation}
              </p>
            </>
          )}

          {readOnly && (
            <p className="text-sm">
              {areaValue !== null ? `${formatter.format(areaValue)} m²` : (es ? "Área no registrada" : "Area not recorded")}
              {" · "}
              {heightValue !== null
                ? `${formatter.format(heightValue)} m ${es ? "de altura estimada" : "estimated height"}`
                : (es ? "Altura estimada no registrada" : "Estimated height not recorded")}
            </p>
          )}

          <section className="rounded-md border border-[#4E2069]/20 bg-white/70 p-3" data-testid="moveout-size-comparison" aria-live="polite">
            <h4 className="text-sm font-semibold">{copy.volumeTitle}</h4>
            <dl className="mt-2 space-y-2 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <dt>{copy.inventoryLabel}</dt>
                <dd className="font-semibold tabular-nums">
                  {result.inventoryM3 !== null ? `${formatter.format(result.inventoryM3)} m³` : (es ? "No disponible" : "Unavailable")}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt>{copy.unitLabel}</dt>
                <dd className="font-semibold tabular-nums">
                  {result.capacityM3 !== null ? `${formatter.format(result.capacityM3)} m³` : (es ? "No disponible" : "Unavailable")}
                </dd>
              </div>
            </dl>
            <p role="status" className="mt-3 border-t border-[#4E2069]/15 pt-2 text-sm font-medium">
              {result.status === "unknown" ? copy.unknown : result.status === "insufficient" ? copy.greater : copy.within}
            </p>
            <p className="mt-2 text-sm leading-relaxed">{copy.assumption}</p>
          </section>
          <p className="text-sm leading-relaxed">{copy.truck}</p>
        </>
      )}
    </section>
  );
}

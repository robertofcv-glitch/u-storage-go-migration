import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { assessExistingStorage, positiveStorageMeasurement } from "@shared/existingStorageAssessment";

type Props = {
  isSpanish: boolean;
  area: string;
  height: string;
  volume: number | null;
  options: Array<{ usableSizeM2?: unknown; heightM?: unknown; capacityM3?: unknown }>;
  loading: boolean;
  onChange: (area: string, height: string) => void;
  onRetry: () => void;
  readOnly?: boolean;
};

export function ExistingStorageAssessment({ isSpanish: es, area, height, volume, options, loading, onChange, onRetry, readOnly }: Props) {
  const result = assessExistingStorage(area, height, volume);
  const formatter = new Intl.NumberFormat(es ? "es-MX" : "en-US", { maximumFractionDigits: 2 });
  const sizes = options.filter((option, index, all) => positiveStorageMeasurement(option.usableSizeM2)
    && all.findIndex(other => other.usableSizeM2 === option.usableSizeM2 && other.heightM === option.heightM) === index);
  const invalid = !positiveStorageMeasurement(area) || !positiveStorageMeasurement(height);
  return <div className="space-y-3 rounded-lg border border-[#4E2069]/25 bg-[#F7F1FA] p-4" data-testid="existing-storage-assessment">
    <h3 className="font-semibold">{es ? "Bodega existente del cliente" : "Customer's existing unit"}</h3>
    {!readOnly && <>
      <p className="text-sm">{es
        ? "Selecciona un tamaño reportado por la consulta de esta sucursal o captura otro. La altura se precarga del listado o se calcula como capacidad ÷ área; verifícala o modifícala. No es un catálogo completo, ni confirma la bodega del cliente o su disponibilidad."
        : "Choose a size reported by this branch's scraped listing or enter another. Height is prefilled from the listing or calculated as capacity ÷ area; verify or overwrite it. This is not a complete catalog and does not confirm the customer's unit or its availability."}</p>
      <div className="flex flex-wrap gap-2">
        {sizes.map((option, index) => <Button key={index} type="button" variant="outline" size="sm" data-testid={`existing-storage-size-${index}`}
          onClick={() => {
            const size = positiveStorageMeasurement(option.usableSizeM2)!;
            const reportedHeight = positiveStorageMeasurement(option.heightM);
            const capacity = positiveStorageMeasurement(option.capacityM3);
            onChange(String(size), reportedHeight ? String(reportedHeight) : capacity ? String(capacity / size) : height);
          }}>{formatter.format(Number(option.usableSizeM2))} m²</Button>)}
      </div>
      {loading ? <p role="status">{es ? "Consultando tamaños…" : "Checking sizes…"}</p> : sizes.length === 0 && <p className="text-sm">{es ? "No hay tamaños verificables en la consulta. Captura el área y la altura estimada del cliente." : "No verifiable sizes were returned. Enter the customer's area and estimated height."}</p>}
      <Button type="button" variant="ghost" size="sm" disabled={loading} onClick={onRetry}>{es ? "Actualizar tamaños de la sucursal" : "Refresh branch sizes"}</Button>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm font-medium" htmlFor="existing-storage-area">{es ? "Área de la bodega del cliente (m²)" : "Customer's unit area (m²)"}
          <Input id="existing-storage-area" inputMode="decimal" value={area} aria-invalid={!positiveStorageMeasurement(area)} aria-describedby="existing-storage-validation"
            onChange={event => onChange(event.target.value, height)} /></label>
        <label className="space-y-1 text-sm font-medium" htmlFor="existing-storage-height">{es ? "Altura estimada de la bodega (m)" : "Estimated unit height (m)"}
          <Input id="existing-storage-height" inputMode="decimal" value={height} aria-invalid={!positiveStorageMeasurement(height)} aria-describedby="existing-storage-validation"
            onChange={event => onChange(area, event.target.value)} /></label>
      </div>
      <p id="existing-storage-validation" className={invalid ? "text-sm text-red-700" : "text-sm text-slate-600"}>{es
        ? "Captura área y altura como números finitos mayores que cero. Puedes modificar los valores del listado."
        : "Enter area and height as finite numbers greater than zero. Listing values can be overwritten."}</p>
    </>}
    {readOnly && <p>{positiveStorageMeasurement(area) ? `${formatter.format(Number(area))} m²` : (es ? "Área no registrada" : "Area not recorded")} · {positiveStorageMeasurement(height) ? `${formatter.format(Number(height))} m ${es ? "de altura estimada" : "estimated height"}` : (es ? "Altura estimada no registrada" : "Estimated height not recorded")}</p>}
    <p className="text-sm">{es
      ? "Supuesto: capacidad = área × altura estimada, sin descontar pasillos ni huecos. Verifica altura útil, forma, accesos, apilado y espacio ya ocupado con el cliente. No garantiza que los objetos quepan."
      : "Assumption: capacity = area × estimated height, with no allowance for aisles or gaps. Check usable height, shape, access, stacking and already occupied space with the customer. Physical fit is not guaranteed."}</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <section data-testid="existing-storage-result" className="rounded-md border border-[#4E2069]/20 bg-white/70 p-3">
        <h4 className="text-sm font-semibold">{es ? "Resultado" : "Result"}</h4>
        <dl className="mt-2 space-y-2 text-sm">
          <div className="flex items-baseline justify-between gap-3">
            <dt>{es ? "Inventario estimado" : "Estimated inventory"}</dt>
            <dd className="font-semibold tabular-nums">{result.inventoryM3 !== null ? `${formatter.format(result.inventoryM3)} m³` : (es ? "No disponible" : "Unavailable")}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt>{es ? "Capacidad estimada" : "Estimated capacity"}</dt>
            <dd className="font-semibold tabular-nums">{result.capacityM3 !== null ? `${formatter.format(result.capacityM3)} m³` : (es ? "No disponible" : "Unavailable")}</dd>
          </div>
        </dl>
        <p role="status" data-testid="existing-storage-fit" className={`mt-3 border-t border-[#4E2069]/15 pt-2 text-sm font-medium ${result.status === "insufficient" ? "text-amber-800" : ""}`}>
          {result.status === "unknown"
            ? (es ? "Estimación no disponible. No se asume inventario vacío ni que la bodega tenga capacidad suficiente." : "Estimate unavailable. Inventory is not assumed empty, and sufficient unit capacity is not assumed.")
            : result.status === "insufficient"
              ? (es ? "Espacio posiblemente insuficiente: el volumen estimado supera la capacidad estimada." : "Estimated volume exceeds estimated capacity; space may be insufficient.")
              : (es ? "El volumen estimado está dentro de la capacidad estimada; esto no confirma el acomodo físico." : "Estimated volume is within estimated capacity; this does not confirm physical fit.")}
        </p>
      </section>
      <section data-testid="existing-storage-recommendation" className="rounded-md border border-[#4E2069]/20 bg-white/70 p-3">
        <h4 className="text-sm font-semibold">{es ? "Recomendación para la conversación" : "Conversation guidance"}</h4>
        <p className="mt-2 text-sm leading-relaxed">
          {result.status === "unknown"
            ? (es
              ? "Solicita las medidas faltantes de área o altura y confirma el volumen del inventario con el cliente antes de valorar el espacio."
              : "Ask the customer for the missing area or height measurements and confirm their inventory volume before assessing the space.")
            : result.status === "insufficient"
              ? (es
                ? "Explora alternativas con el cliente, sin reservar otra bodega por defecto. Puedes continuar con la cotización de la mudanza."
                : "Discuss alternatives with the customer without defaulting to a new unit reservation. You can continue with the moving quote.")
              : (es
                ? "Verifica con el cliente la distribución física, altura útil, accesos, posibilidad de apilar y espacio ya ocupado. La estimación no garantiza que todo quepa."
                : "Verify the physical layout, usable height, access, stacking options and already occupied space with the customer. This estimate does not guarantee everything will fit.")}
        </p>
      </section>
    </div>
  </div>;
}

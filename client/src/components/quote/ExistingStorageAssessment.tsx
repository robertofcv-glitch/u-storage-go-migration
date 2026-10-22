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
    {readOnly && <p>{formatter.format(Number(area))} m² · {formatter.format(Number(height))} m {es ? "de altura estimada" : "estimated height"}</p>}
    <p className="text-sm">{es
      ? "Supuesto: capacidad = área × altura estimada, sin descontar pasillos ni huecos. Verifica altura útil, forma, accesos, apilado y espacio ya ocupado con el cliente. No garantiza que los objetos quepan."
      : "Assumption: capacity = area × estimated height, with no allowance for aisles or gaps. Check usable height, shape, access, stacking and already occupied space with the customer. Physical fit is not guaranteed."}</p>
    <p role="status" data-testid="existing-storage-fit" className={`text-sm font-medium ${result.status === "insufficient" ? "text-amber-800" : ""}`}>
      {result.status === "unknown"
        ? (es ? "Estimación de espacio no disponible: falta área, altura o volumen actual del inventario. No se considera inventario vacío." : "Space estimate unavailable: area, height or current inventory volume is missing. Inventory is not assumed empty.")
        : `${es ? "Inventario estimado" : "Estimated inventory"}: ${formatter.format(result.inventoryM3!)} m³ / ${es ? "capacidad estimada" : "estimated capacity"}: ${formatter.format(result.capacityM3!)} m³. ${result.status === "insufficient"
          ? (es ? "Espacio posiblemente insuficiente. Confirma alternativas con el cliente; puedes continuar la cotización sin reservar otra bodega." : "Space may be insufficient. Discuss alternatives with the customer; you can continue the moving quote without reserving another unit.")
          : (es ? "El volumen estimado está dentro de la capacidad estimada; confirma el acomodo físico." : "Estimated volume is within estimated capacity; confirm the physical layout.")}`}
    </p>
  </div>;
}

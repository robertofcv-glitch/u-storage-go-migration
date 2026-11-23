import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { InventoryEditor } from "@/components/quote/InventoryEditor";
import { ReviewInventoryConversation } from "@/components/quote/ReviewInventoryConversation";
import { TruckSizeNotice } from "@/components/quote/TruckSizeNotice";
import { serviceInventorySummary } from "@shared/serviceInventorySummary";

type Lang = "es" | "en";
type InventoryRow = { id: string; itemName: string; category: string | null; room: string | null; quantity: number; [key: string]: any };

async function readCatalog<T>(path: string, field: string): Promise<T[]> {
  const response = await fetch(path, { credentials: "include" });
  if (!response.ok) throw new Error(`No se pudo cargar el catálogo (${response.status}).`);
  const body = await response.json();
  const rows = Array.isArray(body) ? body : body?.[field];
  if (!Array.isArray(rows)) throw new Error("La respuesta del catálogo no tiene el formato esperado.");
  return rows;
}

export function ServiceWorkingInventory({
  quoteId, serviceId, accessKey, version, items, canEdit, chatBusy, lang, onItemsChange, onBusyChange,
}: {
  quoteId: string;
  serviceId: string;
  accessKey: string;
  version: number;
  items: InventoryRow[];
  canEdit: boolean;
  chatBusy: boolean;
  lang: Lang;
  onItemsChange: (items: InventoryRow[]) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const es = lang === "es";
  const live = useRef(true);
  const identity = `${accessKey}:${serviceId}`;
  const categoriesQuery = useQuery<any[]>({
    queryKey: ["/api/inventory-categories"],
    retry: false,
    queryFn: () => readCatalog("/api/inventory-categories", "categories"),
  });
  const trucksQuery = useQuery<any[]>({
    queryKey: ["/api/truck-types"],
    retry: false,
    queryFn: () => readCatalog("/api/truck-types", "trucks"),
  });

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      onBusyChange(false);
    };
  }, [identity, onBusyChange]);

  const summary = categoriesQuery.data
    ? serviceInventorySummary(items as any[], categoriesQuery.data, trucksQuery.data || [])
    : null;
  const articleCount = items.reduce((total, item) => total + (Number.isSafeInteger(item.quantity) && item.quantity > 0 ? item.quantity : 0), 0);
  const invalidQuantityCount = items.filter(item => !Number.isSafeInteger(item.quantity) || item.quantity <= 0).length;
  const catalogStatus = (query: typeof categoriesQuery, kind: string) => {
    if (query.isLoading) return <p data-testid={`service-inventory-${kind}-loading`} role="status" className="text-xs text-muted-foreground">
      {es ? "Cargando catálogo…" : "Loading catalog…"}
    </p>;
    if (query.isError) return <p data-testid={`service-inventory-${kind}-error`} role="alert" className="text-xs text-amber-800">
      {es ? `No se pudo cargar el catálogo de ${kind === "categories" ? "categorías" : "camiones"}. El inventario puede guardarse; esta estimación no está disponible.` : `Could not load the ${kind} catalog. Inventory can still be saved; this estimate is unavailable.`}
    </p>;
    return null;
  };

  return <div className="space-y-3" data-testid="service-working-inventory">
    {canEdit && <ReviewInventoryConversation
      key={identity}
      quoteId={quoteId}
      serviceId={serviceId}
      version={version}
      items={items}
      onChange={next => { if (live.current) onItemsChange(next); }}
      onBusyChange={busy => { if (live.current) onBusyChange(busy); }}
    />}
    <section className="space-y-3 rounded-lg border bg-muted/20 p-3" data-testid="service-inventory-summary" aria-live="polite">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">{es ? "Resumen del inventario" : "Inventory summary"}</h3>
        <span className="text-sm font-medium" data-testid="service-inventory-article-count">
          {articleCount}{invalidQuantityCount ? "+" : ""} {es ? "artículos" : "items"}
          {invalidQuantityCount > 0 && <span className="ml-1 text-xs font-normal text-amber-800">{es ? "(cantidad incompleta)" : "(incomplete quantity)"}</span>}
        </span>
      </div>
      {catalogStatus(categoriesQuery, "categories")}
      {catalogStatus(trucksQuery, "trucks")}
      {summary && <div className="grid gap-2 sm:grid-cols-2">
        <p data-testid="service-inventory-weight" className="rounded-md bg-background px-3 py-2 text-sm">
          <span className="font-medium">{es ? "Peso estimado" : "Estimated weight"}</span><br />
          {summary.load.weightComplete && summary.load.weightKg != null
            ? `~${summary.load.weightKg} kg`
            : es ? "Estimación incompleta" : "Estimate incomplete"}
        </p>
        <p data-testid="service-inventory-volume" className="rounded-md bg-background px-3 py-2 text-sm">
          <span className="font-medium">{es ? "Volumen estimado" : "Estimated volume"}</span><br />
          {summary.load.volumeComplete && summary.load.volumeM3 != null
            ? `~${summary.load.volumeM3} m³`
            : es ? "Estimación incompleta" : "Estimate incomplete"}
        </p>
      </div>}
      {summary && <div className="space-y-2 text-sm" data-testid="service-inventory-truck-summary">
        {summary.truckLabel
          ? <p>{es ? "Configuración de referencia" : "Reference configuration"}: <strong>{summary.truckCount ?? 1} × {summary.truckLabel}</strong></p>
          : <p className="text-muted-foreground">{es ? "No hay una configuración de camión disponible para comparar." : "No truck configuration is available for comparison."}</p>}
        <TruckSizeNotice evidence={summary.sizeConstraint} lang={lang} testId="service-working-truck-size-notice" />
        <p className="text-xs text-muted-foreground">
          {es ? "La comparación con el catálogo es orientativa; no confirma disponibilidad ni reserva un camión." : "Catalog comparison is indicative; it does not confirm availability or reserve a truck."}
        </p>
      </div>}
      {summary && <p className="text-xs text-muted-foreground" data-testid="service-inventory-estimate-basis">
        {es ? "Peso estimado por categoría; el volumen usa la mayor estimación entre la categoría y las medidas reales completas. Las medidas también se usan para revisar si cada artículo cabe." : "Weight is estimated by category; volume uses the larger of the category estimate and complete actual dimensions. Dimensions also determine whether each item fits."}
      </p>}
    </section>
    <InventoryEditor quoteId={quoteId} items={items.map(item => ({ ...item, quoteId }))} isLocked={!canEdit || chatBusy}
      draftMode onDraftItemsChange={onItemsChange} allowMeasurements defaultCollapsed={false} />
  </div>;
}

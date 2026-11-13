import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, ChevronDown, Loader2, Truck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import { formatQuantity } from "@shared/numberPresentation";

interface CityTruckType {
  id: string;
  name: string;
  nameEs: string;
  capacityTons: string;
  capacityKg: number;
  capacityM3: string | null;
  isActive: boolean | null;
}

interface TruckRateRow {
  truckTypeId: string;
  quotingEnabled: boolean;
}

function persistedRows(value: unknown): TruckRateRow[] {
  if (!Array.isArray(value) || value.some(row => !row || typeof row.truckTypeId !== "string" ||
    typeof row.quotingEnabled !== "boolean")) throw new Error("Invalid city configuration");
  return value;
}

interface CityTruckActivationMenuProps {
  cityId: string;
  cityName: string;
  onConfigurePrices: () => void;
}

export function CityTruckActivationMenu({
  cityId,
  cityName,
  onConfigurePrices,
}: CityTruckActivationMenuProps) {
  const { i18n } = useTranslation();
  const isSpanish = i18n.language === "es";
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState<Record<string, boolean>>({});
  const [pricedIds, setPricedIds] = useState<Set<string>>(new Set());
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadedCatalog, setLoadedCatalog] = useState<CityTruckType[]>([]);
  const requestId = useRef(0);

  const catalog = useMemo(
    () => [...loadedCatalog].sort((a, b) => (a.nameEs || a.name).localeCompare(b.nameEs || b.name)),
    [loadedCatalog],
  );
  const isDirty = catalog.some((truck) => (draft[truck.id] ?? false) !== (saved[truck.id] ?? false));
  const enabledCount = catalog.filter((truck) => truck.isActive && saved[truck.id]).length;

  const reload = async () => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setLoadError("");
    setSaveError("");
    setHasLoaded(false);
    try {
      const [response, catalogResponse] = await Promise.all([fetch(`/api/admin/cities/${cityId}/truck-pricing`, {
        credentials: "include",
        cache: "no-store",
      }), fetch("/api/admin/truck-types", { credentials: "include", cache: "no-store" })]);
      if (!response.ok || !catalogResponse.ok) throw new Error();
      const rows = persistedRows(await response.json());
      const freshCatalog: CityTruckType[] = await catalogResponse.json();
      if (!Array.isArray(freshCatalog) || freshCatalog.some(truck => !truck ||
        typeof truck.id !== "string" || typeof truck.name !== "string" || typeof truck.nameEs !== "string"))
        throw new Error();
      if (requestId.current !== currentRequest) return;
      setLoadedCatalog(freshCatalog);
      const nextPricedIds = new Set(rows.map((row) => row.truckTypeId));
      const nextSaved: Record<string, boolean> = {};
      freshCatalog.forEach((truck) => {
        const rate = rows.find((row) => row.truckTypeId === truck.id);
        // Preserve the saved city choice so an operator can explicitly turn a globally
        // disabled truck off; it cannot be enabled until the catalog gate is on.
        nextSaved[truck.id] = rate?.quotingEnabled === true;
      });
      setPricedIds(nextPricedIds);
      setSaved(nextSaved);
      setDraft(nextSaved);
      setHasLoaded(true);
    } catch {
      if (requestId.current === currentRequest) {
        setLoadError(isSpanish ? "No se pudo cargar la configuración guardada." : "Saved settings could not be loaded.");
      }
    } finally {
      if (requestId.current === currentRequest) setLoading(false);
    }
  };

  useEffect(() => {
    if (open) void reload();
    else requestId.current += 1;
    return () => { requestId.current += 1; };
    // Each opening deliberately fetches persisted values; drafts never cross city scopes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, cityId]);

  const save = async () => {
    if (!hasLoaded || !isDirty || saving) return;
    setSaving(true);
    setSaveError("");
    const payload = {
      selections: catalog
        .filter((truck) => pricedIds.has(truck.id) && draft[truck.id] !== saved[truck.id])
        .map((truck) => ({
          truckTypeId: truck.id,
          // Global catalog activation is a separate, authoritative gate.
          quotingEnabled: Boolean(draft[truck.id]),
        })),
    };
    try {
      const response = await fetch(`/api/admin/cities/${cityId}/truck-activation`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error();
      const rows = persistedRows(await response.json());
      const nextSaved: Record<string, boolean> = {};
      catalog.forEach((truck) => {
        const row = rows.find((item) => item.truckTypeId === truck.id);
        nextSaved[truck.id] = row?.quotingEnabled === true;
      });
      setSaved(nextSaved);
      setDraft(nextSaved);
      setPricedIds(new Set(rows.map((row) => row.truckTypeId)));
      toast({ title: isSpanish ? "Tipos de camión guardados" : "Truck types saved" });
    } catch {
      setSaveError(isSpanish
        ? "No se pudo confirmar el guardado. Tu selección sigue como borrador; reabre para verificar."
        : "Saving could not be confirmed. Your selection remains a draft; reopen to verify.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={value => { if (!saving) setOpen(value); }}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label={isSpanish ? `Tipos de camión para ${cityName}` : `Truck types for ${cityName}`}
          aria-haspopup="dialog"
          className="w-full sm:w-auto"
        >
          <Truck className="mr-1 h-4 w-4" />
          {isSpanish ? "Tipos de camión" : "Truck types"}
          {hasLoaded && <Badge variant="secondary" className="ml-2 px-1.5">{enabledCount}</Badge>}
          <ChevronDown className="ml-1 h-3.5 w-3.5 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side="bottom"
        className="w-[min(25rem,calc(100vw-1.5rem))] p-0"
        aria-label={isSpanish ? `Configuración de camiones: ${cityName}` : `Truck settings: ${cityName}`}
      >
        <div className="border-b bg-muted/35 px-4 py-3">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {isSpanish ? "Cotización por ciudad" : "City quote availability"}
          </p>
          <h3 className="mt-0.5 font-semibold">{cityName}</h3>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {isSpanish
              ? "Controla qué camiones se ofrecen para cotizar. No representa inventario ni reserva."
              : "Choose which trucks are offered for quotes. This is not inventory or a reservation."}
          </p>
        </div>

        {loading || (!hasLoaded && !loadError) ? (
          <div className="space-y-3 p-4" aria-live="polite" aria-label={isSpanish ? "Cargando configuración" : "Loading settings"}>
            {[0, 1, 2].map((item) => <div key={item} className="h-14 animate-pulse rounded-md bg-muted" />)}
          </div>
        ) : loadError ? (
          <div className="p-4" role="alert">
            <p className="flex items-start gap-2 text-sm text-destructive"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{loadError}</p>
            <Button size="sm" variant="outline" className="mt-3" onClick={() => void reload()}>
              {isSpanish ? "Reintentar" : "Retry"}
            </Button>
          </div>
        ) : (
          <>
            <div className="max-h-[min(52dvh,26rem)] overflow-y-auto p-2" role="group" aria-label={isSpanish ? "Selección de camiones" : "Truck selection"}>
              {catalog.map((truck) => {
                const priced = pricedIds.has(truck.id);
                const globallyEnabled = Boolean(truck.isActive);
                const isBlocked = !priced || !globallyEnabled;
                const name = isSpanish ? truck.nameEs || truck.name : truck.name || truck.nameEs;
                return (
                  <div key={truck.id} className={`flex items-start gap-3 rounded-md px-2.5 py-3 ${isBlocked ? "bg-muted/35" : "hover:bg-muted/55"}`}>
                    <Checkbox
                      id={`city-truck-${cityId}-${truck.id}`}
                      checked={Boolean(draft[truck.id])}
                      disabled={saving || (!priced && !draft[truck.id]) || (!globallyEnabled && !draft[truck.id])}
                      onCheckedChange={(checked) => {
                        setDraft((current) => ({ ...current, [truck.id]: checked === true && globallyEnabled && priced }));
                        setSaveError("");
                      }}
                      aria-describedby={`truck-state-${cityId}-${truck.id}`}
                      className="mt-1"
                    />
                    <div className="min-w-0 flex-1">
                      <label
                        htmlFor={`city-truck-${cityId}-${truck.id}`}
                        className={`flex cursor-pointer flex-wrap items-center gap-2 text-sm font-medium ${isBlocked ? "cursor-not-allowed text-muted-foreground" : ""}`}
                      >
                        <span>{name}</span>
                        <Badge variant="outline" className="font-normal">
                          {formatQuantity(truck.capacityTons, isSpanish ? "es" : "en")} t · {formatQuantity(truck.capacityKg, isSpanish ? "es" : "en")} kg
                          {truck.capacityM3 && ` · ${formatQuantity(truck.capacityM3, isSpanish ? "es" : "en")} m³`}
                        </Badge>
                      </label>
                      <div id={`truck-state-${cityId}-${truck.id}`} className="mt-1 text-xs text-muted-foreground">
                        {!globallyEnabled
                          ? (isSpanish ? "Bloqueado: Camiones desactivado en el catálogo" : "Blocked: disabled in the global truck catalog")
                          : !priced
                             ? (isSpanish ? "Configura precios antes de activar." : "Configure prices before enabling.")
                             : draft[truck.id]
                               ? (isSpanish ? "Seleccionado para cotizar" : "Selected for quotes")
                               : (isSpanish ? "No se ofrece para cotizar; conserva sus tarifas." : "Not offered for quotes; rates are retained.")}
                      </div>
                      {!globallyEnabled && draft[truck.id] && (
                        <p className="mt-1 text-xs text-amber-700">
                          {isSpanish ? "No se puede activar hasta habilitarlo en Camiones." : "Enable it in Truck Types before this city can offer it."}
                        </p>
                      )}
                       {!priced && (
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="mt-0.5 h-auto px-0 py-0 text-xs"
                          onClick={() => {
                            setOpen(false);
                            onConfigurePrices();
                          }}
                        >
                          {isSpanish ? "Configurar precios" : "Configure prices"}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
              {catalog.length === 0 && (
                <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                  {isSpanish ? "No hay tipos de camión en el catálogo." : "No truck types are in the catalog."}
                </p>
              )}
            </div>
            <div className="space-y-2 border-t bg-muted/20 p-3">
              <p className="min-h-4 text-xs text-muted-foreground" aria-live="polite">
                {saveError || (isDirty
                  ? (isSpanish ? "Cambios sin guardar" : "Unsaved changes")
                  : (isSpanish ? "Configuración guardada" : "Settings saved"))}
              </p>
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="outline" onClick={() => setDraft(saved)} disabled={!isDirty || saving}>
                  {isSpanish ? "Descartar" : "Discard"}
                </Button>
                <Button type="button" onClick={() => void save()} disabled={!hasLoaded || !isDirty || saving}>
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                  {saving ? (isSpanish ? "Guardando…" : "Saving…") : (isSpanish ? "Guardar selección" : "Save selection")}
                </Button>
              </div>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

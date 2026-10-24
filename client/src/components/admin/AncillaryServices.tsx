import { useEffect, useRef, useState } from "react";
import type { AncillaryService as SharedAncillaryService } from "@shared/ancillaryServices";
import { canonicalAncillaryIds } from "@shared/ancillaryServices";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, Loader2, Plus, RefreshCw, Save, Settings2, Archive, ChevronDown, Trash2 } from "lucide-react";
import { ancillaryBreakdown } from "@shared/ancillaryServices";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export type AncillaryService = SharedAncillaryService;

type CatalogResponse = { addOns: AncillaryService[]; ready: boolean; readiness?: {
  ready?: boolean;
  missingRequirements: string[]; aliasConflicts: string[]; potentialDuplicateLegacyIds: string[];
} };
const blank = (): Omit<AncillaryService, "id" | "version"> => ({
  identity: `service-${crypto.randomUUID().slice(0, 8)}`, name: "", nameEs: "", description: "", descriptionEs: "",
  active: true, customerVisible: true, sortOrder: 0, pricingMode: "review",
  currency: "MXN", fixedAmount: null, legacyFlag: null, percentageRate: null, items: [],
});
export function AncillaryServicePicker({ ids, onChange, isSpanish, legacyFlags, onAvailabilityChange, onCatalogLoaded, retainedLabels = {}, quantities = {}, onQuantitiesChange }: {
  retainedLabels?: Record<string, { name: string; nameEs: string }>;
  quantities?: Record<string, Record<string, number>>;
  onQuantitiesChange?: (quantities: Record<string, Record<string, number>>) => void;
  ids: string[];
  onChange: (ids: string[], catalog: AncillaryService[]) => void;
  isSpanish: boolean;
  legacyFlags?: string[];
  onAvailabilityChange?: (state: { loading: boolean; error: boolean; missing: boolean }) => void;
  onCatalogLoaded?: (catalog: AncillaryService[]) => void;
}) {
  const initialFlagsRestored = useRef(false);
  const onAvailabilityRef = useRef(onAvailabilityChange);
  const onChangeRef = useRef(onChange);
  const onCatalogLoadedRef = useRef(onCatalogLoaded);
  onAvailabilityRef.current = onAvailabilityChange;
  onChangeRef.current = onChange;
  onCatalogLoadedRef.current = onCatalogLoaded;
  const legacyFlagKey = legacyFlags?.join("|") || "";
  const idKey = ids.join("|");
  const catalog = useQuery<CatalogResponse>({
    queryKey: ["/api/addons"],
    queryFn: async () => {
      const response = await fetch("/api/addons", { credentials: "include" });
      if (!response.ok) throw new Error("Catalog unavailable");
      return response.json();
    },
    retry: 1,
  });
  const items = catalog.data?.addOns || [];
  const visibleItems = items.filter(item => item.active && item.customerVisible);
  const unavailableItemServiceIds = ids.filter(id => {
    const service = items.find(item => item.id === id);
    if (!service || service.pricingMode !== "catalog") return false;
    const activeIds = new Set((service.items || []).filter(row => row.active).map(row => row.id));
    return Object.keys(quantities[id] || {}).some(itemId => !activeIds.has(itemId));
  });
  const missing = [...new Set([
    ...ids.filter(id => !visibleItems.some(item => item.id === id)),
    ...unavailableItemServiceIds,
  ])];
  useEffect(() => {
    onAvailabilityRef.current?.({ loading: catalog.isLoading, error: catalog.isError, missing: missing.length > 0 });
  }, [catalog.isLoading, catalog.isError, missing.length]);
  useEffect(() => {
    if (catalog.data) onCatalogLoadedRef.current?.(items);
  }, [catalog.data, items]);
  useEffect(() => {
    if (!catalog.data) return;
    const flags = initialFlagsRestored.current || legacyFlags === undefined ? [] : legacyFlagKey.split("|").filter(Boolean);
    const restoredIds = items.filter(item => item.legacyFlag && flags.includes(item.legacyFlag)).map(item => item.id);
    initialFlagsRestored.current = true;
    const currentIds = idKey.split("|").filter(Boolean);
    const canonicalIds = canonicalAncillaryIds([...currentIds, ...restoredIds], items);
    if (canonicalIds.join("|") !== idKey) onChangeRef.current(canonicalIds, items);
  }, [catalog.data, idKey, items, legacyFlagKey]);
  const toggle = (id: string, selected: boolean) => {
    const nextIds = selected ? [...new Set([...ids, id])] : ids.filter(value => value !== id);
    onChange(nextIds, items);
    if (!selected) {
      const nextQuantities = { ...quantities };
      delete nextQuantities[id];
      onQuantitiesChange?.(nextQuantities);
    }
  };
  const setQuantity = (serviceId: string, itemId: string, rawValue: string) => {
    const quantity = Math.min(9999, Math.max(0, Math.floor(Number(rawValue) || 0)));
    const serviceQuantities = { ...(quantities[serviceId] || {}) };
    if (quantity === 0) delete serviceQuantities[itemId];
    else serviceQuantities[itemId] = quantity;
    const next = { ...quantities };
    if (Object.keys(serviceQuantities).length) next[serviceId] = serviceQuantities;
    else delete next[serviceId];
    onQuantitiesChange?.(next);
  };
  const itemAmount = (service: AncillaryService, row: NonNullable<AncillaryService["items"]>[number], quantity: number) => {
    if (quantity < 1 || row.unitPrice == null) return null;
    try {
      const line = ancillaryBreakdown([{ ...service, items: [row] }], service.currency, "0", {}, {
        [service.id]: { [row.id]: quantity },
      }).lines[0];
      return line?.amount ?? null;
    } catch { return null; }
  };
  const serviceAmount = (service: AncillaryService) => {
    const serviceQuantities = Object.fromEntries(Object.entries(quantities[service.id] || {}).filter(([, amount]) => amount > 0));
    if (!Object.keys(serviceQuantities).length) return null;
    try {
      return ancillaryBreakdown([service], service.currency, "0", {}, { [service.id]: serviceQuantities }).lines[0]?.amount ?? null;
    } catch { return null; }
  };
  if (catalog.isLoading) return <div className="rounded-xl border border-[#ddd4e2] bg-white p-4" aria-live="polite">
    <div className="h-4 w-40 animate-pulse rounded bg-[#eee8f0]" /><div className="mt-3 h-16 animate-pulse rounded bg-[#f7f3f8]" />
  </div>;
  if (catalog.isError) return <div role="alert" className="rounded-xl border border-[#e6b4ac] bg-[#fff8f6] p-4 text-sm text-[#8e352c]">
    <div className="flex items-center gap-2 font-semibold"><AlertCircle className="h-4 w-4" />{isSpanish ? "No pudimos cargar los servicios adicionales." : "Additional services could not be loaded."}</div>
    <p className="mt-1">{isSpanish ? "Tus selecciones se conservan. Reintenta antes de continuar o enviar tu solicitud." : "Your selections are preserved. Please retry before continuing or submitting your request."}</p>
    <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => catalog.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{isSpanish ? "Reintentar" : "Retry"}</Button>
  </div>;
  return <div className="space-y-3">
     {!catalog.data?.ready && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
       {isSpanish
         ? "Los servicios activos siguen disponibles; los precios pendientes deberán configurarse antes de emitir una oferta."
         : "Active services remain available; pending prices must be configured before a final offer is issued."}
    </div>}
    {!!missing.length && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
       <p className="font-semibold">{isSpanish ? "Hay servicios o artículos guardados que ya no están disponibles. Retíralos para continuar; no se eliminaron automáticamente." : "Some saved services or items are no longer available. Remove them to continue; they were not discarded automatically."}</p>
       <div className="mt-2 flex flex-wrap gap-2">{missing.map(id => {
         const item = items.find(entry => entry.id === id);
         const label = item ? (isSpanish ? item.nameEs || item.name : item.name) : (isSpanish ? retainedLabels[id]?.nameEs : retainedLabels[id]?.name) || id;
         return <Button key={id} type="button" variant="outline" size="sm" onClick={() => toggle(id, false)}>{label} · {isSpanish ? "Quitar servicio y cantidades" : "Remove service and quantities"}</Button>;
       })}</div>
    </div>}
    <div className="grid gap-3 sm:grid-cols-2">
        {visibleItems.map(item => {
        const name = isSpanish ? item.nameEs || item.name : item.name;
        const description = isSpanish ? item.descriptionEs || item.description : item.description;
        const selected = ids.includes(item.id);
         const selectedQuantities = Object.values(quantities[item.id] || {}).reduce((sum, count) => sum + count, 0);
         const total = item.pricingMode === "catalog" ? serviceAmount(item) : null;
         return <div key={item.id} className={`rounded-xl border p-4 transition-colors ${selected ? "border-[#4e2069] bg-[#f7f1f8]" : "border-[#ddd4e2] bg-white hover:border-[#a899b1]"}`}>
           <div className="flex items-start gap-3">
             <Checkbox aria-label={name} checked={selected} onCheckedChange={checked => toggle(item.id, checked === true)} />
             <span className="min-w-0 flex-1">
               <span className="font-semibold text-[#24152e]">{name}</span>
               {description && <span className="mt-1 block text-sm text-[#6d6075]">{description}</span>}
               <span className="mt-2 block text-xs font-medium text-[#6d6075]">
              {item.pricingMode === "fixed" && item.fixedAmount != null
                ? `${item.currency} ${Number(item.fixedAmount).toLocaleString(isSpanish ? "es-MX" : "en-US", { minimumFractionDigits: 2 })} · ${isSpanish ? "cargo fijo" : "fixed charge"}`
                : item.pricingMode === "percentage"
                  ? `${item.percentageRate}% · ${isSpanish ? "del subtotal base" : "of base subtotal"}`
                  : item.pricingMode === "catalog" ? (isSpanish ? "Artículos con precio por unidad" : "Priced catalog items")
                    : isSpanish ? "Precio pendiente de configurar" : "Price pending configuration"}
               </span>
             </span>
           </div>
           {selected && item.pricingMode === "catalog" && <div className="mt-3 space-y-2">
             {(item.items || []).filter(row => row.active).map(row => {
               const quantity = Math.min(9999, Math.max(0, quantities[item.id]?.[row.id] || 0));
               const lineAmount = itemAmount(item, row, quantity);
               return <div key={row.id} className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-x-3 gap-y-1 rounded-lg bg-white/80 px-2.5 py-2 text-xs sm:grid-cols-[minmax(0,1fr)_5rem_auto]">
                 <span className="min-w-0">{isSpanish ? row.nameEs || row.name : row.name}<span className="ml-1 text-[#756a7b]">{row.unitPrice == null ? (isSpanish ? "Precio pendiente de configurar" : "Price pending configuration") : `${item.currency} ${row.unitPrice}`}</span></span>
                 <Input aria-label={`${isSpanish ? "Cantidad" : "Quantity"}: ${row.name}`} className="h-8 w-20 bg-white" type="number" min="0" max="9999" step="1" value={quantity} onChange={event => setQuantity(item.id, row.id, event.target.value)} />
                 <span className="col-span-2 text-right text-[#6d6075] sm:col-span-1">{lineAmount == null ? (row.unitPrice == null && quantity > 0 ? (isSpanish ? "Precio pendiente de configurar" : "Price pending configuration") : "—") : `${item.currency} ${Number(lineAmount).toLocaleString(isSpanish ? "es-MX" : "en-US", { minimumFractionDigits: 2 })}`}</span>
               </div>;
             })}
             <p className="flex justify-between border-t border-[#e8e0e8] pt-2 text-xs font-semibold text-[#4e2069]">
               <span>{isSpanish ? "Total seleccionado" : "Selected total"} · {selectedQuantities}</span>
               <span>{total == null ? (selectedQuantities ? (isSpanish ? "Precio pendiente de configurar" : "Price pending configuration") : "—") : `${item.currency} ${Number(total).toLocaleString(isSpanish ? "es-MX" : "en-US", { minimumFractionDigits: 2 })}`}</span>
             </p>
           </div>}
         </div>;
      })}
    </div>
    <p className="text-xs text-[#6d6075]">{isSpanish ? "La estimación base excluye servicios adicionales. Los servicios a solicitud nunca significan que sean gratuitos." : "The base estimate excludes add-ons. Request-only services are never implied to be free."}</p>
  </div>;
}

export function AdminAncillaryServices({ isSpanish }: { isSpanish: boolean }) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<Omit<AncillaryService, "id" | "version"> | (AncillaryService & { expectedVersion?: number })>(blank());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [showHistorical, setShowHistorical] = useState(false);
  const [confirmRetire, setConfirmRetire] = useState<AncillaryService | null>(null);
  const query = useQuery<CatalogResponse>({
    queryKey: ["/api/admin/addons"],
    queryFn: async () => {
      const response = await fetch("/api/admin/addons", { credentials: "include" });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || `Request failed (${response.status})`);
      return response.json();
    },
  });
  const readinessCheck = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/admin/addons/readiness", { credentials: "include" });
      if (!response.ok) throw new Error(isSpanish ? "No se pudo verificar la configuración. Revisa el acceso al destino y reintenta; no se hicieron cambios." : "Setup could not be checked. Verify target access and retry; no changes were made.");
      return response.json() as Promise<NonNullable<CatalogResponse["readiness"]>>;
    },
  });
  const save = useMutation({
    mutationFn: async () => {
      const { id, version, expectedVersion, itemQuantities: _itemQuantities, ...config } = draft as AncillaryService & { expectedVersion?: number };
       if (!config.nameEs?.trim()) throw new Error(isSpanish ? "Ingresa el nombre del servicio en español." : "Enter the service name in Spanish.");
      if (!Number.isInteger(config.sortOrder) || config.sortOrder < 0) throw new Error(isSpanish ? "El orden debe ser un entero de cero o mayor." : "Order must be a non-negative integer.");
      if (config.pricingMode === "fixed" && (!config.fixedAmount || !/^\d{1,8}(\.\d{1,2})?$/.test(config.fixedAmount) || Number(config.fixedAmount) <= 0)) throw new Error(isSpanish ? "Ingresa un importe fijo positivo con máximo dos decimales." : "Enter a positive fixed amount with at most two decimals.");
       if (config.pricingMode === "percentage" && (!config.percentageRate || !/^\d{1,3}(\.\d{1,4})?$/.test(config.percentageRate) || Number(config.percentageRate) <= 0 || Number(config.percentageRate) > 100)) throw new Error(isSpanish ? "Ingresa un porcentaje entre 0 y 100." : "Enter a percentage from 0 to 100.");
       if (config.pricingMode === "catalog" && !(config.items || []).length) throw new Error(isSpanish ? "Agrega al menos un artículo al catálogo." : "Add at least one catalog item.");
       if (config.pricingMode === "catalog" && (config.items || []).some(item => !item.nameEs?.trim())) throw new Error(isSpanish ? "Cada artículo necesita un nombre en español." : "Every catalog item needs a Spanish name.");
       const translationResponse = await fetch("/api/admin/addons/translate", {
         method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
         body: JSON.stringify({
           serviceId: editingId, expectedVersion: editingId ? (draft as AncillaryService).version : undefined,
           source: { name: config.nameEs.trim(), description: config.descriptionEs?.trim() || "",
             items: (config.items || []).map(item => ({ id: item.id, name: item.nameEs.trim() })) },
         }),
       });
       if (!translationResponse.ok) throw new Error((await translationResponse.json().catch(() => null))?.message ||
         (isSpanish ? "No se pudo traducir. No se guardaron cambios; reintenta." : "Translation failed. Nothing was saved; please retry."));
       const english = await translationResponse.json() as {
         name: string; description: string; items: { id: string; name: string }[];
       };
       const payload = {
         ...config,
         name: english.name, nameEs: config.nameEs.trim(),
         description: english.description, descriptionEs: config.descriptionEs?.trim() || "",
         items: config.items?.map(item => ({ ...item, nameEs: item.nameEs.trim(),
           name: english.items.find(row => row.id === item.id)?.name || "" })),
         fixedAmount: config.pricingMode === "fixed" ? config.fixedAmount : null,
         percentageRate: config.pricingMode === "percentage" ? config.percentageRate : null,
       };
      const response = await fetch(editingId ? `/api/admin/addons/${editingId}` : "/api/admin/addons", {
        method: editingId ? "PATCH" : "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingId ? { ...payload, expectedVersion: (draft as AncillaryService).version } : payload),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || `Request failed (${response.status})`);
      return response.json();
    },
    onSuccess: () => {
      setMessage({ ok: true, text: isSpanish ? "Configuración guardada." : "Configuration saved." });
      setDraft(blank()); setEditingId(null);
      void client.invalidateQueries({ queryKey: ["/api/admin/addons"] });
      void client.invalidateQueries({ queryKey: ["/api/addons"] });
    },
    onError: error => setMessage({ ok: false, text: (error as Error).message }),
  });
  const startEdit = (item: AncillaryService) => { setDraft({ ...item }); setEditingId(item.id); setMessage(null); };
  const setField = (key: string, value: unknown) => setDraft(current => ({ ...current, [key]: value }));
  const setItem = (id: string, key: string, value: unknown) => setDraft(current => ({
    ...current, items: ((current as AncillaryService).items || []).map(row => row.id === id ? { ...row, [key]: value } : row),
  }));
  const addItem = () => setDraft(current => ({ ...current, items: [...((current as AncillaryService).items || []), {
    id: `item-${crypto.randomUUID().slice(0, 10)}`, name: "", nameEs: "", unitPrice: null, active: true,
  }] }));
  const retire = useMutation({
    mutationFn: async (item: AncillaryService) => {
      const payload: any = { ...item, active: false, customerVisible: false };
      delete payload.id;
      delete payload.version;
      delete payload.itemQuantities;
      delete payload.retired;
      const response = await fetch(`/api/admin/addons/${item.id}`, {
        method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, expectedVersion: item.version }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || `Request failed (${response.status})`);
      return response.json();
    },
    onSuccess: (saved: AncillaryService) => {
      setDraft(saved);
      setEditingId(saved.id);
      setConfirmRetire(null);
      void client.invalidateQueries({ queryKey: ["/api/admin/addons"] });
      void client.invalidateQueries({ queryKey: ["/api/addons"] });
    },
    onError: error => setMessage({ ok: false, text: (error as Error).message }),
  });
  const catalogReady = query.data?.ready === true && query.data.readiness?.ready !== false;
  const canEdit = query.isSuccess && catalogReady && !query.isFetching;
  return <Card className="border-[#4e2069]/15 bg-[#fffdfa]">
    <CardHeader className="border-b border-[#4e2069]/10 bg-[#f7f1f8]">
      <CardTitle className="flex items-center gap-2 text-[#24152e]"><Settings2 className="h-5 w-5 text-[#ff6c00]" />{isSpanish ? "Servicios adicionales" : "Add-on services"}</CardTitle>
      <CardDescription>{isSpanish ? "Escribe los nombres y descripciones solo en español. La versión en inglés se genera automáticamente al guardar. Las cotizaciones y ofertas anteriores conservan su texto." : "Write names and descriptions in Spanish only. English is generated automatically when you save. Previous quotes and offers retain their saved text."}</CardDescription>
    </CardHeader>
    <CardContent className="space-y-5 p-4 sm:p-5">
      {query.isSuccess && <div role="status" className={`rounded-xl border p-4 text-sm ${catalogReady ? "border-emerald-300 bg-emerald-50 text-emerald-950" : "border-amber-300 bg-amber-50 text-amber-950"}`}>
        <p className="font-semibold">{catalogReady
          ? (isSpanish ? "Catálogo listo para configurar" : "Catalog ready to configure")
          : (isSpanish ? "Falta activar la configuración del catálogo" : "Catalog setup needs activation")}</p>
        {!catalogReady && <p className="mt-1">{isSpanish
          ? "Los clientes pueden solicitar los cuatro servicios, pero todavía no puedes guardar cambios ni configurar precios aquí. Falta completar la configuración de esta base de datos. Esto no borra cotizaciones ni servicios anteriores."
          : "Customers can request the four services, but you cannot save changes or configure prices here yet. Setup for this database must be completed. This does not delete quotes or previous services."}</p>}
        {!catalogReady && <details className="mt-3">
        <summary className="cursor-pointer font-medium">{isSpanish ? "Detalles de configuración" : "Setup details"}</summary>
        {!!query.data?.readiness?.missingRequirements.length && <div className="mt-2"><b>{isSpanish ? "Requisitos pendientes:" : "Missing requirements:"}</b><ul className="list-inside list-disc break-all">{query.data.readiness.missingRequirements.map(item => <li key={item}>{item}</li>)}</ul></div>}
        {!!query.data?.readiness?.aliasConflicts.length && <p className="mt-2 break-all">{isSpanish ? "IDs con vínculos en conflicto:" : "Conflicting alias IDs:"} {query.data.readiness.aliasConflicts.join(", ")}</p>}
        {!!query.data?.readiness?.potentialDuplicateLegacyIds.length && <p className="mt-2 break-all">{isSpanish ? "IDs sin clasificar para revisar posibles duplicados (no son equivalencias confirmadas):" : "Unclassified IDs to review for potential duplicates (not confirmed equivalents):"} {query.data.readiness.potentialDuplicateLegacyIds.join(", ")}</p>}
        <p className="mt-2">{isSpanish ? "Procedimiento para el operador: docs/ancillary-services-rollout.md. No se aprueban importes de ejemplo ni cambios a ofertas enviadas." : "Operator procedure: docs/ancillary-services-rollout.md. Sample prices are not approved and sent offers remain unchanged."}</p>
        </details>}
        <Button type="button" variant="outline" size="sm" className="mt-3" disabled={query.isFetching} onClick={() => query.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{isSpanish ? "Verificar de nuevo (solo lectura)" : "Check again (read-only)"}</Button>
      </div>}
      {query.isLoading && <div className="space-y-3"><div className="h-16 animate-pulse rounded-lg bg-[#f1ebf2]" /><div className="h-16 animate-pulse rounded-lg bg-[#f1ebf2]" /></div>}
      {query.isError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
        <p>{isSpanish ? "No pudimos cargar el catálogo. Esto no es modo de compatibilidad; los cambios están bloqueados." : "The catalog could not be loaded. This is not compatibility mode; changes are blocked."}</p>
        <p className="mt-1">{(query.error as Error).message}</p>
        <Button variant="outline" size="sm" className="mt-2" onClick={() => query.refetch()}>{isSpanish ? "Reintentar" : "Retry"}</Button>
        <Button variant="outline" size="sm" className="ml-2 mt-2" disabled={readinessCheck.isPending} onClick={() => readinessCheck.mutate()}>{isSpanish ? "Comprobar configuración (solo lectura)" : "Check setup (read-only)"}</Button>
        {readinessCheck.data && <div className="mt-3">
          <p>{isSpanish ? "Resultado del diagnóstico (no habilita cambios):" : "Setup diagnostic result (does not enable changes):"}</p>
          <ul className="list-inside list-disc break-all">{[...readinessCheck.data.missingRequirements, ...readinessCheck.data.aliasConflicts].map((item, index) => <li key={index}>{item}</li>)}</ul>
          <p>{isSpanish ? "Pide al operador revisar docs/ancillary-services-rollout.md para este destino; reintenta cargar el catálogo después de resolver la causa." : "Ask the operator to review docs/ancillary-services-rollout.md for this target; retry loading the catalog after resolving the cause."}</p>
        </div>}
        {readinessCheck.error && <p className="mt-2">{(readinessCheck.error as Error).message}</p>}
      </div>}
      <div className="grid gap-3 md:grid-cols-[1.2fr_1fr]">
        <div className="space-y-2">
          <div className="flex items-center justify-between"><h3 className="text-sm font-bold text-[#24152e]">{isSpanish ? "Catálogo" : "Catalog"}</h3><Badge variant="outline">{query.data?.addOns.length || 0}</Badge></div>
           <div className="flex flex-wrap items-center justify-between gap-2">
             <span className="text-xs text-[#6d6075]">{isSpanish ? "Los servicios inactivos se ocultan de la lista operativa." : "Inactive services are hidden from the working list."}</span>
             <Button type="button" variant="ghost" size="sm" onClick={() => setShowHistorical(value => !value)}><Archive className="mr-1 h-3.5 w-3.5" />{showHistorical ? (isSpanish ? "Ocultar historial" : "Hide history") : (isSpanish ? "Mostrar historial" : "Show history")}</Button>
           </div>
           {(query.data?.addOns || []).filter(item => showHistorical || (item.active && !item.retired)).map(item => <button key={item.id} type="button" onClick={() => startEdit(item)} className={`w-full rounded-xl border p-3 text-left ${editingId === item.id ? "border-[#4e2069] bg-[#f7f1f8]" : "border-[#ddd4e2] bg-white hover:bg-[#fbf9fc]"}`}>
            <span className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">{isSpanish ? item.nameEs : item.name}</span><span className="flex gap-1">{item.active ? <Badge className="bg-emerald-700">{isSpanish ? "Activo" : "Active"}</Badge> : <Badge variant="secondary">{isSpanish ? "Inactivo" : "Inactive"}</Badge>}{item.customerVisible && <Badge variant="outline">{isSpanish ? "Visible" : "Visible"}</Badge>}</span></span>
             <span className="mt-1 block text-xs text-[#6d6075]">{item.pricingMode === "fixed" ? `${item.currency} ${item.fixedAmount}` : item.pricingMode === "percentage" ? `${item.percentageRate}%` : item.pricingMode === "catalog" ? (isSpanish ? "Catálogo" : "Catalog") : isSpanish ? "Pendiente / a solicitud" : "Pending / by request"} · #{item.sortOrder}</span>
          </button>)}
          {query.isSuccess && !query.data?.addOns.length && <div className="rounded-xl border border-dashed p-6 text-center text-sm text-[#6d6075]">{isSpanish ? "Aún no hay servicios configurados." : "No services configured yet."}</div>}
        </div>
        <fieldset disabled={!canEdit || save.isPending} className="min-w-0 space-y-3 rounded-xl border border-[#ddd4e2] bg-white p-4">
          <div className="flex items-center justify-between"><h3 className="font-bold text-[#24152e]">{editingId ? (isSpanish ? "Editar servicio" : "Edit service") : (isSpanish ? "Nuevo servicio" : "New service")}</h3>{editingId && <Button variant="ghost" size="sm" onClick={() => { setDraft(blank()); setEditingId(null); }}>{isSpanish ? "Nuevo" : "New"}</Button>}</div>
            <div><Label htmlFor="addon-name-es">{isSpanish ? "Nombre del servicio" : "Service name (Spanish)"}</Label><Input id="addon-name-es" lang="es" disabled={!query.data?.ready} value={draft.nameEs || ""} onChange={event => setField("nameEs", event.target.value)} placeholder="Ej. Protección especial" /></div>
            <div><Label htmlFor="addon-description-es">{isSpanish ? "Descripción (opcional)" : "Description in Spanish (optional)"}</Label><Textarea id="addon-description-es" lang="es" disabled={!query.data?.ready} rows={3} value={draft.descriptionEs || ""} onChange={event => setField("descriptionEs", event.target.value)} /></div>
           <div className="grid gap-2 sm:grid-cols-2"><div><Label htmlFor="addon-pricing-mode">{isSpanish ? "Base de precio" : "Pricing basis"}</Label><Select disabled={!query.data?.ready} value={draft.pricingMode} onValueChange={value => setField("pricingMode", value)}><SelectTrigger id="addon-pricing-mode"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="review">{isSpanish ? "Pendiente · confirmar en revisión" : "Pending · confirm during review"}</SelectItem><SelectItem value="fixed">{isSpanish ? "Precio fijo" : "Fixed price"}</SelectItem><SelectItem value="percentage">{isSpanish ? "Porcentaje del subtotal base" : "Percentage of base subtotal"}</SelectItem><SelectItem value="catalog">{isSpanish ? "Catálogo por artículo" : "Item catalog"}</SelectItem></SelectContent></Select></div>
             {draft.pricingMode === "fixed" && <div><Label htmlFor="addon-fixed-amount">{isSpanish ? "Precio fijo" : "Fixed price"}</Label><Input id="addon-fixed-amount" disabled={!query.data?.ready} inputMode="decimal" value={draft.fixedAmount || ""} onChange={event => setField("fixedAmount", event.target.value)} /></div>}
             {draft.pricingMode === "percentage" && <div><Label htmlFor="addon-percentage">{isSpanish ? "Porcentaje (%)" : "Rate (%)"}</Label><Input id="addon-percentage" disabled={!query.data?.ready} inputMode="decimal" value={draft.percentageRate || ""} onChange={event => setField("percentageRate", event.target.value)} /></div>}
           </div>
           {draft.pricingMode === "catalog" && <div className="space-y-2 rounded-lg border border-[#e8e0e8] p-3">
             <div className="flex items-center justify-between"><p className="text-sm font-semibold">{isSpanish ? "Artículos" : "Catalog items"}</p><Button type="button" variant="outline" size="sm" onClick={addItem}><Plus className="mr-1 h-3.5 w-3.5" />{isSpanish ? "Agregar" : "Add item"}</Button></div>
              {((draft as AncillaryService).items || []).map((item, index) => <div key={item.id} className="grid grid-cols-1 items-end gap-2 rounded-md bg-[#faf8fa] p-2 sm:grid-cols-[1fr_90px_auto_32px]">
                <div><Label htmlFor={`addon-item-name-${index}`} className="text-[10px]">{isSpanish ? "Nombre del artículo" : "Item name (Spanish)"}</Label><Input id={`addon-item-name-${index}`} lang="es" className="h-8" value={item.nameEs || ""} onChange={event => setItem(item.id, "nameEs", event.target.value)} placeholder="Ej. Caja chica" /></div>
               <div><Label className="text-[10px]">{isSpanish ? "Precio / ud." : "Unit price"}</Label><Input className="h-8" inputMode="decimal" value={item.unitPrice || ""} onChange={event => setItem(item.id, "unitPrice", event.target.value || null)} placeholder="—" /></div>
               <label className="mb-2 flex items-center gap-1 text-[10px]"><Checkbox checked={item.active} onCheckedChange={value => setItem(item.id, "active", value === true)} />{isSpanish ? "Activo" : "Active"}</label>
               <Button type="button" variant="ghost" size="icon" aria-label={isSpanish ? `Quitar artículo ${index + 1}` : `Remove item ${index + 1}`} onClick={() => setDraft(current => ({ ...current, items: ((current as AncillaryService).items || []).filter(row => row.id !== item.id) }))}><Trash2 className="h-4 w-4" /></Button>
             </div>)}
           </div>}
           <div className="grid gap-2 sm:grid-cols-2"><div><Label htmlFor="addon-currency">{isSpanish ? "Moneda" : "Currency"}</Label><Select disabled={!query.data?.ready} value={draft.currency} onValueChange={value => setField("currency", value)}><SelectTrigger id="addon-currency"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="MXN">MXN</SelectItem><SelectItem value="USD">USD</SelectItem></SelectContent></Select></div><div><Label htmlFor="addon-sort-order">{isSpanish ? "Orden / disponibilidad" : "Order / availability"}</Label><Input id="addon-sort-order" disabled={!query.data?.ready} type="number" min="0" value={draft.sortOrder} onChange={event => setField("sortOrder", Number(event.target.value))} /></div></div>
           <label className="flex items-center justify-between rounded-lg border border-[#e8e0e8] px-3 py-2 text-sm">
             <span><span className="block font-semibold">{isSpanish ? "Disponible para nuevas solicitudes" : "Available for new requests"}</span><span className="text-xs text-[#6d6075]">{isSpanish ? "Retirar lo oculta sin borrar el historial." : "Retirement hides the service without deleting history."}</span></span>
             <Checkbox checked={draft.active} disabled={!query.data?.ready} onCheckedChange={value => {
               if (value === true) { setField("active", true); setField("customerVisible", true); }
               else if (editingId) setConfirmRetire(draft as AncillaryService);
               else setField("active", false);
             }} />
           </label>
           {confirmRetire && <div role="alertdialog" aria-modal="true" className="rounded-lg border border-[#d7a9a0] bg-[#fff8f6] p-3 text-sm"><p className="font-semibold">{isSpanish ? "¿Retirar este servicio?" : "Retire this service?"}</p><p className="mt-1">{isSpanish ? "Dejará de estar activo y visible para clientes. El historial se conserva." : "It will become inactive and hidden from customers. History is preserved."}</p><div className="mt-3 flex gap-2"><Button type="button" variant="outline" size="sm" onClick={() => setConfirmRetire(null)}>{isSpanish ? "Cancelar" : "Cancel"}</Button><Button type="button" variant="destructive" size="sm" disabled={retire.isPending} onClick={() => retire.mutate(confirmRetire)}>{retire.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}{isSpanish ? "Confirmar retiro" : "Confirm retirement"}</Button></div></div>}
           <p className="text-xs text-muted-foreground">{isSpanish
             ? "Los números menores aparecen primero. Los precios fijos, porcentajes y artículos se calculan desde esta configuración; los precios pendientes no se interpretan como gratuitos y bloquean la oferta final."
             : "Lower numbers appear first. Fixed prices, percentages, and item prices are calculated from this configuration; pending prices are never treated as free and block final offers."}</p>
          {message && <p role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-emerald-800" : "text-red-800"}`}>{message.ok && <Check className="mr-1 inline h-4 w-4" />}{message.text}</p>}
           <Button className="w-full" disabled={!canEdit || save.isPending} onClick={() => { setMessage(null); save.mutate(); }}>{save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : editingId ? <Save className="mr-2 h-4 w-4" /> : <Plus className="mr-2 h-4 w-4" />}{editingId ? (isSpanish ? "Guardar configuración completa" : "Save full configuration") : (isSpanish ? "Crear servicio" : "Create service")}</Button>
        </fieldset>
      </div>
    </CardContent>
  </Card>;
}

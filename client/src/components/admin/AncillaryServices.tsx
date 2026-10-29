import { useEffect, useRef, useState } from "react";
import { formatQuantity, formatAmount } from "@shared/numberPresentation";
import type { AncillaryService as SharedAncillaryService } from "@shared/ancillaryServices";
import { canonicalAncillaryIds, hasAncillaryPrice, needsAncillaryActivationPrice } from "@shared/ancillaryServices";
import { customerAncillaryChoices } from "@shared/claraAncillary";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { AlertCircle, Check, Loader2, Plus, RefreshCw, Save, Settings2, Archive, Trash2, GripVertical } from "lucide-react";
import { ancillaryBreakdown } from "@shared/ancillaryServices";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { SortableServiceRow } from "./AncillarySortableRow";

export type AncillaryService = SharedAncillaryService;

type CatalogResponse = { addOns: AncillaryService[]; ready: boolean; readiness?: {
  ready?: boolean;
  missingRequirements: string[]; aliasConflicts: string[]; potentialDuplicateLegacyIds: string[];
} };
const blank = (): Omit<AncillaryService, "id" | "version"> => ({
  identity: `service-${crypto.randomUUID().slice(0, 8)}`, name: "", nameEs: "", description: "", descriptionEs: "",
  active: false, customerVisible: false, sortOrder: 0, pricingMode: "review",
  currency: "MXN", fixedAmount: null, legacyFlag: null, percentageRate: null, items: [],
});
export function AncillaryServicePicker({ ids, onChange, isSpanish, legacyFlags, onAvailabilityChange, onCatalogLoaded, retainedLabels = {}, quantities = {}, onQuantitiesChange, currency }: {
  currency?: string;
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
   const visibleItems = customerAncillaryChoices({ ready: catalog.data?.ready === true, addOns: items }, currency);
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
     {visibleItems.length > 0 && !catalog.data?.ready && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
       {isSpanish
          ? "Solo se muestran servicios activos con precios configurados."
          : "Only active services with configured prices are shown."}
    </div>}
    {!!missing.length && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
       <p className="font-semibold">{isSpanish ? "Hay servicios o artículos guardados que ya no están disponibles. Retíralos para continuar; no se eliminaron automáticamente." : "Some saved services or items are no longer available. Remove them to continue; they were not discarded automatically."}</p>
       <div className="mt-2 flex flex-wrap gap-2">{missing.map(id => {
         const item = items.find(entry => entry.id === id);
         const label = item ? (isSpanish ? item.nameEs || item.name : item.name) : (isSpanish ? retainedLabels[id]?.nameEs : retainedLabels[id]?.name) || id;
         return <Button key={id} type="button" variant="outline" size="sm" onClick={() => toggle(id, false)}>{label} · {isSpanish ? "Quitar servicio y cantidades" : "Remove service and quantities"}</Button>;
       })}</div>
    </div>}
    {visibleItems.length === 0 ? <p role="status" data-testid="ancillary-services-empty" className="rounded-xl border border-[#ddd4e2] bg-white p-4 text-sm text-[#6d6075]">
      {isSpanish ? "Por el momento no hay servicios adicionales para ofrecer." : "There are no additional services available at the moment."}
    </p> : <div className="grid gap-3 sm:grid-cols-2">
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
                ? `${item.currency} ${formatAmount(item.fixedAmount, isSpanish ? "es" : "en")} · ${isSpanish ? "cargo fijo" : "fixed charge"}`
                : item.pricingMode === "percentage"
                  ? `${formatQuantity(item.percentageRate, isSpanish ? "es" : "en")}% · ${isSpanish ? "del subtotal base" : "of base subtotal"}`
                  : item.pricingMode === "catalog" ? (isSpanish ? "Artículos con precio por unidad" : "Priced catalog items")
                    : isSpanish ? "Precio pendiente de configurar" : "Price pending configuration"}
               </span>
             </span>
           </div>
           {selected && item.pricingMode === "catalog" && <div className="mt-3 space-y-2">
              {selectedQuantities === 0 && <p role="status" className="text-sm font-medium text-amber-900">
                {isSpanish ? "Falta elegir artículos y cantidades para completar este servicio." : "Choose items and quantities to complete this service."}
              </p>}
             {(item.items || []).filter(row => row.active).map(row => {
               const quantity = Math.min(9999, Math.max(0, quantities[item.id]?.[row.id] || 0));
               const lineAmount = itemAmount(item, row, quantity);
               return <div key={row.id} className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-x-3 gap-y-1 rounded-lg bg-white/80 px-2.5 py-2 text-xs sm:grid-cols-[minmax(0,1fr)_5rem_auto]">
                 <span className="min-w-0">{isSpanish ? row.nameEs || row.name : row.name}<span className="ml-1 text-[#756a7b]">{row.unitPrice == null ? (isSpanish ? "Precio pendiente de configurar" : "Price pending configuration") : `${item.currency} ${row.unitPrice}`}</span></span>
                 <Input aria-label={`${isSpanish ? "Cantidad" : "Quantity"}: ${row.name}`} className="h-8 w-20 bg-white" type="number" min="0" max="9999" step="1" value={quantity} onChange={event => setQuantity(item.id, row.id, event.target.value)} />
                 <span className="col-span-2 text-right text-[#6d6075] sm:col-span-1">{lineAmount == null ? (row.unitPrice == null && quantity > 0 ? (isSpanish ? "Precio pendiente de configurar" : "Price pending configuration") : "—") : `${item.currency} ${formatAmount(lineAmount, isSpanish ? "es" : "en")}`}</span>
               </div>;
             })}
             <p className="flex justify-between border-t border-[#e8e0e8] pt-2 text-xs font-semibold text-[#4e2069]">
               <span>{isSpanish ? "Total seleccionado" : "Selected total"} · {selectedQuantities}</span>
               <span>{total == null ? (selectedQuantities ? (isSpanish ? "Precio pendiente de configurar" : "Price pending configuration") : "—") : `${item.currency} ${formatAmount(total, isSpanish ? "es" : "en")}`}</span>
             </p>
           </div>}
         </div>;
      })}
    </div>}
    {visibleItems.length > 0 && <p className="text-xs text-[#6d6075]">{isSpanish ? "La estimación base excluye servicios adicionales. Los servicios a solicitud nunca significan que sean gratuitos." : "The base estimate excludes add-ons. Request-only services are never implied to be free."}</p>}
  </div>;
}

export function AdminAncillaryServices({ isSpanish }: { isSpanish: boolean }) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<Omit<AncillaryService, "id" | "version"> | (AncillaryService & { expectedVersion?: number })>(blank());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [showHistorical, setShowHistorical] = useState(false);
  const [orderedIds, setOrderedIds] = useState<string[] | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [overDragId, setOverDragId] = useState<string | null>(null);
  const query = useQuery<CatalogResponse>({
    queryKey: ["/api/admin/addons"],
    queryFn: async () => {
      const response = await fetch("/api/admin/addons", { credentials: "include" });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || `Request failed (${response.status})`);
      return response.json();
    },
  });
  const workingServices = (query.data?.addOns || []).filter(item => !item.retired);
  const visibleServices = (query.data?.addOns || []).filter(item => showHistorical || !item.retired);
  const workingById = new Map(workingServices.map(service => [service.id, service]));
  const orderedWorkingServices = orderedIds
    ? [...orderedIds.map(id => workingById.get(id)).filter((item): item is AncillaryService => !!item),
      ...workingServices.filter(item => !orderedIds.includes(item.id))]
    : workingServices;
  const historicalServices = visibleServices.filter(item => item.retired);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  useEffect(() => {
    if (editingId || isCreating) return;
    const first = query.data?.addOns.find(item => !item.retired);
    if (first) { setDraft({ ...first }); setEditingId(first.id); }
  }, [query.data, editingId, isCreating]);
  const startNew = () => { setIsCreating(true); setDraft({ ...blank(), sortOrder: Math.max(0, ...workingServices.map(service => service.sortOrder)) + 1 }); setEditingId(null); setMessage(null); };
  const save = useMutation({
    mutationFn: async () => {
      const { id, version, expectedVersion, itemQuantities: _itemQuantities, ...config } = draft as AncillaryService & { expectedVersion?: number };
       if (!config.nameEs?.trim()) throw new Error(isSpanish ? "Ingresa el nombre del servicio en español." : "Enter the service name in Spanish.");
       if (needsAncillaryActivationPrice(config, query.data?.addOns.find(item => item.id === editingId)))
         throw new Error(isSpanish ? "Configura un precio válido antes de activar el servicio. Para quitar su precio, desactívalo primero." : "Configure a valid price before enabling this service. Disable it before removing its price.");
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
    onSuccess: (result: { addOn: AncillaryService }) => {
      setMessage({ ok: true, text: isSpanish ? "Configuración guardada." : "Configuration saved." });
      setDraft({ ...result.addOn }); setEditingId(result.addOn.id); setIsCreating(false);
      void client.invalidateQueries({ queryKey: ["/api/admin/addons"] });
      void client.invalidateQueries({ queryKey: ["/api/addons"] });
    },
    onError: error => setMessage({ ok: false, text: (error as Error).message }),
  });
  const reorder = useMutation({
    mutationFn: async (services: AncillaryService[]) => {
      const response = await fetch("/api/admin/addons/reorder", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ services: services.map(service => ({ id: service.id, expectedVersion: service.version })) }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message ||
        (isSpanish ? "No se pudo guardar el orden." : "Could not save the order."));
      return response.json() as Promise<CatalogResponse>;
    },
    onSuccess: (result, submittedServices) => {
      client.setQueryData<CatalogResponse>(["/api/admin/addons"], old => ({ ...old, ...result }));
      setDraft(current => {
        if (!("id" in current)) return current;
        const submitted = submittedServices.find(service => service.id === current.id);
        const saved = result.addOns.find(service => service.id === current.id);
        if (!submitted || !saved || current.version !== submitted.version) return current;
        return {
          ...current,
          version: saved.version,
          sortOrder: current.sortOrder === submitted.sortOrder ? saved.sortOrder : current.sortOrder,
        };
      });
      setOrderedIds(null);
      setMessage({ ok: true, text: isSpanish ? "Orden actualizado." : "Order updated." });
      void client.invalidateQueries({ queryKey: ["/api/addons"] });
    },
    onError: error => {
      setOrderedIds(null);
      setMessage({ ok: false, text: `${isSpanish ? "No se pudo guardar el orden. Se restauró el orden anterior." : "Could not save the order. The previous order was restored."} ${(error as Error).message}` });
    },
  });
  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragId(null);
    setOverDragId(null);
    const { active, over } = event;
    if (!over || active.id === over.id || !canEdit || save.isPending || reorder.isPending) return;
    const current = orderedWorkingServices;
    const from = current.findIndex(service => service.id === active.id);
    const to = current.findIndex(service => service.id === over.id);
    if (from < 0 || to < 0 || from === to) return;
    const next = arrayMove(current, from, to);
    setOrderedIds(next.map(service => service.id));
    setMessage(null);
    reorder.mutate(next);
  };
  const startEdit = (item: AncillaryService) => { setIsCreating(false); setDraft({ ...item }); setEditingId(item.id); setMessage(null); };
  const setField = (key: string, value: unknown) => setDraft(current => ({ ...current, [key]: value }));
  const setItem = (id: string, key: string, value: unknown) => setDraft(current => ({
    ...current, items: ((current as AncillaryService).items || []).map(row => row.id === id ? { ...row, [key]: value } : row),
  }));
  const addItem = () => setDraft(current => ({ ...current, items: [...((current as AncillaryService).items || []), {
    id: `item-${crypto.randomUUID().slice(0, 10)}`, name: "", nameEs: "", unitPrice: null, active: true,
  }] }));
  const catalogReady = query.data?.ready === true && query.data.readiness?.ready !== false;
  const canEdit = query.isSuccess && catalogReady && !query.isFetching;
  return <Card className="border-[#4e2069]/15 bg-[#fffdfa]">
    <CardHeader className="border-b border-[#4e2069]/10 bg-[#f7f1f8]">
      <CardTitle className="flex items-center gap-2 text-[#24152e]"><Settings2 className="h-5 w-5 text-[#ff6c00]" />{isSpanish ? "Servicios adicionales" : "Add-on services"}</CardTitle>
    </CardHeader>
    <CardContent className="space-y-5 p-4 sm:p-5">
      {query.isSuccess && !catalogReady && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
        <p className="font-semibold">{isSpanish ? "No se pueden guardar cambios en este momento" : "Changes cannot be saved right now"}</p>
        <p className="mt-1">{isSpanish
          ? "Hay un problema con la configuración del catálogo. Tus servicios y cotizaciones anteriores se conservan; los cambios están bloqueados hasta resolverlo."
          : "There is a problem with the catalog configuration. Your existing services and quotes are preserved; changes are blocked until it is resolved."}</p>
        <details className="mt-3">
        <summary className="cursor-pointer font-medium">{isSpanish ? "Detalles de configuración" : "Setup details"}</summary>
        {!!query.data?.readiness?.missingRequirements.length && <div className="mt-2"><b>{isSpanish ? "Requisitos pendientes:" : "Missing requirements:"}</b><ul className="list-inside list-disc break-all">{query.data.readiness.missingRequirements.map(item => <li key={item}>{item}</li>)}</ul></div>}
        {!!query.data?.readiness?.aliasConflicts.length && <p className="mt-2 break-all">{isSpanish ? "IDs con vínculos en conflicto:" : "Conflicting alias IDs:"} {query.data.readiness.aliasConflicts.join(", ")}</p>}
        {!!query.data?.readiness?.potentialDuplicateLegacyIds.length && <p className="mt-2 break-all">{isSpanish ? "IDs sin clasificar para revisar posibles duplicados (no son equivalencias confirmadas):" : "Unclassified IDs to review for potential duplicates (not confirmed equivalents):"} {query.data.readiness.potentialDuplicateLegacyIds.join(", ")}</p>}
        <p className="mt-2">{isSpanish ? "Procedimiento para el operador: docs/ancillary-services-rollout.md. No se aprueban importes de ejemplo ni cambios a ofertas enviadas." : "Operator procedure: docs/ancillary-services-rollout.md. Sample prices are not approved and sent offers remain unchanged."}</p>
        </details>
        <Button type="button" variant="outline" size="sm" className="mt-3" disabled={query.isFetching} onClick={() => query.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{isSpanish ? "Reintentar" : "Retry"}</Button>
      </div>}
      {query.isLoading && <div className="space-y-3"><div className="h-16 animate-pulse rounded-lg bg-[#f1ebf2]" /><div className="h-16 animate-pulse rounded-lg bg-[#f1ebf2]" /></div>}
      {query.isError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
        <p>{isSpanish ? "No pudimos cargar el catálogo. Reintenta para continuar; no se hicieron cambios." : "The catalog could not be loaded. Retry to continue; nothing was changed."}</p>
        <p className="mt-1">{(query.error as Error).message}</p>
        <Button variant="outline" size="sm" className="mt-2" onClick={() => query.refetch()}>{isSpanish ? "Reintentar" : "Retry"}</Button>
      </div>}
      <div className="grid gap-3 md:grid-cols-[1.2fr_1fr]">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2"><h3 className="text-sm font-bold text-[#24152e]">{isSpanish ? "Catálogo" : "Catalog"}</h3><Badge variant="outline" data-testid="ancillary-catalog-count">{visibleServices.length}</Badge></div><Button type="button" variant="outline" size="sm" disabled={!canEdit || save.isPending || reorder.isPending || !!activeDragId} onClick={startNew}><Plus className="mr-1 h-4 w-4" />{isSpanish ? "Agregar servicio" : "Add service"}</Button></div>
           <div className="flex flex-wrap items-center justify-between gap-2">
             <span className="text-xs text-[#6d6075]">{isSpanish ? "Activa o desactiva servicios para nuevas cotizaciones." : "Enable or disable services for new quotes."}</span>
              <Button type="button" variant="ghost" size="sm" disabled={reorder.isPending || !!activeDragId} onClick={() => setShowHistorical(value => !value)}><Archive className="mr-1 h-3.5 w-3.5" />{showHistorical ? (isSpanish ? "Ocultar historial" : "Hide history") : (isSpanish ? "Mostrar historial" : "Show history")}</Button>
           </div>
             {orderedWorkingServices.length > 0 && <div className="rounded-xl bg-[#fffdfa]" data-testid="ancillary-sortable-list">
               <p id="ancillary-reorder-help" className="mb-1 flex items-center gap-2 px-1 text-xs text-[#6d6075]">
                <GripVertical className="h-4 w-4 shrink-0" aria-hidden="true" />
                 {isSpanish ? "Arrastra para reordenar. Se guarda automáticamente." : "Drag to reorder. Changes save automatically."}
              </p>
               <p id="ancillary-reorder-keyboard-help" className="sr-only">
                 {isSpanish
                   ? "Para reordenar con el teclado, presiona Espacio para levantar el servicio, usa las flechas para moverlo y presiona Espacio para soltarlo. Presiona Escape para cancelar."
                   : "To reorder with the keyboard, press Space to lift the service, use the arrow keys to move it, and press Space to drop it. Press Escape to cancel."}
               </p>
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                modifiers={[({ transform }) => ({ ...transform, x: 0 })]}
                onDragStart={({ active }) => { setActiveDragId(String(active.id)); setOverDragId(null); }}
                onDragOver={({ over }) => setOverDragId(over ? String(over.id) : null)}
                onDragCancel={() => { setActiveDragId(null); setOverDragId(null); }}
                onDragEnd={handleDragEnd}
                accessibility={{
                  announcements: {
                    onDragStart: ({ active }) => {
                      const item = workingById.get(String(active.id));
                      const name = item ? (isSpanish ? item.nameEs || item.name : item.name) : "";
                      return isSpanish ? `${name} levantado. Usa las flechas para moverlo; Espacio suelta, Escape cancela.` : `${name} lifted. Use arrow keys to move; Space drops, Escape cancels.`;
                    },
                    onDragOver: ({ over }) => {
                      if (!over) return isSpanish ? "Fuera de la lista." : "Outside the list.";
                      const index = orderedWorkingServices.findIndex(item => item.id === over.id) + 1;
                      return isSpanish ? `Posición ${index} de ${orderedWorkingServices.length}.` : `Position ${index} of ${orderedWorkingServices.length}.`;
                    },
                    onDragEnd: ({ active, over }) => {
                      const item = workingById.get(String(active.id));
                      const name = item ? (isSpanish ? item.nameEs || item.name : item.name) : "";
                      return over ? (isSpanish ? `${name} colocado.` : `${name} dropped.`) : (isSpanish ? "Reordenamiento cancelado." : "Reordering cancelled.");
                    },
                    onDragCancel: () => isSpanish ? "Reordenamiento cancelado." : "Reordering cancelled.",
                  },
                }}
              >
                <SortableContext items={orderedWorkingServices.map(item => item.id)} strategy={verticalListSortingStrategy}>
                  <div className="space-y-2">
                    {orderedWorkingServices.map(item => <SortableServiceRow
                      key={item.id}
                      item={item}
                      isSpanish={isSpanish}
                      editing={editingId === item.id}
                      disabled={!canEdit || save.isPending || reorder.isPending}
                      editDisabled={!canEdit || save.isPending || reorder.isPending || !!activeDragId}
                      dropPosition={overDragId === item.id && activeDragId !== item.id
                        ? orderedWorkingServices.findIndex(service => service.id === activeDragId) < orderedWorkingServices.findIndex(service => service.id === item.id)
                          ? "after" : "before"
                        : null}
                      onEdit={startEdit}
                    />)}
                  </div>
                </SortableContext>
              </DndContext>
              {reorder.isPending && <p role="status" aria-live="polite" data-testid="ancillary-reorder-status" className="mt-2 px-1 text-xs font-medium text-[#4e2069]">
                {isSpanish ? "Guardando nuevo orden…" : "Saving the new order…"}
              </p>}
            </div>}
            {historicalServices.map(item => <div key={item.id} data-testid="ancillary-service-row" data-service-id={item.id} className="flex items-center gap-2">
              <span className="flex h-11 w-9 shrink-0 items-center justify-center text-[#a899b1]" aria-hidden="true"><Archive className="h-4 w-4" /></span>
              <button type="button" onClick={() => startEdit(item)} disabled={!canEdit || save.isPending || reorder.isPending || !!activeDragId} className={`min-w-0 flex-1 rounded-xl border p-3 text-left ${editingId === item.id ? "border-[#4e2069] bg-[#f7f1f8]" : "border-[#ddd4e2] bg-white hover:bg-[#fbf9fc]"}`}>
                <span className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">{isSpanish ? item.nameEs || item.name : item.name}</span><Badge variant="secondary">{isSpanish ? "No Activo" : "Inactive"}</Badge></span>
                <span className="mt-1 block text-xs text-[#6d6075]">{item.pricingMode === "fixed" ? `${item.currency} ${formatAmount(item.fixedAmount, isSpanish ? "es" : "en")}` : item.pricingMode === "percentage" ? `${formatQuantity(item.percentageRate, isSpanish ? "es" : "en")}%` : item.pricingMode === "catalog" ? (isSpanish ? "Catálogo" : "Catalog") : isSpanish ? "Pendiente / a solicitud" : "Pending / by request"} · #{item.sortOrder}</span>
              </button>
            </div>)}
          {query.isSuccess && !query.data?.addOns.length && <div className="rounded-xl border border-dashed p-6 text-center text-sm text-[#6d6075]">{isSpanish ? "Aún no hay servicios configurados." : "No services configured yet."}</div>}
        </div>
        <fieldset disabled={!canEdit || save.isPending || reorder.isPending || !!activeDragId} className="min-w-0 space-y-3 rounded-xl border border-[#ddd4e2] bg-white p-4">
          <div className="flex items-center justify-between"><h3 className="font-bold text-[#24152e]">{editingId ? (isSpanish ? "Editar servicio" : "Edit service") : (isSpanish ? "Nuevo servicio" : "New service")}</h3>{isCreating && <Button type="button" variant="ghost" size="sm" onClick={() => { setIsCreating(false); setMessage(null); }}>{isSpanish ? "Cancelar" : "Cancel"}</Button>}</div>
          <div className="flex items-center justify-between gap-3 rounded-lg border border-[#e8e0e8] bg-[#faf8fa] p-3">
            <div className="space-y-1">
              <Label htmlFor="addon-quote-enabled" className="font-semibold">{isSpanish ? "Disponible en cotizaciones" : "Available in quotes"}</Label>
              <p id="addon-quote-enabled-help" className="text-xs text-[#6d6075]">{draft.retired
                ? (isSpanish ? "Este servicio es histórico y no se puede reactivar." : "This is a historical service and cannot be reactivated.")
                : !hasAncillaryPrice(draft)
                  ? (isSpanish ? "Para activar este servicio, primero configura un precio válido. En catálogos, todos los artículos activos necesitan precio." : "Set a valid price before enabling this service. Every active catalog item needs a price.")
                  : (isSpanish ? "Al desactivarlo, se oculta en nuevas cotizaciones sin borrar las existentes. Guarda los cambios para aplicar." : "Disabling hides it from new quotes without deleting existing ones. Save your changes to apply.")}</p>
            </div>
            <Switch id="addon-quote-enabled" aria-describedby="addon-quote-enabled-help"
              checked={draft.active && draft.customerVisible} disabled={!!draft.retired || (!(draft.active && draft.customerVisible) && !hasAncillaryPrice(draft))}
              onCheckedChange={enabled => setDraft(current => ({ ...current, active: enabled, customerVisible: enabled }))} />
          </div>
            <div><Label htmlFor="addon-name-es">{isSpanish ? "Nombre del servicio" : "Service name (Spanish)"}</Label><Input id="addon-name-es" lang="es" disabled={!query.data?.ready} value={draft.nameEs || ""} onChange={event => setField("nameEs", event.target.value)} placeholder="Ej. Protección especial" /></div>
            <div><Label htmlFor="addon-description-es">{isSpanish ? "Descripción (opcional)" : "Description in Spanish (optional)"}</Label><Textarea id="addon-description-es" lang="es" disabled={!query.data?.ready} rows={3} value={draft.descriptionEs || ""} onChange={event => setField("descriptionEs", event.target.value)} /></div>
           <div className="grid gap-2 sm:grid-cols-2"><div><Label htmlFor="addon-pricing-mode">{isSpanish ? "Tipo de precio" : "Pricing type"}</Label><Select disabled={!query.data?.ready} value={draft.pricingMode === "review" ? "" : draft.pricingMode} onValueChange={value => setField("pricingMode", value)}><SelectTrigger id="addon-pricing-mode"><SelectValue placeholder=" " /></SelectTrigger><SelectContent><SelectItem value="fixed">{isSpanish ? "Precio fijo" : "Fixed price"}</SelectItem><SelectItem value="percentage">{isSpanish ? "Porcentaje del subtotal base" : "Percentage of base subtotal"}</SelectItem><SelectItem value="catalog">{isSpanish ? "Catálogo por artículo" : "Item catalog"}</SelectItem></SelectContent></Select><p className="mt-1 text-xs text-[#6d6075]">{isSpanish ? "Elige cómo se cobrará este servicio." : "Choose how this service will be charged."}</p></div>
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
           <p className="text-xs text-muted-foreground">{isSpanish
             ? "Los números menores aparecen primero. Los precios fijos, porcentajes y artículos se calculan desde esta configuración; los precios pendientes no se interpretan como gratuitos y bloquean la oferta final."
             : "Lower numbers appear first. Fixed prices, percentages, and item prices are calculated from this configuration; pending prices are never treated as free and block final offers."}</p>
          {message && <p role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-emerald-800" : "text-red-800"}`}>{message.ok && <Check className="mr-1 inline h-4 w-4" />}{message.text}</p>}
            <Button className="w-full" disabled={!canEdit || save.isPending || reorder.isPending || !!activeDragId} onClick={() => { setMessage(null); save.mutate(); }}>{save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : editingId ? <Save className="mr-2 h-4 w-4" /> : <Plus className="mr-2 h-4 w-4" />}{editingId ? (isSpanish ? "Guardar cambios" : "Save changes") : (isSpanish ? "Crear servicio" : "Create service")}</Button>
        </fieldset>
      </div>
    </CardContent>
  </Card>;
}

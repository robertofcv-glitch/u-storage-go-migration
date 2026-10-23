import { useEffect, useRef, useState } from "react";
import type { AncillaryService as SharedAncillaryService } from "@shared/ancillaryServices";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, Loader2, Plus, RefreshCw, Save, Settings2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export type AncillaryService = SharedAncillaryService;

type CatalogResponse = { addOns: AncillaryService[]; ready: boolean };
const legacyFlags: AncillaryService["legacyFlag"][] = ["needsInsurance", "needsBox", "needsPacking", "needsUnpacking"];
const blank = (): Omit<AncillaryService, "id" | "version"> => ({
  identity: "", name: "", nameEs: "", description: "", descriptionEs: "",
  active: true, customerVisible: true, sortOrder: 0, pricingMode: "review",
  currency: "MXN", fixedAmount: null, legacyFlag: null,
});
const flagName = (flag: AncillaryService["legacyFlag"], es: boolean) => {
  const labels: Record<string, string> = {
    needsInsurance: es ? "Seguro" : "Insurance",
    needsBox: es ? "Cajas" : "Boxes",
    needsPacking: es ? "Empaque" : "Packing",
    needsUnpacking: es ? "Desempaque" : "Unpacking",
  };
  return flag ? labels[flag] : "";
};

export function AncillaryServicePicker({ ids, onChange, isSpanish, legacyFlags = [], onAvailabilityChange, onCatalogLoaded, retainedLabels = {} }: {
  retainedLabels?: Record<string, { name: string; nameEs: string }>;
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
  const legacyFlagKey = legacyFlags.join("|");
  const idKey = ids.join("|");
  const catalog = useQuery<CatalogResponse>({
    queryKey: ["/api/addons"],
    queryFn: async () => {
      const response = await fetch("/api/addons", { credentials: "include" });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || `Request failed (${response.status})`);
      return response.json();
    },
    retry: 1,
  });
  const items = catalog.data?.addOns || [];
  const visibleItems = catalog.data?.ready ? items.filter(item => item.active && item.customerVisible) : items.filter(item => item.legacyFlag);
  const missing = ids.filter(id => !visibleItems.some(item => item.id === id));
  useEffect(() => {
    onAvailabilityRef.current?.({ loading: catalog.isLoading, error: catalog.isError, missing: missing.length > 0 });
  }, [catalog.isLoading, catalog.isError, missing.length]);
  useEffect(() => {
    if (catalog.data) onCatalogLoadedRef.current?.(items);
  }, [catalog.data, items]);
  useEffect(() => {
    if (!catalog.data || initialFlagsRestored.current) return;
    initialFlagsRestored.current = true;
    const flags = legacyFlagKey.split("|");
    const restoredIds = items.filter(item => item.legacyFlag && flags.includes(item.legacyFlag)).map(item => item.id);
    const currentIds = idKey.split("|").filter(Boolean);
    const canonicalIds = [...new Set([...currentIds.map(id => items.find(item => item.legacyAliases?.includes(id))?.id || id), ...restoredIds])];
    if (canonicalIds.join("|") !== idKey) onChangeRef.current(canonicalIds, items);
  }, [catalog.data, idKey, items, legacyFlagKey]);
  const toggle = (id: string, selected: boolean) => onChange(
    selected ? [...new Set([...ids, id])] : ids.filter(value => value !== id),
    items,
  );
  if (catalog.isLoading) return <div className="rounded-xl border border-[#ddd4e2] bg-white p-4" aria-live="polite">
    <div className="h-4 w-40 animate-pulse rounded bg-[#eee8f0]" /><div className="mt-3 h-16 animate-pulse rounded bg-[#f7f3f8]" />
  </div>;
  if (catalog.isError) return <div role="alert" className="rounded-xl border border-[#e6b4ac] bg-[#fff8f6] p-4 text-sm text-[#8e352c]">
    <div className="flex items-center gap-2 font-semibold"><AlertCircle className="h-4 w-4" />{isSpanish ? "No pudimos cargar los servicios adicionales." : "Additional services could not be loaded."}</div>
    <p className="mt-1">{(catalog.error as Error).message} {isSpanish ? "No puedes continuar ni enviar hasta que el catálogo esté disponible." : "You cannot continue or submit until the catalog is available."}</p>
    <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => catalog.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{isSpanish ? "Reintentar" : "Retry"}</Button>
  </div>;
  return <div className="space-y-3">
    {!catalog.data?.ready && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      {isSpanish
        ? "El catálogo está en modo de compatibilidad. Solo se pueden solicitar los servicios heredados; la configuración de nuevos adicionales aún no está disponible."
        : "The catalog is in compatibility mode. Only legacy request-only services are available; configuring new add-ons is not available yet."}
    </div>}
    {!!missing.length && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      <p className="font-semibold">{isSpanish ? "Hay servicios guardados que ya no están disponibles. Retíralos para continuar." : "Some saved services are no longer available. Remove them before continuing."}</p>
      <div className="mt-2 flex flex-wrap gap-2">{missing.map(id => <Button key={id} type="button" variant="outline" size="sm" onClick={() => toggle(id, false)}>{(isSpanish ? retainedLabels[id]?.nameEs : retainedLabels[id]?.name) || id} · {isSpanish ? "Quitar" : "Remove"}</Button>)}</div>
    </div>}
    <div className="grid gap-3 sm:grid-cols-2">
        {visibleItems.map(item => {
        const name = isSpanish ? item.nameEs || item.name : item.name;
        const description = isSpanish ? item.descriptionEs || item.description : item.description;
        const selected = ids.includes(item.id);
        return <label key={item.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${selected ? "border-[#4e2069] bg-[#f7f1f8]" : "border-[#ddd4e2] bg-white hover:border-[#a899b1]"}`}>
          <Checkbox checked={selected} onCheckedChange={checked => toggle(item.id, checked === true)} />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2 font-semibold text-[#24152e]">{name}{item.legacyFlag && <Badge variant="outline" className="text-[10px]">{flagName(item.legacyFlag, isSpanish)}</Badge>}</span>
            {description && <span className="mt-1 block text-sm text-[#6d6075]">{description}</span>}
            <span className="mt-2 block text-xs font-medium text-[#6d6075]">
              {item.pricingMode === "fixed" && item.fixedAmount != null
                ? `${item.currency} ${Number(item.fixedAmount).toLocaleString(isSpanish ? "es-MX" : "en-US", { minimumFractionDigits: 2 })} · ${isSpanish ? "cargo propuesto, cantidad 1; sujeto a revisión" : "proposed charge, quantity 1; subject to review"}`
                : isSpanish ? "A solicitud · precio por confirmar" : "By request · price to be confirmed"}
            </span>
          </span>
        </label>;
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
  const query = useQuery<CatalogResponse>({
    queryKey: ["/api/admin/addons"],
    queryFn: async () => {
      const response = await fetch("/api/admin/addons", { credentials: "include" });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || `Request failed (${response.status})`);
      return response.json();
    },
  });
  const save = useMutation({
    mutationFn: async () => {
      const { id, version, expectedVersion, ...config } = draft as AncillaryService & { expectedVersion?: number };
      if (!/^[a-z][a-z0-9-]{1,79}$/.test(config.identity.trim())) throw new Error(isSpanish ? "La identidad debe comenzar con una letra y ser un slug válido." : "Identity must start with a letter and be a valid slug.");
      if (!config.name.trim() || !config.nameEs.trim() || !config.description.trim() || !config.descriptionEs.trim()) throw new Error(isSpanish ? "Completa los nombres y descripciones en ambos idiomas." : "Complete names and descriptions in both languages.");
      if (!Number.isInteger(config.sortOrder) || config.sortOrder < 0) throw new Error(isSpanish ? "El orden debe ser un entero de cero o mayor." : "Order must be a non-negative integer.");
      if (config.pricingMode === "fixed" && (!config.fixedAmount || !/^\d{1,8}(\.\d{1,2})?$/.test(config.fixedAmount) || Number(config.fixedAmount) <= 0)) throw new Error(isSpanish ? "Ingresa un importe fijo positivo con máximo dos decimales." : "Enter a positive fixed amount with at most two decimals.");
      const payload = { ...config, fixedAmount: config.pricingMode === "fixed" ? config.fixedAmount : null };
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
  return <Card className="border-[#4e2069]/15 bg-[#fffdfa]">
    <CardHeader className="border-b border-[#4e2069]/10 bg-[#f7f1f8]">
      <CardTitle className="flex items-center gap-2 text-[#24152e]"><Settings2 className="h-5 w-5 text-[#ff6c00]" />{isSpanish ? "Servicios adicionales" : "Add-on services"}</CardTitle>
      <CardDescription>{isSpanish ? "Administra el catálogo bilingüe. Las selecciones y compromisos comerciales revisados se conservan como instantáneas." : "Manage the bilingual catalog. Reviewed selections and commercial commitments are retained as snapshots."}</CardDescription>
    </CardHeader>
    <CardContent className="space-y-5 p-4 sm:p-5">
      {!query.data?.ready && query.isSuccess && <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">{isSpanish ? "La configuración de adicionales no está lista. Puedes consultar las solicitudes heredadas, pero no guardar cambios hasta que el backend habilite el catálogo." : "Add-on configuration is not ready. Legacy requests can be viewed, but changes cannot be saved until the backend enables the catalog."}</div>}
      {query.isLoading && <div className="space-y-3"><div className="h-16 animate-pulse rounded-lg bg-[#f1ebf2]" /><div className="h-16 animate-pulse rounded-lg bg-[#f1ebf2]" /></div>}
      {query.isError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{(query.error as Error).message}<Button variant="outline" size="sm" className="ml-3" onClick={() => query.refetch()}>{isSpanish ? "Reintentar" : "Retry"}</Button></div>}
      <div className="grid gap-3 md:grid-cols-[1.2fr_1fr]">
        <div className="space-y-2">
          <div className="flex items-center justify-between"><h3 className="text-sm font-bold text-[#24152e]">{isSpanish ? "Catálogo" : "Catalog"}</h3><Badge variant="outline">{query.data?.addOns.length || 0}</Badge></div>
          {(query.data?.addOns || []).map(item => <button key={item.id} type="button" onClick={() => startEdit(item)} className={`w-full rounded-xl border p-3 text-left ${editingId === item.id ? "border-[#4e2069] bg-[#f7f1f8]" : "border-[#ddd4e2] bg-white hover:bg-[#fbf9fc]"}`}>
            <span className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">{isSpanish ? item.nameEs : item.name}</span><span className="flex gap-1">{item.active ? <Badge className="bg-emerald-700">{isSpanish ? "Activo" : "Active"}</Badge> : <Badge variant="secondary">{isSpanish ? "Inactivo" : "Inactive"}</Badge>}{item.customerVisible && <Badge variant="outline">{isSpanish ? "Visible" : "Visible"}</Badge>}</span></span>
            <span className="mt-1 block text-xs text-[#6d6075]">{item.identity} · {item.pricingMode === "fixed" ? `${item.currency} ${item.fixedAmount}` : isSpanish ? "A solicitud" : "By request"} · #{item.sortOrder}</span>
          </button>)}
          {query.isSuccess && !query.data?.addOns.length && <div className="rounded-xl border border-dashed p-6 text-center text-sm text-[#6d6075]">{isSpanish ? "Aún no hay servicios configurados." : "No services configured yet."}</div>}
        </div>
        <div className="space-y-3 rounded-xl border border-[#ddd4e2] bg-white p-4">
          <div className="flex items-center justify-between"><h3 className="font-bold text-[#24152e]">{editingId ? (isSpanish ? "Editar servicio" : "Edit service") : (isSpanish ? "Nuevo servicio" : "New service")}</h3>{editingId && <Button variant="ghost" size="sm" onClick={() => { setDraft(blank()); setEditingId(null); }}>{isSpanish ? "Nuevo" : "New"}</Button>}</div>
          <div><Label htmlFor="addon-identity">{isSpanish ? "Identidad inmutable (slug)" : "Immutable identity (slug)"}</Label><Input id="addon-identity" value={draft.identity} disabled={!query.data?.ready || !!editingId} onChange={event => setField("identity", event.target.value.toLowerCase().replace(/\s+/g, "-"))} placeholder="fragile-packing" /></div>
          <div className="grid gap-2 sm:grid-cols-2"><div><Label htmlFor="addon-name-en">Label · EN</Label><Input id="addon-name-en" disabled={!query.data?.ready} value={draft.name} onChange={event => setField("name", event.target.value)} /></div><div><Label htmlFor="addon-name-es">Etiqueta · ES</Label><Input id="addon-name-es" disabled={!query.data?.ready} value={draft.nameEs} onChange={event => setField("nameEs", event.target.value)} /></div></div>
          <div className="grid gap-2 sm:grid-cols-2"><div><Label htmlFor="addon-description-en">{isSpanish ? "Descripción · EN" : "Description · EN"}</Label><Textarea id="addon-description-en" disabled={!query.data?.ready} rows={2} value={draft.description} onChange={event => setField("description", event.target.value)} /></div><div><Label htmlFor="addon-description-es">Descripción · ES</Label><Textarea id="addon-description-es" disabled={!query.data?.ready} rows={2} value={draft.descriptionEs} onChange={event => setField("descriptionEs", event.target.value)} /></div></div>
          <div className="grid gap-2 sm:grid-cols-2"><div><Label htmlFor="addon-pricing-mode">{isSpanish ? "Precio" : "Pricing"}</Label><Select disabled={!query.data?.ready} value={draft.pricingMode} onValueChange={value => setField("pricingMode", value)}><SelectTrigger id="addon-pricing-mode"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="review">{isSpanish ? "A solicitud · precio por confirmar" : "Request-only · price to confirm"}</SelectItem><SelectItem value="fixed">{isSpanish ? "Cargo fijo propuesto" : "Proposed fixed charge"}</SelectItem></SelectContent></Select></div>{draft.pricingMode === "fixed" && <div><Label htmlFor="addon-fixed-amount">{isSpanish ? "Importe fijo" : "Fixed amount"}</Label><Input id="addon-fixed-amount" disabled={!query.data?.ready} inputMode="decimal" value={draft.fixedAmount || ""} onChange={event => setField("fixedAmount", event.target.value)} /></div>}</div>
          <div className="grid gap-2 sm:grid-cols-2"><div><Label htmlFor="addon-currency">{isSpanish ? "Moneda" : "Currency"}</Label><Select disabled={!query.data?.ready} value={draft.currency} onValueChange={value => setField("currency", value)}><SelectTrigger id="addon-currency"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="MXN">MXN</SelectItem><SelectItem value="USD">USD</SelectItem></SelectContent></Select></div><div><Label htmlFor="addon-sort-order">{isSpanish ? "Orden" : "Order"}</Label><Input id="addon-sort-order" disabled={!query.data?.ready} type="number" value={draft.sortOrder} onChange={event => setField("sortOrder", Number(event.target.value))} /></div></div>
          <div><Label htmlFor="addon-legacy-flag">{isSpanish ? "Vínculo de compatibilidad" : "Legacy compatibility flag"}</Label><Select disabled={!query.data?.ready} value={draft.legacyFlag || "none"} onValueChange={value => setField("legacyFlag", value === "none" ? null : value)}><SelectTrigger id="addon-legacy-flag"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">{isSpanish ? "Ninguno" : "None"}</SelectItem>{legacyFlags.map(flag => <SelectItem key={flag} value={flag!}>{flagName(flag, isSpanish)}</SelectItem>)}</SelectContent></Select></div>
          <div className="flex flex-wrap gap-5"><label className="flex items-center gap-2 text-sm"><Checkbox disabled={!query.data?.ready} checked={draft.active} onCheckedChange={value => setField("active", value === true)} />{isSpanish ? "Activo" : "Active"}</label><label className="flex items-center gap-2 text-sm"><Checkbox disabled={!query.data?.ready} checked={draft.customerVisible} onCheckedChange={value => setField("customerVisible", value === true)} />{isSpanish ? "Visible al cliente" : "Customer visible"}</label></div>
          {message && <p role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-emerald-800" : "text-red-800"}`}>{message.ok && <Check className="mr-1 inline h-4 w-4" />}{message.text}</p>}
          <Button className="w-full" disabled={!query.data?.ready || save.isPending} onClick={() => { setMessage(null); save.mutate(); }}>{save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : editingId ? <Save className="mr-2 h-4 w-4" /> : <Plus className="mr-2 h-4 w-4" />}{editingId ? (isSpanish ? "Guardar configuración completa" : "Save full configuration") : (isSpanish ? "Crear servicio" : "Create service")}</Button>
        </div>
      </div>
    </CardContent>
  </Card>;
}

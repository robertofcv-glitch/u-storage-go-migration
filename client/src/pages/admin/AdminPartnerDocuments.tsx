import { useMemo, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AlertCircle, Archive, Check, FileCheck2, FilePlus2, Loader2, Plus, Search, ShieldCheck, Sparkles, ClipboardCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { PartnerDocumentReviews } from "@/components/documents/PartnerDocumentReviews";
import { MoverOnboarding } from "@/components/documents/MoverOnboarding";
import { DocumentType, expiredState, PartnerDocument } from "@/components/documents/documentTypes";

type TypeDraft = Omit<DocumentType, "id" | "archivedAt"> & { id?: string; archivedAt?: string | null };
const blankDraft: TypeDraft = { key: "", nameEs: "", nameEn: "", descriptionEs: "", descriptionEn: "", isRequired: false, isActive: true, sortOrder: 0, scope: "company", handlingMode: "private", requiresExpiry: false };
const statusName = (value: string, es: boolean) => ({ submitted: es ? "En revisión" : "Under review", changes_requested: es ? "Cambios solicitados" : "Changes requested", approved: es ? "Aprobado" : "Approved", rejected: es ? "Rechazado" : "Rejected", pending: es ? "Pendiente" : "Pending" }[value] || value);

export default function AdminPartnerDocuments() {
  const identity = useCurrentIdentity();
  const access = identity.data?.isImpersonated ? identity.data.operatorAccess : identity.data?.user;
  const scope = JSON.stringify([identity.sessionId, identity.data?.user?.id, identity.data?.isImpersonated, access?.activePlatformRole, access?.effectivePermissions]);
  return <DocumentWorkspace key={scope} scope={scope} />;
}

function useQueueFilter(name: string, fallback: string) {
  const search = useSearch();
  const [, navigate] = useLocation();
  const params = new URLSearchParams(search);
  return [params.get(name) || fallback, (value: string) => {
    const next = new URLSearchParams(search);
    if (value === fallback) next.delete(name); else next.set(name, value);
    navigate(`/admin/dashboard/partner-documents${next.size ? `?${next}` : ""}`);
  }] as const;
}

function DocumentWorkspace({ scope }: { scope: string }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const client = useQueryClient();
  const [, navigate] = useLocation();
  const search = new URLSearchParams(useSearch());
  const partnerId = search.get("partner");
  const documentId = search.get("document");
  const vehicleIdFilter = search.get("vehicleId");
  const profilePath = partnerId ? `/admin/dashboard/partners/${encodeURIComponent(partnerId)}` : "/admin/dashboard/partners";
  const proposedReturn = search.get("returnTo");
  const profileHref = proposedReturn?.startsWith(`${profilePath}?`) && !proposedReturn.includes("#") ? proposedReturn : partnerId ? `${profilePath}?section=documents` : profilePath;
  const [tab, setTab] = useQueueFilter("tab", partnerId ? "reviews" : "catalogue");
  const [draft, setDraft] = useState<TypeDraft | null>(null);
  const [query, setQuery] = useQueueFilter("q", "");
  const [company, setCompany] = useQueueFilter("company", "all");
  const [lifecycle, setLifecycle] = useQueueFilter("lifecycle", "all");
  const [vehicle, setVehicle] = useQueueFilter("vehicle", "all");
  const [personnelFilter, setPersonnelFilter] = useQueueFilter("personnel", "all");
  const [type, setType] = useQueueFilter("type", "all");
  const [status, setStatus] = useQueueFilter("status", "all");
  const [expiry, setExpiry] = useQueueFilter("expiry", "all");
  const [scopeFilter, setScopeFilter] = useQueueFilter("scope", "all");
  const typesQuery = useQuery<DocumentType[]>({
    queryKey: ["admin-document-types", scope], gcTime: 0,
    queryFn: async ({ signal }) => { const r = await fetch("/api/admin/document-types", { credentials: "include", signal }); if (!r.ok) throw new Error("catalogue"); return r.json(); },
  });
  const docsQuery = useQuery<PartnerDocument[]>({
    queryKey: ["admin-partner-documents", scope], gcTime: 0,
    queryFn: async ({ signal }) => { const r = await fetch("/api/admin/partner-documents", { credentials: "include", signal }); if (!r.ok) throw new Error("reviews"); return r.json(); },
  });
  const refreshTypes = () => {
    void client.invalidateQueries({ queryKey: ["admin-document-types"] });
    void client.invalidateQueries({ queryKey: ["admin-partner-documents"] });
    void client.invalidateQueries({ queryKey: ["admin-mover-onboarding"] });
    void client.invalidateQueries({ predicate: query => typeof query.queryKey[0] === "string" &&
      query.queryKey[0].startsWith("/api/admin/operations/partners/") && query.queryKey[0].endsWith("/readiness") });
  };
  const saveType = useMutation({
    mutationFn: async (value: TypeDraft) => {
      const id = value.id;
      const payload = {
        key: value.key,
        nameEs: value.nameEs,
        nameEn: value.nameEn,
        descriptionEs: value.descriptionEs || null,
        descriptionEn: value.descriptionEn || null,
        isRequired: Boolean(value.isRequired),
        isActive: Boolean(value.isActive),
        sortOrder: Number(value.sortOrder),
        scope: value.scope,
        handlingMode: value.handlingMode,
        requiresExpiry: Boolean(value.requiresExpiry),
      };
      const response = await fetch(id ? `/api/admin/document-types/${id}` : "/api/admin/document-types", { method: id ? "PUT" : "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (!response.ok) throw new Error(response.status === 409
        ? (es ? "No se puede cambiar la clasificación de un tipo con archivos. Crea un tipo nuevo para conservar el historial." : "A type with files cannot be reclassified. Create a new type to preserve its history.")
        : (es ? "No se pudo guardar el tipo. Selecciona obligatorio o interno." : "Could not save document type. Select required or internal."));
      return response.json();
    },
    onSuccess: () => { refreshTypes(); setDraft(null); },
  });
  const archiveType = useMutation({
    mutationFn: async (id: string) => { const response = await fetch(`/api/admin/document-types/${id}`, { method: "DELETE", credentials: "include" }); if (!response.ok) throw new Error(es ? "No se pudo archivar." : "Could not archive."); },
    onSuccess: refreshTypes,
  });
  const templates = useMutation({
    mutationFn: async () => { const r = await fetch("/api/admin/document-types/templates", { method: "POST", credentials: "include" }); if (!r.ok) throw new Error("Templates failed"); return r.json(); },
    onSuccess: refreshTypes,
  });
  const typeRows = (typesQuery.data || []).slice().sort((a, b) => a.sortOrder - b.sortOrder || a.nameEn.localeCompare(b.nameEn));
  const docs = docsQuery.data || [];
  const companies = Array.from(new Map<string, { value: string; label: string }>(docs.filter(doc => doc.companyName || doc.moverProfileId).map(doc => {
    const value = doc.moverProfileId || `name:${doc.companyName}`;
    return [value, { value, label: doc.companyName || doc.moverProfileId || value }] as const;
  })).values());
  const vehicles = Array.from(new Map<string, { value: string; label: string }>(docs.filter(doc => doc.vehicleName || doc.vehicleId).map(doc => {
    const value = doc.vehicleId || `name:${doc.vehicleName}`;
    return [value, { value, label: doc.vehicleName || doc.vehicleId || value }] as const;
  })).values());
  const lifecycles = Array.from(new Set(docs.map(doc => doc.companyLifecycle).filter((value): value is string => !!value))).sort();
  const personnelOptions = Array.from(new Map(docs.filter(d => (d.scope || d.documentType?.scope) === "personnel" && d.crewId).map(doc => [doc.crewId!, { id: doc.crewId!, name: doc.crewName || doc.crewId! }])).values());
  const filteredDocs = useMemo(() => docs.filter(doc => {
    const name = es ? doc.documentType?.nameEs : doc.documentType?.nameEn;
    const docScope = doc.scope || doc.documentType?.scope || "company";
    const searchText = `${doc.companyName || ""} ${doc.vehicleName || ""} ${doc.crewName || ""} ${doc.crewId || ""} ${doc.fileName} ${name || ""}`.toLowerCase();
    const expiryState = expiredState(doc.expiresOn);
    return documentId ? doc.id === documentId
      : (!partnerId || doc.moverProfileId === partnerId)
      && (company === "all" || company === doc.moverProfileId || company === `name:${doc.companyName}` || company === doc.companyName)
      && (lifecycle === "all" || doc.companyLifecycle === lifecycle)
      && (scopeFilter === "all" || docScope === scopeFilter)
      && (vehicle === "all" || vehicle === doc.vehicleId || vehicle === `name:${doc.vehicleName}` || vehicle === doc.vehicleName)
      && (personnelFilter === "all" || (docScope === "personnel" && doc.crewId === personnelFilter))
      && (!vehicleIdFilter || doc.vehicleId === vehicleIdFilter)
      && (type === "all" || doc.documentTypeId === type)
      && (status === "all" || doc.status === status)
      && (expiry === "all" || (expiry === "expired" ? expiryState === "expired" : expiry === "expiring" ? expiryState === "expiring" : expiryState === "none"))
      && searchText.includes(query.toLowerCase());
  }), [docs, partnerId, documentId, company, lifecycle, vehicle, vehicleIdFilter, personnelFilter, type, status, expiry, query, es, scopeFilter]);
  const editType = (item: DocumentType) => setDraft({ ...item });
  const isLoading = tab === "catalogue" ? typesQuery.isLoading : tab === "reviews" ? docsQuery.isLoading : false;
  const isError = tab === "catalogue" ? typesQuery.isError : tab === "reviews" ? docsQuery.isError : false;
  const legacyClassification = draft && draft.isRequired !== (draft.handlingMode === "review");

  return <main className="mx-auto max-w-7xl space-y-6">
    <div className="flex flex-wrap gap-4 text-sm">
      <Link className="underline" href={profileHref}>{es ? "Directorio / perfil del Mover" : "Mover directory / profile"}</Link>
      {partnerId && <Link className="underline" href={`/admin/dashboard/partner-documents?tab=reviews`}>{es ? "Revisiones de todos los Movers" : "All-Mover review queue"}</Link>}
    </div>
    <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div><p className="text-xs font-semibold uppercase tracking-[.2em] text-action">{es ? "Operaciones · Biblioteca" : "Operations · Library"}</p><h1 className="mt-2 text-3xl font-bold tracking-tight">{es ? "Documentos de Movers" : "Mover documents"}</h1><p className="mt-1 max-w-2xl text-muted-foreground">{es ? "Configura el catálogo y revisa únicamente las copias compartidas por los Movers." : "Configure the catalogue and review only copies Movers have explicitly shared."}</p></div>
      {tab === "catalogue" && <Button variant="outline" onClick={() => templates.mutate()} disabled={templates.isPending}>{templates.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}{es ? "Instalar ejemplos opcionales" : "Install optional starters"}</Button>}
    </header>
    <div className="flex flex-wrap gap-2 border-b">
      <button onClick={() => setTab("catalogue")} className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold ${tab === "catalogue" ? "border-action text-foreground" : "border-transparent text-muted-foreground"}`}><FilePlus2 className="h-4 w-4" />{es ? "Catálogo" : "Catalogue"}</button>
      <button onClick={() => setTab("reviews")} className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold ${tab === "reviews" ? "border-action text-foreground" : "border-transparent text-muted-foreground"}`}><FileCheck2 className="h-4 w-4" />{es ? "Revisiones" : "Reviews"}{docs.length > 0 && <Badge variant="secondary">{docs.filter(d => ["submitted", "changes_requested"].includes(d.status) && d.isCurrent !== false).length}</Badge>}</button>
      <button onClick={() => setTab("onboarding")} className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold ${tab === "onboarding" ? "border-action text-foreground" : "border-transparent text-muted-foreground"}`}><ClipboardCheck className="h-4 w-4" />{es ? "Incorporación" : "Onboarding"}</button>
    </div>
    <Card className="border-action/20 bg-action/[0.035]"><CardContent className="flex gap-3 p-4"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-action" /><p className="text-sm leading-relaxed">{es ? "La bandeja incluye solo registros compartidos explícitamente para revisión. Los archivos privados y sus metadatos no son visibles aquí. Las versiones y decisiones compartidas se conservan como historial." : "The queue includes only records explicitly shared for review. Private files and their metadata are not visible here. Shared versions and decisions are retained as history."}</p></CardContent></Card>

    {isLoading ? <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2, 3].map(i => <div key={i} className="h-32 animate-pulse rounded-xl bg-muted" />)}</div>
      : isError ? <Card><CardContent className="flex flex-col items-center gap-3 py-10 text-center"><AlertCircle className="h-8 w-8 text-destructive" /><p>{es ? "No se pudo cargar esta sección." : "This section could not be loaded."}</p><Button variant="outline" onClick={() => void (tab === "catalogue" ? typesQuery.refetch() : docsQuery.refetch())}>{es ? "Reintentar" : "Retry"}</Button></CardContent></Card>
      : tab === "onboarding" ? <MoverOnboarding scope={scope} />
      : tab === "catalogue" ? <div className="space-y-4">
        <div className="flex items-center justify-between"><div><h2 className="text-xl font-semibold">{es ? "Tipos documentales" : "Document types"}</h2><p className="text-sm text-muted-foreground">{es ? "Los tipos archivados conservan sus registros existentes, pero no aceptan nuevas cargas." : "Archived types retain existing records but cannot accept new uploads."}</p></div><Button onClick={() => setDraft({ ...blankDraft, sortOrder: typeRows.length * 10 })}><Plus className="mr-2 h-4 w-4" />{es ? "Nuevo tipo" : "New type"}</Button></div>
        {draft && <Card className="border-action/40"><CardHeader><CardTitle>{draft.id ? (es ? "Editar tipo" : "Edit type") : (es ? "Nuevo tipo" : "New type")}</CardTitle><CardDescription>{es ? "Las ediciones de alcance o modalidad no cambian los archivos ya cargados." : "Scope or handling edits do not change existing uploaded records."}</CardDescription></CardHeader>
          <CardContent><form className="space-y-4" onSubmit={e => { e.preventDefault(); saveType.mutate(draft); }}>
            <div className="grid gap-4 md:grid-cols-2"><div><Label>{es ? "Clave" : "Key"}</Label><Input required value={draft.key} onChange={e => setDraft({ ...draft, key: e.target.value })} /></div><div><Label>{es ? "Orden numérico" : "Numeric order"}</Label><Input type="number" value={draft.sortOrder} onChange={e => setDraft({ ...draft, sortOrder: Number(e.target.value) })} /></div>
              <div><Label>Nombre (Español)</Label><Input required value={draft.nameEs} onChange={e => setDraft({ ...draft, nameEs: e.target.value })} /></div><div><Label>Name (English)</Label><Input required value={draft.nameEn} onChange={e => setDraft({ ...draft, nameEn: e.target.value })} /></div>
              <div><Label>Descripción (Español)</Label><Textarea value={draft.descriptionEs || ""} onChange={e => setDraft({ ...draft, descriptionEs: e.target.value })} /></div><div><Label>Description (English)</Label><Textarea value={draft.descriptionEn || ""} onChange={e => setDraft({ ...draft, descriptionEn: e.target.value })} /></div>
               <div><Label>{es ? "Aplicabilidad" : "Applies to"}</Label><Select value={draft.scope} onValueChange={value => setDraft({ ...draft, scope: value as DocumentType["scope"] })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="company">{es ? "Empresa" : "Company"}</SelectItem><SelectItem value="vehicle">{es ? "Vehículo" : "Vehicle"}</SelectItem><SelectItem value="personnel" data-testid="document-type-personnel-scope">{es ? "Personal operativo" : "Operational personnel"}</SelectItem></SelectContent></Select></div>
               <div><Label>{es ? "Clasificación de U-Storage" : "U-Storage classification"}</Label><Select value={legacyClassification ? "legacy_classification" : draft.handlingMode} onValueChange={value => setDraft({ ...draft, handlingMode: value as DocumentType["handlingMode"], isRequired: value === "review" })}><SelectTrigger aria-label={es ? "Clasificación de U-Storage" : "U-Storage classification"}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="private">{es ? "Interno · sin revisión" : "Internal · no review"}</SelectItem><SelectItem value="review">{es ? "Obligatorio · revisión de U-Storage" : "Required · U-Storage review"}</SelectItem>{legacyClassification && <SelectItem value="legacy_classification" disabled>{es ? "Clasificación anterior · selecciona una opción" : "Legacy classification · select an option"}</SelectItem>}</SelectContent></Select></div>
            </div>
             <div className="flex flex-wrap gap-6 rounded-lg bg-muted/50 p-3"><div className="flex items-center gap-2"><Switch checked={draft.requiresExpiry} onCheckedChange={requiresExpiry => setDraft({ ...draft, requiresExpiry })} /><Label>{es ? "Requiere vencimiento" : "Requires expiration"}</Label></div><div className="flex items-center gap-2"><Switch checked={draft.isActive} onCheckedChange={isActive => setDraft({ ...draft, isActive })} /><Label>{es ? "Activo" : "Active"}</Label></div></div>
            {(saveType.isError || templates.isError) && <p role="alert" className="text-sm text-destructive">{saveType.error?.message || (es ? "No se pudieron instalar los ejemplos." : "Could not install starters.")}</p>}
             <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setDraft(null)}>{es ? "Cancelar" : "Cancel"}</Button><Button type="submit" disabled={saveType.isPending || Boolean(legacyClassification)}>{saveType.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{es ? "Guardar tipo" : "Save type"}</Button></div>
          </form></CardContent></Card>}
        <div className="space-y-2">{typeRows.map(item => <article key={item.id} className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{es ? item.nameEs : item.nameEn}</h3><Badge variant={item.isActive ? "secondary" : "outline"}>{item.isActive ? (es ? "Activo" : "Active") : (es ? "Inactivo / archivado" : "Inactive / archived")}</Badge><Badge variant="outline">{item.scope === "vehicle" ? (es ? "Vehículo" : "Vehicle") : item.scope === "personnel" ? (es ? "Personal operativo" : "Operational personnel") : (es ? "Empresa" : "Company")}</Badge><Badge variant="outline">{item.handlingMode === "private" ? (es ? "Interno" : "Internal") : (es ? "Revisión de U-Storage" : "U-Storage review")}</Badge>{item.isRequired && <Badge variant="outline">{es ? "Obligatorio" : "Required"}</Badge>}{item.requiresExpiry && <Badge variant="outline">{es ? "Vencimiento" : "Expiry"}</Badge>}</div><p className="mt-1 text-sm text-muted-foreground">{es ? item.descriptionEs : item.descriptionEn}</p><p className="text-xs text-muted-foreground">{item.key} · {es ? "Orden" : "Order"} {item.sortOrder}</p></div>
          <div className="flex shrink-0 gap-2"><Button variant="outline" size="sm" onClick={() => editType(item)}>{es ? "Editar" : "Edit"}</Button>{!item.archivedAt && <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => { if (window.confirm(es ? "¿Archivar tipo? Los archivos existentes se conservarán." : "Archive type? Existing records will be retained.")) archiveType.mutate(item.id); }} disabled={archiveType.isPending}><Archive className="mr-1.5 h-4 w-4" />{es ? "Archivar" : "Archive"}</Button>}</div>
        </article>)}
        {!typeRows.length && <Card><CardContent className="py-10 text-center text-muted-foreground">{es ? "Aún no hay tipos configurados." : "No document types configured yet."}</CardContent></Card>}</div>
      </div>
      : <div className="space-y-4">
        <div><h2 className="text-xl font-semibold">{es ? "Envíos compartidos" : "Shared submissions"}</h2><p className="text-sm text-muted-foreground">{es ? "Solo envíos a revisión. Usa filtros para encontrar la versión actual; revisiones obsoletas son bloqueadas por el servidor." : "Review submissions only. Filter to find the current version; stale reviews are blocked by the server."}</p></div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-8">
          <div className="relative lg:col-span-2"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" value={query} onChange={e => setQuery(e.target.value)} placeholder={es ? "Buscar empresa, persona o archivo…" : "Search company, person, or file…"} /></div>
          <Select value={company} onValueChange={setCompany}><SelectTrigger aria-label={es ? "Filtrar por empresa" : "Filter by company"}><SelectValue placeholder={es ? "Empresa" : "Company"} /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todas las empresas" : "All companies"}</SelectItem>{companies.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent></Select>
          <Select value={lifecycle} onValueChange={setLifecycle}><SelectTrigger aria-label={es ? "Filtrar por ciclo de vida" : "Filter by lifecycle"}><SelectValue placeholder={es ? "Ciclo de vida" : "Lifecycle"} /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todos los ciclos" : "All lifecycle states"}</SelectItem>{lifecycles.map(value => <SelectItem key={value} value={value}>{value.replaceAll("_", " ")}</SelectItem>)}</SelectContent></Select>
          <Select value={vehicle} onValueChange={setVehicle}><SelectTrigger aria-label={es ? "Filtrar por vehículo" : "Filter by vehicle"}><SelectValue placeholder={es ? "Vehículo" : "Vehicle"} /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todos los vehículos" : "All vehicles"}</SelectItem>{vehicles.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent></Select>
          <Select value={personnelFilter} onValueChange={setPersonnelFilter}><SelectTrigger aria-label={es ? "Filtrar por personal" : "Filter by personnel"}><SelectValue placeholder={es ? "Personal" : "Personnel"} /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todo el personal" : "All personnel"}</SelectItem>{personnelOptions.map(person => <SelectItem key={person.id} value={person.id}>{person.name}</SelectItem>)}</SelectContent></Select>
          <Select value={type} onValueChange={setType}><SelectTrigger><SelectValue placeholder={es ? "Tipo" : "Type"} /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todos los tipos" : "All types"}</SelectItem>{typeRows.map(t => <SelectItem key={t.id} value={t.id}>{es ? t.nameEs : t.nameEn}</SelectItem>)}</SelectContent></Select>
          <Select value={status} onValueChange={setStatus}><SelectTrigger><SelectValue placeholder={es ? "Estado" : "Status"} /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todos los estados" : "All statuses"}</SelectItem>{["submitted", "changes_requested", "approved", "rejected", "pending"].map(s => <SelectItem key={s} value={s}>{statusName(s, es)}</SelectItem>)}</SelectContent></Select>
          <Select value={expiry} onValueChange={setExpiry}><SelectTrigger><SelectValue placeholder={es ? "Vencimiento" : "Expiry"} /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todas las fechas" : "All dates"}</SelectItem><SelectItem value="expired">{es ? "Vencidos" : "Expired"}</SelectItem><SelectItem value="expiring">{es ? "Vencen en 30 días" : "Expiring in 30 days"}</SelectItem><SelectItem value="none">{es ? "Sin fecha" : "No date"}</SelectItem></SelectContent></Select>
           <Select value={scopeFilter} onValueChange={setScopeFilter}><SelectTrigger aria-label={es ? "Alcance documental" : "Document scope"}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todos los alcances" : "All scopes"}</SelectItem><SelectItem value="company">{es ? "Empresa" : "Company"}</SelectItem><SelectItem value="vehicle">{es ? "Vehículo" : "Vehicle"}</SelectItem><SelectItem value="personnel">{es ? "Personal" : "Personnel"}</SelectItem></SelectContent></Select>
        </div>
        {documentId && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-action/20 bg-action/[0.035] p-3 text-sm"><span>{es ? "Revisión del documento solicitado" : "Reviewing the requested exact document"} · {documentId}</span><Button variant="outline" size="sm" onClick={() => { const next = new URLSearchParams(search); next.delete("document"); navigate(`/admin/dashboard/partner-documents?${next.toString()}`); }}>{es ? "Volver a filtros" : "Back to filters"}</Button></div>}
        {filteredDocs.some(doc => (doc.scope || doc.documentType?.scope) === "personnel") && <Card className="border-[#e9dfeb]"><CardHeader className="pb-2"><CardTitle className="text-base">{es ? "Identidad operativa de los envíos" : "Personnel submission identities"}</CardTitle><CardDescription>{es ? "Solo se muestran el nombre o el identificador estable; no hay datos de contacto." : "Only the name or stable identifier is shown; contact details are excluded."}</CardDescription></CardHeader><CardContent className="space-y-2">{filteredDocs.filter(doc => (doc.scope || doc.documentType?.scope) === "personnel").map(doc => <div key={doc.id} data-testid={`admin-personnel-document-${doc.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm"><div><p className="font-medium">{doc.crewName || (doc.crewId ? (es ? `Personal ${doc.crewId}` : `Personnel ${doc.crewId}`) : (es ? "Personal sin identificador visible" : "Personnel identity unavailable"))}</p><p className="text-xs text-muted-foreground">{doc.companyName || "—"} · {doc.documentType ? (es ? doc.documentType.nameEs : doc.documentType.nameEn) : doc.fileName}</p></div><Badge variant="outline">{es ? "Personal" : "Personnel"}</Badge></div>)}</CardContent></Card>}
        {filteredDocs.length ? <PartnerDocumentReviews documents={filteredDocs} isSpanish={es} queryKey={["admin-partner-documents"]} /> : <Card><CardContent className="flex flex-col items-center gap-2 py-12 text-center"><Check className="h-9 w-9 text-action" /><h3 className="font-semibold">{docs.length ? (es ? "No hay resultados para estos filtros" : "No results for these filters") : (es ? "La bandeja está al día" : "Queue is clear")}</h3><p className="text-sm text-muted-foreground">{es ? "Los documentos privados no aparecen aquí." : "Private documents do not appear here."}</p></CardContent></Card>}
      </div>}
    <p className="text-xs text-muted-foreground">{es ? "Los ejemplos de catálogo son opcionales, dependen de la jurisdicción y no representan asesoría ni una lista legal completa." : "Catalogue starters are optional, jurisdiction-dependent examples—not legal advice or a complete legal checklist."}</p>
  </main>;
}

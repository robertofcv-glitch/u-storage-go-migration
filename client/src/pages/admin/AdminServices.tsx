import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CalendarDays, ClipboardList, Clock3, GitBranch, Search, Truck } from "lucide-react";
import { serviceWorkspaceHref, originatingQuoteHref } from "@shared/adminWorkspaces";
import { SERVICE_LIFECYCLE, serviceLifecycleForRecord } from "@shared/serviceLifecycle";
import { serviceReference } from "@shared/serviceIdentity";
import { pickupLabel } from "@shared/quoteDateDisplay";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { ServiceStageManagement } from "@/components/admin/ServiceStageManagement";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import { WorkspaceBoardShell, WorkspaceBoardColumn, WorkspaceTableShell, WorkspaceTableViewport, WorkspaceViewToggle } from "@/components/services/WorkspacePresentation";
import { buildServiceReturnUrl } from "@/lib/serviceWorkspaceNavigation";
import { useCurrentIdentity } from "@/hooks/useAuth";

type Lang = "en" | "es";
type Service = {
  id: string; serviceNumber?: string | null; quoteId?: string; quoteNumber?: string | null;
  customerName?: string | null; customerEmail?: string | null; branchName?: string | null; companyName?: string | null;
  serviceDate?: string | null; moveDate?: string | null; collectionStatus?: string | null; readinessStatus?: string | null;
  assignmentId?: string | null; assignment?: { id?: string | null } | null; stage?: string | null; operationalStage?: string | null; alerts?: string[];
  snapshot?: any; fulfillment?: { currentReservation?: { status: string } }; resources?: any;
};
const lifecycleFilters = SERVICE_LIFECYCLE.map(stage => stage.key);
const filterOptions = ["all", "upcoming", "today", ...lifecycleFilters];
const filterName = (key: string, lang: Lang) => ({
  all: ["All services", "Todos los servicios"], upcoming: ["Upcoming", "Próximos"], today: ["Today", "Hoy"],
  ...Object.fromEntries(SERVICE_LIFECYCLE.map(s => [s.key, [s.en, s.es]])),
} as Record<string, string[]>)[key]?.[lang === "es" ? 1 : 0] || key;
function rowsFrom(body: any): Service[] {
  const rows = Array.isArray(body) ? body
    : Array.isArray(body?.services) ? body.services
      : Array.isArray(body?.data) ? body.data : null;
  if (!rows) throw new Error("Service collection payload unavailable");
  return rows.map((row: any) => {
    const snapshot = typeof row.snapshot === "string" ? (() => { try { return JSON.parse(row.snapshot); } catch { return {}; } })() : row.snapshot || {};
    const lifecycle = serviceLifecycleForRecord({ ...snapshot, ...row });
    const collection = row.collection || snapshot.collection;
    return { ...snapshot, ...row, snapshot, quoteId: row.quoteId || snapshot.quoteId,
      quoteNumber: row.quoteNumber || snapshot.quoteNumber, customerName: row.customerName || snapshot.customerName || snapshot.contactName || snapshot.user?.fullName,
      customerEmail: row.customerEmail || snapshot.customerEmail || snapshot.contactEmail, branchName: row.branchName || snapshot.branchName || snapshot.storageBranchName,
      companyName: row.companyName || snapshot.companyName, serviceDate: row.serviceDate || snapshot.serviceDate || snapshot.moveDate,
      collectionStatus: row.collectionStatus || collection?.status || snapshot.collectionStatus,
      readinessStatus: row.readinessStatus || snapshot.readinessStatus, stage: row.stage || row.operationalStage || snapshot.stage || lifecycle.rawStage,
      alerts: row.alerts || snapshot.alerts || [], resources: row.resources || snapshot.resources };
  });
}
const dateOf = (service: Service) => service.serviceDate || service.moveDate;
function useServiceRecords() {
  const identity = useCurrentIdentity();
  const principal = identity.data?.isImpersonated ? identity.data.operatorAccess : identity.data?.user;
  const accessKey = `${identity.sessionId}:${identity.data?.isImpersonated ? "acting-as" : "direct"}:${identity.data?.user?.id || "unknown"}:${principal?.activePlatformRole}:${(principal?.effectivePermissions || []).join(",")}`;
  const query = useQuery<Service[]>({
    queryKey: ["/api/admin/services", "view=all", accessKey],
    enabled: identity.isSuccess,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/services?view=all", { credentials: "include", signal });
      if (!response.ok) throw new Error("Could not load services");
      return rowsFrom(await response.json());
    },
  });
  return { ...query, identity, accessKey };
}
function useWorkspaceState() {
  const search = useSearch();
  const params = new URLSearchParams(search);
  const [, setLocation] = useLocation();
  const workspace = params.get("workspace");
  const filter = params.get("stage") || "all";
  const view: "board" | "list" = params.get("view") === "board" ? "board" : "list";
  const term = params.get("search") || "";
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(search);
    if (!value || (key === "stage" && value === "all") || (key === "view" && value === "list")) next.delete(key);
    else next.set(key, value);
    setLocation(`/admin/dashboard/services${next.size ? `?${next}` : ""}`, { replace: key === "search" });
  };
  return { workspace, quoteWorkspace: params.get("quoteWorkspace"), filter, view, term, returnUrl: buildServiceReturnUrl(search), assignment: params.get("assignment"), alerts: params.get("alerts") === "true", update };
}
function ServiceRows({ services, lang, open, workspace, quoteWorkspace }: { services: Service[]; lang: Lang; open: (id: string) => void; workspace: string | null; quoteWorkspace: string | null }) {
  return <WorkspaceTableShell className="min-w-0" ariaLabel={lang === "es" ? "Tabla de servicios" : "Services table"}><WorkspaceTableViewport ariaLabel={lang === "es" ? "Recorrer tabla de servicios" : "Browse services table"} tableClassName="w-full min-w-[960px] text-sm">
    <thead className="border-b bg-[#f7f4f8]"><tr>{(lang === "es" ? ["Cliente", "Servicio / cotización de origen", "Sucursal / empresa", "Fecha acordada", "Cobro", "Preparación", "Recursos", "Etapa", "Alertas"] : ["Customer", "Service / originating quote", "Branch / company", "Agreed date", "Collection", "Readiness", "Resources", "Stage", "Alerts"]).map(label => <th key={label} className="whitespace-nowrap px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide text-[#6d6075]">{label}</th>)}</tr></thead>
    <tbody>{services.map(service => {
      const resolved = serviceLifecycleForRecord(service); const stage = SERVICE_LIFECYCLE.find(s => s.key === resolved.stage);
      return <tr key={service.id} tabIndex={0} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(service.id); } }} onClick={() => open(service.id)}
        className="cursor-pointer border-b border-[#4e2069]/10 transition-colors hover:bg-[#f8f5f9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#4e2069]">
        <td className="p-3 font-semibold">{service.customerName || service.customerEmail || "—"}{service.alerts?.length ? <p className="mt-1 text-xs text-amber-800"><AlertTriangle className="mr-1 inline h-3 w-3" />{service.alerts.length} {lang === "es" ? "alertas" : "alerts"}</p> : null}</td>
        <td className="p-3"><p className="font-mono text-xs font-semibold text-[#4e2069]">{serviceReference(service.serviceNumber, lang)}</p><p className="text-xs text-muted-foreground">{lang === "es" ? "Cotización" : "Quote"}: {service.quoteId
          ? <a className="underline underline-offset-2" href={originatingQuoteHref(encodeURIComponent(service.quoteId), workspace, quoteWorkspace)} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>{service.quoteNumber || service.quoteId}</a>
          : service.quoteNumber || "—"}</p></td>
        <td className="p-3">{service.branchName || service.companyName || "—"}</td>
        <td className="whitespace-nowrap p-3"><CalendarDays className="mr-1 inline h-3.5 w-3.5" />{pickupLabel(service.snapshot?.commercialTerms?.snapshot || service.snapshot, lang)}</td>
        <td className="p-3"><Badge variant="outline">{service.collectionStatus || "—"}</Badge></td>
        <td className="p-3"><Badge variant={service.readinessStatus === "ready" ? "default" : "outline"}>{service.readinessStatus || "—"}</Badge></td>
        <td className="p-3"><span className="inline-flex items-center gap-1"><Truck className="h-3.5 w-3.5" />{service.fulfillment?.currentReservation?.status === "confirmed" ? (lang === "es" ? "Reservados" : "Reserved") : (lang === "es" ? "Pendiente" : "Pending")}</span>{!(service.assignmentId || service.assignment?.id) && <p className="text-xs text-muted-foreground">{lang === "es" ? "Mover pendiente" : "Mover pending"}</p>}</td>
        <td className="p-3"><Badge variant="secondary">{stage?.[lang] || (resolved.rawStage ? `${lang === "es" ? "Histórica" : "Historical"} · ${resolved.rawStage}` : (lang === "es" ? "Sin clasificar" : "Unclassified"))}</Badge></td>
        <td className="p-3">{service.alerts?.length ? <Badge className="bg-amber-100 text-amber-950">{service.alerts.length}</Badge> : "—"}</td>
      </tr>;
    })}</tbody>
  </WorkspaceTableViewport></WorkspaceTableShell>;
}
function ServiceBoard({ services, lang, open }: { services: Service[]; lang: Lang; open: (id: string) => void }) {
  const groups = [...SERVICE_LIFECYCLE.map(stage => ({ id: stage.key, label: stage[lang], items: services.filter(service => serviceLifecycleForRecord(service).stage === stage.key) })),
    { id: "unclassified", label: lang === "es" ? "Sin clasificar / histórico" : "Unclassified / historical", items: services.filter(service => !serviceLifecycleForRecord(service).stage) }];
  return <WorkspaceBoardShell className="flex snap-x gap-3 overflow-x-auto pb-3" role="region" tabIndex={0} ariaLabel={lang === "es" ? "Tablero de servicios de solo lectura" : "Read-only services board"}>
    {groups.map(group => <WorkspaceBoardColumn key={group.id} id={`service-column-${group.id}`} title={group.label} count={group.items.length}
      countLabel={`${group.items.length} ${lang === "es" ? "servicios" : "services"}`} color="#b85631">
      {group.items.length ? group.items.map(service => <button key={service.id} type="button" onClick={() => open(service.id)} className="rounded-lg border bg-card p-3 text-left shadow-sm hover:border-[#4e2069]/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069]">
        <span className="font-mono text-xs font-semibold text-[#4e2069]">{serviceReference(service.serviceNumber, lang)}</span><p className="mt-1 font-semibold">{service.customerName || service.customerEmail || "—"}</p>
        {!serviceLifecycleForRecord(service).stage && serviceLifecycleForRecord(service).rawStage && <p className="mt-1 text-xs text-muted-foreground">{lang === "es" ? "Etapa original" : "Raw stage"}: {serviceLifecycleForRecord(service).rawStage}</p>}
        <p className="mt-2 text-xs text-muted-foreground"><CalendarDays className="mr-1 inline h-3 w-3" />{dateOf(service) ? pickupLabel(service.snapshot?.commercialTerms?.snapshot || service.snapshot, lang) : (lang === "es" ? "Fecha pendiente" : "Date pending")}</p>
        {service.alerts?.length ? <p className="mt-2 text-xs text-amber-800"><AlertTriangle className="mr-1 inline h-3 w-3" />{service.alerts.length} {lang === "es" ? "alertas" : "alerts"}</p> : null}
      </button>) : <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">{lang === "es" ? "Sin servicios en esta etapa." : "No services in this stage."}</p>}
    </WorkspaceBoardColumn>)}
  </WorkspaceBoardShell>;
}
function ServiceList({ overview = false }: { overview?: boolean }) {
  const { i18n } = useTranslation(); const lang: Lang = i18n.language === "es" ? "es" : "en";
  const state = useWorkspaceState(); const query = useServiceRecords(); const [, setLocation] = useLocation();
  const dateScopedView = state.filter === "today" || state.filter === "upcoming";
  const dateScope = useQuery<Service[]>({
    queryKey: ["/api/admin/services", "date-scope", state.filter, query.accessKey],
    enabled: query.identity.isSuccess && dateScopedView,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/admin/services?view=${state.filter}`, { credentials: "include", signal });
      if (!response.ok) throw new Error("Could not verify the server-scoped service date set");
      return rowsFrom(await response.json());
    },
  });
  const compatibility = useQuery<{ historical_unnumbered: number; installed: boolean; sequence_installed: boolean }>({
    queryKey: ["/api/admin/services/numbering-compatibility", query.accessKey],
    enabled: query.identity.isSuccess && query.isSuccess && !overview,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/services/numbering-compatibility", { credentials: "include", signal });
      if (!response.ok) throw new Error("Numbering compatibility unavailable");
      return response.json();
    },
  });
  const open = (id: string) => {
    const href = serviceWorkspaceHref(`/admin/dashboard/services/${encodeURIComponent(id)}`, state.workspace);
    const [path, queryString] = href.split("?");
    const params = new URLSearchParams(queryString);
    if (state.quoteWorkspace) params.set("quoteWorkspace", state.quoteWorkspace);
    params.set("returnTo", state.returnUrl);
    setLocation(`${path}?${params}`);
  };
  const scopedDateIds = useMemo(() => new Set((dateScope.data || []).map(service => service.id)), [dateScope.data]);
  const services = useMemo(() => (query.data || []).filter(service => {
    const stage = serviceLifecycleForRecord(service).stage;
    const searchText = `${service.serviceNumber || ""} ${service.customerName || ""} ${service.customerEmail || ""} ${service.quoteNumber || ""} ${service.branchName || ""} ${service.companyName || ""} ${serviceLifecycleForRecord(service).rawStage}`.toLocaleLowerCase();
    return (!state.term.trim() || searchText.includes(state.term.trim().toLocaleLowerCase())) &&
      (dateScopedView ? scopedDateIds.has(service.id) : state.filter === "all" || stage === state.filter || state.filter === "unknown" && !stage) &&
      (!state.assignment || state.assignment !== "unassigned" || !(service.assignmentId || service.assignment?.id)) &&
      (!state.alerts || !!service.alerts?.length);
  }), [query.data, state.term, state.filter, state.assignment, state.alerts, dateScopedView, scopedDateIds]);
  const title = overview ? (lang === "es" ? "Resumen de servicios" : "Service overview") : (lang === "es" ? "Servicios" : "Services");
  const counts = useMemo(() => {
    const all = query.data || [];
    return { total: all.length, preparing: all.filter(s => serviceLifecycleForRecord(s).stage === "preparing").length,
      unassigned: all.filter(s => !(s.assignmentId || s.assignment?.id)).length, alerts: all.filter(s => s.alerts?.length).length,
      unclassified: all.filter(s => !serviceLifecycleForRecord(s).stage).length,
      stages: SERVICE_LIFECYCLE.map(item => ({ ...item, count: all.filter(s => serviceLifecycleForRecord(s).stage === item.key).length })) };
  }, [query.data]);
  const dashboard = <div className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.16em] text-[#b85631]"><ClipboardList className="h-4 w-4" />{state.workspace === "admin-customer-care" ? (lang === "es" ? "Atención al cliente" : "Customer Care") : (lang === "es" ? "Operaciones" : "Operations")}</p><h1 className="mt-1 text-3xl font-semibold tracking-tight text-[#351d3d]">{title}</h1><p className="mt-1 text-sm text-muted-foreground">{lang === "es" ? "La preparación y asignación operativa se muestran separadas del estado financiero." : "Operational readiness and assignment stay distinct from financial state."}</p></div>
      {!overview && <WorkspaceViewToggle view={state.view} lang={lang} onChange={view => state.update("view", view)} />}
    </header>
    {!overview && compatibility.data && <p role="status" className="text-sm text-muted-foreground">
      {lang === "es" ? "Servicios históricos sin número" : "Historical services without a number"}: {compatibility.data.historical_unnumbered}.
      {" "}{lang === "es" ? "No se asignan números históricos automáticamente." : "Historical numbers are never assigned automatically."}
      {(!compatibility.data.installed || !compatibility.data.sequence_installed) && (lang === "es" ? " La nueva numeración requiere instalación aprobada." : " New numbering requires approved installation.")}
    </p>}
    {!overview && compatibility.isError && <p role="alert" className="text-sm text-amber-800">{lang === "es" ? "No se pudo verificar la compatibilidad de numeración." : "Numbering compatibility could not be verified."}</p>}
    {overview ? <section aria-label={lang === "es" ? "Indicadores de servicios autorizados" : "Authorized service indicators"} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {[{ label: lang === "es" ? "Servicios accesibles" : "Accessible services", count: counts.total, filter: "all", icon: ClipboardList },
        { label: lang === "es" ? "En preparación" : "Preparing", count: counts.preparing, filter: "preparing", icon: Clock3 },
        { label: lang === "es" ? "Sin asignación" : "Unassigned", count: counts.unassigned, filter: "assignment", icon: Truck },
        { label: lang === "es" ? "Con alertas existentes" : "With existing alerts", count: counts.alerts, filter: "alerts", icon: AlertTriangle },
        { label: lang === "es" ? "Sin clasificar / histórico" : "Unclassified / historical", count: counts.unclassified, filter: "unknown", icon: GitBranch }].map(item => <button key={item.label} onClick={() => {
          const params = new URLSearchParams(); if (state.workspace) params.set("workspace", state.workspace);
          if (item.filter === "preparing") params.set("stage", item.filter);
          if (item.filter === "unknown") params.set("stage", item.filter);
          if (item.filter === "assignment") params.set("assignment", "unassigned");
          if (item.filter === "alerts") params.set("alerts", "true");
          setLocation(`/admin/dashboard/services${params.size ? `?${params}` : ""}`);
        }} className="rounded-xl border border-[#4e2069]/15 bg-card p-4 text-left transition-colors hover:bg-[#f8f5f9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069]">
        <item.icon className="h-5 w-5 text-[#b85631]" /><p className="mt-4 text-2xl font-semibold tabular-nums text-[#351d3d]">{query.isSuccess ? item.count : "—"}</p><p className="text-sm text-muted-foreground">{item.label}</p></button>)}
    </section> : null}
    {overview && <section className="rounded-xl border border-[#4e2069]/15 bg-card p-4"><div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">{lang === "es" ? "Etapas actuales" : "Current stages"}</h2><Button variant="outline" size="sm" onClick={() => setLocation(serviceWorkspaceHref("/admin/dashboard/services", state.workspace))}>{lang === "es" ? "Ver servicios" : "View services"}</Button></div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{counts.stages.map(stage => <button key={stage.key} onClick={() => setLocation(`/admin/dashboard/services?stage=${stage.key}${state.workspace ? `&workspace=${state.workspace}` : ""}`)} className="flex items-center justify-between rounded-lg border p-3 text-left hover:bg-[#f8f5f9]"><span>{stage[lang]}</span><Badge variant="secondary">{query.isSuccess ? stage.count : "—"}</Badge></button>)}
        <button onClick={() => setLocation(`/admin/dashboard/services?stage=unknown${state.workspace ? `&workspace=${state.workspace}` : ""}`)} className="flex items-center justify-between rounded-lg border p-3 text-left hover:bg-[#f8f5f9]"><span>{lang === "es" ? "Sin clasificar / histórico" : "Unclassified / historical"}</span><Badge variant="secondary">{query.isSuccess ? counts.unclassified : "—"}</Badge></button>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{lang === "es" ? "Las cantidades reflejan únicamente servicios devueltos con tu acceso actual. La disponibilidad no implica que el pago esté confirmado." : "Counts include only services returned for your current access. Operational availability does not imply payment confirmation."}</p>
    </section>}
    {!overview && <div className="flex flex-wrap gap-2"><div className="relative min-w-[min(100%,240px)] flex-1"><Search aria-hidden className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" value={state.term} onChange={event => state.update("search", event.target.value)} placeholder={lang === "es" ? "Buscar cliente, cotización o sucursal" : "Search customer, quote or branch"} aria-label={lang === "es" ? "Buscar servicios" : "Search services"} /></div>
      <Select value={state.filter} onValueChange={value => state.update("stage", value)}><SelectTrigger className="w-full sm:w-[240px]" aria-label={lang === "es" ? "Filtrar servicios" : "Filter services"}><SelectValue /></SelectTrigger><SelectContent>{filterOptions.map(option => <SelectItem key={option} value={option}>{filterName(option, lang)}</SelectItem>)}<SelectItem value="unknown">{lang === "es" ? "Sin clasificar / histórico" : "Unclassified / historical"}</SelectItem></SelectContent></Select></div>}
     {!overview && (state.assignment === "unassigned" || state.alerts) && <div className="flex flex-wrap gap-2" aria-label={lang === "es" ? "Filtros de pendientes" : "Pending filters"}>
       {state.assignment === "unassigned" && <Button variant="outline" size="sm" onClick={() => state.update("assignment", "")}>{lang === "es" ? "Quitar sin asignación" : "Clear unassigned"}</Button>}
       {state.alerts && <Button variant="outline" size="sm" onClick={() => state.update("alerts", "")}>{lang === "es" ? "Quitar alertas" : "Clear alerts"}</Button>}
     </div>}
     {query.identity.isPending || query.isLoading || dateScope.isLoading ? <Card><CardContent className="space-y-3 p-5" aria-label={lang === "es" ? "Cargando servicios" : "Loading services"}><div className="workspace-skeleton h-12" /><div className="workspace-skeleton h-12" /><div className="workspace-skeleton h-12" /></CardContent></Card> :
       query.identity.isError || query.isError || dateScope.isError ? <Card><CardContent className="flex flex-wrap items-center justify-between gap-3 p-6" role="alert" data-testid="services-load-error">
         <div><p className="font-semibold">{query.identity.isError ? (lang === "es" ? "No se pudo confirmar la identidad activa." : "The active identity could not be confirmed.") : dateScope.isError ? (lang === "es" ? "No se pudo verificar el conjunto de fechas para este filtro." : "The server-scoped date set could not be verified for this filter.") : (lang === "es" ? "No se pudieron cargar los servicios." : "Services could not be loaded.")}</p>
           <p className="text-sm text-muted-foreground">{lang === "es" ? "No se debe interpretar como una lista vacía." : "This should not be interpreted as an empty list."}</p></div>
         <Button variant="outline" data-testid="services-retry" disabled={query.isFetching || dateScope.isFetching || query.identity.isFetching}
           onClick={() => query.identity.isError ? query.identity.refetch() : dateScope.isError ? dateScope.refetch() : query.refetch()}>{lang === "es" ? "Reintentar" : "Retry"}</Button></CardContent></Card> :
      overview ? (query.data?.length === 0 ? <p role="status" className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">{lang === "es" ? "Todavía no hay servicios accesibles con tu acceso actual." : "There are no accessible services for your current access yet."}</p> : null) : <Card className="overflow-hidden"><CardHeader className="border-b bg-[#f9f7fa] py-3"><CardTitle className="flex items-center gap-2 text-base"><ClipboardList className="h-4 w-4 text-[#4e2069]" />{lang === "es" ? "Registro de servicios" : "Service worklist"}<Badge data-testid="tab-services" variant="outline">{services.length}</Badge></CardTitle></CardHeader><CardContent className="p-3 sm:p-4">
         {services.length === 0 ? <div className="rounded-lg border border-dashed p-10 text-center"><p className="font-semibold">{lang === "es" ? "No hay servicios para este filtro." : "No services match this filter."}</p><p className="mt-1 text-sm text-muted-foreground">{lang === "es" ? "Prueba otra etapa o búsqueda." : "Try another stage or search."}</p></div> :
          state.view === "list" ? <ServiceRows services={services} lang={lang} open={open} workspace={state.workspace} quoteWorkspace={state.quoteWorkspace} /> : <ServiceBoard services={services} lang={lang} open={open} />}
      </CardContent></Card>}
  </div>;
  return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin">{dashboard}</DashboardLayout>;
}
export default function AdminServices() { return <ServiceList />; }
export function AdminServiceOverview() { return <ServiceList overview />; }
export function AdminServiceStages() {
  const { i18n } = useTranslation(); const lang: Lang = i18n.language === "es" ? "es" : "en";
  return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div className="space-y-4">
    <header><p className="text-xs font-bold uppercase tracking-[.16em] text-[#b85631]">{lang === "es" ? "Servicios" : "Services"}</p><h1 className="mt-1 text-3xl font-semibold text-[#351d3d]">{lang === "es" ? "Etapas del servicio" : "Service stages"}</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{lang === "es" ? "Esta configuración conserva su alcance cosmético local. No modifica las etapas operativas, permisos, transiciones ni la interpretación de registros históricos." : "This configuration remains local and cosmetic. It does not change operational stages, permissions, transitions, or interpretation of historical records."}</p></header>
    <ServiceStageManagement />
  </div></DashboardLayout>;
}

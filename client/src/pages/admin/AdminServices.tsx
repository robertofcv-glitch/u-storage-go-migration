import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, ClipboardList, Clock3, GitBranch, Search, Truck } from "lucide-react";
import { serviceWorkspaceHref, originatingQuoteHref } from "@shared/adminWorkspaces";
import { SERVICE_LIFECYCLE, serviceLifecycleForRecord, serviceVisibleFilter } from "@shared/serviceLifecycle";
import { serviceReference } from "@shared/serviceIdentity";
import { serviceAppointmentLabel } from "@shared/serviceWorkingDetails";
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
import { ServiceIcon, serviceStagePresentation } from "@/components/services/ServiceJourneyPresentation";

type Lang = "en" | "es";
type Service = {
  id: string; serviceNumber?: string | null; quoteId?: string; quoteNumber?: string | null;
  customerName?: string | null; customerEmail?: string | null; branchName?: string | null; companyName?: string | null;
  serviceDate?: string | null; moveDate?: string | null; collectionStatus?: string | null; readinessStatus?: string | null;
  assignmentId?: string | null; assignment?: { id?: string | null } | null; stage?: string | null; operationalStage?: string | null; alerts?: string[];
  snapshot?: any; fulfillment?: { currentReservation?: { status: string } }; resources?: any; survey?: { status: "rated" | "unrated" | "unavailable"; overall: number | null };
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
function useServiceRecords() {
  const identity = useCurrentIdentity();
  const principal = identity.data?.isImpersonated ? identity.data.operatorAccess : identity.data?.user;
  const accessKey = `${identity.sessionId}:${identity.data?.isImpersonated ? "acting-as" : "direct"}:${identity.data?.user?.id || "unknown"}:${principal?.activePlatformRole}:${(principal?.effectivePermissions || []).join(",")}`;
  const query = useQuery<Service[]>({
    queryKey: ["/api/admin/services", "view=all", accessKey],
    enabled: identity.isSuccess,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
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
  const filter = serviceVisibleFilter(params.get("stage"));
  useEffect(() => {
    if (params.get("stage") && params.get("stage") !== filter) {
      const next = new URLSearchParams(search);
      next.set("stage", filter);
      setLocation(`/admin/dashboard/services?${next}`, { replace: true });
    }
  }, [search, filter, setLocation]);
  const view: "board" | "list" = params.get("view") === "board" ? "board" : "list";
  const term = params.get("search") || "";
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(search);
    if (!value || (key === "stage" && value === "all") || (key === "view" && value === "list")) next.delete(key);
    else next.set(key, value);
    setLocation(`/admin/dashboard/services${next.size ? `?${next}` : ""}`, { replace: key === "search" });
  };
  return { workspace, quoteWorkspace: params.get("quoteWorkspace"), filter, view, term, returnUrl: buildServiceReturnUrl(search), assignment: params.get("assignment"), alerts: params.get("alerts") === "true", survey: params.get("survey") || "", update };
}
const finishedStages = ["finished", "completed", "post_service", "service_performed", "closed"];
function SurveyBadge({ survey, lang, finished = false }: { survey?: Service["survey"]; lang: Lang; finished?: boolean }) {
  if (!survey && !finished) return null;
  const status = survey?.status || "unavailable";
  const text = status === "rated" ? `${finished ? (lang === "es" ? "Terminado · Calificado" : "Finished · Rated") : (lang === "es" ? "Encuesta terminada · Calificado" : "Survey completed · Rated")}${survey?.overall != null ? ` · ${survey.overall}/5` : ""}` :
    status === "unrated" ? (finished ? (lang === "es" ? "Terminado · Sin calificar" : "Finished · Unrated") : (lang === "es" ? "Encuesta sin calificación" : "Survey not rated")) :
      (finished ? (lang === "es" ? "Terminado · Calificación no disponible" : "Finished · Rating unavailable") : (lang === "es" ? "Calificación no disponible" : "Rating unavailable"));
  return <Badge className={status === "rated" ? "bg-emerald-100 text-emerald-900" : status === "unavailable" || !survey ? "bg-amber-100 text-amber-950" : "bg-[#eee7f0] text-[#392542]"}>{text}</Badge>;
}
function ServiceRows({ services, lang, open, workspace, quoteWorkspace }: { services: Service[]; lang: Lang; open: (id: string) => void; workspace: string | null; quoteWorkspace: string | null }) {
  return <WorkspaceTableShell className="services-table-workspace flex min-h-0 min-w-0 flex-1 flex-col" ariaLabel={lang === "es" ? "Tabla de servicios" : "Services table"}><WorkspaceTableViewport ariaLabel={lang === "es" ? "Recorrer tabla de servicios" : "Browse services table"} tableClassName="w-full min-w-[960px] text-sm">
    <thead className="border-b bg-[#f7f4f8]"><tr>{(lang === "es" ? ["Cliente", "Servicio / cotización de origen", "Sucursal / empresa", "Cita actual", "Cobro", "Preparación", "Recursos", "Etapa", "Encuesta", "Alertas"] : ["Customer", "Service / originating quote", "Branch / originating quote", "Current appointment", "Collection", "Readiness", "Resources", "Stage", "Survey", "Alerts"]).map(label => <th key={label} className="whitespace-nowrap px-3 py-3 text-left text-[10px] font-bold uppercase tracking-[.12em] text-[#6d6075]">{label}</th>)}</tr></thead>
    <tbody>{services.map(service => {
      const resolved = serviceLifecycleForRecord(service); const stage = SERVICE_LIFECYCLE.find(s => s.key === resolved.stage);
      return <tr key={service.id} tabIndex={0} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(service.id); } }} onClick={() => open(service.id)}
        className="cursor-pointer border-b border-[#4e2069]/10 transition-colors hover:bg-[#f8f5f9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#4e2069]">
        <td className="p-3 font-semibold">{service.customerName || service.customerEmail || "—"}{service.alerts?.length ? <p className="mt-1 text-xs text-amber-800"><AlertTriangle className="mr-1 inline h-3 w-3" />{service.alerts.length} {lang === "es" ? "alertas" : "alerts"}</p> : null}</td>
        <td className="p-3"><p className="font-mono text-xs font-semibold text-[#4e2069]">{serviceReference(service.serviceNumber, lang)}</p><p className="text-xs text-muted-foreground">{lang === "es" ? "Cotización" : "Quote"}: {service.quoteId
          ? <a className="underline underline-offset-2" href={originatingQuoteHref(encodeURIComponent(service.quoteId), workspace, quoteWorkspace)} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>{service.quoteNumber || service.quoteId}</a>
          : service.quoteNumber || "—"}</p></td>
        <td className="p-3">{service.branchName || service.companyName || "—"}</td>
        <td className="whitespace-nowrap p-3"><CalendarDays className="mr-1 inline h-3.5 w-3.5" />{serviceAppointmentLabel(service, lang)}</td>
        <td className="p-3"><Badge variant="outline">{service.collectionStatus || "—"}</Badge></td>
        <td className="p-3"><Badge variant={service.readinessStatus === "ready" ? "default" : "outline"}>{service.readinessStatus || "—"}</Badge></td>
        <td className="p-3"><span className="inline-flex items-center gap-1"><Truck className="h-3.5 w-3.5" />{service.fulfillment?.currentReservation?.status === "confirmed" ? (lang === "es" ? "Reservados" : "Reserved") : (lang === "es" ? "Pendiente" : "Pending")}</span>{!(service.assignmentId || service.assignment?.id) && <p className="text-xs text-muted-foreground">{lang === "es" ? "Mover pendiente" : "Mover pending"}</p>}</td>
        <td className="p-3"><Badge variant="secondary">{stage?.[lang] || (resolved.rawStage ? `${lang === "es" ? "Histórica" : "Historical"} · ${resolved.rawStage}` : (lang === "es" ? "Sin clasificar" : "Unclassified"))}</Badge></td>
        <td className="p-3"><SurveyBadge survey={service.survey} lang={lang} finished={finishedStages.includes(resolved.stage || "")} /></td>
        <td className="p-3">{service.alerts?.length ? <Badge className="bg-amber-100 text-amber-950">{service.alerts.length}</Badge> : "—"}</td>
      </tr>;
    })}</tbody>
  </WorkspaceTableViewport></WorkspaceTableShell>;
}
function ServiceBoard({ services, lang, open }: { services: Service[]; lang: Lang; open: (id: string) => void }) {
  const board = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ previous: false, next: false });
  const updateEdges = useCallback(() => {
    const element = board.current;
    if (!element) return;
    const next = {
      previous: element.scrollLeft > 2,
      next: element.scrollLeft + element.clientWidth < element.scrollWidth - 2,
    };
    setEdges(current => current.previous === next.previous && current.next === next.next ? current : next);
  }, []);
  useEffect(() => {
    const element = board.current;
    if (!element) return;
    updateEdges();
    const observer = new ResizeObserver(updateEdges);
    observer.observe(element);
    element.addEventListener("scroll", updateEdges, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", updateEdges);
    };
  }, [updateEdges, services.length]);
  const scrollStages = (direction: number) => {
    const element = board.current;
    if (!element) return;
    element.scrollBy({
      left: direction * Math.max(160, element.clientWidth - 32),
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  };
  const groups = [...SERVICE_LIFECYCLE.map(stage => ({ id: stage.key, label: stage[lang], items: services.filter(service => serviceLifecycleForRecord(service).stage === stage.key) })),
    { id: "unclassified", label: lang === "es" ? "Sin clasificar / histórico" : "Unclassified / historical", items: services.filter(service => !serviceLifecycleForRecord(service).stage) }];
  return <WorkspaceBoardShell className="services-kanban-workspace flex min-h-0 min-w-0 max-w-full flex-1 flex-col" ariaLabel={lang === "es" ? "Tablero de servicios de solo lectura" : "Read-only services board"}>
    <div className="services-board-browse flex shrink-0 flex-wrap items-center justify-between gap-2 px-0.5 pb-2">
      <p className="text-xs text-muted-foreground">{lang === "es" ? "Abre una tarjeta para consultar el expediente · recorre las etapas horizontalmente" : "Open a card to view its record · browse stages horizontally"}</p>
      <div className="flex items-center gap-1.5">
        <span className="mr-1 text-[11px] text-muted-foreground">{lang === "es" ? "Recorrer etapas" : "Browse stages"}</span>
        <Button type="button" variant="outline" size="icon" className="h-8 w-8" disabled={!edges.previous}
          aria-label={lang === "es" ? "Etapas anteriores" : "Previous stages"} onClick={() => scrollStages(-1)}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button type="button" variant="outline" size="icon" className="h-8 w-8" disabled={!edges.next}
          aria-label={lang === "es" ? "Etapas siguientes" : "Next stages"} onClick={() => scrollStages(1)}>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
    <div ref={board} className="services-kanban-scroll min-h-0 min-w-0 max-w-full flex-1 snap-x snap-proximity overflow-x-auto overflow-y-hidden overscroll-x-contain rounded-xl pb-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069] focus-visible:ring-offset-2"
      tabIndex={0} role="region" aria-label={lang === "es" ? "Etapas del servicio, desplazamiento horizontal. Usa las flechas izquierda y derecha." : "Service stages, horizontal scrolling. Use the left and right arrow keys."}
      onKeyDown={event => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          scrollStages(event.key === "ArrowRight" ? 1 : -1);
        } else if (event.key === "Home" || event.key === "End") {
          event.preventDefault();
          const element = board.current;
          element?.scrollTo({ left: event.key === "Home" ? 0 : element.scrollWidth, behavior: "auto" });
        }
      }}>
      <div className="services-kanban-columns flex h-full w-max min-w-full items-stretch gap-3 px-0.5 pb-1">
        {groups.map(group => <WorkspaceBoardColumn key={group.id} id={`service-column-${group.id}`} title={group.label} count={group.items.length}
          countLabel={`${group.items.length} ${lang === "es" ? "servicios" : "services"}`} color="#b85631">
          {group.items.length ? group.items.map(service => <button key={service.id} type="button" onClick={() => open(service.id)} className="min-w-0 break-words [overflow-wrap:anywhere] rounded-lg border bg-card p-3 text-left shadow-sm hover:border-[#4e2069]/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069]">
            <span className="font-mono text-xs font-semibold text-[#4e2069]">{serviceReference(service.serviceNumber, lang)}</span><p className="mt-1 font-semibold">{service.customerName || service.customerEmail || "—"}</p>
            {!serviceLifecycleForRecord(service).stage && serviceLifecycleForRecord(service).rawStage && <p className="mt-1 text-xs text-muted-foreground">{lang === "es" ? "Etapa original" : "Raw stage"}: {serviceLifecycleForRecord(service).rawStage}</p>}
            <p className="mt-2 text-xs text-muted-foreground"><CalendarDays className="mr-1 inline h-3 w-3" />{serviceAppointmentLabel(service, lang)}</p>
            <div className="mt-2"><SurveyBadge survey={service.survey} lang={lang} finished={finishedStages.includes(serviceLifecycleForRecord(service).stage || "")} /></div>
            {service.alerts?.length ? <p className="mt-2 text-xs text-amber-800"><AlertTriangle className="mr-1 inline h-3 w-3" />{service.alerts.length} {lang === "es" ? "alertas" : "alerts"}</p> : null}
          </button>) : <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">{lang === "es" ? "Sin servicios en esta etapa." : "No services in this stage."}</p>}
        </WorkspaceBoardColumn>)}
      </div>
    </div>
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
      (!state.survey || (finishedStages.includes(serviceLifecycleForRecord(service).stage || "") &&
        (state.survey === "unavailable" ? !service.survey || service.survey.status === "unavailable" : service.survey?.status === state.survey))) &&
      (!state.assignment || state.assignment !== "unassigned" || !(service.assignmentId || service.assignment?.id)) &&
      (!state.alerts || !!service.alerts?.length);
  }), [query.data, state.term, state.filter, state.survey, state.assignment, state.alerts, dateScopedView, scopedDateIds]);
  const title = overview ? (lang === "es" ? "Resumen de servicios" : "Service overview") : (lang === "es" ? "Servicios" : "Services");
  const boardPage = !overview;
  const counts = useMemo(() => {
    const all = query.data || [];
    return { total: all.length, preparing: all.filter(s => serviceLifecycleForRecord(s).stage === "preparing").length,
      operationsPreparing: all.filter(s => serviceLifecycleForRecord(s).stage === "operations_preparing").length,
      unassigned: all.filter(s => !(s.assignmentId || s.assignment?.id)).length, alerts: all.filter(s => s.alerts?.length).length,
      unclassified: all.filter(s => !serviceLifecycleForRecord(s).stage).length,
      rated: all.filter(s => finishedStages.includes(serviceLifecycleForRecord(s).stage || "") && s.survey?.status === "rated").length,
      unrated: all.filter(s => finishedStages.includes(serviceLifecycleForRecord(s).stage || "") && s.survey?.status === "unrated").length,
       unavailable: all.filter(s => finishedStages.includes(serviceLifecycleForRecord(s).stage || "") && (!s.survey || s.survey.status === "unavailable")).length,
      stages: SERVICE_LIFECYCLE.map(item => ({ ...item, count: all.filter(s => serviceLifecycleForRecord(s).stage === item.key).length })) };
  }, [query.data]);
  const cxPreparationLabel = SERVICE_LIFECYCLE.find(item => item.key === "preparing")?.[lang] || (lang === "es" ? "Preparación Experiencia del Cliente" : "Customer Experience preparation");
  const operationsPreparationLabel = SERVICE_LIFECYCLE.find(item => item.key === "operations_preparing")?.[lang] || (lang === "es" ? "Preparación Operaciones" : "Operations preparation");
  const dashboard = <div className={boardPage ? "services-board-page" : "space-y-5"}>
    <header className={`flex flex-wrap items-end justify-between gap-3${boardPage ? " services-board-heading" : ""}`}><div><p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.16em] text-[#b85631]"><ClipboardList className="h-4 w-4" />{state.workspace === "admin-customer-care" ? (lang === "es" ? "Atención al cliente" : "Customer Care") : (lang === "es" ? "Operaciones" : "Operations")}</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#351d3d]">{title}</h1><p className="mt-1 text-sm text-muted-foreground">{lang === "es" ? "La preparación y asignación operativa se muestran separadas del estado financiero." : "Operational readiness and assignment stay distinct from financial state."}</p></div>
      {!overview && <WorkspaceViewToggle view={state.view} lang={lang} onChange={view => state.update("view", view)} />}
    </header>
    {!overview && compatibility.data && <p role="status" className={`text-sm text-muted-foreground${boardPage ? " services-board-notice" : ""}`}>
      {lang === "es" ? "Servicios históricos sin número" : "Historical services without a number"}: {compatibility.data.historical_unnumbered}.
      {" "}{lang === "es" ? "No se asignan números históricos automáticamente." : "Historical numbers are never assigned automatically."}
      {(!compatibility.data.installed || !compatibility.data.sequence_installed) && (lang === "es" ? " La nueva numeración requiere instalación aprobada." : " New numbering requires approved installation.")}
    </p>}
    {!overview && compatibility.isError && <p role="alert" className={`text-sm text-amber-800${boardPage ? " services-board-notice" : ""}`}>{lang === "es" ? "No se pudo verificar la compatibilidad de numeración." : "Numbering compatibility could not be verified."}</p>}
    {overview ? <section aria-label={lang === "es" ? "Indicadores de servicios autorizados" : "Authorized service indicators"} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {[{ label: lang === "es" ? "Servicios accesibles" : "Accessible services", count: counts.total, filter: "all", icon: ClipboardList },
        { label: cxPreparationLabel, count: counts.preparing, filter: "preparing", icon: Clock3 },
        { label: operationsPreparationLabel, count: counts.operationsPreparing, filter: "operations_preparing", icon: GitBranch },
        { label: lang === "es" ? "Sin asignación" : "Unassigned", count: counts.unassigned, filter: "assignment", icon: Truck },
        { label: lang === "es" ? "Con alertas existentes" : "With existing alerts", count: counts.alerts, filter: "alerts", icon: AlertTriangle },
         { label: lang === "es" ? "Terminado · Calificado" : "Finished · Rated", count: counts.rated, filter: "rated", icon: ClipboardList },
         { label: lang === "es" ? "Terminado · Sin calificar" : "Finished · Unrated", count: counts.unrated, filter: "unrated", icon: ClipboardList },
         { label: lang === "es" ? "Terminado · Calificación no disponible" : "Finished · Rating unavailable", count: counts.unavailable, filter: "unavailable", icon: AlertTriangle },
        { label: lang === "es" ? "Sin clasificar / histórico" : "Unclassified / historical", count: counts.unclassified, filter: "unknown", icon: GitBranch }].map(item => <button key={item.label} onClick={() => {
          const params = new URLSearchParams(); if (state.workspace) params.set("workspace", state.workspace);
          if (item.filter === "preparing" || item.filter === "operations_preparing") params.set("stage", item.filter);
          if (item.filter === "unknown") params.set("stage", item.filter);
          if (item.filter === "assignment") params.set("assignment", "unassigned");
          if (item.filter === "alerts") params.set("alerts", "true");
           if (["rated", "unrated", "unavailable"].includes(item.filter)) params.set("survey", item.filter);
          setLocation(`/admin/dashboard/services${params.size ? `?${params}` : ""}`);
        }} className="rounded-xl border border-[#4e2069]/15 bg-card p-4 text-left transition-colors hover:bg-[#f8f5f9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069]">
        <ServiceIcon icon={item.icon} /><p className="mt-3 font-mono text-2xl font-semibold tabular-nums text-[#351d3d]">{query.isSuccess ? item.count : "—"}</p><p className="mt-1 text-sm text-muted-foreground">{item.label}</p></button>)}
    </section> : null}
    {overview && <section className="rounded-xl border border-[#4e2069]/15 bg-card p-4"><div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">{lang === "es" ? "Etapas actuales" : "Current stages"}</h2><Button variant="outline" size="sm" onClick={() => setLocation(serviceWorkspaceHref("/admin/dashboard/services", state.workspace))}>{lang === "es" ? "Ver servicios" : "View services"}</Button></div>
       <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{counts.stages.map(stage => <button key={stage.key} onClick={() => setLocation(`/admin/dashboard/services?stage=${stage.key}${state.workspace ? `&workspace=${state.workspace}` : ""}`)} className="flex min-w-0 items-center justify-between gap-2 rounded-lg border p-3 text-left text-sm hover:bg-[#f8f5f9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069]"><ServiceIcon icon={serviceStagePresentation(stage.key).icon} /><span className="min-w-0 flex-1 break-words">{stage[lang]}</span><Badge variant="secondary">{query.isSuccess ? stage.count : "—"}</Badge></button>)}
        <button onClick={() => setLocation(`/admin/dashboard/services?stage=unknown${state.workspace ? `&workspace=${state.workspace}` : ""}`)} className="flex items-center justify-between rounded-lg border p-3 text-left hover:bg-[#f8f5f9]"><span>{lang === "es" ? "Sin clasificar / histórico" : "Unclassified / historical"}</span><Badge variant="secondary">{query.isSuccess ? counts.unclassified : "—"}</Badge></button>
      </div>
       <p className="mt-3 text-xs text-muted-foreground">{lang === "es" ? "Encuesta es un seguimiento independiente: Terminado · Calificado y Terminado · Sin calificar no crean otra etapa ni cambian la evidencia de ejecución. Calificación no disponible no equivale a sin calificar." : "Survey is an independent follow-up: Finished · Rated and Finished · Unrated do not create another stage or change execution evidence. Rating unavailable is not the same as unrated."}</p>
    </section>}
    {!overview && <div className={`${boardPage ? "services-board-filters services-board-toolbar " : ""}flex flex-wrap gap-2`}><div className="relative min-w-[min(100%,240px)] flex-1"><Search aria-hidden className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className={boardPage ? "h-9 pl-9" : "pl-9"} value={state.term} onChange={event => state.update("search", event.target.value)} placeholder={lang === "es" ? "Buscar cliente, cotización o sucursal" : "Search customer, quote or branch"} aria-label={lang === "es" ? "Buscar servicios" : "Search services"} /></div>
       <Select value={state.filter} onValueChange={value => state.update("stage", value)}><SelectTrigger className="h-9 w-full sm:w-[240px]" aria-label={lang === "es" ? "Filtrar servicios" : "Filter services"}><SelectValue /></SelectTrigger><SelectContent>{filterOptions.map(option => <SelectItem key={option} value={option}>{filterName(option, lang)}</SelectItem>)}<SelectItem value="unknown">{lang === "es" ? "Sin clasificar / histórico" : "Unclassified / historical"}</SelectItem></SelectContent></Select>
       <Select value={state.survey || "all"} onValueChange={value => state.update("survey", value === "all" ? "" : value)}><SelectTrigger className="h-9 w-full sm:w-[220px]" aria-label={lang === "es" ? "Filtrar por encuesta" : "Filter by survey"}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{lang === "es" ? "Todas las encuestas" : "All survey states"}</SelectItem><SelectItem value="rated">{lang === "es" ? "Terminado · Calificado" : "Finished · Rated"}</SelectItem><SelectItem value="unrated">{lang === "es" ? "Terminado · Sin calificar" : "Finished · Unrated"}</SelectItem><SelectItem value="unavailable">{lang === "es" ? "Calificación no disponible" : "Rating unavailable"}</SelectItem></SelectContent></Select></div>}
      {!overview && (state.assignment === "unassigned" || state.alerts) && <div className={`flex flex-wrap gap-2${boardPage ? " services-board-pending-filters" : ""}`} aria-label={lang === "es" ? "Filtros de pendientes" : "Pending filters"}>
       {state.assignment === "unassigned" && <Button variant="outline" size="sm" onClick={() => state.update("assignment", "")}>{lang === "es" ? "Quitar sin asignación" : "Clear unassigned"}</Button>}
       {state.alerts && <Button variant="outline" size="sm" onClick={() => state.update("alerts", "")}>{lang === "es" ? "Quitar alertas" : "Clear alerts"}</Button>}
     </div>}
      <section className={boardPage ? "services-board-results" : undefined}>{query.identity.isPending || query.isLoading || dateScope.isLoading ? <Card><CardContent className="space-y-3 p-5" aria-label={lang === "es" ? "Cargando servicios" : "Loading services"}><div className="workspace-skeleton h-12" /><div className="workspace-skeleton h-12" /><div className="workspace-skeleton h-12" /></CardContent></Card> :
       query.identity.isError || query.isError || dateScope.isError ? <Card><CardContent className="flex flex-wrap items-center justify-between gap-3 p-6" role="alert" data-testid="services-load-error">
         <div><p className="font-semibold">{query.identity.isError ? (lang === "es" ? "No se pudo confirmar la identidad activa." : "The active identity could not be confirmed.") : dateScope.isError ? (lang === "es" ? "No se pudo verificar el conjunto de fechas para este filtro." : "The server-scoped date set could not be verified for this filter.") : (lang === "es" ? "No se pudieron cargar los servicios." : "Services could not be loaded.")}</p>
           <p className="text-sm text-muted-foreground">{lang === "es" ? "No se debe interpretar como una lista vacía." : "This should not be interpreted as an empty list."}</p></div>
         <Button variant="outline" data-testid="services-retry" disabled={query.isFetching || dateScope.isFetching || query.identity.isFetching}
           onClick={() => query.identity.isError ? query.identity.refetch() : dateScope.isError ? dateScope.refetch() : query.refetch()}>{lang === "es" ? "Reintentar" : "Retry"}</Button></CardContent></Card> :
       overview ? (query.data?.length === 0 ? <p role="status" className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">{lang === "es" ? "Todavía no hay servicios accesibles con tu acceso actual." : "There are no accessible services for your current access yet."}</p> : null) : <Card className={`overflow-hidden${boardPage ? " services-board-results-card" : ""}`}><CardHeader className="border-b bg-[#f9f7fa] py-3"><CardTitle className="flex items-center gap-2 text-base"><ClipboardList className="h-4 w-4 text-[#4e2069]" />{lang === "es" ? "Registro de servicios" : "Service worklist"}<Badge data-testid="tab-services" variant="outline">{services.length}</Badge></CardTitle></CardHeader><CardContent className={`p-3 sm:p-4${boardPage ? " services-board-results-content" : ""}`}>
         {services.length === 0 ? <div className="rounded-lg border border-dashed p-10 text-center"><p className="font-semibold">{lang === "es" ? "No hay servicios para este filtro." : "No services match this filter."}</p><p className="mt-1 text-sm text-muted-foreground">{lang === "es" ? "Prueba otra etapa o búsqueda." : "Try another stage or search."}</p></div> :
          state.view === "list" ? <ServiceRows services={services} lang={lang} open={open} workspace={state.workspace} quoteWorkspace={state.quoteWorkspace} /> : <ServiceBoard services={services} lang={lang} open={open} />}
       </CardContent></Card>}</section>
  </div>;
  return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin">{dashboard}</DashboardLayout>;
}
export default function AdminServices() { return <ServiceList />; }
export function AdminServiceOverview() { return <ServiceList overview />; }
export function AdminServiceStages() {
  const { i18n } = useTranslation(); const lang: Lang = i18n.language === "es" ? "es" : "en";
  return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div className="space-y-4">
    <header><p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.16em] text-[#b85631]"><GitBranch className="h-4 w-4" />{lang === "es" ? "Servicios" : "Services"}</p><h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#351d3d]">{lang === "es" ? "Etapas del servicio" : "Service stages"}</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{lang === "es" ? "Esta configuración conserva su alcance cosmético local. No modifica las etapas operativas, permisos, transiciones ni la interpretación de registros históricos." : "This configuration remains local and cosmetic. It does not change operational stages, permissions, transitions, or interpretation of historical records."}</p>
      <p className="mt-2 max-w-3xl rounded-lg border border-[#4e2069]/10 bg-[#faf7fb] p-3 text-sm text-[#594a60]">{lang === "es" ? "El servicio terminado conserva un solo destino. La encuesta es un seguimiento independiente: Calificado, Sin calificar o Calificación no disponible; responder nunca altera la ejecución física ni crea otra etapa." : "A finished service remains in one destination. Survey is independent follow-up: Rated, Unrated, or Rating unavailable; responding never changes physical execution or creates another stage."}</p></header>
    <ServiceStageManagement />
  </div></DashboardLayout>;
}

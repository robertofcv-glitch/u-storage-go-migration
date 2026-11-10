import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { canContinueAssistedQuote } from "@shared/platformAdmin";
import { hasPlatformManagement, PLATFORM_MANAGEMENT_PERMISSIONS } from "@shared/platformAdmin";
import { useLocation, useSearch } from "wouter";
import { Download, FileText, LayoutGrid, List, Search } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SuperAdminDelete } from "@/components/admin/SuperAdminDelete";
import { useAuth } from "@/hooks/useAuth";
import { useWorkspaceHeadingFocus } from "@/hooks/useWorkspaceHeadingFocus";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import { canAccessAdminPage } from "@shared/adminPageAccess";
import { COMMERCIAL_LABELS, COMMERCIAL_STAGES, COMMERCIAL_GROUP_LABELS, commercialGroup, type CommercialStage } from "@shared/quoteLifecycle";
import { LOSS_REASON_LABELS } from "@shared/quoteFinance";
import {
  matchesQuoteOwner,
} from "@shared/quoteWorkspace";
import {
  matchesSalesStage,
  partitionSalesQuotes,
  salesStage,
  salesStageCounts,
  type SalesStage,
} from "@shared/quoteSalesWorkspace";
import { useSalesAttribution } from "@/hooks/useSalesAttribution";
import { QuoteViews, type SalesQuoteRow } from "@/components/quote/sales/QuoteViews";
import { BiddingReadNotice } from "@/components/quote/BiddingReadNotice";
import { LossClosureControl } from "@/components/quote/LossClosureControl";
import { captureOrigin, identityLabel, listPeople, matchesCreator, readQuoteListState, sortQuoteList, LIST_PAGE_SIZE, CAPTURE_ORIGINS, type ListSort } from "@shared/quoteList";

type Quote = SalesQuoteRow & {
  id: string;
  isPartial?: boolean | null;
  commercialEvidenceUnavailable?: boolean;
  biddingMetadataUnavailable?: boolean;
  commercialState?: string;
  commercialStage?: string | null;
  lossClosure?: { reasonCode?: string | null; explanation?: string | null } | null;
  commercialClosedReason?: string | null;
  followUpOwnerId?: string | null;
  createdAt?: string | null;
};

type AssistedPayload = {
  drafts: SalesQuoteRow[];
  scope?: "all" | "own";
  summary?: { assisted?: number; drafts?: number; averageMinutesToFirstFollowUp?: number | null };
};

const englishStages: Record<string, string> = {
  all: "All work",
  draft: "Started",
  active: "Active",
  booked: "Closed — Booked",
  won: "Closed — Performed",
  closed: "Closed",
  needs_review: "Needs review",
};
const spanishStages: Record<string, string> = {
  all: "Todo el trabajo",
  draft: "Iniciada",
  active: "Activas",
  booked: "Cerrada – Programada",
  won: "Cerrada – Realizada",
  closed: "Cerrada",
  needs_review: "Requieren revisión",
};

export default function AdminQuotes() {
  const { i18n } = useTranslation();
  const [location, setLocation] = useLocation();
  const query = useSearch();
  const { user, sessionData } = useAuth();
  const spanish = i18n.language.startsWith("es");
  const lang = spanish ? "es" : "en";
  const params = new URLSearchParams(query);
  const { search, stage: parsedStageFilter, owner: ownerFilter, creator: creatorFilter, origin: originFilter, cohort, view, sort, direction, page } = readQuoteListState(params);
  // Keep older shared links useful while the canonical labels now expose the
  // closed group and its four authoritative substates.
  const legacyStageFilter = params.get("stage");
  const stageFilter = legacyStageFilter === "closed_won" ? "confirmed"
    : legacyStageFilter === "closed_lost" ? "lost" : parsedStageFilter;
  const updateFilters = (values: Record<string, string>, replace = false) => {
    const next = new URLSearchParams(query);
    if (Object.keys(values).some(key => ["search", "stage", "owner", "creator", "origin", "cohort", "sort", "direction"].includes(key))) next.delete("page");
    for (const [key, value] of Object.entries(values)) {
      if (!value || (key !== "search" && value === "all") || (key === "view" && value === "board") || (key === "page" && value === "1")) next.delete(key);
      else next.set(key, value);
    }
    setLocation(`${location}${next.size ? `?${next}` : ""}`, { replace });
  };
  const setSearch = (value: string) => updateFilters({ search: value }, true);
  const setStageFilter = (value: string) => updateFilters({ stage: value });
  const setOwnerFilter = (value: string) => updateFilters({ owner: value });
  const setCohort = (value: string) => updateFilters({ cohort: value });
  const setView = (value: string) => updateFilters({ view: value });
  const heading = useWorkspaceHeadingFocus("quotes");
  const searchInput = useRef<HTMLInputElement>(null);
  const quotesPage = useRef<HTMLDivElement>(null);
  const quotesToolbar = useRef<HTMLDivElement>(null);
  const quotesResults = useRef<HTMLElement>(null);
  const sidebarLinks = getAdminSidebarLinks(i18n.language);
  const permissions = (sessionData?.isImpersonated ? sessionData.operatorAccess : user)?.effectivePermissions || [];
  const assistedAccess = canAccessAdminPage("/admin/dashboard/assisted-sales", permissions);
  const canCloseLoss = hasPlatformManagement(permissions, PLATFORM_MANAGEMENT_PERMISSIONS.canManageQuotes);
  const continuationAllowed = (quote: { quoteOrigin?: string | null; createdByAdminId?: string | null }) =>
    canContinueAssistedQuote(permissions, sessionData?.isImpersonated ? undefined : user?.id, quote);

  const quotesQuery = useQuery<{ quotes?: Quote[] } | Quote[]>({
    queryKey: ["/api/admin/quotes"],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/quotes", { credentials: "include", signal });
      if (!response.ok) throw Object.assign(new Error("Could not load quotes"), { status: response.status });
      const body = await response.json();
      if (!Array.isArray(body) && !Array.isArray(body?.quotes)) throw new Error("Quote collection unavailable");
      return body;
    },
    refetchOnMount: "always",
  });
  const attributionQuery = useSalesAttribution(cohort === "mine");
  const assistedQuery = useQuery<AssistedPayload>({
    queryKey: ["/api/admin/assisted-quotes/drafts"],
    enabled: assistedAccess,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/assisted-quotes/drafts", { credentials: "include", cache: "no-store", signal });
      if (!response.ok) throw new Error("Could not load assisted drafts");
      const body = await response.json();
      const payload = body.data || body;
      if (!Array.isArray(payload) && !Array.isArray(payload?.drafts) && !Array.isArray(payload?.quotes))
        throw new Error("Assisted draft collection unavailable");
      return Array.isArray(payload) ? { drafts: payload } : {
        drafts: payload.drafts || payload.quotes || [],
        scope: payload.scope,
        summary: payload.summary,
      };
    },
  });

  const quotes = useMemo(() => {
    const raw = quotesQuery.data;
    return quotesQuery.isError ? [] : (Array.isArray(raw) ? raw : raw?.quotes) || [];
  }, [quotesQuery.data, quotesQuery.isError]);
  // Filtering uses only owners already disclosed by the permitted collection.
  // The eligible-owners endpoint is for assigning an owner, not for viewing.
  const partition = useMemo(() => partitionSalesQuotes(quotes), [quotes]);
  const submitted = partition.submitted;
  const submittedIds = useMemo(() => new Set(submitted.map(quote => quote.id)), [submitted]);
  const assistedDrafts = useMemo(() => {
    if (assistedQuery.isError) return [];
    const seen = new Set<string>();
    return (assistedQuery.data?.drafts || []).filter(draft => {
      if (submittedIds.has(draft.id) || seen.has(draft.id)) return false;
      seen.add(draft.id);
      return true;
    });
  }, [assistedQuery.data?.drafts, assistedQuery.isError, submittedIds]);
  const worklist = useMemo(() => {
    const unique = new Map<string, Quote>();
    for (const quote of [...submitted, ...partition.drafts]) unique.set(quote.id, quote);
    for (const draft of assistedDrafts) {
      if (!unique.has(draft.id)) unique.set(draft.id, {
        ...draft,
        isPartial: true,
        quoteOrigin: draft.quoteOrigin,
      } as Quote);
    }
    return [...unique.values()];
  }, [submitted, partition.drafts, assistedDrafts]);
  const owners = useMemo(() => listPeople(worklist, "owner"), [worklist]);
  const creators = useMemo(() => listPeople(worklist, "creator"), [worklist]);
  const mineIds = useMemo(() => new Set(attributionQuery.data?.mine || []), [attributionQuery.data?.mine]);

  const filteredBase = useMemo(() => (cohort === "mine" ? submitted : worklist).filter(quote => {
    const customer = [quote.contactName, quote.contactEmail, quote.contactPhone, quote.user?.fullName, quote.user?.email, quote.user?.phone].filter(Boolean).join(" ").toLocaleLowerCase();
    const stage = salesStage(quote);
    const category = LOSS_REASON_LABELS[quote.lossClosure?.reasonCode || quote.commercialClosedReason || ""];
    const haystack = [quote.quoteNumber, quote.id, quote.fromAddress, quote.toAddress, customer,
      COMMERCIAL_LABELS[stage].es, COMMERCIAL_LABELS[stage].en,
      COMMERCIAL_GROUP_LABELS[commercialGroup(stage)].es, COMMERCIAL_GROUP_LABELS[commercialGroup(stage)].en,
      category?.es, category?.en,
      quote.lossClosure?.reasonCode, quote.lossClosure?.explanation, quote.commercialClosedReason].filter(Boolean).join(" ").toLocaleLowerCase();
    return (!search.trim() || haystack.includes(search.trim().toLocaleLowerCase())) &&
      (ownerFilter === "unknown" ? !!(quote.followUpOwnerId || quote.followUpOwner?.id) && !identityLabel(quote.followUpOwner, "")
        : matchesQuoteOwner({ followUpOwnerId: quote.followUpOwnerId, followUpOwner: quote.followUpOwner }, ownerFilter, user?.id)) &&
      matchesCreator(quote, creatorFilter, user?.id) &&
      (originFilter === "all" || captureOrigin(quote) === originFilter) &&
      (cohort === "all" || mineIds.has(quote.id));
  }), [submitted, worklist, search, ownerFilter, creatorFilter, originFilter, user?.id, cohort, mineIds]);
  const displayed = useMemo(() => filteredBase.filter(quote => {
    const stage = salesStage(quote);
    if (stageFilter === "closed") return commercialGroup(stage) === "closed";
    if (stageFilter === "booked") return stage === "confirmed";
    if (stageFilter === "won") return stage === "completed";
    if (stageFilter === "active") return ["submitted_new", "under_review", "sent"].includes(stage);
    return matchesSalesStage(quote, stageFilter);
  }), [filteredBase, stageFilter]);
  const ordered = useMemo(() => sortQuoteList(displayed, sort, direction), [displayed, sort, direction]);
  const pageCount = Math.max(1, Math.ceil(ordered.length / LIST_PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pageRows = ordered.slice((safePage - 1) * LIST_PAGE_SIZE, safePage * LIST_PAGE_SIZE);
  const counts = useMemo(() => salesStageCounts(filteredBase), [filteredBase]);
  const filterCountsUnavailable = quotesQuery.isError || quotesQuery.isLoading ||
    (cohort === "all" && assistedAccess && (assistedQuery.isError || assistedQuery.isLoading)) ||
    (cohort === "mine" && (attributionQuery.isError || attributionQuery.isLoading));
  useEffect(() => {
    if (!filterCountsUnavailable && page !== safePage) updateFilters({ page: String(safePage) }, true);
  }, [filterCountsUnavailable, page, safePage, query]);
  const onSort = (key: ListSort) => updateFilters({ sort: key, direction: sort === key && direction === "asc" ? "desc" : "asc" });
  const originLabel = (origin: string) => ({
    public: spanish ? "Pública" : "Public", assisted: spanish ? "Asistida" : "Assisted",
    self_service: spanish ? "Autoservicio" : "Self-service", unknown: spanish ? "No registrado" : "Not recorded",
  }[origin] || origin);

  const stageCount = (stage: string) => {
    if (stage === "closed") return filteredBase.filter(quote => commercialGroup(salesStage(quote)) === "closed").length;
    if (["active", "booked", "won", "needs_review"].includes(stage))
      return filteredBase.filter(quote => matchesSalesStage(quote, stage)).length;
    return counts[stage as SalesStage] || 0;
  };
  const stageLabel = (stage: string) => {
    if (stage === "closed") return COMMERCIAL_GROUP_LABELS.closed[lang];
    if (stage === "booked") return COMMERCIAL_LABELS.confirmed[lang];
    if (stage === "won") return COMMERCIAL_LABELS.completed[lang];
    if (stage === "all" || stage === "active" || stage === "booked" || stage === "won" || stage === "closed")
      return (spanish ? spanishStages : englishStages)[stage];
    if (stage === "needs_review") return COMMERCIAL_LABELS.needs_review[lang];
    return stage === "draft" ? COMMERCIAL_LABELS.draft[lang] :
      COMMERCIAL_STAGES.includes(stage as CommercialStage) ? COMMERCIAL_LABELS[stage as CommercialStage][lang] : stage;
  };
  const allQuotes = () => {
    updateFilters({ cohort: "all", stage: "all", owner: "all", creator: "all", origin: "all", search: "" });
  };

  useLayoutEffect(() => {
    const page = quotesPage.current;
    const toolbar = quotesToolbar.current;
    const results = quotesResults.current;
    if (!page || !toolbar || !results) return;

    const measure = () => {
      const occupiedTop = Math.max(toolbar.getBoundingClientRect().bottom, results.getBoundingClientRect().top);
      const available = Math.floor(window.innerHeight - occupiedTop - 48);
      const contained = window.innerWidth >= 768 && window.innerHeight > 680 && available >= 360;
      const containedValue = String(contained);
      if (page.dataset.contained !== containedValue) page.dataset.contained = containedValue;
      const height = `${Math.max(0, available)}px`;
      if (page.style.getPropertyValue("--sales-quotes-results-height") !== height)
        page.style.setProperty("--sales-quotes-results-height", height);
    };

    measure();
    let frame = 0;
    const scheduleMeasure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(toolbar);
    window.addEventListener("resize", scheduleMeasure);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", scheduleMeasure);
    };
  }, []);

  return (
    <DashboardLayout links={sidebarLinks} userType="admin">
      <div ref={quotesPage} className="sales-workspace sales-workspace-page sales-quotes-page flex flex-col gap-4 pb-8">
        <div ref={quotesToolbar} className="sales-quotes-toolbar">
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="workspace-kicker">{spanish ? "Comercial · espacio de ventas" : "Commercial · sales workspace"}</p>
            <h1 ref={heading} tabIndex={-1} className="mt-1 text-2xl font-bold tracking-tight">{spanish ? "Cotizaciones" : "Quotes"}</h1>
          </div>
          <div className="space-y-1 sm:max-w-xs"><Button variant="outline" asChild className="w-fit">
            <a href="/api/admin/quotes/export.csv" data-testid="button-export-quote-operations" aria-label={spanish ? "Exportar todas las operaciones; incluye Iniciadas e ignora los filtros de esta página" : "Export all operations; includes Started quotes and ignores this page’s filters"}>
              <Download className="mr-2 h-4 w-4" />{spanish ? "Exportar todas las operaciones" : "Export all operations"}
            </a>
          </Button><p className="text-xs text-muted-foreground">{spanish ? "CSV completo · sin filtros" : "Full CSV · unfiltered"}</p></div>
        </header>

          <section id="received-quotes-panel" className="sales-worklist space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold">{spanish ? "Solicitudes y oportunidades" : "Requests & opportunities"}</h2>
                <details className="mt-1 text-xs text-muted-foreground">
                  <summary className="cursor-pointer">{spanish ? "Acerca de las etapas" : "About the stages"}</summary>
                  <p className="mt-2 max-w-xl">{spanish ? "Iniciada incluye cotizaciones sin terminar, públicas y asistidas; aún no se han enviado ni cuentan como venta. El resumen personal solo incluye envíos verificados." : "Started includes unfinished public and assisted quotes; they are not submitted and do not count as sales. Personal overview includes verified submissions only."}</p>
                </details>
              </div>
              <div className="inline-flex rounded-lg border bg-card p-1" role="group" aria-label={spanish ? "Cambiar presentación" : "Change presentation"}>
                <Button type="button" size="sm" variant={view === "board" ? "default" : "ghost"} onClick={() => setView("board")} aria-pressed={view === "board"}><LayoutGrid className="mr-1.5 h-4 w-4" />Kanban</Button>
                <Button type="button" size="sm" variant={view === "list" ? "default" : "ghost"} onClick={() => setView("list")} aria-pressed={view === "list"}><List className="mr-1.5 h-4 w-4" />{spanish ? "Lista" : "List"}</Button>
              </div>
            </div>

            <div className="grid min-w-0 gap-2 rounded-xl border bg-card p-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input ref={searchInput} data-testid="input-search-quotes" value={search} onChange={event => setSearch(event.target.value)} placeholder={spanish ? "Buscar folio, cliente o ruta" : "Search quote, customer or route"} className="pl-9" aria-label={spanish ? "Buscar cotizaciones" : "Search quotes"} />
              </div>
              <Select value={cohort} onValueChange={value => setCohort(value as "all" | "mine")}>
                <SelectTrigger aria-label={spanish ? "Atribución de envío" : "Submission attribution"}><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">{spanish ? "Todo el equipo" : "All team work"}</SelectItem><SelectItem value="mine">{spanish ? "Mis envíos verificados" : "My verified submissions"}</SelectItem></SelectContent>
              </Select>
              <Select value={ownerFilter} onValueChange={setOwnerFilter}>
                <SelectTrigger aria-label={spanish ? "Filtrar por responsable actual" : "Filter by current follow-up owner"}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{spanish ? "Todos los responsables" : "All follow-up owners"}</SelectItem>
                  <SelectItem value="mine">{spanish ? "A mi seguimiento" : "Assigned to me"}</SelectItem>
                  <SelectItem value="unassigned">{spanish ? "Sin responsable" : "Unassigned"}</SelectItem>
                  <SelectItem value="unknown">{spanish ? "Responsable no disponible" : "Owner unavailable"}</SelectItem>
                  {owners.map(owner => <SelectItem key={owner.id} value={owner.id!}>{identityLabel(owner, owner.id!)}</SelectItem>)}
                  {!["all", "mine", "unassigned", "unknown"].includes(ownerFilter) && !owners.some(owner => owner.id === ownerFilter) &&
                    <SelectItem value={ownerFilter}>{spanish ? "Identidad no disponible" : "Identity unavailable"}</SelectItem>}
                </SelectContent>
              </Select>
              <Select value={stageFilter} onValueChange={setStageFilter}>
                <SelectTrigger data-testid="select-status-filter" aria-label={spanish ? "Filtrar por etapa comercial" : "Filter by commercial stage"}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["all", "draft", "active", "booked", "won", "closed", "needs_review", ...COMMERCIAL_STAGES].map(stage => <SelectItem key={stage} value={stage}>{stageLabel(stage)}{stage === "all" ? "" : ` · ${filterCountsUnavailable ? "—" : stageCount(stage)}`}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={originFilter} onValueChange={value => updateFilters({ origin: value })}>
                <SelectTrigger aria-label={spanish ? "Filtrar por origen de captura" : "Filter by capture origin"}><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">{spanish ? "Todos los orígenes" : "All capture origins"}</SelectItem>
                  {CAPTURE_ORIGINS.map(origin => <SelectItem key={origin} value={origin}>{originLabel(origin)}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={creatorFilter} onValueChange={value => updateFilters({ creator: value })}>
                <SelectTrigger aria-label={spanish ? "Filtrar por creador original" : "Filter by original creator"}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{spanish ? "Todos los creadores" : "All original creators"}</SelectItem>
                  <SelectItem value="mine">{spanish ? "Creada por mí" : "Entered by me"}</SelectItem>
                  <SelectItem value="unknown">{spanish ? "Creador no registrado / no disponible" : "Creator not recorded / unavailable"}</SelectItem>
                  {creators.map(creator => <SelectItem key={creator.id} value={creator.id!}>{identityLabel(creator, creator.id!)}</SelectItem>)}
                  {!["all", "mine", "unknown"].includes(creatorFilter) && !creators.some(creator => creator.id === creatorFilter) &&
                    <SelectItem value={creatorFilter}>{spanish ? "Identidad no disponible" : "Identity unavailable"}</SelectItem>}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <p className="text-muted-foreground">{filterCountsUnavailable ? "—" : displayed.length} {spanish ? "de" : "of"} {filterCountsUnavailable ? "—" : (cohort === "mine" ? submitted.filter(quote => mineIds.has(quote.id)).length : worklist.length)} {cohort === "mine" ? (spanish ? "envíos verificados" : "verified submissions") : (spanish ? "registros de trabajo del equipo" : "team work records")}{cohort === "mine" ? ` · ${spanish ? "atribución de envío personal" : "personal submission attribution"}` : ""}</p>
              <div className="flex min-w-0 flex-wrap gap-2">
                {Object.entries({ search, stage: stageFilter, owner: ownerFilter, creator: creatorFilter, origin: originFilter, cohort }).filter(([, value]) => value && value !== "all").map(([key, value]) => {
                  const label = key === "stage" ? stageLabel(value) : key === "origin" ? originLabel(value)
                    : key === "owner" || key === "creator" ? identityLabel((key === "owner" ? owners : creators).find(p => p.id === value),
                      value === "mine" ? (spanish ? "Yo" : "Me") : value === "unassigned" ? (spanish ? "Sin responsable" : "Unassigned") : (spanish ? "No disponible" : "Unavailable"))
                    : key === "cohort" ? (spanish ? "Mis envíos verificados" : "My verified submissions") : value;
                  const field = ({search: spanish ? "Búsqueda" : "Search", stage: spanish ? "Etapa" : "Stage", owner: spanish ? "Responsable" : "Owner", creator: spanish ? "Creador" : "Creator", origin: spanish ? "Origen" : "Origin", cohort: spanish ? "Atribución" : "Attribution"} as Record<string,string>)[key];
                  return <Button key={key} variant="outline" size="sm" className="h-auto max-w-full whitespace-normal break-all text-left" onClick={() => updateFilters({ [key]: key === "search" ? "" : "all" })} aria-label={`${spanish ? "Quitar" : "Remove"} ${field}: ${label}`}>{field}: {label} ×</Button>;
                })}
                <Button variant="ghost" size="sm" onClick={allQuotes}>{spanish ? "Volver a todas las cotizaciones" : "Back to all quotes"}</Button>
              </div>
            </div>

        </section>
        </div>

        <section ref={quotesResults} className="sales-worklist-results min-w-0" aria-label={spanish ? "Resultados de cotizaciones" : "Quote results"}>
            <Card className="sales-quotes-results-card overflow-hidden">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b bg-[#f9f7fa] px-4 py-3">
                <CardTitle className="flex items-center gap-2 text-base"><FileText className="h-4 w-4 text-[#4e2069]" />{spanish ? "Trabajo comercial" : "Sales worklist"}</CardTitle>
                <Badge variant="outline">{filterCountsUnavailable ? "—" : displayed.length}</Badge>
              </CardHeader>
              <CardContent className="sales-quotes-results-content p-3 sm:p-4">
                {quotesQuery.isError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 p-4">
                  <p className="text-sm">{(quotesQuery.error as { status?: number })?.status === 403
                    ? spanish ? "Tu rol activo no permite ver cotizaciones." : "Your active role cannot view quotes."
                    : spanish ? "No se pudieron cargar las cotizaciones." : "Could not load quotes."}</p>
                  <Button variant="outline" onClick={() => quotesQuery.refetch()}>{spanish ? "Reintentar" : "Retry"}</Button>
                </div> : quotesQuery.isLoading ? <div className="space-y-2" aria-label={spanish ? "Cargando cotizaciones" : "Loading quotes"}><div className="workspace-skeleton h-20" /><div className="workspace-skeleton h-20" /><div className="workspace-skeleton h-20" /></div>
                  : cohort === "mine" && attributionQuery.isError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 p-4">
                    <div><p className="font-semibold">{spanish ? "No se pudo verificar tu atribución de envío." : "Your submission attribution could not be verified."}</p><p className="text-sm text-muted-foreground">{spanish ? "No se mostrarán resultados personales hasta que se recupere la atribución." : "Personal results remain hidden until attribution is available."}</p></div>
                    <Button variant="outline" onClick={() => attributionQuery.refetch()}>{spanish ? "Reintentar atribución" : "Retry attribution"}</Button>
                  </div>
                  : cohort === "mine" && attributionQuery.isLoading ? <div className="space-y-2" aria-label={spanish ? "Cargando atribución personal" : "Loading personal attribution"}><div className="workspace-skeleton h-20" /><div className="workspace-skeleton h-20" /></div>
                  : submitted.some(quote => quote.commercialEvidenceUnavailable) && <div role="status" data-testid="commercial-evidence-unavailable" className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{spanish ? "Las cotizaciones sin etapa formal aparecen en Nueva. La verificación de evidencia sigue pendiente para algunas; no se confirman pagos ni se eliminan obligaciones." : "Quotes without a formal stage appear in New. Evidence verification remains pending for some; no payments are confirmed or obligations removed."} <Button variant="outline" size="sm" onClick={() => quotesQuery.refetch()}>{spanish ? "Reintentar verificación" : "Retry verification"}</Button></div>}
                {assistedAccess && assistedQuery.isLoading && <p role="status" className="mb-3 rounded-lg border border-[#4e2069]/15 bg-[#f7f3f8] p-3 text-sm text-muted-foreground">{spanish ? "Cargando cotizaciones iniciadas para completar la lista del equipo…" : "Loading Started quotes to complete the team worklist…"}</p>}
                {assistedAccess && assistedQuery.isError && <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                  <span>{quotesQuery.isError
                    ? spanish ? "No se pudieron cargar la lista base ni las cotizaciones iniciadas. Reintenta ambas consultas; no se pueden verificar los totales." : "Neither the base list nor Started quotes could be loaded. Retry both requests; totals cannot be verified."
                    : quotesQuery.isLoading
                      ? spanish ? "Las cotizaciones iniciadas no se pudieron cargar; la lista base aún se está cargando." : "Started quotes could not be loaded; the base list is still loading."
                      : spanish ? "La lista base sigue disponible, pero algunas cotizaciones iniciadas no se pudieron cargar; los totales de trabajo pueden estar incompletos." : "The base list is available, but some Started quotes could not be loaded; team work totals may be incomplete."}</span>
                  <Button variant="outline" size="sm" onClick={() => assistedQuery.refetch()}>{spanish ? "Reintentar iniciadas" : "Retry Started quotes"}</Button>
                </div>}
                <BiddingReadNotice unavailable={displayed.some(quote => quote.biddingMetadataUnavailable)} spanish={spanish} />
                <div className="sales-quotes-view min-w-0">
                  {!quotesQuery.isError && !quotesQuery.isLoading && !(cohort === "mine" && (attributionQuery.isError || attributionQuery.isLoading)) && (displayed.length ? <QuoteViews quotes={(view === "list" ? pageRows : displayed).map(quote => ({ ...quote, continuation: { allowed: continuationAllowed(quote) } }))} spanish={spanish} view={view} tableState={{ sort, direction, onSort, page: safePage, pageCount, total: displayed.length, totalVerified: !filterCountsUnavailable, onPage: value => updateFilters({ page: String(value) }) }}
                   onLossClose={canCloseLoss ? quote => <LossClosureControl key={`loss-${quote.id}`} quoteId={quote.id} lang={lang} customer={quote.contactName || quote.user?.fullName || quote.contactEmail || quote.user?.email || undefined} reference={quote.quoteNumber || quote.id} compact /> : undefined}
                   onOpen={(id, quote) => {
                  const origin = (quote?.quoteOrigin || "").toLowerCase();
                  const isDraft = quote ? salesStage(quote) === "draft" : false;
                  const route = isDraft && quote && continuationAllowed(quote) && (origin === "public" || origin === "assisted")
                    ? `/admin/dashboard/quotes/assisted/${encodeURIComponent(id)}`
                    : `/admin/dashboard/quotes/${id}`;
                  setLocation(route);
                }} onDelete={quote => <SuperAdminDelete key={`delete-${quote.id}`} kind="quotes" id={quote.id} compact />} /> :
                  !quotesQuery.isError && !quotesQuery.isLoading && (!assistedAccess || (!assistedQuery.isError && !assistedQuery.isLoading)) && <div className="rounded-xl border border-dashed bg-[#fbf9fc] px-5 py-12 text-center">
                    <FileText className="mx-auto h-8 w-8 text-[#8d7d96]" />
                    <p className="mt-3 font-semibold">{worklist.length === 0 ? (spanish ? "Aún no hay solicitudes" : "No requests yet") : (spanish ? "No hay coincidencias" : "No matching work")}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{worklist.length === 0 ? (spanish ? "Las solicitudes aparecerán aquí al guardarse o enviarse." : "Requests appear here when saved or submitted.") : (spanish ? "Prueba cambiando la búsqueda o los filtros." : "Try adjusting your search or filters.")}</p>
                    {worklist.length > 0 && <Button variant="ghost" size="sm" className="mt-2" onClick={allQuotes}>{spanish ? "Limpiar filtros" : "Clear filters"}</Button>}
                  </div>)}
                </div>
              </CardContent>
            </Card>
        </section>
      </div>
    </DashboardLayout>
  );
}

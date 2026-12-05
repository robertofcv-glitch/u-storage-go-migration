import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { canContinueAssistedQuote } from "@shared/platformAdmin";
import { hasPlatformManagement, PLATFORM_MANAGEMENT_PERMISSIONS } from "@shared/platformAdmin";
import { useLocation, useSearch } from "wouter";
import { Download, FileText, Search } from "lucide-react";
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
import { captureOrigin, identityLabel, listMarketingTags, listPeople, matchesCreator, matchesMarketingTag, readQuoteListState, sortQuoteList, LIST_PAGE_SIZE, CAPTURE_ORIGINS, type ListSort } from "@shared/quoteList";
import { WorkspaceViewToggle } from "@/components/services/WorkspacePresentation";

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
};
const spanishStages: Record<string, string> = {
  all: "Todo el trabajo",
  draft: "Iniciada",
  active: "Activas",
  booked: "Cerrada – Programada",
  won: "Cerrada – Realizada",
  closed: "Cerrada",
};

export default function AdminQuotes() {
  const { i18n } = useTranslation();
  const [location, setLocation] = useLocation();
  const query = useSearch();
  const { user, sessionData } = useAuth();
  const spanish = i18n.language.startsWith("es");
  const lang = spanish ? "es" : "en";
  const params = new URLSearchParams(query);
  const { search, stage: parsedStageFilter, owner: ownerFilter, creator: creatorFilter, origin: originFilter, campaign: campaignFilter, content: contentFilter, cohort, view, sort, direction, page } = readQuoteListState(params);
  // Keep older shared links useful while the canonical labels now expose the
  // closed group and its four authoritative substates.
  const legacyStageFilter = params.get("stage");
  const stageFilter = legacyStageFilter === "closed_won" ? "confirmed"
    : legacyStageFilter === "closed_lost" ? "lost" : parsedStageFilter;
  const updateFilters = (values: Record<string, string>, replace = false) => {
    const next = new URLSearchParams(query);
    if (Object.keys(values).some(key => ["search", "stage", "owner", "creator", "origin", "campaign", "content", "cohort", "sort", "direction"].includes(key))) next.delete("page");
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
  const campaigns = useMemo(() => listMarketingTags(worklist, "campaign"), [worklist]);
  const contents = useMemo(() => listMarketingTags(worklist, "content"), [worklist]);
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
      matchesMarketingTag(quote, "campaign", campaignFilter) &&
      matchesMarketingTag(quote, "content", contentFilter) &&
      (cohort === "all" || mineIds.has(quote.id));
  }), [submitted, worklist, search, ownerFilter, creatorFilter, originFilter, campaignFilter, contentFilter, user?.id, cohort, mineIds]);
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
    if (["active", "booked", "won"].includes(stage))
      return filteredBase.filter(quote => matchesSalesStage(quote, stage)).length;
    return counts[stage as SalesStage] || 0;
  };
  const stageLabel = (stage: string) => {
    if (stage === "closed") return COMMERCIAL_GROUP_LABELS.closed[lang];
    if (stage === "booked") return COMMERCIAL_LABELS.confirmed[lang];
    if (stage === "won") return COMMERCIAL_LABELS.completed[lang];
    if (stage === "all" || stage === "active" || stage === "booked" || stage === "won" || stage === "closed")
      return (spanish ? spanishStages : englishStages)[stage];
    return stage === "draft" ? COMMERCIAL_LABELS.draft[lang] :
      COMMERCIAL_STAGES.includes(stage as CommercialStage) ? COMMERCIAL_LABELS[stage as CommercialStage][lang] : stage;
  };
  const allQuotes = () => {
    updateFilters({ cohort: "all", stage: "all", owner: "all", creator: "all", origin: "all", campaign: "all", content: "all", search: "" });
  };
  const exportParams = new URLSearchParams();
  if (campaignFilter !== "all") exportParams.set("campaign", campaignFilter);
  if (contentFilter !== "all") exportParams.set("content", contentFilter);
  const exportHref = `/api/admin/quotes/export.csv${exportParams.size ? `?${exportParams}` : ""}`;

  return (
    <DashboardLayout links={sidebarLinks} userType="admin">
      <div className="sales-workspace sales-workspace-page sales-quotes-page flex min-h-0 flex-1 flex-col gap-2">
        <div className="sales-quotes-toolbar shrink-0">
          <header className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <div className="flex min-w-0 items-baseline gap-x-2 gap-y-0.5">
              <h1 ref={heading} tabIndex={-1} className="shrink-0 text-xl font-bold tracking-tight">{spanish ? "Cotizaciones" : "Quotes"}</h1>
              <span className="truncate text-xs text-muted-foreground">{spanish ? "Comercial · solicitudes y oportunidades" : "Sales workspace · requests & opportunities"}</span>
              <details className="relative text-xs text-muted-foreground">
                <summary className="cursor-pointer whitespace-nowrap">{spanish ? "Etapas" : "Stages"}</summary>
                <p className="absolute left-0 top-6 z-30 w-72 rounded-md border bg-card p-3 shadow-lg">{spanish ? "Iniciada incluye cotizaciones sin terminar, públicas y asistidas; aún no se han enviado ni cuentan como venta. El resumen personal solo incluye envíos verificados." : "Started includes unfinished public and assisted quotes; they are not submitted and do not count as sales. Personal overview includes verified submissions only."}</p>
              </details>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <WorkspaceViewToggle view={view} onChange={setView} lang={lang} />
              <Button variant="outline" size="sm" asChild className="h-8">
                <a href={exportHref} data-testid="button-export-quote-operations" aria-label={spanish ? "Exportar operaciones; aplica los filtros de campaña y contenido" : "Export operations; applies campaign and content filters"}>
                  <Download className="mr-1.5 h-4 w-4" />{spanish ? "Exportar CSV" : "Export CSV"}
                </a>
              </Button>
            </div>
          </header>

          <section id="received-quotes-panel" className="sales-worklist mt-2 space-y-1.5">
            <div className="sales-quote-filters flex min-w-0 flex-wrap items-center gap-1.5">
              <div className="relative min-w-[min(100%,220px)] flex-[1.7]">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input ref={searchInput} data-testid="input-search-quotes" value={search} onChange={event => setSearch(event.target.value)} placeholder={spanish ? "Buscar folio, cliente o ruta" : "Search quote, customer or route"} className="h-9 pl-9" aria-label={spanish ? "Buscar cotizaciones" : "Search quotes"} />
              </div>
              <Select value={ownerFilter} onValueChange={setOwnerFilter}>
                <SelectTrigger className="h-9 min-w-[180px] flex-1" aria-label={spanish ? "Filtrar por responsable actual" : "Filter by current follow-up owner"}><SelectValue /></SelectTrigger>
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
                <SelectTrigger className="h-9 min-w-[155px] flex-1" data-testid="select-status-filter" aria-label={spanish ? "Filtrar por etapa comercial" : "Filter by commercial stage"}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["all", "draft", "active", "booked", "won", "closed", ...COMMERCIAL_STAGES].map(stage => <SelectItem key={stage} value={stage}>{stageLabel(stage)}{stage === "all" ? "" : ` · ${filterCountsUnavailable ? "—" : stageCount(stage)}`}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={campaignFilter} onValueChange={value => updateFilters({ campaign: value })}>
                <SelectTrigger className="h-9 min-w-[160px] flex-1" aria-label={spanish ? "Filtrar por campaña" : "Filter by campaign"}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{spanish ? "Todas las campañas" : "All campaigns"}</SelectItem>
                  {campaigns.map(campaign => <SelectItem key={campaign} value={campaign}>{campaign}</SelectItem>)}
                  {campaignFilter !== "all" && !campaigns.includes(campaignFilter) && <SelectItem value={campaignFilter}>{campaignFilter}</SelectItem>}
                </SelectContent>
              </Select>
              <Select value={contentFilter} onValueChange={value => updateFilters({ content: value })}>
                <SelectTrigger className="h-9 min-w-[160px] flex-1" aria-label={spanish ? "Filtrar por contenido" : "Filter by content"}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{spanish ? "Todo el contenido" : "All content"}</SelectItem>
                  {contents.map(content => <SelectItem key={content} value={content}>{content}</SelectItem>)}
                  {contentFilter !== "all" && !contents.includes(contentFilter) && <SelectItem value={contentFilter}>{contentFilter}</SelectItem>}
                </SelectContent>
              </Select>
              <details className="relative">
                <summary className="flex h-9 cursor-pointer list-none items-center gap-1 rounded-md border border-input bg-card px-3 text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {spanish ? "Más filtros" : "More filters"}
                  {([creatorFilter, originFilter, campaignFilter, contentFilter, cohort].some(value => value !== "all")) && <span className="h-1.5 w-1.5 rounded-full bg-[#ff6c00]" aria-label={spanish ? "Hay filtros adicionales activos" : "Additional filters active"} />}
                </summary>
                <div className="absolute right-0 top-10 z-20 grid w-[min(92vw,620px)] grid-cols-1 gap-2 rounded-lg border bg-card p-3 shadow-lg sm:grid-cols-3">
                  <Select value={cohort} onValueChange={value => setCohort(value as "all" | "mine")}>
                    <SelectTrigger aria-label={spanish ? "Atribución de envío" : "Submission attribution"}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="all">{spanish ? "Todo el equipo" : "All team work"}</SelectItem><SelectItem value="mine">{spanish ? "Mis envíos verificados" : "My verified submissions"}</SelectItem></SelectContent>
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
              </details>
            </div>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
              <p className="text-muted-foreground">{filterCountsUnavailable ? "—" : displayed.length} {spanish ? "de" : "of"} {filterCountsUnavailable ? "—" : (cohort === "mine" ? submitted.filter(quote => mineIds.has(quote.id)).length : worklist.length)} {cohort === "mine" ? (spanish ? "envíos verificados" : "verified submissions") : (spanish ? "registros de trabajo del equipo" : "team work records")}{cohort === "mine" ? ` · ${spanish ? "atribución de envío personal" : "personal submission attribution"}` : ""}</p>
              <div className="flex min-w-0 flex-wrap gap-1">
                {Object.entries({ search, stage: stageFilter, owner: ownerFilter, creator: creatorFilter, origin: originFilter, campaign: campaignFilter, content: contentFilter, cohort }).filter(([, value]) => value && value !== "all").map(([key, value]) => {
                  const label = key === "stage" ? stageLabel(value) : key === "origin" ? originLabel(value)
                    : key === "owner" || key === "creator" ? identityLabel((key === "owner" ? owners : creators).find(p => p.id === value),
                      value === "mine" ? (spanish ? "Yo" : "Me") : value === "unassigned" ? (spanish ? "Sin responsable" : "Unassigned") : (spanish ? "No disponible" : "Unavailable"))
                    : key === "cohort" ? (spanish ? "Mis envíos verificados" : "My verified submissions") : value;
                  const field = ({search: spanish ? "Búsqueda" : "Search", stage: spanish ? "Etapa" : "Stage", owner: spanish ? "Responsable" : "Owner", creator: spanish ? "Creador" : "Creator", origin: spanish ? "Origen" : "Origin", campaign: spanish ? "Campaña" : "Campaign", content: spanish ? "Contenido" : "Content", cohort: spanish ? "Atribución" : "Attribution"} as Record<string,string>)[key];
                  return <Button key={key} variant="outline" size="sm" className="h-6 max-w-full whitespace-normal px-2 text-[10px]" onClick={() => updateFilters({ [key]: key === "search" ? "" : "all" })} aria-label={`${spanish ? "Quitar" : "Remove"} ${field}: ${label}`}>{field}: {label} ×</Button>;
                })}
                {Object.entries({ search, stage: stageFilter, owner: ownerFilter, creator: creatorFilter, origin: originFilter, campaign: campaignFilter, content: contentFilter, cohort }).some(([, value]) => value && value !== "all") &&
                  <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" onClick={allQuotes}>{spanish ? "Limpiar filtros" : "Clear filters"}</Button>}
              </div>
            </div>
          </section>
        </div>

        <section className="sales-worklist-results min-w-0" aria-label={spanish ? "Resultados de cotizaciones" : "Quote results"}>
            <Card className="sales-quotes-results-card overflow-hidden">
              <CardHeader className="flex shrink-0 flex-row items-center justify-between space-y-0 border-b bg-[#f9f7fa] px-4 py-2">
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

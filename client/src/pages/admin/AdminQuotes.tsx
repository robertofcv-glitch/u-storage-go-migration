import { useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useLocation, useSearch } from "wouter";
import { Download, FileText, LayoutGrid, List, Plus, Search } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AssistedDraftCards, type AssistedDraftCard, type AssistedDiscardCapability } from "@/components/quote/AssistedDraftCards";
import { SuperAdminDelete } from "@/components/admin/SuperAdminDelete";
import { useAuth } from "@/hooks/useAuth";
import { useWorkspaceHeadingFocus } from "@/hooks/useWorkspaceHeadingFocus";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import { canAccessAdminPage } from "@shared/adminPageAccess";
import { COMMERCIAL_LABELS, COMMERCIAL_STAGES, type CommercialStage } from "@shared/quoteLifecycle";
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
import { SalesOverview } from "@/components/quote/sales/SalesOverview";
import { QuoteViews, type SalesQuoteRow } from "@/components/quote/sales/QuoteViews";
import { BiddingReadNotice } from "@/components/quote/BiddingReadNotice";

type Quote = SalesQuoteRow & {
  id: string;
  isPartial?: boolean | null;
  commercialEvidenceUnavailable?: boolean;
  biddingMetadataUnavailable?: boolean;
  commercialState?: string;
  commercialStage?: string | null;
  followUpOwnerId?: string | null;
  createdAt?: string | null;
};

type Attribution = { mine: string[]; unknown: string[]; scope: "all_available_history" };
type AssistedPayload = {
  drafts: AssistedDraftCard[];
  scope?: "all" | "own";
  discard?: AssistedDiscardCapability;
  summary?: { assisted?: number; drafts?: number; averageMinutesToFirstFollowUp?: number | null };
};

const englishStages: Record<string, string> = {
  all: "All work",
  draft: "Started",
  active: "Active",
  booked: "Confirmed bookings",
  won: "Completed services",
  closed: "Cancelled / lost",
  needs_review: "Needs review",
};
const spanishStages: Record<string, string> = {
  all: "Todo el trabajo",
  draft: "Iniciada",
  active: "Activas",
  booked: "Reservas confirmadas",
  won: "Servicios realizados",
  closed: "Canceladas / perdidas",
  needs_review: "Requieren revisión",
};

function validateAttribution(body: unknown): Attribution {
  const payload = (body as any)?.data || body;
  if (!payload || !Array.isArray(payload.mine) || !Array.isArray(payload.unknown) ||
    !payload.mine.every((id: unknown) => typeof id === "string") ||
    !payload.unknown.every((id: unknown) => typeof id === "string") ||
    payload.scope !== "all_available_history") {
    throw new Error("Sales attribution response is unavailable or malformed");
  }
  return { mine: payload.mine, unknown: payload.unknown, scope: payload.scope };
}

export default function AdminQuotes() {
  return <QuoteSalesWorkspace section="quotes" />;
}

// Both route pages use the same projections and mutation invalidation. The
// reference-only guide is separate and never mounts these data dependencies.
export function QuoteSalesWorkspace({ section }: { section: "assisted" | "quotes" }) {
  const { i18n } = useTranslation();
  const [location, setLocation] = useLocation();
  const query = useSearch();
  const { user, sessionData } = useAuth();
  const spanish = i18n.language.startsWith("es");
  const lang = spanish ? "es" : "en";
  const params = new URLSearchParams(query);
  const search = params.get("search") || "";
  const requestedStage = params.get("stage") || "all";
  const stageFilter = ["all", "draft", "active", "booked", "won", "closed", "needs_review", ...COMMERCIAL_STAGES].includes(requestedStage) ? requestedStage : "all";
  const ownerFilter = params.get("owner") || "all";
  const cohort = params.get("cohort") === "mine" ? "mine" : "all";
  const view = params.get("view") === "board" ? "board" : "list";
  const updateFilters = (values: Record<string, string>, replace = false) => {
    const next = new URLSearchParams(query);
    for (const [key, value] of Object.entries(values)) {
      if (!value || value === "all" || (key === "view" && value === "list")) next.delete(key);
      else next.set(key, value);
    }
    setLocation(`${location}${next.size ? `?${next}` : ""}`, { replace });
  };
  const setSearch = (value: string) => updateFilters({ search: value }, true);
  const setStageFilter = (value: string) => updateFilters({ stage: value });
  const setOwnerFilter = (value: string) => updateFilters({ owner: value });
  const setCohort = (value: string) => updateFilters({ cohort: value });
  const setView = (value: string) => updateFilters({ view: value });
  const heading = useWorkspaceHeadingFocus(section);
  const searchInput = useRef<HTMLInputElement>(null);
  const sidebarLinks = getAdminSidebarLinks(i18n.language);
  const permissions = (sessionData?.isImpersonated ? sessionData.operatorAccess : user)?.effectivePermissions || [];
  const assistedAccess = canAccessAdminPage("/admin/dashboard/quotes/assisted", permissions);
  const superadmin = permissions.includes("*");
  const allDraftDiscardQuery = useQuery<AssistedDiscardCapability>({
    queryKey: ["/api/admin/quotes/drafts/discard-capability"],
    enabled: superadmin && section === "assisted",
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/quotes/drafts/discard-capability", { credentials: "include", cache: "no-store", signal });
      if (!response.ok) throw new Error("Draft discard availability could not be checked");
      const body = await response.json();
      if (typeof body.available !== "boolean" || body.allowed !== true) throw new Error("Invalid discard capability");
      return body;
    },
  });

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
  const attributionQuery = useQuery<Attribution>({
    queryKey: ["/api/admin/quotes/sales-attribution"],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/quotes/sales-attribution", { credentials: "include", signal });
      if (!response.ok) throw new Error("Could not load sales attribution");
      return validateAttribution(await response.json());
    },
    refetchOnMount: "always",
  });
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
        discard: payload.discard,
      };
    },
  });
  const teamMetricsQuery = useQuery<{ submittedCount?: number; firstFollowUpCount?: number; submittedToFirstFollowUp?: { averageMs?: number | null } }>({
    queryKey: ["/api/admin/assisted-quotes/metrics"],
    enabled: assistedAccess && section === "assisted",
  });

  const quotes = useMemo(() => {
    const raw = quotesQuery.data;
    return quotesQuery.isError ? [] : (Array.isArray(raw) ? raw : raw?.quotes) || [];
  }, [quotesQuery.data, quotesQuery.isError]);
  // Filtering uses only owners already disclosed by the permitted collection.
  // The eligible-owners endpoint is for assigning an owner, not for viewing.
  const owners = useMemo(() => [...new Map(quotes.flatMap(quote =>
    quote.followUpOwner?.id ? [[quote.followUpOwner.id, { ...quote.followUpOwner, id: quote.followUpOwner.id }] as const] : []
  )).values()], [quotes]);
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
  const assistedIds = useMemo(() => new Set(assistedDrafts.map(draft => draft.id)), [assistedDrafts]);
  const otherDrafts = useMemo(
    () => partition.drafts.filter(quote => !assistedIds.has(quote.id)),
    [partition.drafts, assistedIds],
  );
  const worklist = useMemo(() => {
    const unique = new Map<string, Quote>();
    for (const quote of [...submitted, ...partition.drafts]) unique.set(quote.id, quote);
    for (const draft of assistedDrafts) {
      if (!unique.has(draft.id)) unique.set(draft.id, {
        ...draft,
        isPartial: true,
        quoteOrigin: (draft as AssistedDraftCard & { quoteOrigin?: string | null }).quoteOrigin,
      } as Quote);
    }
    return [...unique.values()];
  }, [submitted, partition.drafts, assistedDrafts]);
  const mineIds = useMemo(() => new Set(attributionQuery.data?.mine || []), [attributionQuery.data?.mine]);
  const unknownAttributionCount = useMemo(() => new Set(attributionQuery.data?.unknown || []).size, [attributionQuery.data?.unknown]);
  const personalQuotes = useMemo(() => submitted.filter(quote => mineIds.has(quote.id)), [submitted, mineIds]);

  const retryDashboard = () => {
    void Promise.all([quotesQuery.refetch(), attributionQuery.refetch()]);
  };
  const setDashboardFilter = (filter: string) => {
    const next = new URLSearchParams(query);
    for (const key of ["search", "owner", "view"]) next.delete(key);
    next.set("cohort", "mine");
    next.set("stage", filter);
    if (section === "assisted") setLocation(`/admin/dashboard/quotes?${next}`);
    else {
      setLocation(`/admin/dashboard/quotes?${next}`);
      requestAnimationFrame(() => searchInput.current?.focus());
    }
  };

  const filteredBase = useMemo(() => (cohort === "mine" ? submitted : worklist).filter(quote => {
    const customer = [quote.contactName, quote.contactEmail, quote.contactPhone, quote.user?.fullName, quote.user?.email, quote.user?.phone].filter(Boolean).join(" ").toLocaleLowerCase();
    const haystack = [quote.quoteNumber, quote.id, quote.fromAddress, quote.toAddress, customer].filter(Boolean).join(" ").toLocaleLowerCase();
    return (!search.trim() || haystack.includes(search.trim().toLocaleLowerCase())) &&
      matchesQuoteOwner({ followUpOwnerId: quote.followUpOwnerId, followUpOwner: quote.followUpOwner }, ownerFilter, user?.id) &&
      (cohort === "all" || mineIds.has(quote.id));
  }), [submitted, worklist, search, ownerFilter, user?.id, cohort, mineIds]);
  const displayed = useMemo(() => filteredBase.filter(quote => matchesSalesStage(quote, stageFilter)), [filteredBase, stageFilter]);
  const counts = useMemo(() => salesStageCounts(filteredBase), [filteredBase]);
  const filterCountsUnavailable = quotesQuery.isError || quotesQuery.isLoading ||
    (cohort === "all" && assistedAccess && (assistedQuery.isError || assistedQuery.isLoading)) ||
    (cohort === "mine" && (attributionQuery.isError || attributionQuery.isLoading));

  const stageCount = (stage: string) => {
    if (["active", "booked", "won", "closed", "needs_review"].includes(stage))
      return filteredBase.filter(quote => matchesSalesStage(quote, stage)).length;
    return counts[stage as SalesStage] || 0;
  };
  const stageLabel = (stage: string) => {
    if (stage === "all" || stage === "active" || stage === "booked" || stage === "won" || stage === "closed")
      return (spanish ? spanishStages : englishStages)[stage];
    if (stage === "needs_review") return COMMERCIAL_LABELS.needs_review[lang];
    return stage === "draft" ? COMMERCIAL_LABELS.draft[lang] :
      COMMERCIAL_STAGES.includes(stage as CommercialStage) ? COMMERCIAL_LABELS[stage as CommercialStage][lang] : stage;
  };
  const allQuotes = () => {
    updateFilters({ cohort: "all", stage: "all", owner: "all", search: "" });
  };

  return (
    <DashboardLayout links={sidebarLinks} userType="admin">
      <div className="workspace-page sales-workspace sales-workspace-page flex flex-col gap-5 pb-8">
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="workspace-kicker">{spanish ? "Comercial · espacio de ventas" : "Commercial · sales workspace"}</p>
            <h1 ref={heading} tabIndex={-1} className="mt-1 text-2xl font-bold tracking-tight">{section === "assisted" ? (spanish ? "Venta asistida" : "Assisted sales") : (spanish ? "Cotizaciones" : "Quotes")}</h1>
              <p className="mt-1 text-sm text-muted-foreground">{section === "assisted" ? (spanish ? "Continúa solicitudes guardadas y prepara la siguiente venta asistida." : "Continue saved requests and prepare the next assisted sale.") : (spanish ? "Organiza solicitudes y oportunidades sin confundir un inicio con una venta." : "Organize requests and opportunities without mistaking a start for a sale.")}</p>
          </div>
          {section === "quotes" && <div className="space-y-1 sm:max-w-xs"><Button variant="outline" asChild className="w-fit">
            <a href="/api/admin/quotes/export.csv" data-testid="button-export-quote-operations" aria-label={spanish ? "Exportar todas las operaciones; incluye Iniciadas e ignora los filtros de esta página" : "Export all operations; includes Started quotes and ignores this page’s filters"}>
              <Download className="mr-2 h-4 w-4" />{spanish ? "Exportar todas las operaciones" : "Export all operations"}
            </a>
          </Button><p className="text-xs text-muted-foreground">{spanish ? "CSV: incluye Iniciadas; no aplica búsqueda, atribución, responsable ni etapa seleccionados." : "CSV includes Started quotes; search, attribution, owner and selected stage filters do not apply."}</p></div>}
        </header>

        <div className="space-y-6">
            {section === "assisted" && <section className="workspace-hero sales-hero flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div className="relative z-10">
                <p className="text-xs font-bold uppercase tracking-[.16em] text-[#ffb37a]">{spanish ? "Captura y preparación" : "Capture & preparation"}</p>
                <h2 className="mt-1 text-2xl text-white">{spanish ? "Deja lista la siguiente oportunidad." : "Get the next opportunity ready."}</h2>
                <p className="mt-1 text-sm text-white/75">{spanish ? "Las cotizaciones en Iniciada aún no se han enviado. Continúalas sin cambiar su folio." : "Started quotes are not submitted yet. Continue them without changing their reference."}</p>
              </div>
              {assistedAccess && <Button onClick={() => setLocation("/admin/dashboard/quotes/assisted")} className="relative z-10 shrink-0 border-0 bg-[#ff6c00] text-[#24152e] hover:bg-[#e85f00]">
                <Plus className="mr-2 h-4 w-4" />{spanish ? "Nueva venta asistida" : "New assisted sale"}
              </Button>}
            </section>}

            {quotesQuery.isError || attributionQuery.isError ? (
              <div role="alert" className="flex flex-col gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div><p className="font-semibold">{spanish ? "Resumen personal no disponible" : "Personal overview unavailable"}</p><p className="text-sm text-muted-foreground">{spanish ? "No se mostrarán totales hasta cargar cotizaciones y atribución verificadas." : "Totals stay hidden until quotes and verified attribution load."}</p></div>
                <Button variant="outline" onClick={retryDashboard}>{spanish ? "Reintentar ambas consultas" : "Retry both queries"}</Button>
              </div>
            ) : quotesQuery.isLoading || attributionQuery.isLoading ? (
              <div className="grid gap-3 sm:grid-cols-3" aria-label={spanish ? "Cargando resumen personal" : "Loading personal overview"}>
                <div className="workspace-skeleton h-24" /><div className="workspace-skeleton h-24" /><div className="workspace-skeleton h-24" />
              </div>
            ) : <>
              <SalesOverview quotes={personalQuotes} spanish={spanish} onDrilldown={setDashboardFilter} />
              {unknownAttributionCount ? <div role="status" className="rounded-lg border border-amber-400/60 bg-[#fff8eb] p-3 text-sm text-amber-950">
                {spanish
                  ? `${unknownAttributionCount} cotización(es) enviada(s) no tienen atribución de personal verificable. Se mantienen en el equipo y no se asignan a tu resumen.`
                  : `${unknownAttributionCount} submitted quote(s) have no verifiable staff attribution. They remain in the team collection and are not assigned to your overview.`}
              </div> : null}
            </>}
            {section === "assisted" && <div className="sales-panel rounded-xl border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                 <div><h3 className="font-semibold">{spanish ? "Cotizaciones iniciadas" : "Started quotes"}</h3><p className="text-xs text-muted-foreground">{spanish ? "Son las mismas cotizaciones de la lista y el Kanban, en etapa Iniciada. El equipo puede continuarlas; descartar conserva su historial y requiere autorización." : "These are the same quotes shown in the list and Kanban, at Started. The team can continue them; discarding retains their history and requires authorization."}</p></div>
                <Badge variant="outline">{quotesQuery.isError || quotesQuery.isLoading || (assistedAccess && assistedQuery.isLoading) || (assistedAccess && assistedQuery.isError) ? "—" : (assistedDrafts.length + otherDrafts.length).toLocaleString()}</Badge>
              </div>
              {quotesQuery.isLoading && <div role="status" className="mt-3 text-sm text-muted-foreground">{spanish ? "Cargando cotizaciones iniciadas…" : "Loading started quotes…"}</div>}
              {quotesQuery.isError && <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>{spanish ? "No se pudieron cargar las cotizaciones iniciadas." : "Started quotes could not be loaded."}</span>
                <Button variant="outline" size="sm" onClick={() => quotesQuery.refetch()}>{spanish ? "Reintentar" : "Retry"}</Button>
              </div>}
              {assistedAccess && assistedQuery.isError ? <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>{spanish ? "No se pudieron cargar las cotizaciones iniciadas por venta asistida." : "Assisted started quotes could not be loaded."}</span><Button variant="outline" size="sm" onClick={() => assistedQuery.refetch()}>{spanish ? "Reintentar" : "Retry"}</Button>
              </div> : assistedAccess && assistedQuery.isLoading ? <div className="workspace-skeleton mt-3 h-24" /> : <div className="mt-3 space-y-3">
                {assistedAccess && <AssistedDraftCards drafts={assistedDrafts} discard={assistedQuery.data?.discard} spanish={spanish} open={id => setLocation(`/admin/dashboard/quotes/assisted/${id}`)} limit={null} checking={assistedQuery.isFetching} recheck={() => { void assistedQuery.refetch(); }} />}
              </div>}
                {superadmin && otherDrafts.length > 0 && !quotesQuery.isError && <section className="mt-4 space-y-3" aria-label={spanish ? "Iniciadas de clientes y otros orígenes" : "Customer and other Started quotes"}>
                  <h4 className="text-sm font-semibold">{spanish ? "Iniciadas de clientes y otros orígenes" : "Customer and other Started quotes"}</h4>
                  {allDraftDiscardQuery.isError ? <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
                    <span>{spanish ? "No se pudo verificar la disponibilidad para descartar estas cotizaciones iniciadas." : "Discard availability for these Started quotes could not be checked."}</span>
                    <Button variant="outline" size="sm" onClick={() => { void allDraftDiscardQuery.refetch(); }}>{spanish ? "Reintentar" : "Retry"}</Button>
                  </div> : null}
                  <AssistedDraftCards assisted={false} drafts={otherDrafts.map(draft => ({
                    ...draft, customerName: draft.contactName || draft.user?.fullName || undefined,
                    customerEmail: draft.contactEmail || draft.user?.email || undefined, discard: { allowed: true },
                  }))} discard={allDraftDiscardQuery.isError ? undefined : allDraftDiscardQuery.data}
                    discardBasePath="/api/admin/quotes/drafts" spanish={spanish} limit={null}
                    open={id => {
                      const quote = otherDrafts.find(item => item.id === id);
                      setLocation(["public", "assisted"].includes(quote?.quoteOrigin || "")
                        ? `/admin/dashboard/quotes/assisted/${encodeURIComponent(id)}` : `/admin/dashboard/quotes/${id}`);
                    }}
                    checking={allDraftDiscardQuery.isFetching || allDraftDiscardQuery.isLoading}
                    recheck={() => { void allDraftDiscardQuery.refetch(); }} />
                </section>}
                {!superadmin && !quotesQuery.isError && otherDrafts.map(draft => <div key={draft.id} className="mt-3 flex flex-col justify-between gap-3 rounded-lg border bg-[#fbf9fc] p-3 sm:flex-row sm:items-center">
                  <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs font-semibold">{draft.quoteNumber || draft.id.slice(0, 8)}</span><Badge variant="secondary">{COMMERCIAL_LABELS.draft[lang]}</Badge>{draft.quoteOrigin && <Badge variant="outline">{draft.quoteOrigin === "public" ? (spanish ? "Origen · Pública" : "Source · Public") : draft.quoteOrigin === "assisted" ? (spanish ? "Origen · Asistida" : "Source · Assisted") : draft.quoteOrigin}</Badge>}</div><p className="mt-1 truncate text-sm">{draft.contactName || draft.user?.fullName || draft.contactEmail || draft.user?.email || (spanish ? "Cliente sin nombre" : "Unnamed customer")}</p><p className="text-xs text-muted-foreground">{draft.contactPhone || draft.user?.phone || ""}</p><p className="text-xs text-muted-foreground">{draft.fromAddress || "—"} <span className="text-[#ff6c00]">→</span> {draft.toAddress || "—"}</p></div>
                   {["public", "assisted"].includes(draft.quoteOrigin || "")
                     ? <Button variant="outline" size="sm" onClick={() => setLocation(`/admin/dashboard/quotes/assisted/${encodeURIComponent(draft.id)}`)}>{spanish ? "Continuar" : "Continue"}</Button>
                     : <Button variant="outline" size="sm" onClick={() => setLocation(`/admin/dashboard/quotes/${draft.id}`)}>{spanish ? "Ver detalle" : "View details"}</Button>}
                   <SuperAdminDelete kind="quotes" id={draft.id} compact />
                </div>)}
                {(!assistedAccess || (!assistedQuery.isLoading && !assistedQuery.isError)) && assistedDrafts.length === 0 && otherDrafts.length === 0 && !quotesQuery.isError && !quotesQuery.isLoading && <p className="rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">{spanish ? "No hay cotizaciones en Iniciada por ahora." : "There are no Started quotes right now."}</p>}
            </div>}
            {section === "assisted" && assistedAccess && <div className="sales-team-metrics rounded-xl border border-[#4e2069]/15 bg-[#f7f3f8] p-3">
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-[#4e2069]">{spanish ? "Métricas del equipo · ventas asistidas" : "Team metrics · assisted sales"}</p>
              {teamMetricsQuery.isError ? <div role="alert" className="flex items-center justify-between gap-2 text-sm"><span>{spanish ? "Métricas de equipo no disponibles." : "Team metrics unavailable."}</span><Button variant="ghost" size="sm" onClick={() => teamMetricsQuery.refetch()}>{spanish ? "Reintentar" : "Retry"}</Button></div> : teamMetricsQuery.isLoading ? <div className="workspace-skeleton h-8" /> : <div className="flex flex-wrap gap-2 text-xs">
                {teamMetricsQuery.data?.submittedCount != null && <Badge variant="outline">{teamMetricsQuery.data.submittedCount} {spanish ? "enviadas por el equipo" : "team submitted"}</Badge>}
                {teamMetricsQuery.data?.firstFollowUpCount != null && <Badge variant="outline">{teamMetricsQuery.data.firstFollowUpCount} {spanish ? "primeras atenciones" : "first follow-ups"}</Badge>}
                {teamMetricsQuery.data?.submittedToFirstFollowUp?.averageMs != null && <Badge variant="outline">{spanish ? "Promedio" : "Average"} · {Math.round(teamMetricsQuery.data.submittedToFirstFollowUp.averageMs / 60000)}m</Badge>}
                {assistedQuery.data?.summary?.assisted != null && <Badge variant="outline">{assistedQuery.data.summary.assisted} {spanish ? "asistidas" : "assisted"}</Badge>}
                {assistedQuery.data?.summary?.drafts != null && <Badge variant="outline">{assistedQuery.data.summary.drafts} {spanish ? "cotizaciones iniciadas por venta asistida" : "assisted Started quotes"}</Badge>}
                {assistedQuery.data?.summary?.averageMinutesToFirstFollowUp != null && <Badge variant="outline">{spanish ? "Primera atención promedio" : "Avg. first follow-up"} · {Math.round(assistedQuery.data.summary.averageMinutesToFirstFollowUp)}m</Badge>}
              </div>}
            </div>}
          </div>

          {section === "quotes" && <section id="received-quotes-panel" className="sales-worklist space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="workspace-kicker">{spanish ? "Trabajo comercial del equipo" : "Team sales worklist"}</p>
                <h2 className="text-xl font-semibold">{spanish ? "Solicitudes y oportunidades" : "Requests & opportunities"}</h2>
                <p className="text-xs text-muted-foreground">{spanish ? "Iniciada incluye cotizaciones sin terminar, públicas y asistidas; aún no se han enviado ni cuentan como venta. El resumen personal solo incluye envíos verificados." : "Started includes unfinished public and assisted quotes; they are not submitted and do not count as sales. Personal overview includes verified submissions only."}</p>
              </div>
              <div className="inline-flex rounded-lg border bg-card p-1" role="group" aria-label={spanish ? "Cambiar presentación" : "Change presentation"}>
                <Button type="button" size="sm" variant={view === "list" ? "default" : "ghost"} onClick={() => setView("list")} aria-pressed={view === "list"}><List className="mr-1.5 h-4 w-4" />{spanish ? "Lista" : "List"}</Button>
                <Button type="button" size="sm" variant={view === "board" ? "default" : "ghost"} onClick={() => setView("board")} aria-pressed={view === "board"}><LayoutGrid className="mr-1.5 h-4 w-4" />Kanban</Button>
              </div>
            </div>

            <div className="grid min-w-0 gap-2 rounded-xl border bg-card p-3 sm:grid-cols-2 xl:grid-cols-[minmax(200px,1fr)_170px_190px_auto]">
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
                  {owners.map(owner => <SelectItem key={owner.id} value={owner.id}>{owner.fullName || owner.id}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={stageFilter} onValueChange={setStageFilter}>
                <SelectTrigger data-testid="select-status-filter" aria-label={spanish ? "Filtrar por etapa comercial" : "Filter by commercial stage"}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["all", "draft", "active", "booked", "won", "closed", "needs_review", ...COMMERCIAL_STAGES].map(stage => <SelectItem key={stage} value={stage}>{stageLabel(stage)}{stage === "all" ? "" : ` · ${filterCountsUnavailable ? "—" : stageCount(stage)}`}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {(cohort !== "all" || ownerFilter !== "all" || stageFilter !== "all" || search) && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <p className="text-muted-foreground">{filterCountsUnavailable ? "—" : displayed.length} {spanish ? "de" : "of"} {filterCountsUnavailable ? "—" : (cohort === "mine" ? submitted.length : worklist.length)} {cohort === "mine" ? (spanish ? "envíos verificados" : "verified submissions") : (spanish ? "registros de trabajo del equipo" : "team work records")}{cohort === "mine" ? ` · ${spanish ? "atribución de envío personal" : "personal submission attribution"}` : ""}</p>
              <Button variant="ghost" size="sm" onClick={allQuotes}>{spanish ? "Volver a todas las cotizaciones" : "Back to all quotes"}</Button>
            </div>}

            <Card className="overflow-hidden">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b bg-[#f9f7fa] px-4 py-3">
                <CardTitle className="flex items-center gap-2 text-base"><FileText className="h-4 w-4 text-[#4e2069]" />{spanish ? "Trabajo comercial" : "Sales worklist"}</CardTitle>
                <Badge variant="outline">{filterCountsUnavailable ? "—" : displayed.length}</Badge>
              </CardHeader>
              <CardContent className="p-3 sm:p-4">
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
                {!(cohort === "mine" && (attributionQuery.isError || attributionQuery.isLoading || quotesQuery.isError || quotesQuery.isLoading)) && (displayed.length ? <QuoteViews quotes={displayed} spanish={spanish} view={view} onOpen={(id, quote) => {
                  const origin = (quote?.quoteOrigin || "").toLowerCase();
                  const isDraft = quote ? salesStage(quote) === "draft" : false;
                  const route = isDraft && (origin === "public" || origin === "assisted")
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
              </CardContent>
            </Card>
          </section>}
      </div>
    </DashboardLayout>
  );
}

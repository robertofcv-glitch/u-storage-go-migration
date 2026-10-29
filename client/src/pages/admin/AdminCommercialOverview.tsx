import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useLocation } from "wouter";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { SalesOverview } from "@/components/quote/sales/SalesOverview";
import type { SalesQuoteRow } from "@/components/quote/sales/QuoteViews";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import { useWorkspaceHeadingFocus } from "@/hooks/useWorkspaceHeadingFocus";
import { useSalesAttribution } from "@/hooks/useSalesAttribution";
import { partitionSalesQuotes } from "@shared/quoteSalesWorkspace";

export default function AdminCommercialOverview() {
  const { i18n } = useTranslation();
  const spanish = i18n.language.startsWith("es");
  const [, navigate] = useLocation();
  const heading = useWorkspaceHeadingFocus("commercial-overview");
  const client = useQueryClient();
  const quotes = useQuery<{ quotes?: SalesQuoteRow[] } | SalesQuoteRow[]>({
    queryKey: ["/api/admin/quotes"],
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/quotes", { credentials: "include", signal });
      if (!response.ok) throw Object.assign(new Error("Quotes unavailable"), { status: response.status });
      const body = await response.json();
      if (!Array.isArray(body) && !Array.isArray(body?.quotes)) throw new Error("Quote collection unavailable");
      return body;
    },
  });
  const attribution = useSalesAttribution();
  const team = useQuery<{ submittedCount?: number; firstFollowUpCount?: number; submittedToFirstFollowUp?: { averageMs?: number | null } }>({
    queryKey: ["/api/admin/assisted-quotes/metrics"],
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/assisted-quotes/metrics", { credentials: "include", signal });
      if (!response.ok) throw Object.assign(new Error("Team metrics unavailable"), { status: response.status });
      const body = await response.json();
      if (!Number.isFinite(body?.submittedCount) || !Number.isFinite(body?.firstFollowUpCount))
        throw new Error("Team metrics response unavailable");
      return body;
    },
  });
  const drafts = useQuery<{ summary?: { assisted?: number; drafts?: number; averageMinutesToFirstFollowUp?: number | null } }>({
    queryKey: ["/api/admin/assisted-quotes/drafts"],
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/assisted-quotes/drafts", { credentials: "include", cache: "no-store", signal });
      if (!response.ok) throw Object.assign(new Error("Assisted summary unavailable"), { status: response.status });
      const body = await response.json();
      const payload = body.data || body;
      if (!Array.isArray(payload) && !Array.isArray(payload?.drafts) && !Array.isArray(payload?.quotes)) throw new Error("Assisted summary unavailable");
      return Array.isArray(payload) ? { drafts: payload } : {
        drafts: payload.drafts || payload.quotes || [],
        scope: payload.scope,
        summary: payload.summary,
        discard: payload.discard,
      };
    },
  });
  const personal = useMemo(() => {
    const raw = quotes.data;
    const mine = new Set(attribution.data?.mine || []);
    return partitionSalesQuotes((Array.isArray(raw) ? raw : raw?.quotes) || []).submitted.filter(quote => mine.has(quote.id));
  }, [quotes.data, attribution.data]);
  const unknown = new Set(attribution.data?.unknown || []).size;
  const denied = [quotes.error, attribution.error].some(error => (error as { status?: number })?.status === 403);
  const refresh = () => {
    for (const key of ["/api/admin/quotes", "/api/admin/quotes/sales-attribution", "/api/admin/quotes/my-sales-results", "/api/admin/assisted-quotes/metrics", "/api/admin/assisted-quotes/drafts"])
      void client.invalidateQueries({ queryKey: [key], exact: true });
  };
  return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin">
    <div className="workspace-page sales-workspace sales-workspace-page space-y-5 pb-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div><p className="workspace-kicker">{spanish ? "Comercial · espacio de ventas" : "Commercial · sales workspace"}</p>
          <h1 ref={heading} tabIndex={-1} className="mt-1 text-2xl font-bold tracking-tight">{spanish ? "Resumen comercial" : "Commercial overview"}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{spanish ? "Consulta tus envíos, resultados y las métricas del equipo con su alcance indicado." : "Review your submissions, outcomes and clearly scoped team metrics."}</p></div>
        <Button variant="outline" onClick={refresh}>{spanish ? "Actualizar resumen" : "Refresh overview"}</Button>
      </header>
      {quotes.isError || attribution.isError ? <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4">
        <p className="font-semibold">{denied ? (spanish ? "Tu rol activo no permite consultar este resumen." : "Your active role cannot view this overview.") : (spanish ? "Resumen personal no disponible" : "Personal overview unavailable")}</p>
        <p className="text-sm text-muted-foreground">{spanish ? "No se mostrarán totales hasta cargar cotizaciones y atribución verificadas." : "Totals stay hidden until quotes and verified attribution load."}</p>
        {!denied && <Button variant="outline" onClick={() => { void quotes.refetch(); void attribution.refetch(); }}>{spanish ? "Reintentar ambas consultas" : "Retry both queries"}</Button>}
      </div> : quotes.isLoading || attribution.isLoading ? <div className="grid gap-3 sm:grid-cols-3" aria-label={spanish ? "Cargando resumen personal" : "Loading personal overview"}><div className="workspace-skeleton h-24" /><div className="workspace-skeleton h-24" /><div className="workspace-skeleton h-24" /></div> : <>
        {personal.length === 0 && <p role="status" className="rounded-xl border border-dashed p-4 text-sm">{spanish ? "Aún no tienes envíos con atribución personal verificada." : "You have no verified personal submissions yet."}</p>}
        <SalesOverview quotes={personal} spanish={spanish} onDrilldown={stage => navigate(`/admin/dashboard/quotes?${new URLSearchParams({ cohort: "mine", stage })}`)} />
        {!!unknown && <p role="status" className="rounded-lg border border-amber-400/60 bg-[#fff8eb] p-3 text-sm text-amber-950">{spanish ? `${unknown} cotización(es) enviada(s) no tienen atribución de personal verificable. Se mantienen en el equipo y no se asignan a tu resumen.` : `${unknown} submitted quote(s) have no verifiable staff attribution. They remain in the team collection and are not assigned to your overview.`}</p>}
      </>}
      <section className="sales-team-metrics rounded-xl border border-[#4e2069]/15 bg-[#f7f3f8] p-3">
        <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#4e2069]">{spanish ? "Métricas del equipo · ventas asistidas" : "Team metrics · assisted sales"}</h2>
        <p className="mb-2 text-xs text-muted-foreground">{spanish ? "Alcance de equipo; no son tus resultados personales." : "Team scope; these are not your personal results."}</p>
        {team.isError || drafts.isError ? <div role="alert" className="text-sm">{[team.error, drafts.error].some(error => (error as { status?: number })?.status === 403)
          ? (spanish ? "Tu rol activo no permite consultar las métricas del equipo." : "Your active role cannot view team metrics.")
          : (spanish ? "Métricas de equipo no disponibles." : "Team metrics unavailable.")}<Button variant="ghost" size="sm" onClick={() => { void team.refetch(); void drafts.refetch(); }}>{spanish ? "Reintentar" : "Retry"}</Button></div> : team.isLoading || drafts.isLoading ? <div aria-label={spanish ? "Cargando métricas del equipo" : "Loading team metrics"} className="workspace-skeleton h-8" /> : <div className="flex flex-wrap gap-2 text-xs">
          {team.data?.submittedCount != null && <Badge variant="outline">{team.data.submittedCount} {spanish ? "enviadas por el equipo" : "team submitted"}</Badge>}
          {team.data?.firstFollowUpCount != null && <Badge variant="outline">{team.data.firstFollowUpCount} {spanish ? "primeras atenciones" : "first follow-ups"}</Badge>}
          {team.data?.submittedToFirstFollowUp?.averageMs != null && <Badge variant="outline">{spanish ? "Promedio" : "Average"} · {Math.round(team.data.submittedToFirstFollowUp.averageMs / 60000)}m</Badge>}
          {drafts.data?.summary?.assisted != null && <Badge variant="outline">{drafts.data.summary.assisted} {spanish ? "asistidas" : "assisted"}</Badge>}
          {drafts.data?.summary?.drafts != null && <Badge variant="outline">{drafts.data.summary.drafts} {spanish ? "cotizaciones iniciadas por venta asistida" : "assisted Started quotes"}</Badge>}
          {drafts.data?.summary?.averageMinutesToFirstFollowUp != null && <Badge variant="outline">{spanish ? "Primera atención promedio" : "Avg. first follow-up"} · {Math.round(drafts.data.summary.averageMinutesToFirstFollowUp)}m</Badge>}
        </div>}
      </section>
    </div>
  </DashboardLayout>;
}

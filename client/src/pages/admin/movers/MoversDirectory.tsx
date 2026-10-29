import { useMemo } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useTranslation } from "react-i18next";
import { Building2, Search, ArrowUpRight, RefreshCw } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { PlatformSelect } from "@/components/ui/platform-select";
import { Badge } from "@/components/ui/badge";
import { useMoverDirectory, useMoverReadiness } from "./api";
import type { Lifecycle, Partner } from "./types";
import { lifecycleLabels } from "@shared/moverLifecycle";

const stages: Lifecycle[] = ["applied", "under_review", "active", "deactivated", "unknown"];
const validStage = (s: string | null): Lifecycle | "all" => s && [...stages, "all"].includes(s as any) ? s as Lifecycle | "all" : "all";

function ReadinessCell({ partner, scope, es }: { partner: Partner; scope: string; es: boolean }) {
  const readiness = useMoverReadiness(partner.id, scope);
  if (readiness.isLoading) return <span className="text-xs text-muted-foreground">{es ? "Consultando…" : "Checking…"}</span>;
  if (readiness.isError) return <span className="text-xs text-amber-800">{es ? "No disponible" : "Unavailable"}</span>;
  const states = Object.values(readiness.data?.dimensions || {}).map((d) => d.state);
  const state = readiness.data?.dispatchable === true ? "ready" : states.includes("blocked") ? "blocked"
    : states.length === 0 || states.every((s) => s === "unavailable") ? "unavailable" : "unknown";
  const label = state === "ready" ? (es ? "Lista" : "Ready") : state === "blocked" ? (es ? "Bloqueada" : "Blocked") : state === "unavailable" ? (es ? "No disponible" : "Unavailable") : (es ? "Sin verificar" : "Unknown");
  return <Badge variant="outline" className={state === "ready" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-amber-300 bg-amber-50 text-amber-900"}>{label}</Badge>;
}

export function MoversDirectory({ scope }: { scope: string }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const [, setLocation] = useLocation();
  const rawSearch = useSearch();
  const searchParams = new URLSearchParams(rawSearch);
  const search = searchParams.get("q") || "";
  const stage = validStage(searchParams.get("lifecycle"));
  const directory = useMoverDirectory(scope);
  const rows = directory.isError ? [] : directory.data?.partners || [];
  const filtered = useMemo(() => rows.filter((p) => {
    const term = search.trim().toLocaleLowerCase();
    const searchable = `${p.companyName} ${p.serviceAreas?.join(" ") || ""} ${p.reviewOwner?.fullName || ""} ${p.reviewOwner?.email || ""} ${p.lastReviewedBy?.fullName || ""} ${p.lastReviewedBy?.email || ""}`.toLocaleLowerCase();
    return (!term || searchable.includes(term)) && (stage === "all" || (p.lifecycle || "unknown") === stage);
  }), [rows, search, stage]);
  const updateUrl = (key: string, value: string) => {
    const next = new URLSearchParams(rawSearch);
    if (value) next.set(key, value); else next.delete(key);
    setLocation(`/admin/dashboard/partners${next.size ? `?${next.toString()}` : ""}`);
  };
  const counts = Object.fromEntries(stages.map((s) => [s, rows.filter((p) => (p.lifecycle || "unknown") === s).length])) as Record<Lifecycle, number>;
  const daysSince = (date?: string | null) => date ? Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 86400000)) : null;
  const nextAction = (p: Partner) => p.lifecycle === "applied" ? (es ? "Iniciar revisión" : "Start review")
    : p.lifecycle === "under_review" ? (es ? "Completar revisión" : "Complete review")
      : p.lifecycle === "active" ? (es ? "Supervisar operación" : "Monitor operations")
        : p.lifecycle === "deactivated" ? (es ? "Revisar reactivación" : "Review reactivation")
          : (es ? "Verificar estado" : "Verify status");

  return <main className="workspace-page space-y-6">
    <header className="workspace-hero">
      <p className="workspace-kicker text-orange-200">{es ? "OPERACIONES / MOVERS" : "OPERATIONS / MOVERS"}</p>
      <h1 className="mt-2 text-3xl sm:text-4xl">{es ? "Directorio de Movers" : "Mover directory"}</h1>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-primary-foreground/75">{es ? "Revisión operativa, estado de ciclo de vida y capacidad verificada, en un solo lugar." : "Operational review, lifecycle state and independently verified readiness in one place."}</p>
      <div className="mt-6 flex flex-wrap gap-2" aria-label={es ? "Conteo por etapa" : "Lifecycle counts"}>
        {stages.map((key) => <div key={key} className="rounded-lg border border-white/15 bg-white/10 px-3 py-2"><span className="mr-2 text-lg font-semibold">{directory.isLoading||directory.isError ? "—" : counts[key]}</span><span className="text-xs">{lifecycleLabels[key][es ? "es" : "en"]}</span></div>)}
      </div>
    </header>
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="relative min-w-0 flex-1"><span className="sr-only">{es ? "Buscar empresa, zona o responsable" : "Search company, area or owner"}</span><Search className="absolute left-3 top-1/2 h-4 w-4 text-muted-foreground" /><Input className="h-11 pl-10" placeholder={es ? "Empresa, zona o responsable" : "Company, service area or reviewer"} value={search} onChange={(e) => updateUrl("q", e.target.value)} /></label>
        <label className="flex h-11 items-center gap-2 rounded-md border bg-card px-3"><span className="sr-only">{es ? "Filtrar por etapa" : "Filter by lifecycle"}</span><PlatformSelect aria-label={es ? "Filtrar por etapa" : "Filter by lifecycle"} value={stage} onChange={(e) => updateUrl("lifecycle", e.target.value === "all" ? "" : e.target.value)} className="bg-transparent text-sm"><option value="all">{es ? "Todas las etapas" : "All lifecycle stages"}</option>{stages.map((s) => <option key={s} value={s}>{lifecycleLabels[s][es ? "es" : "en"]}</option>)}</PlatformSelect></label>
      </div>
      {directory.isLoading && <div className="space-y-2" aria-label={es ? "Cargando Movers" : "Loading Movers"}>{[0,1,2].map((n) => <div key={n} className="workspace-skeleton h-16" />)}</div>}
      {directory.isError && <div role="alert" className="rounded-xl border border-destructive/30 bg-card p-5"><p>{directory.error.message==="403"?(es?"Acceso denegado al directorio de Movers.":"Access to the Mover directory was denied."):(es ? "No se pudo cargar el directorio." : "The directory could not be loaded.")}</p><Button className="mt-3" variant="outline" onClick={() => void directory.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{es ? "Reintentar" : "Retry"}</Button></div>}
      {!directory.isLoading && !directory.isError && !filtered.length && <div className="rounded-xl border border-dashed p-10 text-center"><Building2 className="mx-auto h-8 w-8 text-muted-foreground" /><p className="mt-3 text-sm text-muted-foreground">{es ? "No hay empresas para estos filtros." : "No companies match these filters."}</p></div>}
      {!!filtered.length && <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[950px] text-left text-sm">
          <thead className="bg-muted/70 text-xs uppercase tracking-wide text-muted-foreground"><tr>{[es?"Empresa":"Company",es?"Etapa":"Lifecycle",es?"Responsable / antigüedad":"Owner / age",es?"Siguiente acción":"Next action",es?"Preparación":"Readiness",""].map((h,i)=><th key={i} className="px-4 py-3 font-semibold">{h}</th>)}</tr></thead>
          <tbody>{filtered.map((p) => {
            const lifecycle = p.lifecycle || "unknown";
            const age = daysSince(p.stageChangedAt || p.createdAt);
            const carry = new URLSearchParams(rawSearch);
            carry.set("section", "overview");
            const href = `/admin/dashboard/partners/${encodeURIComponent(p.id)}?${carry.toString()}`;
            return <tr key={p.id} className="border-t align-middle hover:bg-muted/35">
              <td className="px-4 py-3"><Link href={href} className="group inline-flex items-center gap-3 text-foreground"><span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Building2 className="h-4 w-4"/></span><span><span className="block font-semibold">{p.companyName}</span><span className="block max-w-64 truncate text-xs text-muted-foreground">{p.serviceAreas?.join(" · ") || "—"}</span></span></Link></td>
              <td className="px-4 py-3"><Badge variant="outline">{lifecycleLabels[lifecycle][es?"es":"en"]}</Badge></td>
              <td className="px-4 py-3"><span className="block">{p.reviewOwner?.fullName || (es?"Sin asignar":"Unassigned")}</span><span className="block text-xs text-muted-foreground">{p.lastReviewedBy ? `${es?"Última revisión":"Last reviewed"}: ${p.lastReviewedBy.fullName || (es?"Nombre no disponible":"Name unavailable")} · ${p.lastReviewedBy.email || "—"}` : (es?"Sin revisión registrada":"No review recorded")}</span><span className="text-xs text-muted-foreground">{age === null ? "—" : p.stageChangedAt ? (es ? `${age} días en etapa` : `${age} days in stage`) : es ? `${age} días desde la solicitud` : `${age} days since application`}{p.lastReviewedAt ? ` · ${new Date(p.lastReviewedAt).toLocaleDateString(es?"es":"en")}` : ""}</span></td>
              <td className="px-4 py-3">{nextAction(p)}</td>
              <td className="px-4 py-3"><ReadinessCell partner={p} scope={scope} es={es}/></td>
              <td className="px-4 py-3"><Link aria-label={`${es?"Abrir":"Open"} ${p.companyName}`} href={href} className="inline-flex rounded-md p-2 text-muted-foreground hover:bg-accent hover:text-foreground"><ArrowUpRight className="h-4 w-4"/></Link></td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
    </section>
  </main>;
}

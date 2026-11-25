import { PlatformSelect } from "@/components/ui/platform-select";
import { formatQuantity } from "@shared/numberPresentation";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { AlertCircle, ArrowUpRight, Clock3, RefreshCw, SlidersHorizontal } from "lucide-react";
import type { FunnelFilters, FunnelStage, QuoteFunnelReport } from "@shared/quoteFunnel";
import { CommercialOutcomeResults } from "./CommercialOutcomeResults";
import { COMMERCIAL_LABELS, type CommercialState } from "@shared/quoteLifecycle";
import { quoteReportingSummary } from "@shared/commercialReporting";

type Lang = "es" | "en";

const copy = {
  en: {
    title: "Quote funnel",
    eyebrow: "MOVING SERVICES · SALES PERFORMANCE",
    subtitle: "A decision-grade view of quote movement, ownership and cash status.",
    asOf: "Report as of",
    submitted: "Submitted quotes",
    historical: "Historical records",
    excluded: "Started quotes excluded (not submitted)",
    unknownConfirm: "Unknown confirmation",
    filters: "Report filters",
    from: "From date",
    to: "Through date",
    owner: "Owner",
    allOwners: "All owners",
    attribution: "Employee attribution",
    creator: "Created by",
    current: "Current owner",
    send: "Owner at first send",
    confirmation: "Owner at confirmation",
    source: "Lead source",
    allSources: "All sources",
    stage: "Stage",
    reached: "Verified milestones",
    conversion: "Milestone rate",
    currentCount: "Current count",
    completedHours: "Completed hours",
    liveHours: "Live hours",
    intervals: "Intervals",
    stages: "Stage movement",
    stageNote: "Current counts show work placement, including administrative advances. Milestones require evidence: sent = actual delivery; booked = verified paid conversion. A stage alone proves neither.",
    timing: "Time to milestone",
    metric: "Milestone",
    median: "Median hours",
    known: "Known samples",
    unknown: "Unknown samples",
    money: "Offer and cash by currency",
    currency: "Currency",
    offered: "Offered",
    collected: "Collected",
    refunded: "Refunded",
    net: "Collected less completed refunds · not sales",
    pending: "Known approved refund outstanding",
    employees: "Employee attribution & follow-up",
    employee: "Employee",
    created: "Created",
    assigned: "Assigned",
    sent: "Sent",
    confirmed: "Confirmed",
    followUp: "Follow-up workload",
    closures: "Closed quotes",
    closureStage: "Stage",
    reason: "Reason",
    count: "Count",
    expiring: "Opportunities, deadlines & refunds",
    quote: "Quote",
    status: "Current stage",
    sourceCol: "Source",
    deadline: "Offer deadline",
    deadlineState: "Deadline status",
    refundStatus: "Refund",
    details: "Full details",
    none: "No records for these filters.",
    loading: "Loading quote-funnel report",
    errorTitle: "Quote-funnel report unavailable",
    retry: "Retry report",
    disclosure: "Method and data notes",
    noDisclosures: "No additional report notes.",
    stagesMap: {
      submitted_new: "Submitted",
      under_review: "Under review",
      sent: "Offer sent",
      confirmed: "Confirmed",
      completed: "Closed — service completed",
      cancelled: "Cancelled",
      lost: "Lost",
    },
  },
  es: {
    title: "Embudo de cotizaciones",
    eyebrow: "MUDANZAS · RENDIMIENTO COMERCIAL",
    subtitle: "Una vista precisa del avance, responsables y estado del dinero.",
    asOf: "Informe al",
    submitted: "Solicitudes recibidas",
    historical: "Registros históricos",
    excluded: "Iniciadas excluidas (sin enviar)",
    unknownConfirm: "Confirmación desconocida",
    filters: "Filtros del informe",
    from: "Desde",
    to: "Hasta",
    owner: "Responsable",
    allOwners: "Todos",
    attribution: "Atribución del empleado",
    creator: "Creó",
    current: "Responsable actual",
    send: "Responsable al enviar",
    confirmation: "Responsable al confirmar",
    source: "Origen del lead",
    allSources: "Todos los orígenes",
    stage: "Etapa",
    reached: "Hitos acreditados",
    conversion: "Tasa del hito",
    currentCount: "Cantidad actual",
    completedHours: "Horas completadas",
    liveHours: "Horas activas",
    intervals: "Intervalos",
    stages: "Avance por etapa",
    stageNote: "La cantidad actual muestra ubicación de trabajo, incluidos avances administrativos. Los hitos exigen evidencia: enviada = entrega real; programada = conversión con pago verificado. La etapa por sí sola no acredita ninguno.",
    timing: "Tiempo hasta el hito",
    metric: "Hito",
    median: "Mediana de horas",
    known: "Muestras conocidas",
    unknown: "Muestras desconocidas",
    money: "Oferta y cobros por moneda",
    currency: "Moneda",
    offered: "Ofertado",
    collected: "Cobrado",
    refunded: "Reembolsado",
    net: "Cobrado menos reembolsado · no es venta",
    pending: "Obligación de reembolso aprobada conocida",
    employees: "Atribución y seguimiento por empleado",
    employee: "Empleado",
    created: "Creadas",
    assigned: "Asignadas",
    sent: "Enviadas",
    confirmed: "Confirmadas",
    followUp: "Seguimientos pendientes",
    closures: "Cotizaciones cerradas",
    closureStage: "Etapa",
    reason: "Motivo",
    count: "Cantidad",
    expiring: "Oportunidades, vencimientos y reembolsos",
    quote: "Cotización",
    status: "Etapa actual",
    sourceCol: "Origen",
    deadline: "Vencimiento",
    deadlineState: "Estado de vencimiento",
    refundStatus: "Reembolso",
    details: "Ver detalle",
    none: "No hay registros con estos filtros.",
    loading: "Cargando informe del embudo",
    errorTitle: "No se pudo cargar el informe",
    retry: "Reintentar informe",
    disclosure: "Método y notas de datos",
    noDisclosures: "No hay notas adicionales.",
    stagesMap: {
      submitted_new: "Nueva",
      under_review: "En revisión",
      sent: "Oferta enviada",
      confirmed: "Confirmada",
      completed: "Cerrada",
      cancelled: "Cancelada",
      lost: "Perdida",
    },
  },
} satisfies Record<Lang, Record<string, any>>;

const stageOrder: FunnelStage[] = ["submitted_new", "under_review", "sent", "confirmed", "completed", "cancelled", "lost"];
const attributionOptions: FunnelFilters["attribution"][] = ["creator", "current", "send", "confirmation"];

function TableFrame({ children, minWidth = "min-w-[680px]" }: { children: ReactNode; minWidth?: string }) {
  return <div className="w-full min-w-0 max-w-full overflow-x-auto overscroll-x-contain rounded-xl border border-border/70"><table className={`w-full ${minWidth} text-left text-sm`}>{children}</table></div>;
}

function Head({ children }: { children: ReactNode }) {
  return <th className="whitespace-nowrap bg-muted/70 px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{children}</th>;
}

function BodyCell({ children, className = "", colSpan }: { children: ReactNode; className?: string; colSpan?: number }) {
  return <td colSpan={colSpan} className={`border-t border-border/60 px-4 py-3 align-middle ${className}`}>{children}</td>;
}

function Section({ title, note, children, id }: { title: string; note?: string; children: ReactNode; id?: string }) {
  return <section id={id} className="min-w-0 space-y-3">
    <div className="flex min-w-0 flex-wrap items-end justify-between gap-2">
      <h3 className="min-w-0 break-words font-display text-xl font-semibold tracking-tight text-foreground">{title}</h3>
      {note && <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">{note}</p>}
    </div>
    {children}
  </section>;
}

function dateOnly(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : `${date.toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

export function QuoteFunnelPanel({ lang }: { lang: Lang }) {
  const text = copy[lang];
  const [filters, setFilters] = useState<FunnelFilters>({ attribution: "current" });
  const query = useQuery<QuoteFunnelReport>({
    queryKey: ["/api/admin/analytics/quote-funnel", filters],
    queryFn: async () => {
      const params = new URLSearchParams();
      (["from", "to", "owner", "attribution", "source"] as const).forEach((key) => {
        const value = filters[key];
        if (value) params.set(key, value);
      });
      const response = await fetch(`/api/admin/analytics/quote-funnel${params.size ? `?${params.toString()}` : ""}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Report request failed (${response.status})`);
      return response.json() as Promise<QuoteFunnelReport>;
    },
  });
  const report = query.data;
  const setFilter = (key: keyof FunnelFilters, value: string) => {
    setFilters((current) => {
      const next = { ...current };
      if (value) Object.assign(next, { [key]: value });
      else delete next[key];
      return next;
    });
  };
  const stageName = (stage: string) => COMMERCIAL_LABELS[stage as CommercialState]?.[lang] || stage;
  const percent = (value: number | null) => value === null ? "—" : `${value.toFixed(1)}%`;
  const number = (value: number) => formatQuantity(value, lang);
  const money = (value: string, currency: string) => `${currency} ${formatQuantity(value, lang)}`;

  return <div className="relative w-full min-w-0 max-w-full rounded-2xl border border-[#254c4d]/15 bg-[#f7f5ee] text-[#193b3c] shadow-[0_18px_55px_-35px_rgba(28,66,66,0.45)] dark:border-border dark:bg-card dark:text-foreground">
    <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#1e6260] via-[#89a69a] to-[#dfaa55]" />
    <div className="min-w-0 space-y-8 p-5 sm:p-7 lg:p-8">
      <header className="flex min-w-0 flex-col justify-between gap-5 border-b border-[#193b3c]/10 pb-6 sm:flex-row sm:items-end dark:border-border">
        <div className="min-w-0">
          <p className="mb-2 text-[10px] font-bold tracking-[0.2em] text-[#a36d2e]">{text.eyebrow}</p>
          <h2 className="font-display text-3xl font-semibold tracking-[-0.04em] sm:text-4xl">{text.title}</h2>
          <p className="mt-2 max-w-xl text-sm text-muted-foreground">{text.subtitle}</p>
          <p className="mt-2 max-w-xl text-xs text-muted-foreground">{lang === "es"
            ? "Cohorte por recepción · UTC. Resumen comercial usa meses de Ciudad de México y crédito al generador; compara sólo periodos y atribuciones equivalentes."
            : "Submission cohort · UTC. Commercial overview uses Mexico City months and generator credit; compare only equivalent periods and attribution."}</p>
        </div>
        {report && <div className="shrink-0 rounded-lg border border-[#193b3c]/10 bg-white/60 px-4 py-2 text-xs dark:bg-muted">
          <span className="text-muted-foreground">{text.asOf} </span><span className="font-medium">{dateOnly(report.asOf)}</span>
        </div>}
      </header>

      <div className="rounded-xl border border-[#193b3c]/10 bg-white/60 p-4 sm:p-5 dark:bg-muted/30">
        <div className="mb-4 flex items-center gap-2 text-sm font-semibold"><SlidersHorizontal className="h-4 w-4 text-[#a36d2e]" />{text.filters}</div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <label className="space-y-1.5 text-xs font-medium text-muted-foreground">{text.from}<input type="date" value={filters.from || ""} onChange={(e) => setFilter("from", e.target.value)} className="block h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" /></label>
          <label className="space-y-1.5 text-xs font-medium text-muted-foreground">{text.to}<input type="date" value={filters.to || ""} onChange={(e) => setFilter("to", e.target.value)} className="block h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" /></label>
          <label className="space-y-1.5 text-xs font-medium text-muted-foreground">{text.owner}<PlatformSelect value={filters.owner || ""} onChange={(e) => setFilter("owner", e.target.value)} className="block h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"><option value="">{text.allOwners}</option>{(report?.ownerOptions || []).map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</PlatformSelect></label>
          <label className="space-y-1.5 text-xs font-medium text-muted-foreground">{text.attribution}<PlatformSelect value={filters.attribution || "current"} onChange={(e) => setFilter("attribution", e.target.value)} className="block h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground">{attributionOptions.map((option) => <option key={option} value={option}>{text[option!]}</option>)}</PlatformSelect></label>
          <label className="space-y-1.5 text-xs font-medium text-muted-foreground">{text.source}<PlatformSelect value={filters.source || ""} onChange={(e) => setFilter("source", e.target.value)} className="block h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"><option value="">{text.allSources}</option>{(report?.sources || []).map((source) => <option key={source} value={source}>{source}</option>)}</PlatformSelect></label>
        </div>
      </div>

      {query.isLoading && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label={text.loading}>{[1, 2, 3, 4].map((item) => <div key={item} className="h-24 animate-pulse rounded-xl bg-[#193b3c]/[0.07] dark:bg-muted" />)}</div>}
      {query.isError && <div className="flex flex-col gap-4 rounded-xl border border-destructive/30 bg-destructive/5 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3"><AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" /><div><p className="font-semibold">{text.errorTitle}</p><p className="mt-1 text-sm text-muted-foreground">{query.error instanceof Error ? query.error.message : "Request failed"}</p></div></div>
        <button onClick={() => void query.refetch()} disabled={query.isFetching} className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-[#1e6260] px-4 text-sm font-semibold text-white disabled:opacity-60"><RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />{text.retry}</button>
      </div>}
      {report && <>
          <p data-testid="report-commercial-conversion" className="rounded-xl border bg-card p-4 text-sm">
            {lang === "es" ? "Conversión comercial" : "Commercial conversion"}: <strong>{percent(quoteReportingSummary(report).conversionRate)}</strong>
            {" · "}{lang === "es" ? "Cerrada – Programada + Cerrada – Realizada; incluye avances con advertencias, sin exigir pago verificado." : "Closed – Booked + Closed – Performed; includes advances with warnings, without requiring verified payment."}
          </p>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { label: text.submitted, value: report.submitted, accent: "border-l-[#1e6260]" },
            { label: text.historical, value: report.historical, accent: "border-l-[#89a69a]" },
            { label: text.excluded, value: report.draftsExcluded, accent: "border-l-[#dfaa55]" },
            { label: text.unknownConfirm, value: report.unknownConfirmation, accent: "border-l-[#b57866]" },
          ].map((item) => <div key={item.label} className={`rounded-xl border border-[#193b3c]/10 border-l-[3px] ${item.accent} bg-white/65 p-4 dark:bg-muted/30`}>
            <p className="text-xs font-medium text-muted-foreground">{item.label}</p><p className="mt-2 font-display text-3xl font-semibold tracking-tight">{number(item.value)}</p>
          </div>)}
        </div>

        {report.salesResults && <CommercialOutcomeResults report={report.salesResults} spanish={lang === "es"} names={Object.fromEntries(report.ownerOptions.map(o => [o.id, o.name]))} />}
        <Section title={text.stages} note={text.stageNote}>
          <p className="text-xs text-muted-foreground" data-testid="report-administrative-count">
            {lang === "es" ? "Cotizaciones con ubicación administrativa" : "Quotes with administrative placement"}: {report.opportunities.filter(q => q.administrativePlacement).length}
            {report.opportunities.some(q => q.administrativePlacement) && ` · ${report.opportunities.filter(q => q.administrativePlacement).map(q => q.number).join(", ")}`}
          </p>
          <p className="text-xs text-muted-foreground">{lang === "es" ? "Ubicación pendiente de verificar" : "Current placement needing verification"}: {report.opportunities.filter(q => q.stage === "needs_review").length}</p>
          <TableFrame minWidth="min-w-[820px]"><thead><tr><Head>{text.stage}</Head><Head>{text.reached}</Head><Head>{text.conversion}</Head><Head>{text.currentCount}</Head><Head>{text.completedHours}</Head><Head>{text.liveHours}</Head><Head>{text.intervals}</Head></tr></thead>
            <tbody>{stageOrder.map((stage) => {
              const row = report.stages.find((item) => item.stage === stage);
              if (!row) return null;
              return <tr key={row.stage} className="bg-white/30 dark:bg-transparent"><BodyCell className="font-semibold">{stageName(row.stage)}</BodyCell><BodyCell>{number(row.reached)}</BodyCell><BodyCell>{percent(row.conversion)}</BodyCell><BodyCell>{number(row.current)}</BodyCell><BodyCell>{row.completedHours.toFixed(1)}</BodyCell><BodyCell>{row.liveHours.toFixed(1)}</BodyCell><BodyCell>{number(row.intervals)}</BodyCell></tr>;
            })}</tbody>
          </TableFrame>
        </Section>

        <div className="grid min-w-0 gap-8 xl:grid-cols-2">
          <Section title={text.timing}><TableFrame minWidth="min-w-[580px]"><thead><tr><Head>{text.metric}</Head><Head>{text.median}</Head><Head>{text.known}</Head><Head>{text.unknown}</Head></tr></thead><tbody>{report.times.length ? report.times.map((row) => <tr key={row.metric} className="bg-white/30 dark:bg-transparent"><BodyCell className="font-medium">{row.metric}</BodyCell><BodyCell>{row.medianHours === null ? "—" : row.medianHours.toFixed(1)}</BodyCell><BodyCell>{number(row.known)}</BodyCell><BodyCell>{number(row.unknown)}</BodyCell></tr>) : <tr><BodyCell colSpan={4}><Empty text={text.none} /></BodyCell></tr>}</tbody></TableFrame></Section>
          <Section title={text.money}><TableFrame minWidth="min-w-[760px]"><thead><tr><Head>{text.currency}</Head><Head>{text.offered}</Head><Head>{text.collected}</Head><Head>{text.refunded}</Head><Head>{text.net}</Head><Head>{text.pending}</Head></tr></thead><tbody>{report.revenue.length ? report.revenue.map((row) => <tr key={row.currency} className="bg-white/30 dark:bg-transparent"><BodyCell className="font-semibold">{row.currency}</BodyCell><BodyCell>{money(row.offered, row.currency)}</BodyCell><BodyCell>{money(row.collected, row.currency)}</BodyCell><BodyCell>{money(row.refunded, row.currency)}</BodyCell><BodyCell className="font-semibold">{money(row.netRetained, row.currency)}</BodyCell><BodyCell>{money(row.refundPending, row.currency)}</BodyCell></tr>) : <tr><BodyCell colSpan={6}><Empty text={text.none} /></BodyCell></tr>}</tbody></TableFrame></Section>
        </div>

        <Section title={text.employees}><TableFrame minWidth="min-w-[840px]"><thead><tr><Head>{text.employee}</Head><Head>{text.created}</Head><Head>{text.assigned}</Head><Head>{text.sent}</Head><Head>{text.confirmed}</Head><Head>{text.followUp}</Head></tr></thead><tbody>{report.owners.length ? report.owners.map((row) => <tr key={row.id} className="bg-white/30 dark:bg-transparent"><BodyCell className="font-medium">{row.name}</BodyCell><BodyCell>{number(row.created)}</BodyCell><BodyCell>{number(row.assigned)}</BodyCell><BodyCell>{number(row.sent)}</BodyCell><BodyCell>{number(row.confirmed)}</BodyCell><BodyCell><span className={`inline-flex min-w-8 justify-center rounded-full px-2 py-1 text-xs font-semibold ${row.followUp ? "bg-[#f4e7ce] text-[#76501f] dark:bg-amber-950 dark:text-amber-200" : "bg-muted text-muted-foreground"}`}>{number(row.followUp)}</span></BodyCell></tr>) : <tr><BodyCell colSpan={6}><Empty text={text.none} /></BodyCell></tr>}</tbody></TableFrame></Section>

        <Section title={text.closures}><TableFrame minWidth="min-w-[520px]"><thead><tr><Head>{text.closureStage}</Head><Head>{text.reason}</Head><Head>{text.count}</Head></tr></thead><tbody>{report.closures.length ? report.closures.map((row, index) => <tr key={`${row.stage}-${row.reason}-${index}`} className="bg-white/30 dark:bg-transparent"><BodyCell className="font-medium">{stageName(row.stage)}</BodyCell><BodyCell>{row.reason}</BodyCell><BodyCell>{number(row.count)}</BodyCell></tr>) : <tr><BodyCell colSpan={3}><Empty text={text.none} /></BodyCell></tr>}</tbody></TableFrame></Section>

        <Section title={text.expiring}><TableFrame minWidth="min-w-[1050px]"><thead><tr><Head>{text.quote}</Head><Head>{text.status}</Head><Head>{text.sourceCol}</Head><Head>{text.creator}</Head><Head>{text.current}</Head><Head>{text.send}</Head><Head>{text.confirmation}</Head><Head>{text.deadline}</Head><Head>{text.deadlineState}</Head><Head>{text.refundStatus}</Head><Head>{text.details}</Head></tr></thead><tbody>{report.opportunities.length ? report.opportunities.map((row) => <tr key={row.id} className="bg-white/30 dark:bg-transparent"><BodyCell className="font-semibold">{row.number}</BodyCell><BodyCell>{stageName(row.stage)}</BodyCell><BodyCell>{row.source || "—"}</BodyCell><BodyCell>{row.creator || "—"}</BodyCell><BodyCell>{row.current || "—"}</BodyCell><BodyCell>{row.send || "—"}</BodyCell><BodyCell>{row.confirmation || "—"}</BodyCell><BodyCell>{dateOnly(row.deadline)}</BodyCell><BodyCell><span className={`rounded-full px-2 py-1 text-xs font-semibold ${row.deadlineState === "expired" ? "bg-[#f5dfd8] text-[#8b4332] dark:bg-red-950 dark:text-red-200" : "bg-[#f4e7ce] text-[#76501f] dark:bg-amber-950 dark:text-amber-200"}`}>{row.deadlineState}</span></BodyCell><BodyCell>{row.refundStatus || "—"}</BodyCell><BodyCell><Link href={`/admin/dashboard/quotes/${row.id}`} className="inline-flex items-center gap-1 whitespace-nowrap font-semibold text-[#1e6260] underline-offset-4 hover:underline dark:text-primary">{text.details}<ArrowUpRight className="h-3.5 w-3.5" /></Link></BodyCell></tr>) : <tr><BodyCell colSpan={11}><Empty text={text.none} /></BodyCell></tr>}</tbody></TableFrame></Section>

        <details className="rounded-xl border border-[#193b3c]/10 bg-white/40 p-4 dark:bg-muted/20">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold"><Clock3 className="h-4 w-4 text-[#a36d2e]" />{text.disclosure}</summary>
          {report.disclosures.length ? <ul className="mt-3 space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">{report.disclosures.map((item, index) => <li key={`${index}-${item}`} className="list-disc">{item}</li>)}</ul> : <p className="mt-3 text-sm text-muted-foreground">{text.noDisclosures}</p>}
        </details>
      </>}
    </div>
  </div>;
}

function Empty({ text }: { text: string }) {
  return <div className="py-5 text-center text-sm text-muted-foreground">{text}</div>;
}

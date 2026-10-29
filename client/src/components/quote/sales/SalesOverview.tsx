import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CommercialOutcomeReport } from "@shared/commercialOutcome";
import { CommercialOutcomeResults } from "@/components/analytics/CommercialOutcomeResults";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Tooltip as RechartsTooltip, XAxis, YAxis } from "recharts";
import { ChartContainer } from "@/components/ui/chart";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import type { CommercialStage } from "@shared/quoteLifecycle";
import { COMMERCIAL_LABELS } from "@shared/quoteLifecycle";
import { salesStageCounts, salesSummary, SALES_STAGE_COLORS, type SalesStage, type SalesQuoteLike } from "@shared/quoteSalesWorkspace";

type Props<T> = {
  quotes: T[];
  spanish: boolean;
  onDrilldown: (filter: string) => void;
};

const text: Record<string, { en: string; es: string }> = {
  total: { en: "My submitted quotes", es: "Mis cotizaciones enviadas" },
  active: { en: "Active", es: "Activas" },
  booked: { en: "Confirmed bookings", es: "Reservas confirmadas" },
  won: { en: "Completed services", es: "Servicios realizados" },
  closed: { en: "Cancelled / lost", es: "Canceladas / perdidas" },
  review: { en: "Needs review", es: "Requieren revisión" },
  chart: { en: "Current stage breakdown", es: "Desglose por etapa actual" },
  scope: { en: "All available history · personal submission attribution", es: "Todo el historial disponible · atribución personal de envío" },
};

export function SalesOverview<T extends SalesQuoteLike>({ quotes, spanish, onDrilldown }: Props<T>) {
  const results = useQuery<CommercialOutcomeReport>({ queryKey: ["/api/admin/quotes/my-sales-results"],
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/quotes/my-sales-results", { credentials: "include", signal });
      if (!response.ok) throw Object.assign(new Error("Sales results unavailable"), { status: response.status });
      const report = await response.json();
      if (!report || !Array.isArray(report.currencies) || !Array.isArray(report.owners) || !Array.isArray(report.compatibility) ||
        !["bookings", "completed", "creditedSales", "cancellationPending", "reviewNeeded"].every(key => Number.isFinite(report[key])))
        throw new Error("Sales results response unavailable");
      return report;
    },
  });
  const summary = useMemo(() => salesSummary(quotes), [quotes]);
  const counts = useMemo(() => salesStageCounts(quotes), [quotes]);
  const chartData = useMemo(() => ([
    ...(["submitted_new", "under_review", "sent", "confirmed", "completed", "cancelled", "lost", "needs_review"] as SalesStage[]).map(stage => ({
      stage,
      label: stage === "needs_review" ? (spanish ? "Requiere revisión" : "Needs review") : COMMERCIAL_LABELS[stage as CommercialStage][spanish ? "es" : "en"],
      count: counts[stage],
      fill: SALES_STAGE_COLORS[stage],
    })),
  ]), [counts, spanish]);
  const labels = (key: string) => text[key][spanish ? "es" : "en"];
  const metrics = [
    { key: "booked", filter: "booked", value: summary.booked, accent: "border-l-[#157347]" },
    { key: "total", value: summary.total, filter: "all", accent: "border-l-[#4e2069]" },
    { key: "active", value: summary.active, filter: "active", accent: "border-l-[#d77800]" },
    { key: "won", value: summary.won, filter: "won", accent: "border-l-[#28715c]" },
    { key: "closed", value: summary.closed, filter: "closed", accent: "border-l-[#a6484b]" },
    { key: "review", value: summary.review, filter: "needs_review", accent: "border-l-[#746018]" },
  ];
  return (
    <section aria-labelledby="personal-sales-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="workspace-kicker">{spanish ? "Tu actividad" : "Your activity"}</p>
          <h2 id="personal-sales-heading" className="mt-1 text-xl font-semibold">{spanish ? "Mi resumen comercial" : "My sales overview"}</h2>
        </div>
         <span className="rounded-full border border-[#4e2069]/15 bg-[#f4eff7] px-3 py-1.5 text-[11px] font-medium text-[#4e2069]">{labels("scope")}</span>
      </div>
       <details className="sales-qualifications" data-testid="sales-attribution-details">
         <summary>{spanish ? "Cómo leer este resumen · atribución y etapas" : "How to read this overview · attribution & stages"}</summary>
         <p>{spanish
           ? "Solicitudes distintas atribuidas a tu envío registrado o creación original asistida; no a tu asignación de seguimiento. Activas = Nueva + En revisión + Enviada al cliente. Reservas = Confirmada, pendiente de ejecución. Servicios realizados = Cerrada. Cancelada y Perdida son resultados distintos. Son estados actuales de tus solicitudes, no crédito de ventas ni ingresos; los resultados de venta usan al responsable original de confirmación."
           : "Distinct requests attributed to your recorded submission or original assisted creation, not follow-up assignment. Active = New + In review + Sent. Bookings = Confirmed, awaiting execution. Completed services = Closed. Cancelled and Lost are distinct outcomes. These are current states of your submissions, not sales credit or earnings; sales results use the original confirmation owner."}</p>
       </details>
       <div className="sales-summary-grid grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {metrics.map(item => (
           <button key={item.key} type="button" onClick={() => onDrilldown(item.filter)} className={`sales-summary-tile rounded-xl border border-l-4 ${item.accent} bg-card p-3.5 text-left transition-transform hover:-translate-y-0.5 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-4`} aria-label={`${labels(item.key)}: ${item.value}. ${spanish ? "Ver cotizaciones" : "View quotes"}`}>
             <span className="block text-[1.7rem] font-semibold leading-none tabular-nums">{item.value}</span>
             <span className="mt-2 block text-xs leading-snug text-muted-foreground">{labels(item.key)}</span>
          </button>
        ))}
      </div>
       {results.isLoading && <div role="status" className="workspace-skeleton h-24">{spanish ? "Cargando resultados de venta…" : "Loading sales results…"}</div>}
       {results.isError && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"><p>{(results.error as { status?: number })?.status === 403 ? (spanish ? "Tu rol activo no permite consultar resultados de venta." : "Your active role cannot view sales results.") : (spanish ? "No se pudieron verificar tus resultados de venta. No se muestran como cero." : "Your sales results could not be verified. They are not shown as zero.")}</p><Button variant="ghost" size="sm" onClick={() => { void results.refetch(); }}>{spanish ? "Reintentar resultados" : "Retry results"}</Button></div>}
       {!results.isError && results.data && <div className="sales-commercial-results"><CommercialOutcomeResults report={results.data} spanish={spanish} /></div>}
      <Card className="overflow-hidden border-[#4e2069]/15">
        <CardContent className="grid gap-5 p-4 md:grid-cols-[minmax(0,1.35fr)_minmax(220px,.65fr)] md:p-5">
          <div className="min-w-0">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="font-semibold">{labels("chart")}</h3>
              <span className="text-xs text-muted-foreground">{spanish ? "Estado actual, no conversión" : "Current state, not conversion"}</span>
            </div>
            <ChartContainer config={{ count: { label: spanish ? "Cotizaciones" : "Quotes", color: "#4e2069" } }} className="h-[225px] w-full aspect-auto" aria-label={labels("chart")}>
              <BarChart data={chartData} layout="vertical" margin={{ left: 8, right: 24, top: 2, bottom: 2 }} barCategoryGap={9}>
                <CartesianGrid horizontal={false} strokeDasharray="3 3" />
                <XAxis type="number" allowDecimals={false} hide />
                <YAxis type="category" dataKey="label" width={130} tickLine={false} axisLine={false} tick={{ fontSize: 11 }} />
                <RechartsTooltip cursor={{ fill: "rgba(78,32,105,.06)" }} formatter={(value: number) => [value, spanish ? "Cotizaciones" : "Quotes"]} />
                <Bar dataKey="count" radius={[0, 5, 5, 0]} isAnimationActive={false} onClick={row => onDrilldown(row.stage)} cursor="pointer">
                  {chartData.map(row => <Cell key={row.stage} fill={row.fill} />)}
                  <LabelList dataKey="count" position="right" fontSize={12} />
                </Bar>
              </BarChart>
            </ChartContainer>
          </div>
          <div className="flex flex-col justify-center border-t pt-3 md:border-l md:border-t-0 md:pl-5 md:pt-0">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{spanish ? "Explorar cotizaciones" : "Explore quotes"}</p>
            <div className="grid gap-1">
              {chartData.map(row => (
                <Button key={row.stage} variant="ghost" size="sm" className="h-8 justify-between px-2 text-left" onClick={() => onDrilldown(row.stage)}>
                  <span className="flex min-w-0 items-center gap-2">
                    <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: row.fill }} />
                    <span className="truncate">{row.label}</span>
                  </span>
                  <span className="ml-2 font-mono tabular-nums">{row.count}</span>
                </Button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

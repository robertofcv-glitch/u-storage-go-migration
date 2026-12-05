import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useSearch } from "wouter";
import { ArrowDown, ArrowUpRight, CalendarDays, CircleHelp, RefreshCw, Users } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Button } from "@/components/ui/button";
import { PlatformSelect } from "@/components/ui/platform-select";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import { useWorkspaceHeadingFocus } from "@/hooks/useWorkspaceHeadingFocus";
import { useLeadGeneratorReport } from "@/hooks/useLeadGeneratorReport";
import { useCurrentIdentity } from "@/hooks/useAuth";
import type { GeneratorRow, LeadMetrics, LeadReportFilters } from "@shared/leadGeneratorReport";
import ContestTab from "@/components/admin/contest/ContestTab";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MarketingAttributionPanel } from "@/components/analytics/MarketingAttributionPanel";

type Period = LeadReportFilters["period"];

function localMonthRange(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit" }).formatToParts(date);
  const year = Number(parts.find(part => part.type === "year")?.value);
  const month = Number(parts.find(part => part.type === "month")?.value);
  const from = `${year}-${String(month).padStart(2, "0")}-01`;
  const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return { from, to };
}

function Metric({ label, value, hint, emphasis = false }: { label: string; value: string; hint?: string; emphasis?: boolean }) {
  return <div className={`min-w-0 rounded-xl border p-4 ${emphasis ? "border-[#e06a37]/30 bg-[#fff4eb]" : "border-[#d7ddd4] bg-[#f8f8f2]"}`}>
    <p className="text-xs font-semibold uppercase tracking-[.12em] text-[#667269]">{label}</p>
    <p className={`mt-2 font-mono text-3xl font-semibold tabular-nums tracking-tight ${emphasis ? "text-[#a34120]" : "text-[#263b33]"}`}>{value}</p>
    {hint && <p className="mt-1 text-xs leading-5 text-[#68736d]">{hint}</p>}
  </div>;
}

function NullableValue({ value, suffix = "", spanish }: { value: number | null; suffix?: string; spanish: boolean }) {
  return value == null ? <span className="text-[#748078]">{spanish ? "No disponible" : "Unavailable"}</span> : <>{value.toLocaleString()}{suffix}</>;
}

function PerformanceMetrics({ title, subtitle, metrics, spanish, personal = false }: {
  title: string; subtitle: string; metrics: LeadMetrics; spanish: boolean; personal?: boolean;
}) {
  return <section aria-label={title} className={`rounded-2xl border p-4 sm:p-6 ${personal ? "border-[#d9b6a0] bg-[#fffdf8]" : "border-[#d7ddd4] bg-[#f4f6ef]"}`}>
    <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
      <div><h2 className="font-semibold tracking-tight text-[#263b33]">{title}</h2><p className="mt-1 text-sm text-[#69756e]">{subtitle}</p></div>
      {personal && <span className="rounded-full bg-[#f9e6d8] px-3 py-1 text-xs font-semibold text-[#8b4629]">{spanish ? "Tu actividad" : "Your activity"}</span>}
    </div>
    <div data-testid={personal ? "personal-lead-metrics" : "team-lead-metrics"} className="grid gap-3 sm:grid-cols-3">
      <Metric label={spanish ? "Leads enviados" : "Leads submitted"} value={metrics.leads.toLocaleString()} emphasis={personal} />
      <Metric label={spanish ? "Conversiones comerciales" : "Commercial conversions"} value={metrics.confirmed == null ? "—" : metrics.confirmed.toLocaleString()}
        hint={metrics.confirmed == null ? (spanish ? "Dato no disponible" : "Data unavailable") : undefined} />
      <Metric label={spanish ? "Conversión" : "Conversion"} value={metrics.conversionRate == null ? "—" : `${metrics.conversionRate.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`}
        hint={metrics.conversionRate == null ? (spanish ? "Dato no disponible" : "Data unavailable") : metrics.leads === 0 ? (spanish ? "0% · Aún no hay leads" : "0% · No leads yet") : undefined} />
    </div>
    <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 border-t border-[#d9dfd7] pt-3 text-sm text-[#506158]">
      <span>{spanish ? "Cerradas – Programadas" : "Closed – Booked"}: <strong className="font-mono"><NullableValue value={metrics.currentConfirmed} spanish={spanish} /></strong></span>
      <span>{spanish ? "Realizadas verificadas" : "Verified performed"}: <strong className="font-mono"><NullableValue value={metrics.performed} spanish={spanish} /></strong></span>
      <span>{spanish ? "Cancelados tras confirmar" : "Cancelled after confirmation"}: <strong className="font-mono"><NullableValue value={metrics.cancelledAfterConfirmation} spanish={spanish} /></strong></span>
      {metrics.confirmationNeedsReview != null && <span>{spanish ? "Pago por verificar" : "Payment to verify"}: <strong className="font-mono"><NullableValue value={metrics.confirmationNeedsReview} spanish={spanish} /></strong></span>}
    </div>
  </section>;
}

function rankingRows(employees: GeneratorRow[]) {
  return employees.map(employee => ({ employee, rank: employee.rank }));
}

export default function AdminCommercialOverview() {
  const { i18n } = useTranslation();
  const spanish = i18n.language.startsWith("es");
  const [, navigate] = useLocation();
  const search = useSearch();
  const requestedTab = new URLSearchParams(search).get("tab");
  const activeTab = requestedTab === "reto-configuracion" ? "reto-configuracion" : requestedTab === "reto" ? "reto" : "resumen";
  const identity = useCurrentIdentity();
  const contestIdentity = identity.data?.isImpersonated ? identity.data.operatorAccess : identity.data?.user;
  // A routine identity refresh is not a loss of access. Failed reads and real
  // session/role changes still clear authoritative identity in the shared hook.
  const canConfigureContest = !identity.isLoading && !identity.error && !identity.data?.isImpersonated &&
    contestIdentity?.activePlatformRole === "super_admin" &&
    contestIdentity.effectivePermissions?.includes("*") === true;
  const heading = useWorkspaceHeadingFocus("commercial-overview");
  const dates = useMemo(() => localMonthRange(), []);
  const [period, setPeriod] = useState<Period>("this_month");
  const [from, setFrom] = useState(dates.from);
  const [to, setTo] = useState(dates.to);
  const filters = useMemo<LeadReportFilters>(() => period === "custom" ? { period, from, to } : { period }, [period, from, to]);
  const report = useLeadGeneratorReport(filters);
  const rowRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const rows = useMemo(() => rankingRows(report.report?.employees ?? []), [report.report?.employees]);
  const currentRow = rows.find(({ employee }) => employee.isCurrentPerson);
  const customValid = period !== "custom" || (!!from && !!to && from <= to);
  const retry = () => void report.refetch();
  const observedAt = report.report ? new Intl.DateTimeFormat(spanish ? "es-MX" : "en-US", {
    dateStyle: "medium", timeStyle: "short", timeZone: report.report.cohort.timezone,
  }).format(new Date(report.report.asOf)) : "";
  const dateRange = report.report ? `${report.report.cohort.from} – ${report.report.cohort.to}` : "";
  const canCreate = report.canCreate;
  const rankingAvailable = report.report?.team.confirmed != null;

  return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin">
    <main className="sales-workspace sales-workspace-page w-full space-y-6 pb-10 text-[#293d34]">
      <Tabs value={activeTab} onValueChange={value => {
        const params = new URLSearchParams(search);
        if (value === "reto" || value === "reto-configuracion") params.set("tab", value); else params.delete("tab");
        navigate(`/admin/dashboard/commercial-overview${params.size ? `?${params}` : ""}`);
      }}>
        <TabsList className="h-auto max-w-full flex-wrap bg-[#f4f6ef]">
          <TabsTrigger value="resumen">{spanish ? "Resumen" : "Overview"}</TabsTrigger>
          <TabsTrigger value="reto">{spanish ? "Reto de Cierre de Año" : "Year-End Challenge"}</TabsTrigger>
          {canConfigureContest && <TabsTrigger value="reto-configuracion">{spanish ? "Configuración del reto" : "Contest configuration"}</TabsTrigger>}
        </TabsList>
      </Tabs>
      {activeTab === "reto" ? <ContestTab key="leaderboard" mode="leaderboard" /> : activeTab === "reto-configuracion" ? (
        canConfigureContest
          ? <ContestTab key="configuration" mode="configuration" />
          : <section role="alert" className="rounded-2xl border border-[#d7ddd4] bg-[#f8f8f2] p-5 text-sm text-[#536159]">
            <h1 className="font-semibold text-[#34483e]">{spanish ? "Acceso no disponible" : "Access unavailable"}</h1>
            <p className="mt-1 leading-6">{spanish
              ? "No se pudo verificar el permiso de superadministrador para la configuración del reto. No se muestran controles ni datos de administración."
              : "Superadmin access for contest configuration could not be verified. No management controls or data are shown."}</p>
          </section>
      ) : <>
      <header className="flex flex-col gap-5 border-b border-[#d9dfd7] pb-5 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl">
          <h1 ref={heading} tabIndex={-1} className="mt-1 font-semibold tracking-tight text-3xl sm:text-[2.1rem]">{spanish ? "Resumen comercial" : "Commercial overview"}</h1>
          <p className="mt-2 text-sm leading-6 text-[#657269]">{spanish ? "Evidencia compartida para reconocer el avance, no para calcular comisiones." : "Shared evidence to recognize progress—not to calculate commissions."}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="lead-period">{spanish ? "Periodo" : "Reporting period"}</label>
          <PlatformSelect id="lead-period" aria-label={spanish ? "Periodo del reporte" : "Reporting period"} className="h-10 rounded-lg border border-[#cbd4cb] bg-[#fffdf8] px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-[#a55a37]"
            value={period} onChange={event => setPeriod(event.target.value as Period)}>
            <option value="this_month">{spanish ? "Este mes" : "This month"}</option>
            <option value="last_month">{spanish ? "Mes pasado" : "Last month"}</option>
            <option value="custom">{spanish ? "Rango personalizado" : "Custom range"}</option>
          </PlatformSelect>
          <Button variant="outline" onClick={retry} disabled={report.isLoading} className="border-[#cbd4cb] bg-[#fffdf8] text-[#31463b]">
            <RefreshCw className="mr-2 h-4 w-4" />{spanish ? "Actualizar" : "Refresh"}
          </Button>
        </div>
      </header>

      <MarketingAttributionPanel />

      {period === "custom" && <section aria-label={spanish ? "Rango de fechas" : "Date range"} className="flex flex-col gap-3 rounded-xl border border-[#d7ddd4] bg-[#f8f8f2] p-4 sm:flex-row sm:items-end">
        <div className="flex items-center gap-2 text-sm font-medium text-[#526158]"><CalendarDays className="h-4 w-4" />{spanish ? "Fechas de envío" : "Submission dates"}</div>
        <label className="grid gap-1 text-xs font-medium text-[#68736d]">{spanish ? "Desde" : "From"}
          <input type="date" value={from} onChange={event => setFrom(event.target.value)} className="h-10 rounded-lg border border-[#cbd4cb] bg-[#fffdf8] px-3 text-sm text-[#293d34] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a55a37]" />
        </label>
        <label className="grid gap-1 text-xs font-medium text-[#68736d]">{spanish ? "Hasta" : "To"}
          <input type="date" value={to} onChange={event => setTo(event.target.value)} className="h-10 rounded-lg border border-[#cbd4cb] bg-[#fffdf8] px-3 text-sm text-[#293d34] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a55a37]" />
        </label>
        {!customValid && <p role="alert" className="text-sm text-[#a34120]">{spanish ? "Elige un rango válido: la fecha inicial debe ser anterior o igual a la final." : "Choose a valid range: the start date must be on or before the end date."}</p>}
      </section>}

      {report.isLoading ? <section aria-label={spanish ? "Cargando métricas" : "Loading metrics"} className="space-y-5">
        <div className="workspace-skeleton h-48 rounded-2xl" /><div className="workspace-skeleton h-48 rounded-2xl" /><div className="workspace-skeleton h-56 rounded-2xl" />
      </section> : report.isError ? <section role="alert" className="rounded-2xl border border-[#bd7259]/40 bg-[#fff4ef] p-5">
        <h2 className="font-semibold text-[#743c2b]">{(report.error as { status?: number })?.status === 403
          ? (spanish ? "Tu rol activo no permite consultar este reporte." : "Your active role cannot view this report.")
          : (spanish ? "No pudimos cargar el reporte" : "We couldn't load the report")}</h2>
        <p className="mt-1 text-sm text-[#745c53]">{(report.error as { reason?: string })?.reason === "schema_or_access_required"
          ? (spanish ? "Se requiere revisar el esquema o acceso a la base de datos. No se muestran ceros ni posiciones sin evidencia." : "Database schema or access needs review. Missing evidence is not shown as zero or a rank.")
          : (spanish ? "No mostramos cifras guardadas de otra sesión o persona. Intenta actualizar." : "Saved figures from another person or session are never shown. Try refreshing.")}</p>
        {(report.error as { supportReference?: string })?.supportReference && <p className="mt-3 break-all text-xs">
          {spanish ? "Referencia de soporte" : "Support reference"}: {(report.error as { supportReference?: string }).supportReference}
        </p>}
        <Button variant="outline" className="mt-4 border-[#bd7259]/50" onClick={retry}><RefreshCw className="mr-2 h-4 w-4" />{spanish ? "Reintentar" : "Retry"}</Button>
      </section> : !report.allowed ? <section role="alert" className="rounded-2xl border border-[#d7ddd4] bg-[#f8f8f2] p-5 text-sm text-[#536159]">{spanish ? "Tu rol activo no tiene acceso al reporte de leads." : "Your active role cannot access the lead report."}</section> : !customValid ? <p role="status" className="rounded-xl border border-[#d7ddd4] bg-[#f8f8f2] p-4 text-sm text-[#657269]">{spanish ? "Selecciona fechas para cargar este periodo." : "Choose dates to load this period."}</p> : !report.report ? <section role="status" className="workspace-skeleton h-48 rounded-2xl" /> : <>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6a766e]">
          <p>{spanish ? "Envíos en el periodo" : "Submissions in period"}: <strong className="text-[#34483e]">{dateRange}</strong> · {report.report.cohort.timezone}</p>
          <p>{spanish ? "Datos observados" : "Observed"}: <time dateTime={report.report.asOf}>{observedAt}</time></p>
        </div>
        <PerformanceMetrics title={spanish ? "Tu progreso personal" : "Your personal progress"}
          subtitle={spanish ? "Leads atribuidos a ti según el registro de envío." : "Leads attributed to you from the submission record."}
          metrics={report.report.personal} spanish={spanish} personal />
        {report.report.personal.leads === 0 && <section className="flex flex-col gap-4 rounded-2xl border border-[#e6c8b1] bg-[#fff4eb] p-5 sm:flex-row sm:items-center sm:justify-between">
          <div><p className="font-semibold text-[#713f29]">{spanish ? "Cada conversación cuenta como avance." : "Every conversation is progress."}</p>
            <p className="mt-1 text-sm leading-6 text-[#765b4b]">{spanish ? "Todavía no hay leads atribuidos a ti en este periodo. Empieza cuando tengas una oportunidad." : "No leads are attributed to you in this period yet. Start when an opportunity comes your way."}</p></div>
          {canCreate ? <Button onClick={() => navigate("/admin/dashboard/quotes/assisted")} className="shrink-0 bg-[#d96d3b] text-white hover:bg-[#bd572d]">
            <ArrowUpRight className="mr-2 h-4 w-4" />{spanish ? "Crea tu primer lead" : "Create your first lead"}
          </Button> : <p className="max-w-xs text-xs leading-5 text-[#765b4b]">{spanish ? "La captura asistida no está habilitada para el permiso activo." : "Assisted capture isn't enabled for the active permission."}</p>}
        </section>}

        <PerformanceMetrics title={spanish ? "Progreso general del equipo" : "Team-wide progress"}
          subtitle={spanish ? "Todos los envíos del periodo, incluidos los segmentos sin atribución y no pertenecientes al personal." : "All submissions in this cohort, including unattributed and non-staff segments."}
          metrics={report.report.team} spanish={spanish} />

        <section className="overflow-hidden rounded-2xl border border-[#d7ddd4] bg-[#fffdf8]">
          <header className="flex flex-col gap-3 border-b border-[#e0e4dd] bg-[#f4f6ef] p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="flex items-start gap-3">
              <span className="rounded-lg bg-[#e4ebe1] p-2 text-[#486052]"><Users className="h-5 w-5" /></span>
              <div><h2 className="font-semibold">{spanish ? "Conversiones por generador" : "Conversions by generator"}</h2>
                <p data-testid="commercial-conversion-definition" className="mt-1 text-xs leading-5 text-[#6a766e]">{spanish ? "Cerrada – Programada + Cerrada – Realizada. Cada cotización cuenta una vez, también si avanzó con advertencias; no requiere pago verificado." : "Closed – Booked + Closed – Performed. Each quote counts once, including advances with warnings; verified payment is not required."}</p></div>
            </div>
            {rankingAvailable && currentRow && <Button variant="outline" size="sm" className="w-fit border-[#cbd4cb] bg-[#fffdf8]"
              onClick={() => {
                const node = rowRefs.current[currentRow.employee.employeeId];
                node?.scrollIntoView({ behavior: "smooth", block: "center" });
                node?.focus({ preventScroll: true });
              }}>
              <ArrowDown className="mr-2 h-4 w-4" />{spanish ? "Encontrar mi posición" : "Find my ranking"}
            </Button>}
          </header>
          {!rankingAvailable ? <p role="status" className="p-5 text-sm text-[#6a766e]">{spanish ? "Los datos de conversión comercial no están disponibles." : "Commercial conversion data is unavailable."}</p> : rows.length === 0 ? <p className="p-5 text-sm text-[#6a766e]">{spanish ? "No hay actividad atribuida a generadores en este periodo." : "No generator-attributed activity in this period."}</p> : <ol className="divide-y divide-[#e6e9e2]">
            {rows.map(({ employee, rank }) => <li key={employee.employeeId} ref={node => { rowRefs.current[employee.employeeId] = node; }} tabIndex={-1}
              data-testid={employee.isCurrentPerson ? "my-generator-row" : "peer-generator-row"}
              className={`grid min-w-0 grid-cols-[2.5rem_minmax(0,1fr)] gap-3 px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#a55a37] sm:grid-cols-[2.5rem_minmax(0,1fr)_minmax(20rem,1fr)] sm:px-5 ${employee.isCurrentPerson ? "bg-[#fff4eb]" : ""}`}>
              <span aria-label={spanish ? `Posición ${rank ?? "sin clasificar"}` : `Rank ${rank ?? "unranked"}`} className="font-mono text-sm font-semibold tabular-nums text-[#53685c]">{rank == null ? "—" : `#${rank}`}</span>
              <span className={`min-w-0 break-words text-sm ${employee.isCurrentPerson ? "font-semibold text-[#843f24]" : "text-[#34483e]"}`}>{employee.name}{employee.isCurrentPerson && <span className="ml-2 rounded-full bg-[#f3dfcf] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide">{spanish ? "Tú" : "You"}</span>}</span>
              <dl className="col-span-2 grid grid-cols-3 gap-2 text-xs sm:col-span-1">
                <div><dt>{spanish ? "Conversiones" : "Conversions"}</dt><dd className="font-mono font-semibold"><NullableValue value={employee.confirmed} spanish={spanish} /></dd></div>
                <div><dt>{spanish ? "Leads enviados" : "Leads submitted"}</dt><dd className="font-mono font-semibold">{employee.leads}</dd></div>
                <div><dt>{spanish ? "Conversión" : "Conversion"}</dt><dd className="font-mono font-semibold">{employee.conversionRate == null ? "—" : `${employee.conversionRate.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`}</dd></div>
              </dl>
            </li>)}
          </ol>}
          <p className="flex items-start gap-2 border-t border-[#e0e4dd] p-4 text-xs leading-5 text-[#6a766e]">
            <CircleHelp className="mt-0.5 h-4 w-4 shrink-0" />
            {spanish ? "Sin actividad no hay posición. Los empates comparten posición; el orden estable de nombres no concede crédito adicional. Las muestras pequeñas son visibles, no estadísticamente concluyentes." : "No activity means unranked. Equal counts share rank; stable name ordering gives no extra credit. Small samples remain visible, not statistically conclusive."}
          </p>
        </section>

        {(report.report.coverage.finance === "unavailable" || report.report.coverage.outcomes === "unavailable") && <section role="status" className="rounded-xl border border-[#d8d1bd] bg-[#faf6e9] p-4 text-sm text-[#62573d]">
          <h2 className="font-semibold">{spanish ? "Cobertura de resultados" : "Outcome coverage"}</h2>
          <p className="mt-1">{spanish ? "Algunos datos de pago o ejecución no están disponibles y se muestran como no disponibles, no como cero. Las conversiones comerciales y su clasificación se calculan por etapa, independientemente de estos datos." : "Some payment or execution data is unavailable and is shown as unavailable, not zero. Commercial conversions and rankings use stages independently of this data."}</p>
          <p className="mt-2">{spanish ? `Finanzas: ${report.report.coverage.finance === "available" ? "disponible" : "no disponible"} · Resultados: ${report.report.coverage.outcomes === "available" ? "disponibles" : "no disponibles"}` : `Finance: ${report.report.coverage.finance} · Outcomes: ${report.report.coverage.outcomes}`}</p>
          {report.report.coverage.reason === "schema_or_access_required" && <p className="mt-2">{spanish ? "Se requiere revisar el esquema o acceso a la base de datos antes de verificar estos resultados." : "Database schema or access needs review before these results can be verified."}</p>}
          {report.report.coverage.supportReference && <p className="mt-2 break-all text-xs">{spanish ? "Referencia de soporte" : "Support reference"}: {report.report.coverage.supportReference}</p>}
        </section>}

        <section className="rounded-xl border border-[#d7ddd4] bg-[#f8f8f2] p-4">
          <h2 className="text-sm font-semibold text-[#40564a]">{spanish ? "Cobertura y conciliación" : "Coverage & reconciliation"}</h2>
          <p className="mt-1 text-xs leading-5 text-[#6a766e]">{spanish
            ? "El total del equipo incluye a los empleados clasificados y los segmentos siguientes, que no se clasifican. Los envíos sin fecha verificable quedan fuera del periodo; la cobertura histórica no es completa."
            : "Team totals include ranked employees plus the following unranked segments. Submissions without a verified date stay outside the cohort; historical coverage is not complete."}</p>
          <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
            {([
              ["unattributed", spanish ? "Sin atribución" : "Unattributed"],
              ["non_staff", spanish ? "No es personal" : "Non-staff"],
              ["unresolved_staff", spanish ? "Personal sin resolver" : "Unresolved staff"],
            ] as const).map(([segment, label]) => {
              const item = report.report!.excluded.find(value => value.segment === segment);
              return <div key={segment} className="rounded-lg border border-[#dfe4dc] bg-[#fffdf8] p-3"><p>{label}</p><p className="mt-1">{spanish ? "Leads" : "Leads"}: <strong>{item?.leads}</strong></p><p>{spanish ? "Conversiones" : "Conversions"}: <strong><NullableValue value={item?.confirmed ?? null} spanish={spanish} /></strong></p></div>;
            })}
            <p className="rounded-lg border border-[#dfe4dc] bg-[#fffdf8] p-3">{spanish ? "Envíos sin fecha" : "Undated submissions"}<strong className="ml-2 font-mono tabular-nums">{report.report.coverage.undatedSubmitted}</strong></p>
          </div>
          <p className="mt-3 text-xs font-medium text-[#526158]">{spanish
            ? `Conciliación: ${report.report.employees.reduce((sum, row) => sum + row.leads, 0)} leads de empleados + ${report.report.excluded.reduce((sum, item) => sum + item.leads, 0)} sin clasificar = ${report.report.team.leads} del equipo.`
            : `Reconciliation: ${report.report.employees.reduce((sum, row) => sum + row.leads, 0)} employee leads + ${report.report.excluded.reduce((sum, item) => sum + item.leads, 0)} unranked = ${report.report.team.leads} team leads.`}</p>
          {report.report.team.confirmed !== null && <p className="mt-1 text-xs">{spanish
            ? `Conversiones: ${report.report.employees.reduce((sum, row) => sum + (row.confirmed ?? 0), 0)} de empleados + ${report.report.excluded.reduce((sum, row) => sum + (row.confirmed ?? 0), 0)} sin clasificar = ${report.report.team.confirmed} del equipo.`
            : `Conversions: ${report.report.employees.reduce((sum, row) => sum + (row.confirmed ?? 0), 0)} employees + ${report.report.excluded.reduce((sum, row) => sum + (row.confirmed ?? 0), 0)} unranked = ${report.report.team.confirmed} team.`}</p>}
          <p className="mt-3 text-[11px] leading-5 text-[#7a847d]">{spanish ? "La marca temporal y el periodo usan la zona horaria Ciudad de México." : "Timestamps and reporting periods use the Mexico City time zone."}</p>
        </section>
        <details data-testid="sales-attribution-details" className="rounded-xl border p-4 text-sm">
          <summary className="cursor-pointer font-semibold">{spanish ? "Metodología y alcance" : "Methodology & scope"}</summary>
          <p className="mt-3">{spanish
            ? "Un lead es una solicitud de mudanza enviada, no un borrador, reenvío, reapertura, artículo o renta de bodega. Solicitudes genuinas distintas de un mismo cliente cuentan por separado. Conversión = cotizaciones Cerrada – Programada + Cerrada – Realizada de esta cohorte / leads de la cohorte, observados a la misma hora."
            : "One lead is one submitted moving request—not a draft, resend, reopen, inventory item or storage rental. Distinct genuine requests from one customer count separately. Conversion = Closed – Booked + Closed – Performed quotes in this cohort / cohort leads, observed at the same time."}</p>
          <p className="mt-2">{spanish
            ? "La conversión comercial suma cotizaciones actualmente en Cerrada – Programada o Cerrada – Realizada, incluidas las que avanzaron con advertencias. Pasar de Programada a Realizada no duplica la conversión. Las perdidas, canceladas o reabiertas no cuentan como conversiones actuales. El pago y la ejecución verificados son indicadores separados; sus requisitos y el historial financiero no cambian."
            : "Commercial conversion counts quotes currently in Closed – Booked or Closed – Performed, including advances with warnings. Moving from Booked to Performed does not count twice. Lost, cancelled or reopened quotes do not count as current conversions. Verified payment and performance are separate indicators; their requirements and financial history are unchanged."}</p>
          <p className="mt-2">{spanish
            ? "Solo se muestra al generador: creador asistido inmutable o atribución de envío verificada en su momento, no a tu asignación de seguimiento. El responsable comercial de la reserva se registra por separado, nunca se deduce de quien registra un pago. Las reasignaciones no reescriben crédito; los datos desconocidos siguen siendo desconocidos."
            : "Only generators are shown: immutable assisted creators or verified event-time submission attribution, not follow-up assignment. Booking responsibility is tracked separately, never inferred from who records a payment. Reassignment does not rewrite credit; unknown history stays unknown."}</p>
        </details>
      </>}
      </>}
    </main>
  </DashboardLayout>;
}

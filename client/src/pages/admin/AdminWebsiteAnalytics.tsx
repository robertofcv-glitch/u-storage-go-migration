import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Activity, CalendarDays, ExternalLink, Eye, MousePointer2, RefreshCw, UsersRound } from "lucide-react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { WebsiteCollectionDiagnostics } from "@/components/admin/WebsiteCollectionDiagnostics";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import type { WebsiteCollectionFailure, WebsiteEnvironment, WebsiteReport } from "@shared/websiteAnalytics";
import { CAMPAIGN_PAGE } from "@shared/campaignLinks";
import { Link } from "wouter";

type Preset = "7" | "30" | "90" | "custom";
type ReportFailure = Error & { status?: number; code?: string };

const DAY = 86_400_000;
const environments: WebsiteEnvironment[] = ["published", "preview", "legacy"];

function utcToday() {
  return new Date().toISOString().slice(0, 10);
}

function dateOffset(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY).toISOString().slice(0, 10);
}

function isValidRange(startDate: string, endDate: string) {
  const start = Date.parse(`${startDate}T00:00:00.000Z`);
  const end = Date.parse(`${endDate}T00:00:00.000Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(startDate) &&
    /^\d{4}-\d{2}-\d{2}$/.test(endDate) &&
    Number.isFinite(start) && Number.isFinite(end) &&
    new Date(start).toISOString().slice(0, 10) === startDate &&
    new Date(end).toISOString().slice(0, 10) === endDate &&
    start <= end && end <= Date.parse(`${utcToday()}T00:00:00.000Z`) &&
    (end - start) / DAY < 366;
}

function number(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
}

function shortDate(value: number, locale: string) {
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" }).format(value);
}

function displayAcquisitionLabel(value: string, es: boolean) {
  const known: Record<string, { en: string; es: string }> = {
    direct_unknown: { en: "Direct / unknown", es: "Directo / desconocido" },
    unknown: { en: "Unknown", es: "Desconocido" },
    referral: { en: "Referral", es: "Referencia" },
    tagged: { en: "Tagged", es: "Etiquetado" },
    ai: { en: "AI assistant", es: "Asistente de IA" },
    email: { en: "Email", es: "Correo electrónico" },
    qr: { en: "QR", es: "QR" },
  };
  const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (known[normalized]) return known[normalized][es ? "es" : "en"];
  return value.replace(/[_-]+/g, " ").replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

async function getWebsiteReport(url: string, signal?: AbortSignal): Promise<WebsiteReport> {
  const response = await fetch(url, { credentials: "include", signal });
  if (!response.ok) {
    let body: { code?: string; message?: string } = {};
    try { body = await response.json(); } catch { /* preserve HTTP status when no JSON body */ }
    const failure = new Error(body.message || `Request failed (${response.status})`) as ReportFailure;
    failure.status = response.status;
    failure.code = body.code;
    throw failure;
  }
  return response.json() as Promise<WebsiteReport>;
}

function MetricCard({ label, value, hint, icon: Icon, accent }: {
  label: string; value: string; hint: string; icon: typeof Eye; accent: string;
}) {
  return (
    <Card className="relative overflow-hidden border-[#d7e3e2] bg-[#fbfdfb] shadow-[0_2px_10px_rgba(23,54,58,.035)]">
      <div className={`absolute inset-y-0 left-0 w-1 ${accent}`} />
      <CardContent className="flex min-h-[142px] items-start justify-between gap-4 p-5 pl-6">
        <div className="min-w-0">
          <p className="text-sm font-medium text-[#58706f]">{label}</p>
          <p className="mt-3 font-mono text-[2rem] font-semibold leading-none tracking-[-0.06em] text-[#18393b]">{value}</p>
          <p className="mt-3 text-xs leading-relaxed text-[#718381]">{hint}</p>
        </div>
        <span className="rounded-xl bg-[#eaf2ef] p-2.5 text-[#34716a]"><Icon className="h-[18px] w-[18px]" /></span>
      </CardContent>
    </Card>
  );
}

function SectionCard({ title, description, children, className = "" }: {
  title: string; description?: string; children: ReactNode; className?: string;
}) {
  return (
    <Card className={`min-w-0 border-[#d7e3e2] bg-[#fbfdfb] shadow-[0_2px_10px_rgba(23,54,58,.035)] ${className}`}>
      <CardHeader className="space-y-1 pb-3">
        <CardTitle className="text-base font-semibold tracking-[-0.02em] text-[#1c4142]">{title}</CardTitle>
        {description && <CardDescription className="text-xs leading-relaxed text-[#718381]">{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function DataTable({ headers, rows, empty, className = "" }: {
  headers: string[]; rows: React.ReactNode[][]; empty: string; className?: string;
}) {
  if (!rows.length) return <div className={`rounded-lg border border-dashed border-[#cddbd8] bg-[#f5f9f7] px-4 py-8 text-center text-sm text-[#718381] ${className}`}>{empty}</div>;
  return (
    <div className={`overflow-x-auto ${className}`}>
      <table className="w-full min-w-[420px] text-left text-sm">
        <thead><tr className="border-b border-[#dce7e4] text-[11px] font-semibold uppercase tracking-[.1em] text-[#758785]">
          {headers.map((header, i) => <th key={header} className={`pb-3 ${i ? "text-right" : ""}`}>{header}</th>)}
        </tr></thead>
        <tbody>{rows.map((row, i) => <tr key={i} className="border-b border-[#e9efed] last:border-0">
          {row.map((cell, j) => <td key={j} className={`max-w-[300px] py-3.5 ${j ? "text-right font-mono text-xs text-[#45615f]" : "break-all pr-4 font-medium text-[#294a4a]"}`}>{cell}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  );
}

export default function AdminWebsiteAnalytics() {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const locale = es ? "es" : "en";
  const text = es ? {
    title: "Analítica del sitio", subtitle: "Evidencia de tráfico propio para Ruku.",
    range: "Periodo UTC", environment: "Entorno", published: "Publicado", preview: "Vista previa", legacy: "Heredado · entorno desconocido",
    last7: "7 días", last30: "30 días", last90: "90 días", custom: "Personalizado", from: "Desde", to: "Hasta", refresh: "Actualizar",
    views: "Vistas registradas", viewsHint: "Cargas de página válidas en el periodo.",
    sessions: "Sesiones registradas", sessionsHint: "Identificadores de sesión distintos; no son personas.",
    rate: "Vistas por sesión", rateHint: "Excluye vistas sin identificador de sesión.",
    noSession: "Vistas sin sesión", noSessionHint: "Visitas registradas sin ID de sesión.",
    trend: "Tráfico por día", trendDesc: "Las sesiones se cuentan por día y pueden repetirse entre días.",
    dailyViews: "Vistas", dailySessions: "Sesiones",
    sources: "Origen y canal", sourcesDesc: "Distribución de vistas registradas por adquisición.",
    pages: "Páginas", pagesDesc: "Vistas por ruta pública, incluidas páginas de QR.",
    referrers: "Dominios de referencia", referrersDesc: "Referencias externas reconocidas.",
    campaigns: "Campañas", campaignsDesc: "Vistas asociadas con source, medium y campaign UTM.",
    source: "Origen", channel: "Canal", share: "Participación", page: "Ruta", domain: "Dominio", count: "Vistas", medium: "Medio", campaign: "Campaña",
    none: "Sin registros para esta selección.", loading: "Cargando el informe…",
    unavailableTitle: "Almacenamiento analítico no disponible", unavailable: "El almacenamiento opcional no está disponible. No se muestran ceros como si fueran actividad medida.",
    deniedTitle: "Acceso denegado", denied: "Tu cuenta no tiene permiso para consultar este informe.",
    errorTitle: "No se pudo cargar el informe", error: "Ocurrió un error al solicitar los datos. Tus filtros se mantienen.",
    retry: "Reintentar", dateError: "Elige un rango válido de hasta 366 días, sin fechas futuras.",
    dateNote: "Las fechas seleccionadas se interpretan en UTC. “Primer registro” indica el registro válido retenido más antiguo de este entorno, considerando todas las fechas, no el inicio exacto del seguimiento. Esta versión empieza a registrar tráfico publicado después de su publicación; no recupera visitas anteriores.",
    firstRecorded: "Primer registro retenido", noFirst: "Sin registro retenido",
    caveatsTitle: "Cómo leer estas cifras", caveats: "Sesiones no equivalen a personas. Las sesiones están limitadas a pestañas del navegador; si el almacenamiento del navegador no está disponible, solo sobrevive la sesión del documento actual. Las vistas sin sesión se excluyen de vistas por sesión. Las sesiones diarias pueden aparecer en varios días; visitas bloqueadas o no registradas no se miden. En el entorno heredado, el entorno y los detalles históricos ausentes son desconocidos.",
    noConversions: "No se muestran conversiones: este informe solo contiene vistas y sesiones registradas.",
    viewsAxis: "Vistas · sesiones",
  } : {
    title: "Website analytics", subtitle: "First-party traffic evidence for Ruku.",
    range: "Date range · UTC", environment: "Environment", published: "Published", preview: "Preview", legacy: "Legacy · unknown environment",
    last7: "7 days", last30: "30 days", last90: "90 days", custom: "Custom", from: "From", to: "To", refresh: "Refresh",
    views: "Recorded views", viewsHint: "Valid page views recorded in this period.",
    sessions: "Recorded sessions", sessionsHint: "Distinct session IDs; not people.",
    rate: "Views per session", rateHint: "Excludes views without a session ID.",
    noSession: "Views without session", noSessionHint: "Recorded views with no session ID.",
    trend: "Traffic by day", trendDesc: "Sessions are counted per day and may repeat across days.",
    dailyViews: "Views", dailySessions: "Sessions",
    sources: "Source & channel", sourcesDesc: "Recorded view mix by acquisition source.",
    pages: "Pages", pagesDesc: "Views by public path, including QR pages.",
    referrers: "Referrer domains", referrersDesc: "Recognized external referrers.",
    campaigns: "Campaigns", campaignsDesc: "Views attributed to UTM source, medium, and campaign.",
    source: "Source", channel: "Channel", share: "Share", page: "Path", domain: "Domain", count: "Views", medium: "Medium", campaign: "Campaign",
    none: "No records for this selection.", loading: "Loading the report…",
    unavailableTitle: "Analytics storage unavailable", unavailable: "Optional analytics storage is unavailable. Zeros are not shown as if they were measured activity.",
    deniedTitle: "Access denied", denied: "Your account is not permitted to view this report.",
    errorTitle: "Could not load report", error: "A request error occurred. Your filters have been kept.",
    retry: "Retry", dateError: "Choose a valid range of up to 366 days with no future dates.",
    dateNote: "Selected dates are interpreted in UTC. “First recorded” is the earliest retained valid record in this environment across all dates, not the exact tracking start. This version begins recording published traffic after publication; it cannot recover earlier visits.",
    firstRecorded: "Earliest retained record", noFirst: "No retained record",
    caveatsTitle: "Reading the numbers", caveats: "Sessions are not people. Sessions are browser-tab scoped; when browser storage is unavailable, only the current-document session survives. Views without a session ID are excluded from views per session. Daily sessions may appear on multiple days; blocked or unrecorded visits are not measured. For legacy data, the environment and missing historical details are unknown.",
    noConversions: "No conversions are shown: this report contains recorded views and sessions only.",
    viewsAxis: "Views · sessions",
  };

  const now = utcToday();
  const [preset, setPreset] = useState<Preset>("30");
  const [startDate, setStartDate] = useState(() => dateOffset(now, -29));
  const [endDate, setEndDate] = useState(now);
  const [environment, setEnvironment] = useState<WebsiteEnvironment>("published");
  const valid = isValidRange(startDate, endDate);
  const sidebarLinks = getAdminSidebarLinks(i18n.language);

  const query = useQuery<WebsiteReport, ReportFailure>({
    queryKey: ["/api/admin/website-analytics", startDate, endDate, environment],
    queryFn: ({ signal }) => {
      if (!isValidRange(startDate, endDate)) throw new Error("INVALID_RANGE");
      const params = new URLSearchParams({ startDate, endDate, environment });
      return getWebsiteReport(`/api/admin/website-analytics?${params.toString()}`, signal);
    },
    enabled: valid,
    retry: (failureCount, error) => error.status !== 403 && !(error.status === 503 && error.code === "ANALYTICS_STORAGE_UNAVAILABLE") && failureCount < 1,
  });

  const report = query.data;
  const days = useMemo(() => report?.daily.map((row) => ({
    ...row,
    timestamp: Date.parse(`${row.date}T00:00:00.000Z`),
  })) || [], [report]);
  const noData = report?.totalViews === 0;
  const error = query.error;
  const unavailable = error?.status === 503 && error.code === "ANALYTICS_STORAGE_UNAVAILABLE";
  const denied = error?.status === 403;
  const errorTitle = unavailable ? text.unavailableTitle : denied ? text.deniedTitle : text.errorTitle;
  const errorMessage = unavailable ? text.unavailable : denied ? text.denied : text.error;

  const applyPreset = (value: Preset) => {
    setPreset(value);
    if (value !== "custom") {
      const today = utcToday();
      setEndDate(today);
      setStartDate(dateOffset(today, -(Number(value) - 1)));
    }
  };

  const failureText: Record<WebsiteCollectionFailure, string> = {
    "disabled": es ? "La recopilación está apagada con WEBSITE_TELEMETRY_DISABLED." : "Collection is switched off with WEBSITE_TELEMETRY_DISABLED.",
    "storage-unavailable": es ? "Falta la tabla de visitas o no es compatible." : "The visits table is missing or incompatible.",
    "read-only": es ? "La base de datos solo permite lectura." : "The database only allows reading.",
    "permission-denied": es ? "La base de datos no permite guardar visitas." : "The database does not allow saving visits.",
    "connection-unavailable": es ? "No se pudo conectar con la base de datos a tiempo." : "Could not reach the database in time.",
    "write-failed": es ? "Falló el guardado por un motivo sin clasificar." : "Saving failed for an unclassified reason.",
  };
  const stamp = (value: string) =>
    `${new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" }).format(new Date(value))} UTC`;
  // The serving process's status applies only to its own environment.
  const collection = report?.collection?.environment === environment ? report.collection : undefined;
  const firstDate = report?.firstRecordedAt
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(report.firstRecordedAt))
    : text.noFirst;
  const rangeLabel = valid ? `${startDate} — ${endDate} UTC` : text.dateError;

  return (
    <DashboardLayout links={sidebarLinks} userType="admin">
      <main className="w-full space-y-6 pb-10">
        <header className="relative overflow-hidden rounded-2xl border border-[#cadbd6] bg-[#eaf2ee] px-5 py-6 sm:px-8 sm:py-8">
          <div className="pointer-events-none absolute -right-10 -top-20 h-64 w-64 rounded-full border border-[#c5d9d2] opacity-70" />
          <div className="pointer-events-none absolute -right-1 top-5 h-40 w-40 rounded-full border border-[#c5d9d2] opacity-60" />
          <div className="relative flex flex-col gap-6 xl:flex-row xl:items-end xl:justify-between">
            <div className="max-w-xl">
              <div className="mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.2em] text-[#47736d]">
                <span className="h-2 w-2 rounded-full bg-[#4c8c79]" /> Ruku / Marketing
              </div>
              <h1 className="text-3xl font-semibold tracking-[-.045em] text-[#173b3d] sm:text-[2.6rem]">{text.title}</h1>
              <p className="mt-2 text-sm text-[#607775]">{text.subtitle}</p>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-wrap gap-1 rounded-xl border border-[#cbdcd6] bg-[#f8fbf9] p-1" aria-label={text.range}>
                {(["7", "30", "90", "custom"] as const).map((value) => (
                  <button key={value} type="button" onClick={() => applyPreset(value)} aria-pressed={preset === value}
                    className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${preset === value ? "bg-[#275d59] text-white shadow-sm" : "text-[#56716e] hover:bg-[#eaf2ee]"}`}>
                    {value === "custom" ? text.custom : value === "7" ? text.last7 : value === "30" ? text.last30 : text.last90}
                  </button>
                ))}
              </div>
              <label className="grid gap-1 text-[10px] font-semibold uppercase tracking-[.12em] text-[#627a77]">
                {text.environment}
                <Select value={environment} onValueChange={(value) => setEnvironment(value as WebsiteEnvironment)}>
                  <SelectTrigger aria-label={text.environment} className="h-10 min-w-[190px] border-[#cbdcd6] bg-[#f8fbf9] text-sm font-medium text-[#274a49] focus:ring-[#6a9d8f]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {environments.map((env) => <SelectItem key={env} value={env} data-platform-value={env}>{env === "published" ? text.published : env === "preview" ? text.preview : text.legacy}</SelectItem>)}
                  </SelectContent>
                </Select>
              </label>
              {preset === "custom" && <>
                <label className="grid gap-1 text-[10px] font-semibold uppercase tracking-[.12em] text-[#627a77]">
                  {text.from}
                  <input type="date" value={startDate} max={endDate || now}
                    onChange={(event) => { setPreset("custom"); setStartDate(event.target.value); }}
                    className="h-10 rounded-lg border border-[#cbdcd6] bg-[#f8fbf9] px-3 text-sm font-medium normal-case tracking-normal text-[#274a49] outline-none focus:ring-2 focus:ring-[#6a9d8f]" />
                </label>
                <label className="grid gap-1 text-[10px] font-semibold uppercase tracking-[.12em] text-[#627a77]">
                  {text.to}
                  <input type="date" value={endDate} min={startDate} max={now}
                    onChange={(event) => { setPreset("custom"); setEndDate(event.target.value); }}
                    className="h-10 rounded-lg border border-[#cbdcd6] bg-[#f8fbf9] px-3 text-sm font-medium normal-case tracking-normal text-[#274a49] outline-none focus:ring-2 focus:ring-[#6a9d8f]" />
                </label>
              </>}
              <Button variant="outline" onClick={() => void query.refetch()} disabled={!valid || query.isFetching}
                className="h-10 border-[#b8cdc5] bg-[#f8fbf9] text-[#315a56] hover:bg-[#e2eee8]">
                <RefreshCw className={`mr-2 h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />{text.refresh}
              </Button>
            </div>
          </div>
          <div className="relative mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#cfddd8] pt-4 text-xs text-[#647c78]">
            <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5" />{rangeLabel}</span>
            {report && <span>{text.firstRecorded}: <strong className="font-medium text-[#395c57]">{firstDate}</strong></span>}
          </div>
        </header>

        {!valid && <div role="alert" className="rounded-xl border border-[#e9d3aa] bg-[#fff8e9] px-4 py-3 text-sm text-[#815f2c]">{text.dateError}</div>}
        {!denied && <WebsiteCollectionDiagnostics collection={!error ? report?.collection : undefined}
          loading={query.isLoading} es={es} reportAttempt={query.errorUpdatedAt} />}

        {query.isLoading && valid && (
          <div className="space-y-5" aria-label={text.loading} aria-busy="true">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[1, 2, 3, 4].map((n) =>
              <div key={n} className="h-[142px] animate-pulse rounded-xl border border-[#d7e3e2] bg-[#eef4f1]" />)}</div>
            <div className="h-[350px] animate-pulse rounded-xl border border-[#d7e3e2] bg-[#eef4f1]" />
          </div>
        )}

        {error && !query.isLoading && (
          <section role="alert" className={`rounded-2xl border px-5 py-6 sm:px-7 ${unavailable ? "border-[#d9d8b8] bg-[#f8f7ed]" : denied ? "border-[#e7c9c3] bg-[#fbf1ee]" : "border-[#e7c9c3] bg-[#fbf1ee]"}`}>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div><p className="font-semibold text-[#4c4540]">{errorTitle}</p><p className="mt-1 max-w-2xl text-sm leading-relaxed text-[#756b62]">{errorMessage}</p></div>
              {!denied && <Button variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching} className="border-[#cdbeb1] bg-[#fffaf7]">
                <RefreshCw className={`mr-2 h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />{text.retry}
              </Button>}
            </div>
          </section>
        )}

        {report && !error && !query.isLoading && (
          <>
            <section role="status" data-testid="website-collection-status"
              className="rounded-xl border border-[#d9d8b8] bg-[#f8f7ed] px-5 py-4 text-sm text-[#615b44]">
              <p className="font-semibold">{es ? "Estado de recopilación" : "Collection status"}: {
                !collection
                  ? (es ? "Sin verificar para este entorno" : "Unverified for this environment")
                  : collection.state === "recording"
                    ? (es ? "Registrando visitas" : "Recording visits")
                    : collection.state === "disabled"
                      ? (es ? "Apagado" : "Switched off")
                      : collection.state === "unavailable"
                        ? (es ? "No se pueden guardar visitas" : "Visits cannot be saved")
                        : (es ? "Encendido · esperando la primera visita" : "On · waiting for the first visit")
              }</p>
              {collection?.reason && <p className="mt-1">{failureText[collection.reason]}</p>}
              <p className="mt-1 text-xs">{es
                ? "Solo refleja este servidor desde que inició. Cero registros no prueba cero visitas."
                : "Reflects this server since it started. Zero records does not prove zero visits."}</p>
              {collection?.lastCommittedAt && <p className="mt-1 text-xs">
                {es ? "Última visita guardada" : "Last saved visit"}: {stamp(collection.lastCommittedAt)}
              </p>}
              {collection?.lastFailureAt && collection.lastFailure && <p className="mt-1 text-xs">
                {es ? "Último fallo" : "Last failure"}: {stamp(collection.lastFailureAt)} · {failureText[collection.lastFailure]}
              </p>}
            </section>
            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label={text.title}>
              <MetricCard label={text.views} value={number(report.totalViews, locale)} hint={text.viewsHint} icon={Eye} accent="bg-[#3f8c7a]" />
              <MetricCard label={text.sessions} value={number(report.recordedSessions, locale)} hint={text.sessionsHint} icon={UsersRound} accent="bg-[#618ca0]" />
              <MetricCard label={text.rate} value={report.viewsPerSession === null ? "—" : number(report.viewsPerSession, locale)} hint={text.rateHint} icon={Activity} accent="bg-[#ad9b54]" />
              <MetricCard label={text.noSession} value={number(report.viewsWithoutSession, locale)} hint={text.noSessionHint} icon={MousePointer2} accent="bg-[#987f70]" />
            </section>

            {noData && <div className="rounded-xl border border-dashed border-[#c9d9d4] bg-[#f3f8f5] px-5 py-4 text-sm text-[#627873]">{text.none}</div>}

            <SectionCard title={text.trend} description={`${text.trendDesc} · ${rangeLabel}`}>
              {days.length ? (
                <div className="h-[300px] w-full pt-2 sm:h-[340px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={days} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="#e1eae6" strokeDasharray="3 5" />
                      <XAxis dataKey="timestamp" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={(v) => shortDate(Number(v), locale)}
                        tick={{ fill: "#718481", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "#d5e1dc" }} minTickGap={22} />
                      <YAxis allowDecimals={false} domain={[0, "auto"]} tick={{ fill: "#718481", fontSize: 11 }} tickLine={false} axisLine={false} width={38} />
                      <Tooltip labelFormatter={(v) => shortDate(Number(v), locale)} formatter={(value, name) => [number(Number(value), locale), name]}
                        contentStyle={{ border: "1px solid #d4e1dc", borderRadius: 12, background: "#fbfdfb", color: "#294a49", fontSize: 12 }}
                        labelStyle={{ color: "#59716d", fontWeight: 600, marginBottom: 4 }} />
                      <Legend verticalAlign="top" align="right" height={34} iconType="circle" iconSize={7}
                        formatter={(value) => <span className="text-xs text-[#617773]">{value}</span>} />
                      <Line type="linear" dataKey="views" name={text.dailyViews} stroke="#61A9BD" strokeWidth={2.5} dot={false} activeDot={{ r: 4, fill: "#61A9BD", stroke: "#f8fbf9", strokeWidth: 2 }} />
                      <Line type="linear" dataKey="sessions" name={text.dailySessions} stroke="#CED14E" strokeWidth={2} dot={false} activeDot={{ r: 4, fill: "#CED14E", stroke: "#f8fbf9", strokeWidth: 2 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : <p className="py-10 text-center text-sm text-[#718381]">{text.none}</p>}
            </SectionCard>

            <div className="grid gap-5 xl:grid-cols-2">
              <SectionCard title={text.sources} description={text.sourcesDesc}>
                {report.sources.length ? (
                  <div className="space-y-4">
                    {report.sources.map((entry) => {
                      const width = Math.min(100, Math.max(0, entry.share));
                      return <div key={`${entry.source}-${entry.channel}`} className="space-y-1.5">
                        <div className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="min-w-0 truncate font-medium text-[#315452]">{displayAcquisitionLabel(entry.source, es)}<span className="ml-2 rounded bg-[#edf3f0] px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[#70827e]">{displayAcquisitionLabel(entry.channel, es)}</span></span>
                          <span className="shrink-0 font-mono text-xs text-[#5e7771]">{number(entry.views, locale)} <span className="text-[#8a9994]">· {number(entry.share, locale)}%</span></span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-[#e9f0ed]"><div className="h-full rounded-full bg-[#61A9BD]" style={{ width: `${width}%` }} /></div>
                      </div>;
                    })}
                  </div>
                ) : <p className="py-6 text-center text-sm text-[#718381]">{text.none}</p>}
              </SectionCard>

              <SectionCard title={text.pages} description={text.pagesDesc}>
                <DataTable headers={[text.page, text.count]} empty={text.none} rows={report.pages.map((entry) => [
                  <span className="inline-flex items-center gap-1.5"><span>{entry.path}</span>{entry.path.toLowerCase().includes("qr") && <ExternalLink className="h-3 w-3 shrink-0 text-[#7b9690]" />}</span>,
                  number(entry.views, locale),
                ])} />
              </SectionCard>

              <SectionCard title={text.referrers} description={text.referrersDesc}>
                <DataTable headers={[text.domain, text.count]} empty={text.none} rows={report.referrers.map((entry) => [
                  <span className="inline-flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-[#729d8e]" />{entry.domain}</span>, number(entry.views, locale),
                ])} />
              </SectionCard>

              <SectionCard title={text.campaigns} description={text.campaignsDesc}>
                <Link href={CAMPAIGN_PAGE} className="mb-4 inline-block text-sm font-medium text-[#275d59] underline underline-offset-4">
                  {es ? "Abrir enlaces de campaña" : "Open campaign links"}
                </Link>
                <DataTable headers={[text.source, text.medium, text.campaign, text.count]} empty={text.none}
                  rows={report.campaigns.map((entry) => [
                    displayAcquisitionLabel(entry.source, es),
                    entry.medium.toLowerCase() === "unknown" ? displayAcquisitionLabel(entry.medium, es) : entry.medium,
                    entry.campaign.toLowerCase() === "unknown" ? displayAcquisitionLabel(entry.campaign, es) : entry.campaign,
                    number(entry.views, locale),
                  ])} />
              </SectionCard>
            </div>

            <aside className="rounded-2xl border border-[#d6e1dc] bg-[#f1f6f3] px-5 py-5 sm:px-6">
              <h2 className="text-sm font-semibold text-[#315550]">{text.caveatsTitle}</h2>
              <p className="mt-2 text-xs leading-relaxed text-[#637974]">{text.caveats}</p>
              <p className="mt-2 text-xs font-medium text-[#55716b]">{text.noConversions}</p>
              <p className="mt-3 border-t border-[#dce6e1] pt-3 text-[11px] leading-relaxed text-[#7a8b86]">{text.dateNote}</p>
            </aside>
          </>
        )}
      </main>
    </DashboardLayout>
  );
}

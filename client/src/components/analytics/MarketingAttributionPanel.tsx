import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { CalendarDays, CircleHelp, RefreshCw } from "lucide-react";
import type { MarketingAttributionReport } from "@shared/marketingAttribution";
import { Button } from "@/components/ui/button";
import { PlatformSelect } from "@/components/ui/platform-select";

function monthRange(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const year = Number(parts.find(part => part.type === "year")?.value);
  const month = Number(parts.find(part => part.type === "month")?.value);
  return {
    from: `${year}-${String(month).padStart(2, "0")}-01`,
    to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10),
  };
}

function Value({ children }: { children: string | null }) {
  return children ? <span className="break-words">{children}</span> : <span className="text-[#8a938c]">—</span>;
}

export function MarketingAttributionPanel() {
  const { i18n } = useTranslation();
  const spanish = i18n.language.startsWith("es");
  const initial = useMemo(() => monthRange(), []);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [model, setModel] = useState<"latest" | "first">("latest");
  const validRange = Boolean(from && to && from <= to &&
    (Date.parse(to) - Date.parse(from)) / 86_400_000 < 366);
  const queryString = new URLSearchParams({ from, to, model }).toString();
  const report = useQuery<MarketingAttributionReport>({
    queryKey: ["/api/admin/quotes/marketing-attribution", from, to, model],
    enabled: validRange,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/admin/quotes/marketing-attribution?${queryString}`, {
        credentials: "include",
        signal,
      });
      if (!response.ok) throw Object.assign(new Error("Could not load marketing attribution"), { status: response.status });
      return response.json() as Promise<MarketingAttributionReport>;
    },
  });
  const label = (en: string, es: string) => spanish ? es : en;
  const noValue = label("Not recorded", "No registrado");
  const display = (value: string | null) => value || null;

  return <section aria-labelledby="marketing-attribution-title" className="overflow-hidden rounded-2xl border border-[#d7ddd4] bg-[#fffdf8]">
    <header className="flex flex-col gap-4 border-b border-[#e0e4dd] bg-[#f4f6ef] p-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
      <div className="max-w-2xl">
        <h2 id="marketing-attribution-title" className="font-semibold tracking-tight text-[#263b33]">
          {label("Marketing attribution", "Atribución de marketing")}
        </h2>
        <p className="mt-1 text-sm leading-5 text-[#69756e]">
          {label("Campaign evidence for submitted quotes, separate from employee credit.", "Evidencia de campaña para cotizaciones enviadas, separada del crédito de empleados.")}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="marketing-attribution-model">{label("Attribution model", "Modelo de atribución")}</label>
        <PlatformSelect id="marketing-attribution-model" aria-label={label("Attribution model", "Modelo de atribución")}
          className="h-9 rounded-lg border border-[#cbd4cb] bg-[#fffdf8] px-3 text-sm font-medium text-[#31463b] outline-none focus-visible:ring-2 focus-visible:ring-[#a55a37]"
          value={model} onChange={event => setModel(event.target.value as "latest" | "first")}>
          <option value="latest">{label("Latest touch", "Último contacto")}</option>
          <option value="first">{label("First touch", "Primer contacto")}</option>
        </PlatformSelect>
        <Button type="button" variant="outline" size="sm" disabled={report.isFetching || !validRange}
          onClick={() => void report.refetch()} className="border-[#cbd4cb] bg-[#fffdf8] text-[#31463b]">
          <RefreshCw className="mr-2 h-4 w-4" />{label("Refresh", "Actualizar")}
        </Button>
      </div>
    </header>

    <div className="flex flex-col gap-3 border-b border-[#e0e4dd] p-4 sm:flex-row sm:items-end sm:px-5">
      <div className="flex items-center gap-2 pb-1 text-sm font-medium text-[#526158]">
        <CalendarDays className="h-4 w-4" />{label("Submission dates", "Fechas de envío")}
      </div>
      <label className="grid gap-1 text-xs font-medium text-[#68736d]">{label("From", "Desde")}
        <input type="date" value={from} onChange={event => setFrom(event.target.value)}
          className="h-9 rounded-lg border border-[#cbd4cb] bg-[#fffdf8] px-3 text-sm text-[#293d34] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a55a37]" />
      </label>
      <label className="grid gap-1 text-xs font-medium text-[#68736d]">{label("To", "Hasta")}
        <input type="date" value={to} onChange={event => setTo(event.target.value)}
          className="h-9 rounded-lg border border-[#cbd4cb] bg-[#fffdf8] px-3 text-sm text-[#293d34] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a55a37]" />
      </label>
      {!validRange && <p role="alert" className="text-sm text-[#a34120]">{label("Choose a valid date range.", "Elige un rango de fechas válido.")}</p>}
    </div>

    {!validRange ? <p role="status" className="p-5 text-sm text-[#657269]">{label("Choose dates to load attribution.", "Elige fechas para cargar la atribución.")}</p>
      : report.isLoading ? <div aria-label={label("Loading marketing attribution", "Cargando atribución de marketing")} className="space-y-3 p-5">
        <div className="workspace-skeleton h-16 rounded-xl" /><div className="workspace-skeleton h-32 rounded-xl" />
      </div>
      : report.isError ? <div role="alert" className="m-4 rounded-xl border border-[#bd7259]/40 bg-[#fff4ef] p-4 sm:m-5">
        <p className="font-semibold text-[#743c2b]">{label("Marketing attribution is unavailable.", "La atribución de marketing no está disponible.")}</p>
        <p className="mt-1 text-sm text-[#745c53]">{label("No campaign totals are shown until the report can be verified.", "No se muestran totales de campaña hasta poder verificar el reporte.")}</p>
        <Button type="button" variant="outline" className="mt-3 border-[#bd7259]/50" onClick={() => void report.refetch()}>
          <RefreshCw className="mr-2 h-4 w-4" />{label("Retry", "Reintentar")}
        </Button>
      </div>
      : !report.data ? <p role="status" className="p-5 text-sm text-[#657269]">{label("No report data returned.", "No se recibieron datos del reporte.")}</p>
        : <>
          {report.data.captureReady === false && <p role="status" className="mx-4 mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 sm:mx-5">
            {label("Detailed capture setup is incomplete. New first/latest attribution is not guaranteed until the database columns and guard are installed.",
              "Falta completar la instalación de captura detallada. La primera y última llegada no se garantizan hasta instalar las columnas y su protección.")}
          </p>}
          <div className="grid gap-3 p-4 sm:grid-cols-3 sm:px-5">
            <div className="rounded-xl border border-[#d7ddd4] bg-[#f8f8f2] p-3">
              <p className="text-xs font-semibold uppercase tracking-[.1em] text-[#667269]">{label("Submitted quotes", "Cotizaciones enviadas")}</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#263b33]">{report.data.totalSubmitted.toLocaleString()}</p>
            </div>
            <div className="rounded-xl border border-[#e5d9c4] bg-[#faf6e9] p-3">
              <p className="text-xs font-semibold uppercase tracking-[.1em] text-[#716345]">{label("Not recorded", "Sin registro")}</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#62573d]">{report.data.notRecorded.toLocaleString()}</p>
            </div>
            <div className="rounded-xl border border-[#d7ddd4] bg-[#f8f8f2] p-3">
              <p className="text-xs font-semibold uppercase tracking-[.1em] text-[#667269]">{label("Undated submissions", "Envíos sin fecha")}</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#263b33]">{report.data.undatedSubmitted.toLocaleString()}</p>
            </div>
          </div>
          <div className="mx-4 mb-4 flex items-start gap-2 rounded-lg border border-[#d7ddd4] bg-[#f8f8f2] p-3 text-xs leading-5 text-[#5e6b62] sm:mx-5">
            <CircleHelp className="mt-0.5 h-4 w-4 shrink-0" />
            <p>{label(
              "Closed moves are quotes currently in Cerrada-Programada + Cerrada-Realizada within this submission cohort. They are not payments and do not represent employee credit.",
              "Las mudanzas cerradas son cotizaciones actualmente en Cerrada-Programada + Cerrada-Realizada dentro de esta cohorte de envíos. No son pagos ni representan crédito de empleados.",
            )}</p>
          </div>
          <div className="overflow-x-auto border-t border-[#e0e4dd]">
            <table className="w-full min-w-[900px] border-separate border-spacing-0 text-left text-xs">
              <thead className="bg-[#f4f6ef] text-[10px] uppercase tracking-[.08em] text-[#68736d]">
                <tr>{[
                  label("Source", "Fuente"), label("Medium", "Medio"), label("Campaign", "Campaña"), label("Content", "Contenido"),
                  label("Inferred classification", "Clasificación inferida"), label("Capture", "Captura"), label("Evidence", "Evidencia"),
                  label("Quotes", "Cotizaciones"), label("Closed moves", "Mudanzas cerradas"),
                ].map(column => <th key={column} scope="col" className="border-b border-[#dfe4dc] px-3 py-2.5 font-bold">{column}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-[#e6e9e2]">
                {report.data.groups.map((row, index) => <tr key={`${row.utmSource ?? ""}|${row.utmMedium ?? ""}|${row.utmCampaign ?? ""}|${row.utmContent ?? ""}|${index}`} className="align-top text-[#34483e]">
                  <td className="max-w-40 px-3 py-3"><Value>{display(row.utmSource)}</Value></td>
                  <td className="max-w-40 px-3 py-3"><Value>{display(row.utmMedium)}</Value></td>
                  <td className="max-w-48 px-3 py-3"><Value>{display(row.utmCampaign)}</Value></td>
                  <td className="max-w-48 px-3 py-3"><Value>{display(row.utmContent)}</Value></td>
                  <td className="max-w-48 px-3 py-3">
                    {row.channel || row.inferredSource
                      ? <span>{row.channel || noValue}{row.inferredSource && <span className="block text-[10px] text-[#77827a]">{row.inferredSource}</span>}</span>
                      : <span className="text-[#8a938c]">{noValue}</span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3">{({
                    public: label("Public", "Pública"), assisted: label("Assisted", "Asistida"),
                    manual_admin: label("Manual admin", "Admin. manual"), unknown: noValue,
                  })[row.capture]}</td>
                  <td className="whitespace-nowrap px-3 py-3">{({
                    explicit: label("Explicit", "Explícita"), inferred: label("Inferred", "Inferida"),
                    not_recorded: noValue,
                  })[row.evidence]}</td>
                  <td className="px-3 py-3 font-mono tabular-nums">{row.quotes.toLocaleString()}</td>
                  <td className="px-3 py-3 font-mono tabular-nums">{row.closedMoves.toLocaleString()}</td>
                </tr>)}
                {report.data.groups.length === 0 && <tr><td colSpan={9} className="px-4 py-10 text-center text-sm text-[#69756e]">{label("No attribution groups in this date range.", "No hay grupos de atribución en este rango de fechas.")}</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="border-t border-[#e0e4dd] px-4 py-3 text-[11px] leading-5 text-[#7a847d] sm:px-5">
            {label(`Reporting dates use ${report.data.timeZone}. Model: ${report.data.model}.`, `Las fechas del reporte usan ${report.data.timeZone}. Modelo: ${report.data.model}.`)}
          </p>
        </>}
  </section>;
}

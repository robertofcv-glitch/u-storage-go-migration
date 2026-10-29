import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { AlertTriangle, ArrowDownToLine, CalendarDays, ChevronDown, CircleDollarSign, FileSearch, FilterX, LockKeyhole, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMoverFinance } from "./api";
import { displayMoverMoney, type MoverFinanceFilters, type MoverFinanceRow, type MoverFinanceView } from "@shared/moverFinance";

type Filters = { from: string; to: string; currency: string; stage: string; exception: string };
const emptyFilters: Filters = { from: "", to: "", currency: "", stage: "", exception: "" };

const sourceNames: Record<MoverFinanceRow["source"], { en: string; es: string; customer?: boolean }> = {
  sourcing_commitment: { en: "Sourcing commitment", es: "Compromiso de abastecimiento" },
  bid: { en: "Bid", es: "Oferta" },
  assignment: { en: "Assignment", es: "Asignación" },
  customer_receipt: { en: "Customer receipt · context only", es: "Recibo del cliente · solo contexto", customer: true },
  customer_refund: { en: "Customer refund · context only", es: "Reembolso del cliente · solo contexto", customer: true },
  customer_adjustment: { en: "Customer adjustment · context only", es: "Ajuste del cliente · solo contexto", customer: true },
  customer_additional_receipt: { en: "Additional customer receipt · context only", es: "Recibo adicional del cliente · solo contexto", customer: true },
};

function filterQuery(filters: Filters) {
  const params = new URLSearchParams();
  (Object.keys(filters) as (keyof Filters)[]).forEach((key) => {
    if (filters[key]) params.set(key, filters[key]);
  });
  return params.toString();
}

function dateLabel(value: string | null, es: boolean) {
  if (!value) return es ? "Sin fecha registrada" : "No recorded date";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(es ? "es" : "en", { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

function windowLabel(window: NonNullable<MoverFinanceRow["serviceWindow"]>, es: boolean) {
  try {
    const format = new Intl.DateTimeFormat(es ? "es-MX" : "en-US", {
      dateStyle: "medium", timeStyle: "short", timeZone: window.timezone || "UTC",
    });
    return `${format.format(new Date(window.startsAt))} — ${format.format(new Date(window.endsAt))} · ${window.timezone || "UTC"}`;
  } catch {
    return `${window.startsAt} — ${window.endsAt} · ${es ? "Zona horaria no válida" : "Invalid source timezone"}: ${window.timezone}`;
  }
}

function BasisList({ missing, es }: { missing: MoverFinanceView["missingBasis"]; es: boolean }) {
  const labels = es
    ? [["earned", "Devengado"], ["due", "Por pagar"], ["settled", "Liquidado"], ["commission", "Comisión"], ["net", "Neto"]]
    : [["earned", "Earned"], ["due", "Due"], ["settled", "Settled"], ["commission", "Commission"], ["net", "Net"]];
  return <dl className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">{labels.map(([key, label]) =>
    <div key={key} className="rounded-lg border border-border/70 bg-background/60 px-3 py-2">
      <dt className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-xs leading-relaxed text-foreground/80">{missing[key as keyof typeof missing] || (es ? "Base no configurada" : "Basis not configured")}</dd>
    </div>)}</dl>;
}

function FinanceRow({ row, es, quotes }: { row: MoverFinanceRow; es: boolean; quotes: boolean }) {
  const source = sourceNames[row.source];
  return <details className={`group rounded-xl border ${source.customer ? "border-border/70 bg-muted/25" : "border-border bg-card"}`}>
    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-3 p-4 marker:hidden sm:px-5">
      <span className="flex min-w-0 flex-1 items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><CircleDollarSign className="h-4 w-4"/></span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{es ? source.es : source.en}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{es ? "Registro" : "Recorded"} · {dateLabel(row.recordedAt, es)} · {es ? row.periodBasis : row.periodBasis.replaceAll("_", " ")}</span>
        </span>
      </span>
      <span className="min-w-[115px] text-right text-sm font-semibold tabular-nums">{displayMoverMoney(row.amount, row.currency)}</span>
      <span className="flex items-center gap-2">
        <Badge variant="outline">{row.stage}</Badge>
        {row.internal && <Badge variant="secondary">{es ? "Interno" : "Internal"}</Badge>}
        <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180"/>
      </span>
    </summary>
    <div className="border-t px-4 py-4 sm:px-5">
      {source.customer && <p className="mb-4 flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0"/>{es ? "Este registro es contexto del cliente, no ingreso del Mover." : "This is customer context, never Mover income."}</p>}
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label={es ? "Importe de origen" : "Source amount"} value={displayMoverMoney(row.amount, row.currency)}/>
        <Fact label={es ? "Moneda" : "Currency"} value={row.currency || (es ? "Desconocida" : "Unknown")}/>
        <Fact label={es ? "Base" : "Amount basis"} value={row.basis || (es ? "Desconocida" : "Unknown")}/>
        <Fact label={es ? "Periodo basado en" : "Period basis"} value={row.periodBasis.replaceAll("_", " ")}/>
        <Fact label={es ? "Etapa del servicio" : "Service stage"} value={row.serviceStage || (es ? "Desconocida" : "Unknown")}/>
        <Fact label={es ? "Etapa del registro" : "Record stage"} value={row.stage}/>
        <Fact label={es ? "Vigente" : "Current"} value={row.current === null ? (es ? "Desconocido" : "Unknown") : row.current ? (es ? "Sí" : "Yes") : (es ? "No" : "No")}/>
        <Fact label={es ? "Registro interno" : "Internal record"} value={row.internal ? (es ? "Sí" : "Yes") : (es ? "No" : "No")}/>
        <Fact label={es ? "Ventana del servicio" : "Service window"} value={row.serviceWindow ? windowLabel(row.serviceWindow, es) : (es ? "No disponible" : "Not available")}/>
      </div>
      <div className="mt-4 grid gap-4 border-t pt-4 sm:grid-cols-2">
        <Fact label="ID" value={row.id}/>
        <Fact label={es ? "ID de origen" : "Source ID"} value={row.sourceId}/>
        <Fact label={es ? "ID de cotización" : "Quote ID"} value={row.quoteId}/>
        <Fact label={es ? "Términos" : "Terms"} value={row.terms || (es ? "Sin términos registrados" : "No terms recorded")}/>
      </div>
      {!!row.exceptions.length && <div className="mt-4 flex flex-wrap gap-2 border-t pt-4"><span className="mr-1 text-xs font-medium text-muted-foreground">{es ? "Excepciones" : "Exceptions"}</span>{row.exceptions.map((exception) => <Badge key={exception} variant="outline">{exception}</Badge>)}</div>}
      {quotes && <Link className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-primary underline-offset-4 hover:underline" href={`/admin/dashboard/quotes/${encodeURIComponent(row.quoteId)}`}><FileSearch className="h-4 w-4"/>{es ? "Abrir cotización relacionada" : "Open related quote"}</Link>}
    </div>
  </details>;
}

function Fact({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><p className="text-[11px] font-medium uppercase tracking-[0.1em] text-muted-foreground">{label}</p><p className="mt-1 break-words text-sm">{value}</p></div>;
}

export function FinanceSection({ id, scope, allowed, quotes }: { id: string; scope: string; allowed: boolean; quotes: boolean }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const [draft, setDraft] = useState<Filters>(emptyFilters);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [exportError, setExportError] = useState(false);
  const [exporting, setExporting] = useState(false);
  const query = useMoverFinance(id, scope, filters as MoverFinanceFilters, allowed);
  const options = useMemo(() => {
    const rows = query.data?.rows || [];
    return {
      currencies: [...new Set([...rows.flatMap((row) => row.currency ? [row.currency] : []), draft.currency, filters.currency].filter(Boolean))].sort(),
      stages: [...new Set([...rows.map((row) => row.stage).filter(Boolean), draft.stage, filters.stage].filter(Boolean))].sort(),
      exceptions: [...new Set([...rows.flatMap((row) => row.exceptions), draft.exception, filters.exception].filter(Boolean))].sort(),
    };
  }, [query.data, draft.currency, draft.stage, draft.exception, filters.currency, filters.stage, filters.exception]);
  const exportController = useRef<AbortController | null>(null);
  useEffect(() => () => exportController.current?.abort(), [allowed, id, scope]);

  const apply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFilters({ ...draft });
  };
  const reset = () => { setDraft(emptyFilters); setFilters(emptyFilters); };
  const exportCsv = async () => {
    setExporting(true);
    setExportError(false);
    try {
      const params = filterQuery(filters);
      const url = `/api/admin/operations/partners/${encodeURIComponent(id)}/finance/export${params ? `?${params}` : ""}`;
      const controller = new AbortController();
      exportController.current = controller;
      const response = await fetch(url, { credentials: "include", signal: controller.signal });
      if (!response.ok) throw new Error(String(response.status));
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `mover-finance-${id}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
    } catch {
      setExportError(true);
    } finally {
      setExporting(false);
    }
  };

  if (!allowed) return <section className="rounded-xl border border-border bg-card p-6 sm:p-8" aria-live="polite">
    <div className="mx-auto max-w-xl text-center"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><LockKeyhole className="h-5 w-5"/></span><h2 className="mt-4 text-xl font-semibold">{es ? "Finanzas restringidas" : "Finance access restricted"}</h2><p className="mt-2 text-sm leading-relaxed text-muted-foreground">{es ? "Se requiere el permiso de pagos para consultar evidencia financiera. No se solicitó ningún dato." : "The payments permission is required to view finance evidence. No finance data was requested."}</p></div>
  </section>;

  return <section className="space-y-5">
    <header className="flex flex-col gap-4 border-b border-border/70 pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="workspace-kicker">{es ? "REGISTROS DE SOLO LECTURA" : "READ-ONLY RECORDS"}</p><h2 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">{es ? "Finanzas" : "Finance"}</h2><p className="mt-2 max-w-2xl text-sm text-muted-foreground">{es ? "Evidencia de origen para revisar importes, periodos y etapas. No es un libro de pagos." : "Source evidence for reviewing amounts, periods, and stages. This is not a payable ledger."}</p></div>
      <Button variant="outline" className="shrink-0" onClick={() => void exportCsv()} disabled={exporting || query.isLoading || query.isError || !query.data}><ArrowDownToLine className="mr-2 h-4 w-4"/>{exporting ? (es ? "Preparando CSV…" : "Preparing CSV…") : (es ? "Exportar CSV" : "Export CSV")}</Button>
    </header>

    <Card className="overflow-hidden border-border/80">
      <CardHeader className="bg-muted/35 pb-3"><CardTitle className="flex items-center gap-2 text-base"><CalendarDays className="h-4 w-4 text-primary"/>{es ? "Alcance y base" : "Scope & basis"}</CardTitle></CardHeader>
      <CardContent className="pt-4">
        <p className="text-sm leading-relaxed text-muted-foreground">{es ? "Las fechas usan la base de fecha del registro (registrada, efectiva o enviada), en UTC y con ambos límites incluidos." : "Dates use each record’s date basis (recorded, effective, or submitted), in UTC, with both endpoints included."} {query.data?.period.basis ? `${es ? "Base del periodo devuelta:" : "Returned period basis:"} ${query.data.period.basis}.` : ""}</p>
        <BasisList missing={query.data?.missingBasis || { earned: es ? "No configurado" : "Not configured", due: es ? "No configurado" : "Not configured", settled: es ? "No configurado" : "Not configured", commission: es ? "No configurado" : "Not configured", net: es ? "No configurado" : "Not configured" }} es={es}/>
        <p className="mt-4 rounded-lg border border-amber-800/15 bg-amber-500/5 px-3 py-2 text-xs leading-relaxed text-muted-foreground">{es ? "No hay ejecución de pagos ni una base autorizada de liquidación o comisión del Mover. Los campos de devengado, por pagar, liquidado, comisión y neto no representan totales calculados." : "There is no payout execution or authoritative Mover settlement or commission basis. Earned, due, settled, commission, and net fields are not calculated totals."}</p>
      </CardContent>
    </Card>

    {exportError && <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm"><span>{es ? "No se pudo exportar el CSV." : "CSV export failed."}</span><Button variant="outline" size="sm" onClick={() => void exportCsv()}>{es ? "Reintentar" : "Retry"}</Button></div>}

    <form onSubmit={apply} className="rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="mb-4 flex items-center justify-between gap-3"><div><h3 className="text-sm font-semibold">{es ? "Filtrar registros" : "Filter records"}</h3><p className="mt-1 text-xs text-muted-foreground">{es ? "Coincidencia exacta para moneda, etapa y excepción." : "Exact match for currency, stage, and exception."}</p></div><Button type="button" variant="ghost" size="sm" onClick={reset}><FilterX className="mr-2 h-4 w-4"/>{es ? "Limpiar" : "Clear"}</Button></div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="space-y-1.5 text-xs text-muted-foreground"><span>{es ? "Desde (UTC)" : "From (UTC)"}</span><input type="date" value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"/></label>
        <label className="space-y-1.5 text-xs text-muted-foreground"><span>{es ? "Hasta (UTC)" : "To (UTC)"}</span><input type="date" value={draft.to} onChange={(event) => setDraft({ ...draft, to: event.target.value })} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"/></label>
        <SelectField label={es ? "Moneda" : "Currency"} value={draft.currency} onChange={(currency) => setDraft({ ...draft, currency })} options={options.currencies} all={es ? "Todas" : "All currencies"}/>
        <SelectField label={es ? "Etapa" : "Stage"} value={draft.stage} onChange={(stage) => setDraft({ ...draft, stage })} options={options.stages} all={es ? "Todas" : "All stages"}/>
        <SelectField label={es ? "Excepción" : "Exception"} value={draft.exception} onChange={(exception) => setDraft({ ...draft, exception })} options={options.exceptions} all={es ? "Todas" : "All exceptions"}/>
      </div>
      <div className="mt-4 flex justify-end"><Button type="submit">{es ? "Aplicar filtros" : "Apply filters"}</Button></div>
    </form>

    {query.isLoading && <div className="space-y-3" aria-label={es ? "Cargando finanzas" : "Loading finance"}><div className="workspace-skeleton h-24"/><div className="workspace-skeleton h-24"/><div className="workspace-skeleton h-24"/></div>}
    {query.isError && <div role="alert" className="rounded-xl border border-destructive/30 bg-card p-6"><p className="font-semibold">{query.error?.message === "403" ? (es ? "Acceso denegado a las finanzas." : "Finance access was denied.") : (es ? "La evidencia financiera no está disponible." : "Finance evidence is unavailable.")}</p><p className="mt-1 text-sm text-muted-foreground">{es ? "La disponibilidad de los orígenes se muestra cuando el servicio responde." : "Source availability is shown when the service responds."}</p><Button variant="outline" className="mt-4" onClick={() => void query.refetch()}><RefreshCw className="mr-2 h-4 w-4"/>{es ? "Reintentar" : "Retry"}</Button></div>}
    {!query.isLoading && !query.isError && query.data && <>
      <section aria-labelledby="source-heading" className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3"><div><p className="workspace-kicker">{es ? "ESTADO DE LOS ORÍGENES" : "SOURCE STATUS"}</p><h3 id="source-heading" className="mt-1 text-lg font-semibold">{es ? "Disponibilidad de datos" : "Data availability"}</h3></div><Badge variant="outline">{query.data.sources.length} {es ? "orígenes" : "sources"}</Badge></div>
        {query.data.sources.length ? <div className="mt-4 divide-y">{query.data.sources.map((source) => <div key={source.source} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="text-sm font-medium">{source.source.replaceAll("_", " ")}</p><p className="text-xs text-muted-foreground">{source.reason}</p></div><Badge variant={source.state === "available" ? "secondary" : "outline"}>{source.state === "not_configured" ? (es ? "No configurado" : "Not configured") : source.state === "unavailable" ? (es ? "No disponible" : "Unavailable") : (es ? "Disponible" : "Available")}</Badge></div>)}</div> : <p className="mt-4 text-sm text-muted-foreground">{es ? "El servicio no devolvió metadatos de disponibilidad de orígenes." : "The service returned no source availability metadata."}</p>}
      </section>
      <div className="flex items-end justify-between gap-3"><div><p className="workspace-kicker">{es ? "EVIDENCIA" : "EVIDENCE"}</p><h3 className="mt-1 text-lg font-semibold">{es ? "Registros de origen" : "Source records"}</h3></div><p className="text-xs tabular-nums text-muted-foreground">{query.data.rows.length} {es ? "registros" : "records"}</p></div>
      {query.data.rows.length ? <div className="space-y-3">{query.data.rows.map((row) => <FinanceRow key={`${row.source}:${row.id}`} row={row} es={es} quotes={quotes}/>)}</div> : <div className="rounded-xl border border-dashed border-border bg-card px-6 py-10 text-center"><span className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground"><FileSearch className="h-5 w-5"/></span><h4 className="mt-3 font-semibold">{es ? "No hay registros para estos filtros" : "No records match these filters"}</h4><p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{es ? "La fuente puede estar disponible aunque no existan filas para el periodo seleccionado." : "A source can be available even when there are no rows for the selected period."}</p></div>}
    </>}
  </section>;
}

function SelectField({ label, value, onChange, options, all }: { label: string; value: string; onChange: (value: string) => void; options: string[]; all: string }) {
  const allValue = "__all_finance_values__";
  return <label className="space-y-1.5 text-xs text-muted-foreground"><span>{label}</span><Select value={value || allValue} onValueChange={(next) => onChange(next === allValue ? "" : next)}><SelectTrigger className="h-10 w-full bg-background text-sm text-foreground"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={allValue}>{all}</SelectItem>{options.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}</SelectContent></Select></label>;
}

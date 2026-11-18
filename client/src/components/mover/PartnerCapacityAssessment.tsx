import { useEffect, useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CapacityAssessment, CapacityDimension, CapacityReason, CapacityVehicle } from "@shared/partnerCapacity";
import { capacityAssessmentSchema } from "@shared/partnerCapacity";
import { describeSizeBlocker, type SizeFit } from "@shared/vehicleFit";
import { formatDateTime, utcToWallClockInput, wallClockToUTC } from "@shared/timezone";
import type { Disambiguation } from "@shared/cityTime";
import { AlertCircle, Check, CircleHelp, Clock3, RefreshCw, ShieldAlert, Truck, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PlatformSelect } from "@/components/ui/platform-select";
import { ClockOccurrenceChoice } from "@/components/quote/ClockOccurrenceChoice";
import { Link } from "wouter";

type PersonOption = { id: string; name: string; isActive?: boolean; retiredIdentity?: boolean; role?: string };
type VehicleOption = { id: string; name: string };
type Props = {
  companyId: string;
  companyName?: string;
  scope: string;
  es: boolean;
  quoteId?: string;
  initialWindow?: { startsAt?: string; endsAt?: string; timezone?: string };
  operationsMode?: boolean;
  lockedWindow?: boolean;
  lockedMethod?: "directAllocation" | "bidding";
  suppliedAssessment?: CapacityAssessment | null;
  onAssessment?: (result: { state: "ready" | "blocked" | "unknown" | "error" | "missing" | "checking"; windowKey: string }) => void;
};
const label = (es: boolean, spanish: string, english: string) => es ? spanish : english;
const defaultWindow = (timezone: string) => {
  const start = new Date(Date.now() + 60 * 60 * 1000);
  const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
  return { startsAt: utcToWallClockInput(start, timezone), endsAt: utcToWallClockInput(end, timezone) };
};
const reasonNames: Record<string, { es: string; en: string }> = {
  staffing_unavailable: { es: "No se pudo verificar la asignación de personal", en: "Personnel allocation could not be verified" },
  waivers_unavailable: { es: "No se pudieron verificar las exenciones de documentos", en: "Document waivers could not be verified" },
  company_not_verified: { es: "No se pudo verificar el estado de la empresa", en: "Company status could not be verified" },
  company_not_active: { es: "La empresa no está activa para operaciones", en: "Company is not active for operations" },
  participation_unavailable: { es: "La configuración de participación no está disponible", en: "Partner participation settings are unavailable" },
  participation_not_reviewed: { es: "La participación aún no se ha revisado", en: "Partner participation has not been reviewed" },
  method_not_enabled: { es: "Este método no está habilitado para el socio", en: "This sourcing method is not enabled for the partner" },
  calendar_unavailable: { es: "El calendario de vehículos no está disponible", en: "Vehicle calendar is unavailable" },
  personnel_unavailable: { es: "El calendario de personal no está disponible", en: "Personnel availability is unavailable" },
  quote_context_required: { es: "Se requiere una cotización para evaluar la adecuación", en: "A quote is required to assess suitability" },
  documents_unavailable: { es: "Los documentos operativos no están disponibles", en: "Operational documents are unavailable" },
  document_expired: { es: "Hay un documento vencido", en: "A document has expired" },
  document_required: { es: "Falta un documento requerido", en: "A required document is missing" },
  resource_subsystem_unavailable: { es: "La evaluación de recursos no está disponible", en: "Resource assessment is unavailable" },
  quote_context_unavailable: { es: "No se pudo cargar el contexto de la cotización", en: "Quote context could not be loaded" },
  buffers_not_configured: { es: "No están configurados los márgenes de traslado y preparación", en: "Travel and turnaround buffers are not configured" },
  vehicle_inactive: { es: "El vehículo está inactivo", en: "Vehicle is inactive" },
  schedule_not_configured: { es: "El horario del vehículo no está configurado", en: "Vehicle schedule is not configured" },
  vehicle_reserved: { es: "El vehículo tiene una reserva en esta ventana", en: "Vehicle has a reservation in this window" },
  buffer_conflict: { es: "La ventana se cruza con el margen operativo", en: "The window conflicts with an operational buffer" },
  time_not_available: { es: "El vehículo no está disponible en esta ventana", en: "Vehicle is not available in this window" },
  canonical_capacity_required: { es: "La capacidad del vehículo requiere verificación", en: "Vehicle capacity requires verification" },
  coverage_not_configured: { es: "La cobertura del socio no está configurada", en: "Partner service coverage is not configured" },
  coverage_mismatch: { es: "El origen o destino está fuera de la cobertura registrada", en: "Origin or destination is outside registered coverage" },
  customer_date_excluded: { es: "La fecha solicitada no está incluida en el horario del cliente", en: "Requested date is excluded by the customer schedule" },
  capability_not_verified: { es: "No se pudieron verificar las capacidades requeridas", en: "Required capabilities could not be verified" },
  special_requirements_review: { es: "Los requisitos especiales necesitan revisión", en: "Special requirements need review" },
  quote_requirements_missing: { es: "Faltan requisitos operativos de la cotización", en: "Operational quote requirements are missing" },
  candidate_limit: { es: "Se alcanzó el límite de vehículos mostrados; selecciona un grupo para evaluar otros", en: "Vehicle display limit reached; select a group to evaluate others" },
  vehicle_not_owned: { es: "Uno de los vehículos seleccionados no pertenece a este socio", en: "A selected vehicle is not owned by this partner" },
  staff_allocation_conflict: { es: "No se pudo resolver la asignación de personal", en: "Personnel allocation could not be resolved" },
  insufficient_staff: { es: "La cuadrilla no tiene suficiente personal", en: "The roster has insufficient personnel" },
  staff_inactive_or_unreviewed: { es: "La persona está inactiva o su identidad no está verificada", en: "Person is inactive or identity is unverified" },
  staff_reserved: { es: "La persona tiene una reserva en esta ventana", en: "Person has a reservation in this window" },
  staff_time_not_available: { es: "La persona no está disponible en esta ventana", en: "Person is not available in this window" },
  driver_license_missing: { es: "Faltan datos de licencia del conductor", en: "Driver license details are missing" },
  driver_license_expired: { es: "La licencia del conductor vence antes de finalizar la ventana", en: "Driver license expires before the window ends" },
  drivers_required: { es: "Se requiere un conductor por vehículo", en: "One driver is required per vehicle" },
  capacity_insufficient: { es: "La capacidad combinada no cubre los requisitos de la cotización", en: "Combined capacity does not meet quote requirements" },
  no_vehicles: { es: "No hay vehículos para evaluar", en: "There are no vehicles to assess" },
  item_does_not_fit: { es: "Un artículo grande no cabe en los vehículos seleccionados", en: "An oversized item does not fit the selected vehicles" },
  vehicle_dimensions_unconfirmed: { es: "Medidas sin confirmar", en: "Dimensions not confirmed" },
  size_requirements_unavailable: { es: "No se pudieron revisar las medidas de los artículos", en: "Item dimensions could not be checked" },
};
/** Fit, not-fit with item names, or unconfirmed truck dimensions (never a pass). */
function SizeFitBadge({ fit, es }: { fit: SizeFit; es: boolean }) {
  if (fit.state === "fit") return <span data-testid="size-fit-badge" data-state="fit" className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800"><Check className="h-3 w-3"/>{label(es, "Artículos grandes caben", "Oversized items fit")}</span>;
  if (fit.state === "unknown") return <span data-testid="size-fit-badge" data-state="unknown" className="inline-flex items-center gap-1 rounded-full border border-[#d9d0df] bg-[#f7f3f8] px-2 py-0.5 text-[10px] font-semibold text-[#61536a]"><CircleHelp className="h-3 w-3"/>{label(es, "Medidas sin confirmar", "Dimensions not confirmed")}</span>;
  return <span data-testid="size-fit-badge" data-state="not_fit" className="inline-flex items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-2 py-0.5 text-[10px] font-semibold text-orange-900"><ShieldAlert className="h-3 w-3"/>{fit.blockers.map(b => describeSizeBlocker(b, es ? "es" : "en")).join("; ")}</span>;
}
function SizeFitSummary({ fit, es }: { fit: SizeFit; es: boolean }) {
  const tone = fit.state === "not_fit" ? "border-orange-200 bg-orange-50 text-orange-950" : fit.state === "unknown" ? "border-[#e5dce8] bg-[#fcfafc] text-[#4f4357]" : "border-emerald-200 bg-emerald-50 text-emerald-900";
  return <div role={fit.state === "not_fit" ? "alert" : undefined} data-testid="capacity-size-fit" data-state={fit.state} className={`rounded-md border p-2.5 text-xs ${tone}`}>
    <p className="font-semibold">{label(es, "Tamaño de artículos grandes", "Oversized item size")}</p>
    {fit.state === "fit" && <p className="mt-1">{label(es, "Los vehículos evaluados pueden llevar los artículos grandes.", "The assessed vehicles can carry the oversized items.")}</p>}
    {!!fit.blockers.length && <ul className="mt-1 list-disc space-y-0.5 pl-4">{fit.blockers.map((b, i) => <li key={`${b.label}-${i}`}>{describeSizeBlocker(b, es ? "es" : "en")}</li>)}</ul>}
    {!!fit.unconfirmed.length && <p className="mt-1">{label(es, "Medidas sin confirmar", "Dimensions not confirmed")}: {fit.unconfirmed.join(", ")}</p>}
  </div>;
}
function reasonText(reason: CapacityReason, es: boolean) {
  const known = reasonNames[reason.code];
  const title = known ? (es ? known.es : known.en) : es ? "Motivo operativo" : reason.code.replace(/[_-]+/g, " ").replace(/^\w/, letter => letter.toUpperCase());
  return { title, evidence: [reason.code, reason.detail?.trim()].filter(Boolean).join(" · ") };
}
function stateLabel(state: CapacityDimension["state"], es: boolean) {
  return ({
    ready: label(es, "Listo", "Ready"),
    blocked: label(es, "Bloqueado", "Blocked"),
    unknown: label(es, "Desconocido", "Unknown"),
    unavailable: label(es, "No disponible", "Unavailable"),
  })[state];
}
function StateMark({ state, es, stale = false }: { state: CapacityDimension["state"]; es: boolean; stale?: boolean }) {
  const classes = stale ? "border-amber-200 bg-amber-50 text-amber-900"
    : state === "ready" ? "border-emerald-200 bg-emerald-50 text-emerald-800"
    : state === "blocked" ? "border-orange-200 bg-orange-50 text-orange-900"
      : "border-[#d9d0df] bg-[#f7f3f8] text-[#61536a]";
  const Icon = stale ? RefreshCw : state === "ready" ? Check : state === "blocked" ? ShieldAlert : CircleHelp;
  return <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-semibold ${classes}`}><Icon className={`h-3 w-3 ${stale ? "animate-spin" : ""}`}/>{stale ? label(es, "Desactualizado", "Stale") : stateLabel(state, es)}</span>;
}
function ReasonList({ reasons, es }: { reasons: CapacityReason[]; es: boolean }) {
  if (!reasons?.length) return <span className="text-xs text-muted-foreground">{label(es, "Sin motivos adicionales", "No additional reasons")}</span>;
  return <ul className="mt-1 space-y-1">{reasons.map((reason, index) => <li key={`${reason.code}-${reason.resourceId || ""}-${index}`} className="break-words text-xs text-[#62566a]">
    <span>{reasonText(reason, es).title}</span>{reason.resourceId && <span className="ml-1 font-mono text-[10px] text-muted-foreground">· {reason.resourceId}</span>}
    <span className="ml-1 block text-[10px] text-muted-foreground">{reasonText(reason, es).evidence}</span>
  </li>)}</ul>;
}
function Indicator({ title, dimension, es, stale }: { title: string; dimension: CapacityDimension; es: boolean; stale: boolean }) {
  return <div className="min-w-0 rounded-lg border border-[#e5dce8] bg-[#fcfafc] p-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-semibold text-[#382443]">{title}</p><StateMark state={dimension.state} es={es} stale={stale}/></div>
    <ReasonList reasons={dimension.reasons || []} es={es}/>
  </div>;
}
async function readJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { credentials: "include", signal });
  if (!response.ok) throw Object.assign(new Error(`${response.status}`), { status: response.status });
  return response.json() as Promise<T>;
}
async function assessmentJson(response: Response): Promise<CapacityAssessment> {
  if (!response.ok) throw Object.assign(new Error(`${response.status}`), { status: response.status });
  const raw = await response.json();
  const parsed = capacityAssessmentSchema.safeParse(raw);
  if (!parsed.success) throw new Error("Evidencia incompleta; no se pudo verificar la capacidad. / Incomplete evidence; capacity could not be verified.");
  const candidate = raw && typeof raw === "object" ? (raw as Record<string, unknown>).supplySummary : undefined;
  const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
  const optionalMeasure = (value: unknown) => value === null || isFiniteNumber(value);
  const supplySummary = candidate && typeof candidate === "object" ? candidate as Record<string, unknown> : undefined;
  const safeSupplySummary = supplySummary &&
    isFiniteNumber(supplySummary.vehiclesAssessed) && isFiniteNumber(supplySummary.readyVehicles) &&
    isFiniteNumber(supplySummary.readyCombinations) && isFiniteNumber(supplySummary.resolvedPersonnel) &&
    optionalMeasure(supplySummary.requiredKg) && optionalMeasure(supplySummary.requiredM3) &&
    optionalMeasure(supplySummary.requiredPersonnel)
    ? {
      vehiclesAssessed: supplySummary.vehiclesAssessed, readyVehicles: supplySummary.readyVehicles,
      readyCombinations: supplySummary.readyCombinations, resolvedPersonnel: supplySummary.resolvedPersonnel,
      requiredKg: supplySummary.requiredKg as number | null, requiredM3: supplySummary.requiredM3 as number | null,
      requiredPersonnel: supplySummary.requiredPersonnel as number | null,
    } : undefined;
  return { ...parsed.data, ...(safeSupplySummary ? { supplySummary: safeSupplySummary } : {}) } as CapacityAssessment;
}

export function PartnerCapacityAssessment({ companyId, companyName, scope, es, quoteId: initialQuoteId, initialWindow, operationsMode = false, lockedWindow = false, lockedMethod = "directAllocation", suppliedAssessment, onAssessment }: Props) {
  const fieldId = useId();
  const timezone = lockedWindow ? (initialWindow?.timezone || "") : (initialWindow?.timezone || "America/Mexico_City");
  const defaults = useMemo(() => lockedWindow ? { startsAt: "", endsAt: "" } : defaultWindow(timezone), [timezone, lockedWindow]);
  const [quoteId, setQuoteId] = useState(initialQuoteId || "");
  const [startsLocal, setStartsLocal] = useState(lockedWindow ? (initialWindow?.startsAt || "") : (initialWindow?.startsAt || defaults.startsAt));
  const [endsLocal, setEndsLocal] = useState(lockedWindow ? (initialWindow?.endsAt || "") : (initialWindow?.endsAt || defaults.endsAt));
  const [method, setMethod] = useState<"directAllocation" | "bidding">("directAllocation");
  const [occurrence, setOccurrence] = useState<Disambiguation>();
  const [selectedVehicles, setSelectedVehicles] = useState<string[]>([]);
  const [selectedCrew, setSelectedCrew] = useState<string[]>([]);
  const resolvedQuoteId = operationsMode ? quoteId.trim() : (initialQuoteId || "").trim();
  const activeCompanyId = companyId;
  const clearResourceSelection = () => {
    setSelectedVehicles([]);
    setSelectedCrew([]);
  };
  const range = useMemo(() => {
    if (lockedWindow && suppliedAssessment) return {
      window: { from: suppliedAssessment.window.startsAt, to: suppliedAssessment.window.endsAt }, error: "",
    };
    if (lockedWindow && (!startsLocal || !endsLocal || !timezone)) return {
      window: null,
      error: label(es, "Completa inicio, fin y zona horaria de la propuesta para evaluar esta ventana exacta.", "Enter the proposal start, end, and timezone to assess this exact window."),
    };
    try {
      const from = wallClockToUTC(startsLocal, timezone, occurrence).toISOString();
      const to = wallClockToUTC(endsLocal, timezone, occurrence).toISOString();
      if (from >= to) throw new Error("range");
      if (Date.parse(to) - Date.parse(from) > 7 * 24 * 60 * 60 * 1000) throw new Error("duration");
      return { window: { from, to }, error: "" };
    } catch (error) {
      return {
        window: null,
        error: error instanceof Error && error.message === "duration"
          ? label(es, "La evaluación admite ventanas de hasta siete días.", "Assessment windows can be up to seven days.")
          : label(es, "Verifica la ventana local y elige una ocurrencia si la hora se repite.", "Check the local time window and choose an occurrence if a clock time repeats."),
      };
    }
  }, [startsLocal, endsLocal, timezone, occurrence, es, lockedWindow, suppliedAssessment]);
  const window = range.window;
  const timeError = range.error;

  useEffect(() => {
    setQuoteId(initialQuoteId || "");
    setSelectedVehicles([]);
    setSelectedCrew([]);
  }, [initialQuoteId, companyId, scope]);
  useEffect(() => {
    if (!lockedWindow) return;
    setStartsLocal(initialWindow?.startsAt || "");
    setEndsLocal(initialWindow?.endsAt || "");
    setOccurrence(undefined);
  }, [lockedWindow, initialWindow?.startsAt, initialWindow?.endsAt, initialWindow?.timezone]);
  const vehicleIds = lockedWindow ? [] : [...selectedVehicles].sort();
  const crewIds = lockedWindow ? [] : [...selectedCrew].sort();
  const assessmentMethod = lockedWindow ? lockedMethod : method;
  const suitabilityQuery = useQuery<CapacityAssessment>({
    queryKey: ["partner-capacity-assessment", scope, activeCompanyId, resolvedQuoteId || "generic", window?.from || "", window?.to || "", assessmentMethod, vehicleIds.join(","), crewIds.join(",")],
    enabled: suppliedAssessment === undefined && Boolean(activeCompanyId && window && (!operationsMode || !resolvedQuoteId || resolvedQuoteId.length > 0)),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      if (resolvedQuoteId) {
        const response = await fetch(operationsMode
          ? `/api/admin/operations/partners/${encodeURIComponent(activeCompanyId)}/capacity/suitability`
          : `/api/admin/quotes/${encodeURIComponent(resolvedQuoteId)}/sourcing/suitability`, {
          method: "POST", credentials: "include", signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            moverProfileId: activeCompanyId,
            startsAt: window!.from,
            endsAt: window!.to,
            method: assessmentMethod,
            ...(operationsMode ? { quoteId: resolvedQuoteId } : {}),
            ...(vehicleIds.length ? { vehicleIds: vehicleIds.slice(0, 6) } : {}),
            ...(crewIds.length ? { crewIds: crewIds.slice(0, 30) } : {}),
          }),
        });
        return assessmentJson(response);
      }
      return assessmentJson(await fetch(`/api/admin/operations/partners/${encodeURIComponent(activeCompanyId)}/capacity?from=${encodeURIComponent(window!.from)}&to=${encodeURIComponent(window!.to)}`, { credentials: "include", signal }));
    },
  });
  const vehicleOptions: VehicleOption[] = useMemo(() => ((suppliedAssessment === undefined ? suitabilityQuery.data : suppliedAssessment)?.vehicles || []).map(vehicle => ({ id: vehicle.id, name: vehicle.name })), [suitabilityQuery.data?.vehicles, suppliedAssessment]);
  const personnelQuery = useQuery<PersonOption[]>({
    queryKey: ["partner-capacity-personnel", scope, companyId],
    enabled: operationsMode && !!companyId,
    retry: false,
    queryFn: ({ signal }) => readJson<PersonOption[]>(`/api/admin/operations/partners/${encodeURIComponent(companyId)}/resources/personnel`, signal),
  });
  const people: PersonOption[] = (suppliedAssessment === undefined ? suitabilityQuery.data : suppliedAssessment)?.personnel?.map(p => ({ ...p, role: p.role || undefined })) ||
    (Array.isArray(personnelQuery.data) ? personnelQuery.data : []);
   const assessment = suppliedAssessment === undefined ? suitabilityQuery.data : suppliedAssessment || undefined;
  const statusError = (suitabilityQuery.error as (Error & { status?: number }) | null)?.status;
  const errorMessage = statusError === 403
    ? label(es, "Acceso denegado. La evaluación de cotización requiere permiso de Cotizaciones.", "Access denied. Quote suitability requires Quotes permission.")
    : statusError === 404
      ? label(es, "No se encontró la cotización o el socio.", "Quote or partner was not found.")
      : statusError && statusError >= 500
        ? label(es, "No se pudieron verificar los requisitos técnicos. La disponibilidad no está confirmada.", "Technical prerequisites could not be verified. Availability is not confirmed.")
      : (suitabilityQuery.error as Error | null)?.message || label(es, "No se pudo cargar la evaluación.", "Could not load the assessment.");
  const toggle = (values: string[], value: string, maximum: number, setter: (next: string[]) => void) => {
    if (values.includes(value)) setter(values.filter(item => item !== value));
    else if (values.length < maximum) setter([...values, value]);
  };
  const fmt = (value: string, zone: string) => {
    try { return formatDateTime(value, { timezone: zone, locale: es ? "es" : "en" }); }
    catch { return value; }
  };
  const visibleDimension = (dimension: CapacityDimension): CapacityDimension => lockedWindow
    ? { ...dimension, reasons: dimension.reasons.map(reason => ({ code: reason.code })) }
    : dimension;
  const dimensionRows = assessment ? [
    [label(es, "Aprobación de empresa", "Company approval"), visibleDimension(assessment.companyApproval)],
    [label(es, "Asignación directa", "Direct allocation"), visibleDimension(assessment.methodEligibility.directAllocation)],
    [label(es, "Ofertas", "Bidding"), visibleDimension(assessment.methodEligibility.bidding)],
    [label(es, "Capacidad general", "Generic capacity"), visibleDimension(assessment.genericCapacity)],
    [label(es, "Adecuación a cotización", "Quote suitability"), visibleDimension(assessment.quoteSuitability)],
  ] as Array<[string, CapacityDimension]> : [];
  const supplySummary = (assessment as (CapacityAssessment & { supplySummary?: {
    vehiclesAssessed: number; readyVehicles: number; readyCombinations: number; resolvedPersonnel: number;
    requiredKg: number | null; requiredM3: number | null; requiredPersonnel: number | null;
  } }) | undefined)?.supplySummary;
  const capacityWindow = assessment?.window;
  const refresh = () => { void suitabilityQuery.refetch(); };
  const currentQuote = resolvedQuoteId;
  const isRefreshing = suitabilityQuery.isFetching;
  const staleAssessment = suitabilityQuery.isFetching || suitabilityQuery.isError;
  const windowKey = [companyId, startsLocal, endsLocal, timezone].join("|");
  useEffect(() => {
    if (!onAssessment) return;
    let state: "ready" | "blocked" | "unknown" | "error" | "missing" | "checking" = "checking";
    if (lockedWindow && (!startsLocal || !endsLocal || !timezone || timeError)) state = "missing";
    else if (suitabilityQuery.isError) state = "error";
    else if (suitabilityQuery.isFetching || suitabilityQuery.isLoading) state = "checking";
    else if (assessment && window && assessment.companyId === companyId && assessment.quoteId === resolvedQuoteId &&
      Date.parse(assessment.window.startsAt) === Date.parse(window.from) &&
      Date.parse(assessment.window.endsAt) === Date.parse(window.to)) {
      const dimensions = [assessment.companyApproval, assessment.methodEligibility[assessmentMethod], assessment.genericCapacity, assessment.quoteSuitability];
      state = dimensions.some(dimension => dimension.state === "blocked" || dimension.state === "unavailable")
        ? "blocked"
        : dimensions.every(dimension => dimension.state === "ready") ? "ready" : "unknown";
    } else state = "unknown";
    onAssessment({ state, windowKey });
  }, [onAssessment, lockedWindow, startsLocal, endsLocal, timezone, timeError, suitabilityQuery.isError, suitabilityQuery.isFetching, suitabilityQuery.isLoading, assessment, window, windowKey, companyId, resolvedQuoteId, assessmentMethod]);

  return <section className="space-y-3 rounded-xl border border-[#e4dbe7] bg-white p-3 sm:p-4" aria-label={label(es, "Evaluación preliminar de capacidad", "Preliminary capacity assessment")}>
    <header className="flex flex-wrap items-start justify-between gap-2 border-l-[3px] border-[#ef7521] pl-3">
      <div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-[.17em] text-[#ef7521]">{label(es, "SOLO LECTURA · SIN RESERVA", "READ ONLY · NO HOLDS")}</p>
        <h3 className="mt-0.5 text-base font-semibold text-[#382443]">{label(es, "Capacidad y adecuación", "Capacity & suitability")}</h3>
        <p className="mt-0.5 text-xs text-[#6d6075]">{companyName || companyId}{assessment?.timezone ? ` · ${assessment.timezone}` : ` · ${timezone}`}</p>
      </div>
      {suppliedAssessment === undefined && <Button variant="outline" size="sm" onClick={refresh} disabled={!window || !activeCompanyId} aria-label={label(es, "Actualizar evaluación", "Refresh assessment")}>
        <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`}/>{label(es, "Actualizar", "Refresh")}
      </Button>}
    </header>

    <div className="grid gap-2 sm:grid-cols-[1fr_1fr_1.25fr]">
      <div className="space-y-1"><Label htmlFor={`${fieldId}-start`} className="text-xs">{label(es, "Inicio local", "Local start")}</Label><Input id={`${fieldId}-start`} type="datetime-local" value={startsLocal} readOnly={lockedWindow} onChange={event => { setStartsLocal(event.target.value); clearResourceSelection(); }} className="h-9 text-xs"/></div>
      <div className="space-y-1"><Label htmlFor={`${fieldId}-end`} className="text-xs">{label(es, "Fin local", "Local end")}</Label><Input id={`${fieldId}-end`} type="datetime-local" value={endsLocal} readOnly={lockedWindow} onChange={event => { setEndsLocal(event.target.value); clearResourceSelection(); }} className="h-9 text-xs"/></div>
      {operationsMode && <div className="space-y-1"><Label htmlFor={`${fieldId}-quote`} className="text-xs">{label(es, "Cotización (opcional)", "Quote (optional)")}</Label><Input id={`${fieldId}-quote`} value={quoteId} onChange={event => { setQuoteId(event.target.value); clearResourceSelection(); }} placeholder={label(es, "ID de cotización", "Quote ID")} className="h-9 text-xs"/></div>}
      {!!currentQuote && !lockedWindow && <div className="space-y-1"><Label className="text-xs">{label(es, "Método", "Method")}</Label><PlatformSelect className="h-9 w-full rounded-md border bg-background px-2 text-xs" value={method} onChange={event => setMethod(event.target.value as typeof method)}><option value="directAllocation">{label(es, "Asignación directa", "Direct allocation")}</option><option value="bidding">{label(es, "Ofertas", "Bidding")}</option></PlatformSelect></div>}
    </div>
    <p className="flex items-center gap-1 text-[11px] text-muted-foreground"><Clock3 className="h-3 w-3"/>{label(es, "Horas interpretadas en", "Times interpreted in")} <strong>{timezone || label(es, "Falta zona horaria", "Timezone required")}</strong></p>
    {timeError && <p role="alert" className="text-xs text-destructive">{timeError}</p>}
    {!lockedWindow && <ClockOccurrenceChoice value={occurrence} onChange={value => { setOccurrence(value); clearResourceSelection(); }} es={es}/>}
    {operationsMode && !!currentQuote && <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-950">{label(es, "La solicitud usa el endpoint de cotización y sus permisos. No se usa la evaluación genérica como alternativa.", "This request uses the quote endpoint and its permissions. Generic assessment is not used as a fallback.")}</p>}
     {!!currentQuote && assessment && !lockedWindow && <div className="rounded-md border border-[#e7d9c7] bg-[#fffaf4] p-2.5">
      <div className="flex items-center gap-2 text-xs font-semibold text-[#74451f]"><Truck className="h-3.5 w-3.5"/>{label(es, "Evaluar vehículos y grupo", "Evaluate vehicles and group")} <span className="font-normal text-muted-foreground">({selectedVehicles.length}/6)</span></div>
      <div className="mt-2 grid gap-1 sm:grid-cols-2">{vehicleOptions.map(vehicle => <label key={vehicle.id} className="flex min-w-0 cursor-pointer items-center gap-2 rounded border border-[#eee1d4] bg-white px-2 py-1.5 text-xs">
        <input type="checkbox" className="accent-[#ef7521]" checked={selectedVehicles.includes(vehicle.id)} disabled={!selectedVehicles.includes(vehicle.id) && selectedVehicles.length >= 6} onChange={() => toggle(selectedVehicles, vehicle.id, 6, setSelectedVehicles)}/>
        <span className="truncate">{vehicle.name}</span><span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">{vehicle.id.slice(0, 8)}</span>
      </label>)}</div>
      {operationsMode && <div className="mt-3 border-t border-[#eee1d4] pt-2">
        <p className="mb-1 flex items-center gap-2 text-xs font-semibold text-[#4e2069]"><Users className="h-3.5 w-3.5"/>{label(es, "Personal manual opcional", "Optional manual personnel")} <span className="font-normal text-muted-foreground">({selectedCrew.length}/30)</span></p>
        {personnelQuery.isError && <p className="text-xs text-muted-foreground">{label(es, "No se cargó el directorio; no se pueden seleccionar IDs de personal.", "Directory unavailable; personnel IDs cannot be selected.")}</p>}
        {people.length > 0 && <div className="grid max-h-32 gap-1 overflow-auto sm:grid-cols-2">{people.map(person => {
          const inactive = person.isActive === false || person.retiredIdentity === true;
          return <label key={person.id} className={`flex min-w-0 items-center gap-2 rounded border border-[#e8e1e9] bg-white px-2 py-1.5 text-xs ${inactive ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}>
          <input type="checkbox" className="accent-[#4e2069]" checked={selectedCrew.includes(person.id)} disabled={inactive || (!selectedCrew.includes(person.id) && selectedCrew.length >= 30)} onChange={() => toggle(selectedCrew, person.id, 30, setSelectedCrew)}/>
          <span className="truncate">{person.name}{person.role ? ` · ${person.role}` : ""}</span><span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">{person.id.slice(0, 8)}</span>
        </label>;
        })}</div>}
      </div>}
      {(selectedVehicles.length > 0 || selectedCrew.length > 0) && <p className="mt-2 text-[11px] text-[#6d6075]">{label(es, "La selección envía IDs existentes para revaluar; sin selección se consulta la combinación predeterminada.", "Selected existing IDs are submitted for re-evaluation; with no selection, the default combination is evaluated.")}</p>}
    </div>}

    {suppliedAssessment === null && <p role="status" className="text-sm">{label(es, "No se pudo verificar esta ventana. Revisa horarios y personal en Flotilla y Agenda, y actualiza la propuesta.", "This window could not be verified. Review schedules and personnel in Fleet and Agenda, then refresh the proposal.")}</p>}
    {suppliedAssessment !== undefined && <nav className="flex flex-wrap gap-3 text-xs font-semibold underline" aria-label={label(es, "Configurar recursos", "Configure resources")}>
      <Link href="/mover/dashboard/fleet?tab=availability">{label(es, "Horarios de vehículos", "Vehicle schedules")}</Link>
      <Link href="/mover/dashboard/drivers?tab=availability">{label(es, "Disponibilidad de personal", "Personnel availability")}</Link>
      <Link href="/mover/dashboard/drivers?tab=allocations">{label(es, "Asignar personal", "Allocate personnel")}</Link>
    </nav>}
    {suppliedAssessment === undefined && suitabilityQuery.isLoading && !assessment && <div className="space-y-2 rounded-lg border bg-[#fbf9fb] p-3" aria-label={label(es, "Cargando evaluación", "Loading assessment")}><div className="h-3 w-40 animate-pulse rounded bg-[#e8e1e9]"/><div className="h-8 animate-pulse rounded bg-[#f2edf3]"/><div className="h-8 animate-pulse rounded bg-[#f2edf3]"/></div>}
    {suitabilityQuery.isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e6b4ac] bg-[#fff8f6] p-3 text-xs text-[#8e352c]">
      <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4 shrink-0"/>{errorMessage}{assessment && <span className="font-semibold">{label(es, " · Se conserva la evaluación anterior.", " · Previous assessment retained.")}</span>}</span>
      <Button size="sm" variant="outline" onClick={refresh}>{label(es, "Reintentar", "Retry")}</Button>
    </div>}
    {assessment && <>
      <div className={`flex flex-wrap items-center justify-between gap-2 rounded-md px-2.5 py-2 text-[11px] ${staleAssessment ? "bg-amber-50 text-amber-900" : "bg-[#f7f3f8] text-[#5d5064]"}`}>
        <span className="font-semibold">{staleAssessment
          ? label(es, "Resultado desactualizado · los estados no confirman disponibilidad", "Stale result · states do not confirm availability")
          : label(es, "Evaluación preliminar · no reserva recursos · no es promesa de disponibilidad", "Preliminary assessment · does not hold resources · not an availability promise")}</span>
        <span className="whitespace-nowrap">{isRefreshing ? label(es, "Revisando…", "Rechecking…") : suitabilityQuery.isError ? label(es, "No se pudo actualizar", "Refresh failed") : label(es, "Consultado", "Checked")} · {fmt(assessment.checkedAt, assessment.timezone || timezone)}</span>
      </div>
      {capacityWindow && <p className="text-[11px] text-muted-foreground">{label(es, "Ventana solicitada", "Requested window")}: {fmt(capacityWindow.startsAt, assessment.timezone)} – {fmt(capacityWindow.endsAt, assessment.timezone)} <span className="px-1">·</span>{label(es, "Ventana ocupada", "Occupied window")}: {fmt(capacityWindow.occupiedStartsAt, assessment.timezone)} – {fmt(capacityWindow.occupiedEndsAt, assessment.timezone)}</p>}
      {supplySummary && <div className="rounded-md border border-[#e5dce8] bg-[#fcfafc] p-2.5" data-testid="capacity-supply-summary">
        <p className="mb-2 text-xs font-semibold text-[#382443]">{label(es, "Resumen agregado de capacidad y carga", "Aggregate capacity & load summary")}</p>
        <div className="grid gap-x-4 gap-y-1 text-[11px] sm:grid-cols-2 xl:grid-cols-3">
          <p>{label(es, "Vehículos evaluados", "Vehicles assessed")}: <strong>{supplySummary.vehiclesAssessed}</strong></p>
          <p>{label(es, "Vehículos listos", "Ready vehicles")}: <strong>{supplySummary.readyVehicles}</strong></p>
          <p>{label(es, "Combinaciones listas", "Ready combinations")}: <strong>{supplySummary.readyCombinations}</strong></p>
          <p>{label(es, "Personal resuelto", "Resolved personnel")}: <strong>{supplySummary.resolvedPersonnel}</strong></p>
          <p>{label(es, "Carga requerida", "Required load")}: <strong>{supplySummary.requiredKg == null ? "—" : `${supplySummary.requiredKg.toLocaleString()} kg`}</strong></p>
          <p>{label(es, "Volumen requerido", "Required volume")}: <strong>{supplySummary.requiredM3 == null ? "—" : `${supplySummary.requiredM3.toLocaleString()} m³`}</strong></p>
          <p>{label(es, "Personal requerido", "Personnel required")}: <strong>{supplySummary.requiredPersonnel ?? "—"}</strong></p>
        </div>
        <p className="mt-2 text-[10px] text-[#6d6075]">{label(es, "Solo totales agregados; no se muestran identidades de recursos.", "Aggregate totals only; resource identities are not shown.")}</p>
      </div>}
      {assessment.serviceTimezones && <div className="grid gap-2 text-xs sm:grid-cols-2">
        <p>{label(es, "Origen", "Origin")} · {assessment.serviceTimezones.origin.city} · {assessment.serviceTimezones.origin.timezone}<br/>{fmt(assessment.window.startsAt, assessment.serviceTimezones.origin.timezone)}</p>
        <p>{label(es, "Destino", "Destination")} · {assessment.serviceTimezones.destination.city} · {assessment.serviceTimezones.destination.timezone}<br/>{fmt(assessment.window.endsAt, assessment.serviceTimezones.destination.timezone)}<br/><span className="text-muted-foreground">{label(es, "Fin de la ventana consultada, no cita de entrega.", "End of the queried window, not a delivery appointment.")}</span></p>
      </div>}
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{dimensionRows.map(([title, dimension]) => <Indicator key={title} title={title} dimension={dimension} es={es} stale={staleAssessment}/>)}</div>
      {assessment.sizeFit && <SizeFitSummary fit={assessment.sizeFit} es={es}/>}
      {(!lockedWindow || suppliedAssessment != null) && !!assessment.vehicles.length && <details className="rounded-lg border border-[#e5dce8] bg-white">
        <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-[#382443]">{label(es, "Detalle de vehículos", "Vehicle details")} <span className="ml-1 font-mono text-muted-foreground">{assessment.vehicles.length}</span></summary>
        <div className="divide-y border-t">{assessment.vehicles.map(vehicle => <VehicleRow key={vehicle.id} vehicle={vehicle} es={es} timezone={assessment.timezone} stale={staleAssessment}/>)}</div>
      </details>}
      {(!lockedWindow || suppliedAssessment != null) && !!assessment.combinations.length && <details className="rounded-lg border border-[#e5dce8] bg-white">
        <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-[#382443]">{label(es, "Combinaciones evaluadas", "Evaluated combinations")} <span className="ml-1 font-mono text-muted-foreground">{assessment.combinations.length}</span></summary>
        <div className="space-y-2 border-t p-2">{assessment.combinations.map((combination, index) => <div key={`${combination.vehicleIds.join(",")}-${index}`} className="rounded-md bg-[#fbf9fb] p-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{combination.vehicleIds.map(id => vehicleOptions.find(vehicle => vehicle.id === id)?.name || id.slice(0, 8)).join(" · ") || label(es, "Sin vehículo", "No vehicle")}</span><StateMark state={combination.state} es={es} stale={staleAssessment}/></div>
          {combination.sizeFit && <div className="mt-1"><SizeFitBadge fit={combination.sizeFit} es={es}/></div>}
          {!!combination.roster.length && <p className="mt-1 text-[#62566a]">{combination.roster.map(row => {
            const personName = people.find(person => person.id === row.crewId)?.name || row.crewId.slice(0, 8);
            const vehicleName = row.vehicleId ? vehicleOptions.find(vehicle => vehicle.id === row.vehicleId)?.name || row.vehicleId.slice(0, 8) : label(es, "sin unidad", "unassigned");
            return `${personName} → ${vehicleName} (${row.source})`;
          }).join(" · ")}</p>}
          <ReasonList reasons={combination.reasons || []} es={es}/>
        </div>)}</div>
      </details>}
      {!!assessment.reasons.length && <div className="rounded-lg border border-[#e5dce8] p-2.5"><p className="text-xs font-semibold text-[#382443]">{label(es, "Motivos generales", "General reasons")}</p><ReasonList reasons={lockedWindow ? assessment.reasons.map(reason => ({ code: reason.code })) : assessment.reasons} es={es}/></div>}
    </>}
  </section>;
}

function VehicleRow({ vehicle, es, timezone, stale }: { vehicle: CapacityVehicle; es: boolean; timezone: string; stale: boolean }) {
  const status = vehicle.state;
  return <details className="px-3 py-2">
    <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-xs"><Truck className="h-3.5 w-3.5 text-[#ef7521]"/><span className="font-semibold">{vehicle.name}</span><StateMark state={status} es={es} stale={stale}/>{vehicle.sizeFit && <SizeFitBadge fit={vehicle.sizeFit} es={es}/>}<span className="ml-auto text-muted-foreground">{vehicle.capacityKg ?? "—"} kg · {vehicle.capacityM3 ?? "—"} m³</span></summary>
    <div className="mt-2 grid gap-2 pl-5 sm:grid-cols-2">
      <div><p className="text-[11px] font-semibold">{label(es, "Intervalos disponibles", "Available intervals")}</p>
        {!vehicle.intervals.length ? <p className="text-[11px] text-muted-foreground">—</p> : vehicle.intervals.map((interval, index) => <p key={index} className="text-[11px] text-muted-foreground">{formatDateTime(interval.startsAt, { timezone, locale: es ? "es" : "en" })} – {formatDateTime(interval.endsAt, { timezone, locale: es ? "es" : "en" })}</p>)}
      </div>
      <div><p className="text-[11px] font-semibold">{label(es, "Reservas", "Reservations")}</p>
        {!vehicle.reservations.length ? <p className="text-[11px] text-muted-foreground">—</p> : vehicle.reservations.map((reservation, index) => <p key={index} className="text-[11px] text-muted-foreground">{formatDateTime(reservation.startsAt, { timezone, locale: es ? "es" : "en" })} – {formatDateTime(reservation.endsAt, { timezone, locale: es ? "es" : "en" })} · {reservation.status}</p>)}
      </div>
    </div>
    {!!vehicle.reasons.length && <div className="mt-2 pl-5"><ReasonList reasons={vehicle.reasons} es={es}/></div>}
  </details>;
}

import { PlatformSelect } from "@/components/ui/platform-select";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarDays, Check, ChevronDown, Clock3, History, LockKeyhole, RefreshCw, Search, ShieldCheck, Truck, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { wallClockToUTC as resolveClock } from "@shared/timezone";
import { intervalLabel } from "@shared/quoteDateDisplay";
import { ServiceAllocation } from "@/components/dispatch/ServiceAllocation";

type Lang = "es" | "en";
type Vehicle = { id: string; name: string; registration?: string | null; vehicleType?: string | null; capacity?: string | null; moverProfileId: string; isActive: boolean };
type Window = { id: string; vehicleId: string; startsAt: string; endsAt: string; isAvailable: boolean };
type FleetRow = { vehicle: Vehicle; partner: { id: string; companyName: string; operatingTimezone?: string | null } | null };
type Assignment = { id: string; moverProfileId: string; startsAt: string; endsAt: string; status: string; updatedAt: string; staffingStatus?: "pending" | "staffed"; partner: { companyName: string; operatingTimezone?: string | null } | null; vehicles: Array<{ vehicle: Vehicle; reservation?: { status: string } | null }> };
type DispatchDetail = { quote: { sourcingRequired?: boolean; workflowMode: string; workflowStatus: string; priceProposalAmount?: string | null; priceProposalVersion?: number; priceProposalCurrency?: string | null; priceProposalNote?: string | null; priceClientResponse?: string | null; priceClientChangeRequest?: string | null }; assignments: Assignment[] };
type SourcingWindow = { current: { id: string; status: string; moverProfileId: string; startsAt: string; endsAt: string; timezone: string; validUntil: string; packet?: { vehicleValidation?: { vehicleIds?: string[] } } } | null; issue: string | null };

const copy = {
  es: { title: "Planificación de despacho", sub: "Selecciona fecha, disponibilidad, flota y equipo después de que el cliente acepte la propuesta.", dispatch: "Operación", plan: "Planificación de despacho", window: "Ventana operativa", morning: "Mañana · 08:00–13:00", afternoon: "Tarde · 13:00–18:00", search: "Buscar vehículo o matrícula", available: "Vehículos disponibles", partner: "Mover", choose: "Selecciona vehículos de un solo Mover", propose: "Proponer asignación", locked: "La selección bloqueará inventario temporalmente hasta la respuesta del Mover.", acceptanceRequired: "La asignación estará disponible cuando el cliente acepte la propuesta comercial vigente.", history: "Historial de asignaciones", noHistory: "Aún no hay asignaciones", cancel: "Cancelar", conflict: "Conflicto de disponibilidad", response: "Respuesta del Mover", noVehicles: "No hay vehículos para esta ventana.", success: "Operación actualizada", error: "No se pudo completar la operación" },
  en: { title: "Dispatch planning", sub: "Select service time, availability, fleet, and crew after the customer accepts the proposal.", dispatch: "Operations", plan: "Dispatch planning", window: "Operating window", morning: "Morning · 08:00–13:00", afternoon: "Afternoon · 13:00–18:00", search: "Search vehicle or registration", available: "Available vehicles", partner: "Mover", choose: "Select vehicles from one Mover", propose: "Propose assignment", locked: "Selection will temporarily lock inventory until the Mover responds.", acceptanceRequired: "Assignment becomes available after the customer accepts the current commercial proposal.", history: "Assignment history", noHistory: "No assignments yet", cancel: "Cancel", conflict: "Availability conflict", response: "Mover response", noVehicles: "No vehicles for this window.", success: "Operation updated", error: "Operation could not be completed" },
};
const statusLabels: Record<string, { es: string; en: string }> = {
  solicited: { es: "Solicitado", en: "Solicited" },
  price_awaiting_client: { es: "Esperando precio", en: "Awaiting price" },
  dispatch_planning: { es: "Planificación", en: "Planning" },
  assignment_pending_partner: { es: "Esperando Mover", en: "Awaiting Mover" },
  confirmed: { es: "Confirmado", en: "Confirmed" },
  scheduled: { es: "Programado", en: "Scheduled" },
  in_progress: { es: "En curso", en: "In progress" },
  completed: { es: "Completado", en: "Completed" },
  cancelled: { es: "Cancelado", en: "Cancelled" },
};
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", headers: { "Content-Type": "application/json" }, ...init });
   if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => null))?.message || "Dispatch operation failed"), { status: res.status });
  return res.json();
}

function isoRange(date: string, period: "morning" | "afternoon", timezone: string) {
  const [start, end] = period === "morning" ? ["08:00", "13:00"] : ["13:00", "18:00"];
  return { startsAt: resolveClock(`${date}T${start}`, timezone).toISOString(), endsAt: resolveClock(`${date}T${end}`, timezone).toISOString() };
}
function savedProposal(quoteId: string): Record<string, unknown> | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(`dispatch-proposal-retry:${quoteId}`) || "null");
    return saved?.quoteId === quoteId && typeof saved.body?.key === "string" ? saved.body : null;
  } catch { return null; }
}

export function AdminDispatchConsole({ quoteId, quote, lang, embedded = false, serviceContext = false }: { quoteId: string; quote: { workflowMode?: string | null; workflowStatus?: string | null; requiredCount?: number; priceProposalAmount?: string | null; priceProposalCurrency?: string | null; priceProposalNote?: string | null; priceClientResponse?: string | null; priceClientChangeRequest?: string | null; suggestedPrice?: string | null }; lang: Lang; embedded?: boolean; serviceContext?: boolean }) {
  const t = copy[lang];
  const qc = useQueryClient();
  const { toast } = useToast();
  const [requestedDate, setDate] = useState("");
  const [period, setPeriod] = useState<"morning" | "afternoon">("morning");
  const [search, setSearch] = useState("");
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [pendingProposal, setPendingProposal] = useState<Record<string, unknown> | null>(() => savedProposal(quoteId));
  const rememberProposal = (body: Record<string, unknown> | null) => {
    setPendingProposal(body);
    try {
      if (body) sessionStorage.setItem(`dispatch-proposal-retry:${quoteId}`, JSON.stringify({ quoteId, body }));
      else sessionStorage.removeItem(`dispatch-proposal-retry:${quoteId}`);
    } catch { /* Keep the exact in-memory payload when browser storage is unavailable. */ }
  };
  const quoteIdRef = useRef(quoteId);
  quoteIdRef.current = quoteId;

  const detail = useQuery<DispatchDetail>({ queryKey: [`/api/admin/dispatch/quotes/${quoteId}/detail`], refetchOnMount: "always", queryFn: () => api(`/api/admin/dispatch/quotes/${quoteId}/detail`) });
  const sourcingRequired = detail.data?.quote.sourcingRequired === true;
  const sourcing = useQuery<SourcingWindow>({
    queryKey: ["/api/admin/quotes", quoteId, "sourcing"], enabled: sourcingRequired,
    queryFn: ({ signal }) => api(`/api/admin/quotes/${quoteId}/sourcing`, { signal }),
  });
  const acceptedSource = sourcingRequired && !sourcing.isError && !sourcing.data?.issue &&
    sourcing.data?.current?.status === "accepted" && new Date(sourcing.data.current.validUntil).getTime() > Date.now()
    ? sourcing.data.current : null;
  // The source date is display-only here; sourced searches always use its exact
  // instants below, never convert the accepted interval into a half-day slot.
  const date = sourcingRequired ? acceptedSource?.startsAt.slice(0, 10) || "" : requestedDate;
  const fleet = useQuery<FleetRow[]>({ queryKey: ["/api/admin/dispatch/fleet"], queryFn: () => api("/api/admin/dispatch/fleet") });
  const assignments = detail.data?.assignments || [];
  const activeAssignment = assignments.find(a => ["proposed", "accepted"].includes(a.status));
  const selectedFleetRow = (fleet.data || []).find(row => row.vehicle.moverProfileId === partnerId);
  const rangeTimezone = acceptedSource?.timezone || selectedFleetRow?.partner?.operatingTimezone || "America/Mexico_City";
  const range = sourcingRequired ? acceptedSource ? { startsAt: acceptedSource.startsAt, endsAt: acceptedSource.endsAt } : null
    : date ? isoRange(date, period, rangeTimezone) : null;
  useEffect(() => {
    setPartnerId(null); setSelected([]);
  }, [sourcingRequired, acceptedSource?.id, acceptedSource?.startsAt, acceptedSource?.endsAt]);
  // Group equal zones to avoid one request per unit/company. Before selecting
  // a partner, every unit must be searched in its own local period.
  const searchWindows = useMemo(() => {
    if (sourcingRequired) {
      if (!acceptedSource) return [];
      return [{ timezone: acceptedSource.timezone, startsAt: acceptedSource.startsAt, endsAt: acceptedSource.endsAt,
        vehicleIds: (fleet.data || []).filter(row => row.vehicle.isActive &&
          row.vehicle.moverProfileId === acceptedSource.moverProfileId &&
          (!acceptedSource.packet?.vehicleValidation?.vehicleIds || acceptedSource.packet.vehicleValidation.vehicleIds.includes(row.vehicle.id))).map(row => row.vehicle.id) }];
    }
    if (!date) return [];
    const groups = new Map<string, string[]>();
    for (const row of fleet.data || []) {
      if (!row.vehicle.isActive) continue;
      const timezone = row.partner?.operatingTimezone || "America/Mexico_City";
      const ids = groups.get(timezone) || [];
      ids.push(row.vehicle.id); groups.set(timezone, ids);
    }
    return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([timezone, vehicleIds]) => ({
      timezone, vehicleIds, ...isoRange(date, period, timezone),
    }));
  }, [date, period, fleet.data, sourcingRequired, acceptedSource]);
  const availability = useQuery<Window[]>({
    queryKey: ["/api/admin/dispatch/availability/search", searchWindows],
    enabled: searchWindows.length > 0,
    queryFn: async ({ signal }) => (await Promise.all(searchWindows.map(async window => {
      const rows = await api<Window[]>(`/api/admin/dispatch/availability/search?startsAt=${encodeURIComponent(window.startsAt)}&endsAt=${encodeURIComponent(window.endsAt)}`, { signal });
      return rows.filter(row => window.vehicleIds.includes(row.vehicleId));
    }))).flat(),
  });
  const available = useMemo(() => {
    const ids = new Set((availability.data || []).filter(w => w.isAvailable).map(w => w.vehicleId));
    const permitted = new Set(searchWindows.flatMap(window => window.vehicleIds));
    return (fleet.data || []).filter(row => row.vehicle.isActive && ids.has(row.vehicle.id) && permitted.has(row.vehicle.id) && (!search || `${row.vehicle.name} ${row.vehicle.registration || ""}`.toLowerCase().includes(search.toLowerCase())));
  }, [availability.data, fleet.data, search, searchWindows]);
  const grouped = useMemo(() => available.reduce<Record<string, FleetRow[]>>((acc, row) => { const key = row.partner?.id || row.vehicle.moverProfileId; (acc[key] ||= []).push(row); return acc; }, {}), [available]);
  useEffect(() => { setDate(""); setPartnerId(null); setSelected([]); setPendingProposal(savedProposal(quoteId)); setError(""); }, [quoteId]);
  const customerAccepted = serviceContext || (detail.data?.quote.priceClientResponse ?? quote.priceClientResponse) === "accepted";
  const planning = quote.workflowStatus === "dispatch_planning" || quote.workflowStatus === "assignment_pending_partner";

  const mutation = useMutation({
    mutationFn: async ({ kind, body, id }: { kind: "assignment" | "cancel"; body?: unknown; id?: string }) => {
      if (kind === "cancel") return api(`/api/admin/dispatch/assignments/${id}/cancel`, { method: "POST" });
      return api(`/api/admin/dispatch/quotes/${quoteId}/assignments`, { method: "POST", body: JSON.stringify(body) });
    },
    onMutate: () => ({ quoteId }),
    onSuccess: (_, __, context) => { if (context?.quoteId !== quoteIdRef.current) return; setError(""); rememberProposal(null); qc.invalidateQueries({ queryKey: [`/api/admin/dispatch/quotes/${quoteId}/detail`] }); qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }); qc.invalidateQueries({ queryKey: ["/api/admin/quotes", quoteId, "sourcing"] }); qc.invalidateQueries({ queryKey: ["/api/admin/dispatch/availability/search"] }); qc.invalidateQueries({ queryKey: ["/api/admin/services"] }); qc.invalidateQueries({ predicate: q => typeof q.queryKey[0] === "string" && q.queryKey[0].startsWith("/api/admin/services/") }); toast({ title: t.success }); },
    onError: (e: Error & { status?: number }, _, context) => { if (context?.quoteId !== quoteIdRef.current) return; if (e.status && e.status < 500 && e.status !== 408) rememberProposal(null); setError(e.message); toast({ title: t.error, description: e.message, variant: "destructive" }); },
  });
  const toggleVehicle = (row: FleetRow) => {
    const id = row.vehicle.id;
    if (partnerId && partnerId !== row.vehicle.moverProfileId) return;
    setSelected(current => {
      const next = current.includes(id) ? current.filter(x => x !== id) : [...current, id];
      setPartnerId(next.length ? row.vehicle.moverProfileId : null);
      return next;
    });
  };
  const propose = () => {
    if (pendingProposal) { mutation.mutate({ kind: "assignment", body: pendingProposal }); return; }
    if (!range || !partnerId || selected.length === 0) return;
    const body = { key: crypto.randomUUID(), moverProfileId: partnerId, vehicleIds: [...selected], ...range };
    rememberProposal(body);
    mutation.mutate({ kind: "assignment", body });
  };

  return <section className="space-y-4" data-testid="dispatch-console">
    {!embedded && <div className="rounded-xl border border-[#d9c8e4] bg-[linear-gradient(110deg,#24132f,#3d1e4a)] px-5 py-4 text-white shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-[#f6a36c]"><Truck className="h-4 w-4" />{t.dispatch}</div><h2 className="mt-1 text-xl font-semibold">{t.title}</h2><p className="text-sm text-white/70">{t.sub}</p></div>
        <Badge className="border border-white/20 bg-white/10 text-white">{statusLabels[quote.workflowStatus || ""]?.[lang] || quote.workflowStatus || t.dispatch}</Badge>
      </div>
    </div>}
    {detail.isError && <p role="alert">{detail.error.message}</p>}
    {activeAssignment && <p role="status" className="rounded-lg border p-3 text-sm">{lang === "es" ? "Ya existe una asignación. Revisa sus unidades y plantilla abajo; no se creará otra. Si espera aceptación, el Mover debe responder en su empresa." : "An assignment already exists. Review its vehicles and roster below; another will not be created. If awaiting acceptance, the Mover must respond in its company workspace."}</p>}
    {!activeAssignment && <fieldset disabled={mutation.isPending || !!pendingProposal || detail.isError || !detail.data}>
    <div>
      <Card className="border-[#eadfd5]">
        <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><CalendarDays className="h-4 w-4 text-[#ef7521]" />{t.plan}</CardTitle><CardDescription>{t.window} — ISO boundaries are sent to the dispatch service.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {sourcingRequired ? <div className="rounded-lg border border-[#d9c8e4] bg-[#faf6fc] p-3 text-sm" data-testid="dispatch-sourcing-window">
            <p className="font-semibold">{lang === "es" ? "Ventana aceptada del Mover" : "Accepted Mover window"}</p>
            <p>{lang === "es" ? "La búsqueda y asignación usarán exactamente esta ventana y este Mover. La plantilla se completa por separado en Asignación por servicio." : "Vehicle search and assignment use this exact window and Mover. Complete staffing separately in Service allocation."}</p>
            {!acceptedSource && <p role="alert" className="mt-2 text-amber-900">{sourcing.isLoading
              ? (lang === "es" ? "Verificando propuesta…" : "Verifying proposal…")
              : (lang === "es" ? "No se puede planificar: revisa la aceptación y vigencia del Mover con Comercial / Operaciones." : "Planning is unavailable: review Mover acceptance and validity with Commercial / Operations.")}</p>}
            {sourcing.isError && <Button variant="outline" onClick={() => sourcing.refetch()}>{lang === "es" ? "Reintentar" : "Retry"}</Button>}
          </div> : <div className="grid gap-3 sm:grid-cols-2"><div><Label htmlFor="dispatch-date">{lang === "es" ? "Fecha" : "Date"}</Label><Input id="dispatch-date" data-testid="dispatch-date-input" type="date" value={date} onChange={e => { setDate(e.target.value); setSelected([]); setPartnerId(null); }} className="mt-1" /></div><div><Label htmlFor="dispatch-period">{t.window}</Label><PlatformSelect id="dispatch-period" data-testid="dispatch-period-select" value={period} onChange={e => { setPeriod(e.target.value as "morning" | "afternoon"); setSelected([]); }} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="morning">{t.morning}</option><option value="afternoon">{t.afternoon}</option></PlatformSelect></div></div>}
          <div className="rounded-lg bg-[#faf6f1] p-3 text-xs text-[#6e625b]"><Clock3 className="mr-1 inline h-3.5 w-3.5" />{range ? `${new Intl.DateTimeFormat(lang === "es" ? "es-MX" : "en-US", { timeZone: rangeTimezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(range.startsAt))} → ${new Intl.DateTimeFormat(lang === "es" ? "es-MX" : "en-US", { timeZone: rangeTimezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(range.endsAt))} · ${rangeTimezone}` : (lang === "es" ? "Elige una fecha para buscar inventario." : "Choose a date to search inventory.")}</div>
           {!customerAccepted && <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><LockKeyhole className="h-4 w-4" />{t.acceptanceRequired}</div>}
           {customerAccepted && planning && <div className="flex items-center gap-2 rounded-lg border border-[#d6eadb] bg-[#f1faf3] p-3 text-sm text-[#245c35]"><ShieldCheck className="h-4 w-4" />{t.locked}</div>}
        </CardContent>
      </Card>
    </div>
    <Card className="border-[#eadfd5]">
      <CardHeader className="pb-3"><div className="flex flex-wrap items-center justify-between gap-3"><div><CardTitle className="flex items-center gap-2 text-base"><Search className="h-4 w-4 text-[#ef7521]" />{t.available}</CardTitle><CardDescription>{t.choose}</CardDescription></div><div className="relative w-full sm:w-64"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" /><Input aria-label={t.search} placeholder={t.search} value={search} onChange={e => setSearch(e.target.value)} className="pl-9" data-testid="dispatch-vehicle-search" /></div></div></CardHeader>
      <CardContent>
        {!date ? <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{lang === "es" ? "Selecciona fecha y ventana para consultar flota." : "Select a date and window to query the fleet."}</div> : availability.isLoading ? <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><RefreshCw className="h-4 w-4 animate-spin" />{lang === "es" ? "Consultando inventario..." : "Checking inventory..."}</div> : Object.keys(grouped).length === 0 ? <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{t.noVehicles}</div> : <div className="space-y-3">
          {Object.entries(grouped).map(([key, rows]) => { const partner = rows[0].partner; const locked = !!partnerId && partnerId !== rows[0].vehicle.moverProfileId; return <div key={key} className={`rounded-lg border ${locked ? "opacity-45" : "border-[#e5d9cf]"}`}><div className="flex items-center justify-between border-b bg-[#fcfaf8] px-3 py-2"><span className="text-sm font-semibold">{partner?.companyName || t.partner}</span><Badge variant="outline">{rows.length} {lang === "es" ? "disponibles" : "available"}</Badge></div><div className="grid gap-2 p-2 md:grid-cols-2">{rows.map(row => <button type="button" key={row.vehicle.id} disabled={locked} onClick={() => toggleVehicle(row)} data-testid={`dispatch-vehicle-${row.vehicle.id}`} className={`flex items-center justify-between rounded-md border px-3 py-2 text-left transition-colors ${selected.includes(row.vehicle.id) ? "border-[#ef7521] bg-[#fff3e9]" : "border-transparent bg-[#f8f7f5] hover:border-[#ef7521]"}`}><span className="flex items-center gap-2"><span className={`flex h-7 w-7 items-center justify-center rounded-full ${selected.includes(row.vehicle.id) ? "bg-[#ef7521] text-white" : "bg-[#eadfd5] text-[#493d35]"}`}>{selected.includes(row.vehicle.id) ? <Check className="h-4 w-4" /> : <Truck className="h-4 w-4" />}</span><span><span className="block text-sm font-medium">{row.vehicle.name}</span><span className="block text-xs text-muted-foreground">{row.vehicle.registration || row.vehicle.vehicleType || "—"}{row.vehicle.capacity ? ` · ${row.vehicle.capacity}` : ""}</span></span></span><ChevronDown className="h-4 w-4 -rotate-90 text-muted-foreground" /></button>)}</div></div> })}
        </div>}
          {!!selected.length && <p className="mt-4 rounded-lg border border-dashed p-3 text-sm text-muted-foreground">{lang === "es" ? "La asignación guarda las unidades seleccionadas. Operaciones y el Mover completan la plantilla después en Asignación por servicio." : "The assignment saves the exact selected units. Operations and the Mover complete the roster later in Service allocation."}</p>}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-4"><span className="text-sm text-muted-foreground">{selected.length} {lang === "es" ? "vehículos seleccionados" : "vehicles selected"}</span><Button onClick={propose} disabled={!customerAccepted || !range || !partnerId || selected.length === 0 || mutation.isPending} data-testid="dispatch-propose-assignment"><LockKeyhole className="mr-2 h-4 w-4" />{t.propose}</Button></div>
      </CardContent>
    </Card>
    </fieldset>}
    {pendingProposal && !mutation.isPending && <div role="status" className="space-y-2 rounded-lg border border-amber-300 p-3 text-sm"><p>{lang === "es" ? "Resultado sin confirmar. Reintenta exactamente el comando guardado; no cambies sus recursos mientras se resuelve." : "Unconfirmed outcome. Retry the exact saved command; do not change its resources until resolved."}</p><Button variant="outline" onClick={propose}>{lang === "es" ? "Reintentar asignación" : "Retry assignment"}</Button></div>}
    {error && <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span><strong>{t.conflict}:</strong> {error}</span></div>}
    <Card className="border-[#eadfd5]"><CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><History className="h-4 w-4 text-[#ef7521]" />{t.history}</CardTitle></CardHeader><CardContent className="space-y-3">{assignments.length === 0 ? <p className="text-sm text-muted-foreground">{t.noHistory}</p> : assignments.map(a => <article key={a.id} className="rounded-lg border bg-[#fcfaf8] p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap items-center gap-2 text-sm font-semibold">{a.partner?.companyName || t.partner}<Badge variant="outline">{a.status}</Badge></div>{a.status === "proposed" && <Button variant="outline" size="sm" onClick={() => mutation.mutate({ kind: "cancel", id: a.id })} disabled={mutation.isPending} data-testid={`dispatch-cancel-${a.id}`}><X className="mr-1 h-3.5 w-3.5" />{t.cancel}</Button>}</div><p className="mt-1 text-xs text-muted-foreground">{lang === "es" ? "Intervalo de recursos (zona operativa)" : "Resource interval (operating timezone)"}: {intervalLabel(a.startsAt, a.endsAt, a.partner?.operatingTimezone || (fleet.data || []).find(row => row.vehicle.moverProfileId === a.moverProfileId)?.partner?.operatingTimezone, lang)} · {a.vehicles?.map(v => v.vehicle.name).join(", ")}</p><ServiceAllocation assignmentId={a.id} companyId={(fleet.data || []).find(row => row.vehicle.moverProfileId === a.moverProfileId)?.partner?.id || a.moverProfileId} admin lang={lang} /></article>)}</CardContent></Card>
  </section>;
}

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
import type { Disambiguation } from "@shared/cityTime";
import { ClockOccurrenceChoice } from "@/components/quote/ClockOccurrenceChoice";
import { intervalLabel } from "@shared/quoteDateDisplay";

type Lang = "es" | "en";
type Vehicle = { id: string; name: string; registration?: string | null; vehicleType?: string | null; capacity?: string | null; moverProfileId: string; isActive: boolean };
type Window = { id: string; vehicleId: string; startsAt: string; endsAt: string; isAvailable: boolean };
type FleetRow = { vehicle: Vehicle; partner: { id: string; companyName: string; operatingTimezone?: string | null } | null };
type SafePerson = { id: string; name: string; role?: string | null; identityKind?: string; isActive: boolean };
type RosterEntry = { crewId: string; vehicleId: string | null; source: "manual" | "regular" | "temporary" };
type Assignment = { id: string; moverProfileId: string; startsAt: string; endsAt: string; status: string; updatedAt: string; crewCountRequired?: number; requiredCount?: number; personnel?: RosterEntry[]; staffingStatus?: "pending" | "staffed"; responseNote?: string | null; partner: { companyName: string; operatingTimezone?: string | null } | null; vehicles: Array<{ vehicle: Vehicle; reservation?: { status: string } | null }> };
type DispatchDetail = { quote: { sourcingRequired?: boolean; workflowMode: string; workflowStatus: string; requiredCrewCount?: number; priceProposalAmount?: string | null; priceProposalVersion?: number; priceProposalCurrency?: string | null; priceProposalNote?: string | null; priceClientResponse?: string | null; priceClientChangeRequest?: string | null }; assignments: Assignment[] };
type SourcingWindow = { current: { id: string; status: string; moverProfileId: string; startsAt: string; endsAt: string; timezone: string; validUntil: string } | null; issue: string | null };
type PersonnelPreview = { roster: RosterEntry[]; personnel: SafePerson[]; staffingStatus: "pending" | "staffed"; conflicts: string[] };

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
const EMPTY_ROSTER_SENTINEL = "__explicit_empty_roster__";

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", headers: { "Content-Type": "application/json" }, ...init });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.message || "Dispatch operation failed");
  return res.json();
}

function isoRange(date: string, period: "morning" | "afternoon", timezone: string) {
  const [start, end] = period === "morning" ? ["08:00", "13:00"] : ["13:00", "18:00"];
  return { startsAt: resolveClock(`${date}T${start}`, timezone).toISOString(), endsAt: resolveClock(`${date}T${end}`, timezone).toISOString() };
}

export function AdminDispatchConsole({ quoteId, quote, lang }: { quoteId: string; quote: { workflowMode?: string | null; workflowStatus?: string | null; requiredCount?: number; priceProposalAmount?: string | null; priceProposalCurrency?: string | null; priceProposalNote?: string | null; priceClientResponse?: string | null; priceClientChangeRequest?: string | null; suggestedPrice?: string | null }; lang: Lang }) {
  const t = copy[lang];
  const qc = useQueryClient();
  const { toast } = useToast();
  const [requestedDate, setDate] = useState("");
  const [period, setPeriod] = useState<"morning" | "afternoon">("morning");
  const [search, setSearch] = useState("");
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [manualRoster, setManualRoster] = useState(false);
  const [selectedCrewIds, setSelectedCrewIds] = useState<string[]>([]);
  const [previewResult, setPreviewResult] = useState<(PersonnelPreview & { requestSignature: string }) | null>(null);
  const [editingRosterId, setEditingRosterId] = useState("");
  const [replacementCrewIds, setReplacementCrewIds] = useState<string[]>([]);
  const [replacementDates, setReplacementDates] = useState({ startsAt: "", endsAt: "", reason: "" });
  const [clockOccurrence, setClockOccurrence] = useState<Disambiguation | undefined>();
  const wallClockToUTC = (value: string, zone: string) => resolveClock(value, zone, clockOccurrence);
  const [error, setError] = useState("");
  const quoteIdRef = useRef(quoteId);
  quoteIdRef.current = quoteId;

  const detail = useQuery<DispatchDetail>({ queryKey: [`/api/admin/dispatch/quotes/${quoteId}/detail`], queryFn: () => api(`/api/admin/dispatch/quotes/${quoteId}/detail`) });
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
  const assignments = (detail.data?.assignments || []).map(assignment => ({ ...assignment, requiredCount: assignment.crewCountRequired }));
  const editingAssignment = assignments.find(assignment => assignment.id === editingRosterId);
  const editingRosterRef = useRef(editingRosterId);
  editingRosterRef.current = editingRosterId;
  useEffect(() => {
    if (editingAssignment?.crewCountRequired === 0 && replacementCrewIds.length === 0) setReplacementCrewIds([EMPTY_ROSTER_SENTINEL]);
  }, [editingAssignment?.id, editingAssignment?.crewCountRequired, replacementCrewIds.length]);
  const selectedFleetRow = (fleet.data || []).find(row => row.vehicle.moverProfileId === partnerId);
  const rangeTimezone = acceptedSource?.timezone || selectedFleetRow?.partner?.operatingTimezone || "America/Mexico_City";
  const range = sourcingRequired ? acceptedSource ? { startsAt: acceptedSource.startsAt, endsAt: acceptedSource.endsAt } : null
    : date ? isoRange(date, period, rangeTimezone) : null;
  useEffect(() => {
    setPartnerId(null); setSelected([]); setSelectedCrewIds([]); setPreviewResult(null);
  }, [sourcingRequired, acceptedSource?.id, acceptedSource?.startsAt, acceptedSource?.endsAt]);
  // Group equal zones to avoid one request per unit/company. Before selecting
  // a partner, every unit must be searched in its own local period.
  const searchWindows = useMemo(() => {
    if (sourcingRequired) {
      if (!acceptedSource) return [];
      return [{ timezone: acceptedSource.timezone, startsAt: acceptedSource.startsAt, endsAt: acceptedSource.endsAt,
        vehicleIds: (fleet.data || []).filter(row => row.vehicle.isActive &&
          row.vehicle.moverProfileId === acceptedSource.moverProfileId).map(row => row.vehicle.id) }];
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
    return (fleet.data || []).filter(row => row.vehicle.isActive && ids.has(row.vehicle.id) && (!search || `${row.vehicle.name} ${row.vehicle.registration || ""}`.toLowerCase().includes(search.toLowerCase())));
  }, [availability.data, fleet.data, search]);
  const personnelCompanyId = editingAssignment
    ? (fleet.data || []).find(row => row.vehicle.moverProfileId === editingAssignment.moverProfileId)?.partner?.id || editingAssignment.moverProfileId
    : available.find(row => row.vehicle.moverProfileId === partnerId)?.partner?.id || partnerId;
  const personnel = useQuery<SafePerson[]>({ queryKey: ["/api/admin/dispatch/personnel", personnelCompanyId], queryFn: () => api(`/api/admin/dispatch/personnel?companyId=${encodeURIComponent(personnelCompanyId!)}`), enabled: !!personnelCompanyId });
  const grouped = useMemo(() => available.reduce<Record<string, FleetRow[]>>((acc, row) => { const key = row.partner?.id || row.vehicle.moverProfileId; (acc[key] ||= []).push(row); return acc; }, {}), [available]);
  const requiredCrewCount = detail.data?.quote.requiredCrewCount ?? null;
  const previewSignature = JSON.stringify([partnerId, selected, range?.startsAt, range?.endsAt, manualRoster, selectedCrewIds, requiredCrewCount]);
  const previewSignatureRef = useRef(previewSignature);
  previewSignatureRef.current = previewSignature;
  useEffect(() => { setPreviewResult(null); }, [previewSignature]);
  useEffect(() => { setDate(""); setPartnerId(null); setSelected([]); setSelectedCrewIds([]); setManualRoster(false); setPreviewResult(null); setEditingRosterId(""); setReplacementCrewIds([]); setReplacementDates({ startsAt: "", endsAt: "", reason: "" }); setError(""); }, [quoteId]);
  const customerAccepted = (detail.data?.quote.priceClientResponse ?? quote.priceClientResponse) === "accepted";
  const planning = quote.workflowStatus === "dispatch_planning" || quote.workflowStatus === "assignment_pending_partner";

  const mutation = useMutation({
    mutationFn: async ({ kind, body, id }: { kind: "assignment" | "cancel"; body?: unknown; id?: string }) => {
      if (kind === "cancel") return api(`/api/admin/dispatch/assignments/${id}/cancel`, { method: "POST" });
      return api(`/api/admin/dispatch/quotes/${quoteId}/assignments`, { method: "POST", body: JSON.stringify(body) });
    },
    onMutate: () => ({ quoteId }),
    onSuccess: (_, __, context) => { if (context?.quoteId !== quoteIdRef.current) return; setError(""); qc.invalidateQueries({ queryKey: [`/api/admin/dispatch/quotes/${quoteId}/detail`] }); qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }); qc.invalidateQueries({ queryKey: ["/api/admin/services"] }); qc.invalidateQueries({ predicate: q => typeof q.queryKey[0] === "string" && q.queryKey[0].startsWith("/api/admin/services/") }); toast({ title: t.success }); },
    onError: (e: Error, _, context) => { if (context?.quoteId !== quoteIdRef.current) return; setError(e.message); toast({ title: t.error, description: e.message, variant: "destructive" }); },
  });
  const previewMutation = useMutation({
    mutationFn: () => {
      if (!range || !partnerId || selected.length === 0) throw new Error(lang === "es" ? "Selecciona fecha, Mover y unidades." : "Choose a date, Mover, and vehicles.");
      return api<PersonnelPreview>("/api/admin/dispatch/personnel/preview", { method: "POST", body: JSON.stringify({ quoteId, moverProfileId: partnerId, vehicleIds: selected, ...range, ...(manualRoster ? { crewIds: selectedCrewIds } : {}) }) });
    },
    onMutate: () => ({ signature: previewSignature, quoteId }),
    onSuccess: (data, _, context) => { if (context?.quoteId !== quoteIdRef.current || context.signature !== previewSignatureRef.current) return; setPreviewResult({ ...data, requestSignature: context.signature }); setError(""); },
    onError: (e: Error, _, context) => { if (context?.quoteId === quoteIdRef.current && context.signature === previewSignatureRef.current) setError(e.message); },
  });
  const rosterMutation = useMutation({
    mutationFn: ({ assignment, crewIds }: { assignment: Assignment; crewIds: string[] }) => {
      const assignmentTimezone = (fleet.data || []).find(row => row.vehicle.moverProfileId === assignment.moverProfileId)?.partner?.operatingTimezone || assignment.partner?.operatingTimezone || "America/Mexico_City";
      return api(`/api/admin/dispatch/assignments/${assignment.id}/personnel`, { method: "POST", body: JSON.stringify({ crewIds: crewIds.filter(id => id !== EMPTY_ROSTER_SENTINEL), ...(replacementDates.startsAt ? { startsAt: wallClockToUTC(replacementDates.startsAt, assignmentTimezone).toISOString() } : {}), ...(replacementDates.endsAt ? { endsAt: wallClockToUTC(replacementDates.endsAt, assignmentTimezone).toISOString() } : {}), reason: replacementDates.reason.trim(), expectedUpdatedAt: assignment.updatedAt }) });
    },
    onMutate: variables => ({ quoteId, assignmentId: variables.assignment.id }),
    onSuccess: (_, __, context) => { if (context?.quoteId !== quoteIdRef.current || context.assignmentId !== editingRosterRef.current) return; setEditingRosterId(""); setReplacementCrewIds([]); setReplacementDates({ startsAt: "", endsAt: "", reason: "" }); qc.invalidateQueries({ queryKey: [`/api/admin/dispatch/quotes/${quoteId}/detail`] }); qc.invalidateQueries({ predicate: q => typeof q.queryKey[0] === "string" && q.queryKey[0].startsWith("/api/admin/services") }); toast({ title: lang === "es" ? "Personal actualizado" : "Personnel updated" }); },
    onError: (e: Error, _, context) => { if (context?.quoteId !== quoteIdRef.current || context.assignmentId !== editingRosterRef.current) return; setError(e.message); toast({ title: t.error, description: e.message, variant: "destructive" }); },
  });

  const toggleVehicle = (row: FleetRow) => {
    const id = row.vehicle.id;
    if (partnerId && partnerId !== row.vehicle.moverProfileId) return;
    setPreviewResult(null);
    setSelectedCrewIds([]);
    setSelected(current => {
      const next = current.includes(id) ? current.filter(x => x !== id) : [...current, id];
      setPartnerId(next.length ? row.vehicle.moverProfileId : null);
      return next;
    });
  };
  const propose = () => {
    if (!range || !partnerId || selected.length === 0) return;
    if (!previewResult || previewResult.requestSignature !== previewSignature || previewResult.conflicts.length) return;
    if (manualRoster && selectedCrewIds.length === 0 && requiredCrewCount !== 0) return;
    mutation.mutate({ kind: "assignment", body: { moverProfileId: partnerId, vehicleIds: selected, ...range, expectedRoster: previewResult.roster, ...(manualRoster ? { crewIds: selectedCrewIds } : {}) } });
  };

  return <section className="space-y-4" data-testid="dispatch-console">
    <ClockOccurrenceChoice value={clockOccurrence} onChange={setClockOccurrence} es={lang === "es"} />
    <div className="rounded-xl border border-[#d9c8e4] bg-[linear-gradient(110deg,#24132f,#3d1e4a)] px-5 py-4 text-white shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-[#f6a36c]"><Truck className="h-4 w-4" />{t.dispatch}</div><h2 className="mt-1 text-xl font-semibold">{t.title}</h2><p className="text-sm text-white/70">{t.sub}</p></div>
        <Badge className="border border-white/20 bg-white/10 text-white">{statusLabels[quote.workflowStatus || ""]?.[lang] || quote.workflowStatus || t.dispatch}</Badge>
      </div>
    </div>
    <div>
      <Card className="border-[#eadfd5]">
        <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><CalendarDays className="h-4 w-4 text-[#ef7521]" />{t.plan}</CardTitle><CardDescription>{t.window} — ISO boundaries are sent to the dispatch service.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {sourcingRequired ? <div className="rounded-lg border border-[#d9c8e4] bg-[#faf6fc] p-3 text-sm" data-testid="dispatch-sourcing-window">
            <p className="font-semibold">{lang === "es" ? "Ventana aceptada del Mover" : "Accepted Mover window"}</p>
            <p>{lang === "es" ? "La búsqueda de vehículos, la plantilla y la asignación usarán exactamente esta ventana y este Mover. No hay recursos reservados por la selección comercial." : "Vehicle search, roster preview and assignment use this exact window and Mover. Commercial selection has not reserved resources."}</p>
            {!acceptedSource && <p role="alert" className="mt-2 text-amber-900">{sourcing.isLoading
              ? (lang === "es" ? "Verificando propuesta…" : "Verifying proposal…")
              : (lang === "es" ? "No se puede planificar: revisa la aceptación y vigencia del Mover con Comercial / Operaciones." : "Planning is unavailable: review Mover acceptance and validity with Commercial / Operations.")}</p>}
            {sourcing.isError && <Button variant="outline" onClick={() => sourcing.refetch()}>{lang === "es" ? "Reintentar" : "Retry"}</Button>}
          </div> : <div className="grid gap-3 sm:grid-cols-2"><div><Label htmlFor="dispatch-date">{lang === "es" ? "Fecha" : "Date"}</Label><Input id="dispatch-date" data-testid="dispatch-date-input" type="date" value={date} onChange={e => { setDate(e.target.value); setSelected([]); setPartnerId(null); setPreviewResult(null); setSelectedCrewIds([]); }} className="mt-1" /></div><div><Label htmlFor="dispatch-period">{t.window}</Label><PlatformSelect id="dispatch-period" data-testid="dispatch-period-select" value={period} onChange={e => { setPeriod(e.target.value as "morning" | "afternoon"); setSelected([]); setPreviewResult(null); setSelectedCrewIds([]); }} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="morning">{t.morning}</option><option value="afternoon">{t.afternoon}</option></PlatformSelect></div></div>}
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
         {!!selected.length && <div className="mt-4 space-y-3 rounded-lg border border-[#e5d9cf] bg-[#fcfaf8] p-3">
           <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-semibold">{lang === "es" ? "Personal del servicio" : "Service personnel"}</p><p className="text-xs text-muted-foreground">{lang === "es" ? "La asignación de unidad no es una reserva; revisa la plantilla para este servicio." : "Unit allocation is not a booking. Review the roster for this service."}</p></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={manualRoster} onChange={e => { setManualRoster(e.target.checked); setPreviewResult(null); setSelectedCrewIds([]); }} />{lang === "es" ? "Elegir personal explícitamente" : "Choose personnel explicitly"}</label></div>
           {manualRoster && <div className="grid gap-2 sm:grid-cols-2">{personnel.isLoading ? <p role="status" className="text-sm text-muted-foreground">{lang === "es" ? "Cargando personal…" : "Loading personnel…"}</p> : personnel.isError ? <p role="alert" className="text-sm text-rose-800">{lang === "es" ? "No se pudo cargar el personal." : "Could not load personnel."}</p> : (personnel.data || []).filter(person => person.isActive).map(person => <label key={person.id} className="flex items-center gap-2 rounded-md border bg-white px-3 py-2 text-sm"><input type="checkbox" checked={selectedCrewIds.includes(person.id)} onChange={e => { setPreviewResult(null); setSelectedCrewIds(current => e.target.checked ? [...current, person.id] : current.filter(id => id !== person.id)); }} /><span>{person.name}</span><Badge variant="outline" className="ml-auto">{person.role || (lang === "es" ? "Personal" : "Personnel")}</Badge></label>)}</div>}
            <div className="flex flex-wrap items-center gap-2"><Button variant="outline" onClick={() => previewMutation.mutate()} disabled={!range || !partnerId || previewMutation.isPending || (manualRoster && !selectedCrewIds.length && requiredCrewCount !== 0)}><RefreshCw className={`mr-2 h-4 w-4 ${previewMutation.isPending ? "animate-spin" : ""}`} />{lang === "es" ? "Previsualizar plantilla" : "Preview roster"}</Button>{previewResult?.requestSignature === previewSignature && <Badge variant="outline" className={previewResult.staffingStatus === "staffed" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-amber-300 bg-amber-50 text-amber-900"}>{previewResult.staffingStatus === "staffed" ? (lang === "es" ? "Con personal" : "Staffed") : (lang === "es" ? "Personal pendiente" : "Staffing pending")}</Badge>}</div>
            {previewResult?.requestSignature === previewSignature && <div className="space-y-2 rounded-md bg-white p-3 text-sm"><p className="font-semibold">{lang === "es" ? "Plantilla prevista" : "Proposed roster"}</p>{previewResult.roster.length ? previewResult.roster.map((row, index) => { const person = previewResult.personnel.find(p => p.id === row.crewId); return <div key={`${row.crewId}-${index}`} className="flex flex-wrap items-center justify-between gap-2 border-b py-1 last:border-0"><span>{person?.name || (lang === "es" ? "Persona desconocida" : "Unknown person")}</span><span className="text-xs text-muted-foreground">{row.source === "manual" ? (lang === "es" ? "Selección manual" : "Manual selection") : row.source === "temporary" ? (lang === "es" ? "Cobertura temporal" : "Temporary cover") : (lang === "es" ? "Asignación habitual" : "Regular allocation")}</span></div>; }) : <p className="text-amber-800">{lang === "es" ? "No se resolvió personal; el servicio quedará pendiente." : "No roster resolved; service will remain unstaffed."}</p>}{previewResult.conflicts.map((conflict, index) => <p key={`${index}-${conflict}`} role="alert" className="text-sm text-rose-800">{conflict}</p>)}</div>}
         </div>}
         <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-4"><span className="text-sm text-muted-foreground">{selected.length} {lang === "es" ? "vehículos seleccionados" : "vehicles selected"}</span><Button onClick={propose} disabled={!customerAccepted || !range || !partnerId || selected.length === 0 || !previewResult || previewResult.conflicts.length > 0 || mutation.isPending} data-testid="dispatch-propose-assignment"><LockKeyhole className="mr-2 h-4 w-4" />{t.propose}</Button></div>
      </CardContent>
    </Card>
    {error && <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span><strong>{t.conflict}:</strong> {error}</span></div>}
    <Card className="border-[#eadfd5]"><CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><History className="h-4 w-4 text-[#ef7521]" />{t.history}</CardTitle></CardHeader><CardContent className="space-y-2">{assignments.length === 0 ? <p className="text-sm text-muted-foreground">{t.noHistory}</p> : assignments.map(a => <div key={a.id} className="rounded-lg border bg-[#fcfaf8] p-3"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2 text-sm font-semibold">{a.partner?.companyName || t.partner}<Badge variant="outline">{a.status}</Badge><Badge variant="outline" className={a.staffingStatus === "staffed" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-amber-300 bg-amber-50 text-amber-900"}>{a.staffingStatus === "staffed" ? (lang === "es" ? "Con personal" : "Staffed") : (lang === "es" ? "Personal pendiente" : "Personnel pending")}</Badge></div>
      <p className="mt-1 text-xs text-muted-foreground">{lang === "es" ? "Intervalo de recursos (zona operativa)" : "Resource interval (operating timezone)"}: {intervalLabel(a.startsAt, a.endsAt, a.partner?.operatingTimezone || (fleet.data || []).find(row => row.vehicle.moverProfileId === a.moverProfileId)?.partner?.operatingTimezone, lang)} · {a.vehicles?.map(v => v.vehicle.name).join(", ")}</p>
      {a.personnel?.length ? <div className="mt-2 flex flex-wrap gap-2">{a.personnel.map((roster, index) => { const person = personnel.data?.find(item => item.id === roster.crewId); return <Badge key={`${roster.crewId}-${index}`} variant="outline">{person?.name || `ID ${roster.crewId.slice(0, 8)}`} · {roster.source === "manual" ? (lang === "es" ? "manual" : "manual") : roster.source === "temporary" ? (lang === "es" ? "cobertura" : "cover") : (lang === "es" ? "habitual" : "regular")}</Badge>; })}</div> : <p className="mt-2 text-sm font-medium text-amber-800">{lang === "es" ? "Advertencia: aún no hay personal reservado para este servicio." : "Warning: no personnel roster is reserved for this service."}</p>}{a.responseNote && <p className="mt-1 text-xs text-amber-700">{t.response}: {a.responseNote}</p>}</div><div className="flex flex-wrap gap-2">{a.status === "proposed" && <Button variant="outline" size="sm" onClick={() => mutation.mutate({ kind: "cancel", id: a.id })} disabled={mutation.isPending} data-testid={`dispatch-cancel-${a.id}`}><X className="mr-1 h-3.5 w-3.5" />{t.cancel}</Button>}<Button variant="outline" size="sm" onClick={() => { setEditingRosterId(editingRosterId === a.id ? "" : a.id); setReplacementCrewIds((a.personnel || []).map(item => item.crewId)); setReplacementDates({ startsAt: "", endsAt: "", reason: "" }); }}>{lang === "es" ? "Reemplazar / reprogramar" : "Replace / reschedule"}</Button></div></div>{editingRosterId === a.id && <div className="mt-3 space-y-3 rounded-lg border border-[#eadfd5] bg-white p-3"><p className="text-sm font-semibold">{lang === "es" ? "Selecciona plantilla completa nueva" : "Select the complete replacement roster"}</p>{personnel.isError && <p role="alert" className="text-sm text-rose-800">{lang === "es" ? "No se pudo cargar el personal del Mover." : "Could not load Mover personnel."}</p>}{personnel.isLoading ? <p role="status" className="text-sm text-muted-foreground">{lang === "es" ? "Cargando personal…" : "Loading personnel…"}</p> : <div className="grid gap-2 sm:grid-cols-2">{(personnel.data || []).filter(person => person.isActive).map(person => <label key={person.id} className="flex items-center gap-2 rounded border px-3 py-2 text-sm"><input type="checkbox" checked={replacementCrewIds.includes(person.id)} onChange={e => setReplacementCrewIds(current => e.target.checked ? [...current, person.id] : current.filter(id => id !== person.id))} />{person.name}<span className="ml-auto text-xs text-muted-foreground">{person.role}</span></label>)}</div>}
      <p className="text-xs">{lang === "es" ? "Edición de intervalos en zona operativa del Mover" : "Edit intervals in the Mover operating timezone"}: {a.partner?.operatingTimezone || (fleet.data || []).find(row => row.vehicle.moverProfileId === a.moverProfileId)?.partner?.operatingTimezone || (lang === "es" ? "Revisar configuración" : "Review configuration")}</p>
      <div className="grid gap-2 sm:grid-cols-3"><div><Label>{lang === "es" ? "Nuevo inicio (opcional)" : "New start (optional)"}</Label><Input type="datetime-local" value={replacementDates.startsAt} onChange={e => setReplacementDates({ ...replacementDates, startsAt: e.target.value })} /></div><div><Label>{lang === "es" ? "Nuevo fin (opcional)" : "New end (optional)"}</Label><Input type="datetime-local" value={replacementDates.endsAt} onChange={e => setReplacementDates({ ...replacementDates, endsAt: e.target.value })} /></div><div><Label>{lang === "es" ? "Motivo" : "Reason"}</Label><Input required value={replacementDates.reason} onChange={e => setReplacementDates({ ...replacementDates, reason: e.target.value })} /></div></div><div className="flex justify-end"><Button disabled={!replacementCrewIds.length || !replacementDates.reason.trim() || rosterMutation.isPending || personnel.isLoading} onClick={() => rosterMutation.mutate({ assignment: a, crewIds: replacementCrewIds })}>{lang === "es" ? "Validar y aplicar reemplazo" : "Validate and apply replacement"}</Button></div></div>}</div>)}</CardContent></Card>
  </section>;
}

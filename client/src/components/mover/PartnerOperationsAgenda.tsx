import { PlatformSelect } from "@/components/ui/platform-select";
import { serviceReference } from "@shared/serviceIdentity";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { CalendarDays, CarFront, Check, Clock3, Plus, RotateCcw, Users, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import { useOperationalSetup } from "@/hooks/useOperationalSetup";
import { OperationalSetupNotice, OperationalResourceError } from "./OperationalSetupNotice";
import { formatDateTime, formatTime, wallClockToUTC as resolveClock } from "@shared/timezone";
import type { Disambiguation } from "@shared/cityTime";
import { ClockOccurrenceChoice } from "@/components/quote/ClockOccurrenceChoice";

type CalendarPayload = {
  crews?: Array<{ window: { id: string; startsAt: string; endsAt: string; isAvailable?: boolean; label?: string | null; removedAt?: string | null }; crew: { id: string; name: string } }>;
  personnel?: Array<{ id: string; name: string; role?: string; isActive?: boolean }>;
  personnelAllocations?: Array<{ id: string; crewId: string; vehicleId: string; kind: "regular" | "temporary"; startsAt: string; endsAt: string | null; replacesCrewId: string | null; removedAt: string | null }>;
  personnelReservations?: Array<{ assignmentId: string; crewId: string; startsAt: string; endsAt: string; status: string }>;
  personnelAvailability?: Array<{ crew: { id: string; name: string }; intervals: Array<{ startsAt: string; endsAt: string }> }>;
  schedules?: Array<{ id: string; dayOfWeek: number; startsAt: string; endsAt: string }>;
  exceptions?: Array<{ id: string; startsAt: string; endsAt: string; kind: string; label?: string | null; timezone?: string }>;
  assignments?: Array<{ id: string; startsAt: string; endsAt: string; status: string; staffingStatus?: "pending" | "staffed"; personnel?: Array<{ crewId: string; vehicleId: string | null; source: string }>; vehicleIds?: string[]; crewIds?: string[]; serviceId?: string | null; serviceNumber?: string | null; vehicleId?: string | null; vehicle?: { id: string; name: string } | null; crew?: { id: string; name: string } | null; service?: { id: string; name?: string } | null }>;
};
type Availability = { timezone: string; vehicles: Array<{ vehicle: { id: string; name: string; isActive: boolean }; intervals: Array<{ startsAt: string; endsAt: string }>; reservations: Array<{ id: string; startsAt: string; endsAt: string; status: "tentative" | "confirmed" }>; windows: Array<{ id: string; startsAt: string; endsAt: string; isAvailable: boolean; label?: string | null }> }> };
type AgendaRow = { id: string; kind: string; name: string; start: string; end: string; status: string; vehicleId: string; resourceIds?: string[]; personId?: string; personIds?: string[]; personNames?: string[]; missingPersonnel?: boolean; serviceId?: string; unitName?: string; allocationKind?: "regular" | "temporary"; replacesName?: string; day?: string; segmentKey?: string };
const dateString = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const nextDay = (value: string) => addDays(value, 1);
const addDays = (value: string, amount: number) => { const date = new Date(`${value}T12:00:00Z`); date.setUTCDate(date.getUTCDate() + amount); return date.toISOString().slice(0, 10); };
const dateInZone = (value: string, timezone: string) => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  const part = (type: string) => parts.find(item => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
};

export function PartnerOperationsAgenda({ operationsView }: { operationsView?: import("./operationsResourceView").OperationsResourceView } = {}) {
  const dispatchRequest = usePartnerRequest();
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const membership = usePartnerCompany();
  const access = useOperationalSetup(!!operationsView);
  const active = operationsView || membership.active;
  const can = access.can;
  const companyId = active?.company.id || "";
  const accessKey = operationsView ? `${companyId}:${operationsView.scope}` : `${companyId}:${membership.active?.membership.id || ""}:${membership.active?.membership.role || ""}:${[...(membership.active?.permissions || [])].sort().join(",")}`;
  const editorScope = `${accessKey}:${access.setup?.complete}:${access.approved}`;
  const currentScope = useRef(editorScope);
  currentScope.current = editorScope;
  useEffect(() => { currentScope.current = editorScope; return () => { currentScope.current = ""; }; }, [editorScope]);
  const resourceRead = (resource: string) => operationsView ? `/api/admin/operations/partners/${encodeURIComponent(companyId)}/resources/${resource}` : `/api/partner/dispatch/${resource}`;
  const readKey = (key: string) => operationsView ? ["/api/admin/operations/partners", companyId, operationsView.scope, key] : [key, companyId, accessKey];
  const timezone = active?.company.operatingTimezone || "America/Mexico_City";
  const [clockOccurrence, setClockOccurrence] = useState<Disambiguation | undefined>();
  const wallClockToUTC = (value: string, zone: string) => resolveClock(value, zone, clockOccurrence);
  const qc = useQueryClient();
  const today = dateInZone(new Date().toISOString(), timezone);
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(addDays(today, 7));
  const [filter, setFilter] = useState("all");
  const [resourceId, setResourceId] = useState("all");
  const [personId, setPersonId] = useState("all");
  const [viewMode, setViewMode] = useState<"day" | "week">("week");
  const [closure, setClosure] = useState({ date: today, startsAt: "00:00", endsAt: "23:59", label: "" });
  const [editingClosure, setEditingClosure] = useState<string | null>(null);
  const [confirmClosure, setConfirmClosure] = useState(false);
  const [closureError, setClosureError] = useState("");
  useEffect(() => {
    setConfirmClosure(false);
    setClosureError("");
    setFilter("all");
    setResourceId("all");
    setPersonId("all");
    setEditingClosure(null);
    setClosure({ date: today, startsAt: "00:00", endsAt: "23:59", label: "" });
    setClockOccurrence(undefined);
  }, [editorScope]);
  const datesValid = /^\d{4}-\d{2}-\d{2}$/.test(fromDate) && /^\d{4}-\d{2}-\d{2}$/.test(toDate);
  const from = datesValid ? wallClockToUTC(`${fromDate}T00:00`, timezone).toISOString() : "";
  const to = datesValid ? wallClockToUTC(`${toDate}T00:00`, timezone).toISOString() : "";
  const rangeDays = datesValid ? Math.floor((Date.parse(`${toDate}T12:00:00Z`) - Date.parse(`${fromDate}T12:00:00Z`)) / 86400000) : 0;
  const rangeValid = datesValid && rangeDays >= 1 && rangeDays <= 62;
  const calendar = useQuery({ queryKey: [...readKey("partner-calendar"), from, to], enabled: !!companyId && access.canRead && rangeValid, retry: false, queryFn: ({ signal }) => dispatchRequest<CalendarPayload>(`${resourceRead("calendar")}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { signal }) });
  const effective = useQuery({ queryKey: [...readKey("partner-effective-availability"), from, to], enabled: !!companyId && access.canRead && rangeValid, retry: false, queryFn: ({ signal }) => dispatchRequest<Availability>(`${resourceRead("effective-availability")}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { signal }) });
  const canManage = can("availability:manage") && calendar.isSuccess && effective.isSuccess && rangeValid;
  const invalidate = () => {
    for (const key of ["partner-calendar", "partner-effective-availability", "partner-fleet", "partner-availability", "admin-availability-search"]) void qc.invalidateQueries({ queryKey: [key] });
  };
  const closureMutation = useMutation({
    mutationFn: () => {
      const startsAt = wallClockToUTC(`${closure.date}T${closure.startsAt}`, timezone).toISOString();
      const endsAt = wallClockToUTC(`${closure.date}T${closure.endsAt}`, timezone).toISOString();
      if (startsAt >= endsAt) throw new Error(es ? "Revisa el horario del cierre." : "Check the closure time range.");
      const body = { startsAt, endsAt, kind: "blackout" as const, label: closure.label.trim() || (es ? "Cierre de empresa" : "Company closure"), timezone, expectedCompanyId: companyId };
      return dispatchRequest(editingClosure ? `/api/partner/dispatch/calendar/exceptions/${editingClosure}` : "/api/partner/dispatch/calendar/exceptions", { method: editingClosure ? "PATCH" : "POST", body: JSON.stringify(body) });
    },
    onMutate: () => editorScope,
    onSuccess: (_, __, scope) => { if (scope !== currentScope.current) return; invalidate(); setConfirmClosure(false); setEditingClosure(null); setClosure({ ...closure, label: "" }); toast.success(es ? "Cierre guardado" : "Closure saved"); },
    onError: (error: Error, _, scope) => { if (scope !== currentScope.current) return; setClosureError(error.message); toast.error(error.message); },
  });
  const deleteClosure = useMutation({ mutationFn: (id: string) => dispatchRequest(`/api/partner/dispatch/calendar/exceptions/${id}`, { method: "DELETE", body: JSON.stringify({ expectedCompanyId: companyId }) }), onMutate: () => editorScope, onSuccess: (_, __, scope) => { if (scope !== currentScope.current) return; invalidate(); toast.success(es ? "Cierre eliminado" : "Closure removed"); }, onError: (error: Error, _, scope) => { if (scope === currentScope.current) toast.error(error.message); } });
  const vehicles = effective.data?.vehicles || [];
  const vehicleRows = vehicles.flatMap(row => [
    ...row.intervals.map((interval, i) => ({ id: `${row.vehicle.id}-effective-${i}`, kind: "vehicle", name: row.vehicle.name, start: interval.startsAt, end: interval.endsAt, status: "available", vehicleId: row.vehicle.id })),
    ...row.reservations.map(reservation => ({ id: reservation.id, kind: "reservation", name: row.vehicle.name, start: reservation.startsAt, end: reservation.endsAt, status: reservation.status, vehicleId: row.vehicle.id })),
    ...row.windows.filter(w => !w.isAvailable).map(window => ({ id: window.id, kind: "window", name: `${row.vehicle.name}${window.label ? ` · ${window.label}` : ""}`, start: window.startsAt, end: window.endsAt, status: "unavailable", vehicleId: row.vehicle.id })),
  ]);
  const crewRows = (calendar.data?.crews || []).filter(row => !row.window.removedAt).map(row => ({ id: row.window.id, kind: "crew", name: `${row.crew.name}${row.window.label ? ` · ${row.window.label}` : ""}`, start: row.window.startsAt, end: row.window.endsAt, status: row.window.isAvailable === false ? "unavailable" : "available", vehicleId: row.crew.id, resourceIds: [row.crew.id], personId: row.crew.id }));
  const serviceRows = (calendar.data?.assignments || []).map(row => {
    const personIds = (row.personnel || []).map(person => person.crewId);
    const personNames = personIds.map(id => calendar.data?.personnel?.find(person => person.id === id)?.name).filter((name): name is string => Boolean(name));
    return { id: row.id, kind: "service", name: row.serviceId ? serviceReference(row.serviceNumber, es ? "es" : "en") : row.service?.name || row.vehicle?.name || `${es ? "Asignación" : "Assignment"} · ${row.id.slice(0, 8)}`, start: row.startsAt, end: row.endsAt, status: row.status, vehicleId: row.vehicleId || row.vehicle?.id || row.crew?.id || "", resourceIds: [...(row.vehicleIds || []), ...(row.crewIds || []), ...personIds], serviceId: row.id, personIds, personNames, missingPersonnel: row.staffingStatus === "pending" || !personIds.length };
  });
  const closureRows = (calendar.data?.exceptions || []).map(row => ({ id: row.id, kind: "closure", name: row.label || (row.kind === "available" ? (es ? "Disponibilidad heredada · metadato" : "Legacy availability · metadata") : (es ? "Cierre de empresa" : "Company closure")), start: row.startsAt, end: row.endsAt, status: row.kind === "available" ? "metadata" : "blackout", vehicleId: "" }));
  const personnel = calendar.data?.personnel || [];
  const personnelAvailabilityRows = (calendar.data?.personnelAvailability || []).flatMap(row => row.intervals.map((interval, index) => ({
    id: `${row.crew.id}-effective-${index}`,
    kind: "personnel-availability",
    name: row.crew.name,
    start: interval.startsAt,
    end: interval.endsAt,
    status: "available",
    vehicleId: row.crew.id,
    resourceIds: [row.crew.id],
    personId: row.crew.id,
  })));
  const reservationRows = (calendar.data?.personnelReservations || []).map(row => {
    const person = personnel.find(item => item.id === row.crewId);
    const assignment = calendar.data?.assignments?.find(item => item.id === row.assignmentId);
    const rosterVehicleId = assignment?.personnel?.find(entry => entry.crewId === row.crewId)?.vehicleId;
    const unitVehicleIds = rosterVehicleId ? [rosterVehicleId] : assignment?.vehicleIds || [];
    const unitNames = unitVehicleIds.map(id => vehicles.find(item => item.vehicle.id === id)?.vehicle.name || (es ? `Unidad ${id.slice(0, 8)}` : `Vehicle ${id.slice(0, 8)}`));
    return { id: `${row.assignmentId}-${row.crewId}`, kind: "person-reservation", name: person?.name || (es ? "Personal reservado" : "Reserved personnel"), start: row.startsAt, end: row.endsAt, status: row.status, vehicleId: unitVehicleIds[0] || row.crewId, resourceIds: [row.crewId, ...unitVehicleIds], personId: row.crewId, unitName: unitNames.join(", "), serviceId: row.assignmentId };
  });
  const activeAllocations = (calendar.data?.personnelAllocations || []).filter(row => !row.removedAt);
  const allocationRows = activeAllocations.flatMap(row => {
    const rowEnd = row.endsAt || to;
    let fragments = [{ start: row.startsAt, end: rowEnd }];
    if (row.kind === "regular") {
      const covers = activeAllocations.filter(other => other.kind === "temporary" && (other.replacesCrewId === row.crewId || other.crewId === row.crewId) && other.startsAt < rowEnd && (!other.endsAt || other.endsAt > row.startsAt));
      for (const cover of covers) {
        const coverStart = cover.startsAt;
        const coverEnd = cover.endsAt || to;
        fragments = fragments.flatMap(fragment => {
          if (coverStart >= fragment.end || coverEnd <= fragment.start) return [fragment];
          const remaining: Array<{ start: string; end: string }> = [];
          if (fragment.start < coverStart) remaining.push({ start: fragment.start, end: coverStart });
          if (coverEnd < fragment.end) remaining.push({ start: coverEnd, end: fragment.end });
          return remaining;
        });
      }
    }
    const person = personnel.find(item => item.id === row.crewId);
    const unit = vehicles.find(item => item.vehicle.id === row.vehicleId)?.vehicle.name || (es ? "Unidad" : "Vehicle");
    const replaced = personnel.find(item => item.id === row.replacesCrewId);
    return fragments.map((fragment, index) => ({ id: `${row.id}-segment-${index}`, kind: "allocation", name: `${row.kind === "temporary" ? (es ? "Cobertura temporal · " : "Temporary cover · ") : ""}${person?.name || (es ? "Personal" : "Personnel")} → ${unit}${replaced ? ` · ${es ? "reemplaza a" : "replaces"} ${replaced.name}` : ""}`, start: fragment.start, end: fragment.end, status: "allocated", vehicleId: row.vehicleId, resourceIds: [row.vehicleId, row.crewId], personId: row.crewId, unitName: unit, allocationKind: row.kind, replacesName: replaced?.name }));
  });
  const matchesResource = (row: { vehicleId: string; resourceIds?: string[] }) => resourceId === "all" || row.vehicleId === resourceId || row.resourceIds?.includes(resourceId);
  const rows = useMemo(() => ([...vehicleRows, ...crewRows, ...personnelAvailabilityRows, ...serviceRows, ...reservationRows, ...allocationRows, ...closureRows] as AgendaRow[]).filter(row => (filter === "all" || (filter === "vehicle" ? ["vehicle", "reservation", "window"].includes(row.kind) : filter === "crew" ? ["crew", "person-reservation", "allocation", "personnel-availability"].includes(row.kind) : row.kind === filter)) && matchesResource(row) && (personId === "all" || row.personId === personId || row.personIds?.includes(personId))).sort((a, b) => a.start.localeCompare(b.start)), [vehicleRows, crewRows, personnelAvailabilityRows, serviceRows, reservationRows, allocationRows, closureRows, filter, resourceId, personId]);
  const daySegments = useMemo(() => rows.flatMap(row => {
    const start = Math.max(Date.parse(row.start), Date.parse(from));
    const end = Math.min(Date.parse(row.end), Date.parse(to));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return [];
    let day = dateInZone(new Date(start).toISOString(), timezone);
    const lastDay = dateInZone(new Date(end - 1).toISOString(), timezone);
    const segments: AgendaRow[] = [];
    while (day <= lastDay) {
      const dayStart = wallClockToUTC(`${day}T00:00`, timezone).getTime();
      const dayEnd = wallClockToUTC(`${nextDay(day)}T00:00`, timezone).getTime();
      const segmentStart = Math.max(start, dayStart);
      const segmentEnd = Math.min(end, dayEnd);
      if (segmentStart < segmentEnd) segments.push({ ...row, day, segmentKey: `${row.id}-${day}`, start: new Date(segmentStart).toISOString(), end: new Date(segmentEnd).toISOString() });
      day = nextDay(day);
    }
    return segments;
  }).sort((a, b) => (a.day || "").localeCompare(b.day || "") || a.start.localeCompare(b.start)), [rows, timezone, from, to]);
  const resourceOptions = Array.from(new Map([...vehicles.map(row => ({ id: row.vehicle.id, name: row.vehicle.name })), ...(calendar.data?.crews || []).map(row => ({ id: row.crew.id, name: row.crew.name })), ...personnel.map(row => ({ id: row.id, name: row.name }))].map(row => [row.id, row])).values());
  const title = es ? "Agenda de operaciones" : "Operations agenda";
  const setAgendaView = (mode: "day" | "week", anchor = fromDate) => { setViewMode(mode); setFromDate(anchor); setToDate(addDays(anchor, mode === "day" ? 1 : 7)); };
  const shiftAgenda = (direction: number) => setAgendaView(viewMode, addDays(fromDate, direction * (viewMode === "day" ? 1 : 7)));
  const copy = {
    date: es ? "Desde" : "From", through: es ? "Hasta · exclusivo" : "To · exclusive", all: es ? "Todos los recursos" : "All resources", resources: es ? "Todos los recursos" : "All resources", vehicles: es ? "Vehículos" : "Vehicles", crews: es ? "Cuadrillas" : "Crews", services: es ? "Servicios" : "Services", closures: es ? "Cierres" : "Closures", available: es ? "Disponible" : "Available", unavailable: es ? "No disponible" : "Unavailable", tentative: es ? "Tentativo" : "Tentative", confirmed: es ? "Confirmado" : "Confirmed", add: es ? "Agregar cierre" : "Add closure", closure: es ? "Cierre de empresa" : "Company closure", label: es ? "Motivo o etiqueta" : "Reason or label", start: es ? "Inicio" : "Start", end: es ? "Fin" : "End", confirm: es ? "Revisar alcance" : "Review scope", save: es ? "Confirmar cierre" : "Confirm closure", cancel: es ? "Cancelar" : "Cancel", retry: es ? "Reintentar" : "Retry", empty: es ? "No hay actividad en este rango." : "No activity in this range.", loadingError: es ? "No se pudo cargar la agenda." : "Could not load the operations agenda.", metadata: es ? "Metadato heredado; no abre disponibilidad." : "Legacy metadata; does not open availability.", timezone: es ? "Zona horaria" : "Time zone",
  };
  const serviceStatus: Record<string, string> = { proposed: copy.tentative, accepted: copy.confirmed,
    cancelled: es ? "Cancelado" : "Cancelled", declined: es ? "Rechazado" : "Declined", released: es ? "Liberado" : "Released",
    in_progress: es ? "En curso" : "In progress", completed: es ? "Completado" : "Completed", metadata: es ? "Metadato" : "Metadata" };
  const statusText = (status: string) => status === "available" ? copy.available : status === "unavailable" || status === "blackout" ? copy.unavailable : status === "tentative" ? copy.tentative : status === "confirmed" ? copy.confirmed : serviceStatus[status] || status;
  const openEdit = (row: NonNullable<CalendarPayload["exceptions"]>[number]) => {
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(row.startsAt));
    setClosure({ date, startsAt: new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(row.startsAt)), endsAt: new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(row.endsAt)), label: row.label || "" });
    setEditingClosure(row.id);
  };
  const notice = <OperationalSetupNotice access={access} destination="calendar" />;
  if (!access.canRead) return notice;
  return <div className="min-w-0 space-y-5 [overflow-wrap:anywhere] [&_*]:min-w-0 [&_select]:max-w-full [&_input]:max-w-full [&_button]:whitespace-normal">
    {notice}
    {!canManage && !operationsView && <Button disabled>{copy.add}</Button>}
    {(calendar.isError || effective.isError) && <OperationalResourceError error={calendar.error || effective.error} retry={() => { void calendar.refetch(); void effective.refetch(); }} />}
    {canManage && <ClockOccurrenceChoice value={clockOccurrence} onChange={setClockOccurrence} es={es} />}
    {closureError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{closureError}</p>}
    {!!calendar.data?.schedules?.length && <details className="rounded-lg border bg-muted/20 p-3 text-sm">
      <summary className="cursor-pointer font-semibold">{es ? "Consultar horarios de empresa heredados · no abren disponibilidad" : "Review legacy company hours · do not grant availability"}</summary>
      <ul className="mt-2 space-y-1">{calendar.data.schedules.map(schedule => <li key={schedule.id}>{new Intl.DateTimeFormat(es ? "es-MX" : "en-US", { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 4 + schedule.dayOfWeek)))} · {schedule.startsAt}–{schedule.endsAt}</li>)}</ul>
    </details>}
    <header className="rounded-2xl bg-[#382443] px-5 py-5 text-white sm:px-7"><p className="text-[11px] font-bold uppercase tracking-[.22em] text-[#ffb26e]">U-Storage Go · {es ? "Despacho" : "Dispatch"}</p><h2 className="mt-2 text-2xl font-semibold">{title}</h2><p className="mt-1 text-sm text-white/70">{es ? "Vehículos, cuadrillas y servicios en una sola zona horaria." : "Vehicles, crews and assigned services in one company timezone."}</p></header>
    <Card className="border-[#e9dfeb]"><CardContent className="grid gap-4 p-4 sm:grid-cols-3 lg:grid-cols-6">
      <div className="flex items-end gap-1"><Button aria-label={es ? "Periodo anterior" : "Previous period"} variant="outline" onClick={() => shiftAgenda(-1)}>‹</Button><div className="min-w-0 flex-1"><Label>{copy.date}</Label><Input className="mt-1" type="date" value={fromDate} onChange={e => setAgendaView(viewMode, e.target.value)} /></div><Button aria-label={es ? "Periodo siguiente" : "Next period"} variant="outline" onClick={() => shiftAgenda(1)}>›</Button></div>
      <div><Label>{es ? "Vista" : "View"}</Label><div className="mt-1 flex"><Button size="sm" variant={viewMode === "day" ? "default" : "outline"} onClick={() => setAgendaView("day")}>{es ? "Día" : "Day"}</Button><Button size="sm" variant={viewMode === "week" ? "default" : "outline"} onClick={() => setAgendaView("week")}>{es ? "Semana" : "Week"}</Button></div></div>
      <div><Label>{copy.through}</Label><Input className="mt-1" type="date" min={fromDate ? nextDay(fromDate) : undefined} max={fromDate ? addDays(fromDate, 62) : undefined} value={toDate} onChange={e => { setToDate(e.target.value); setViewMode("week"); }} /></div>
      <div><Label>{es ? "Tipo de recurso" : "Resource type"}</Label><PlatformSelect className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm" value={filter} onChange={e => setFilter(e.target.value)}><option value="all">{copy.all}</option><option value="vehicle">{copy.vehicles}</option><option value="crew">{copy.crews}</option><option value="service">{copy.services}</option><option value="closure">{copy.closures}</option></PlatformSelect></div>
      <div><Label>{es ? "Recurso específico" : "Specific resource"}</Label><PlatformSelect className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm" value={resourceId} onChange={e => setResourceId(e.target.value)}><option value="all">{copy.resources}</option>{resourceOptions.map(resource => <option key={resource.id} value={resource.id}>{resource.name}</option>)}</PlatformSelect></div>
      <div><Label>{es ? "Filtrar por persona" : "Filter by person"}</Label><PlatformSelect className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm" value={personId} onChange={e => setPersonId(e.target.value)}><option value="all">{es ? "Todo el personal" : "All personnel"}</option>{personnel.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</PlatformSelect></div>
      <div className="flex items-end justify-between gap-2 sm:col-span-3 lg:col-span-6"><div><p className="text-xs text-muted-foreground">{copy.timezone}</p><p className="text-xs font-semibold">{timezone}</p></div><Button size="sm" variant="outline" onClick={() => setAgendaView(viewMode, today)}><RotateCcw className="mr-1 h-3.5 w-3.5" />{es ? "Hoy" : "Today"}</Button></div>
      {!rangeValid && <p role="alert" className="sm:col-span-3 lg:col-span-6 text-sm text-rose-800">{es ? "El rango debe abarcar entre 1 y 62 días." : "Choose a range from 1 to 62 days."}</p>}
    </CardContent></Card>
    <div className="grid gap-4 md:grid-cols-3"><Card><CardContent className="flex items-center justify-between p-4"><div><p className="text-xs text-muted-foreground">{copy.vehicles}</p><p className="mt-1 text-2xl font-semibold">{vehicles.length}</p></div><CarFront className="h-5 w-5 text-[#ef7521]" /></CardContent></Card><Card><CardContent className="flex items-center justify-between p-4"><div><p className="text-xs text-muted-foreground">{copy.crews}</p><p className="mt-1 text-2xl font-semibold">{calendar.data?.crews?.length || 0}</p></div><Users className="h-5 w-5 text-[#824b85]" /></CardContent></Card><Card><CardContent className="flex items-center justify-between p-4"><div><p className="text-xs text-muted-foreground">{copy.services}</p><p className="mt-1 text-2xl font-semibold">{calendar.data?.assignments?.length || 0}</p></div><Wrench className="h-5 w-5 text-[#9b4e18]" /></CardContent></Card></div>
    {canManage && <Card className="border-[#eddbcc]"><CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><CalendarDays className="h-4 w-4 text-[#ef7521]" />{copy.closure}</CardTitle><p className="text-xs text-muted-foreground">{es ? "Cierre de toda la empresa, independiente del horario de cada vehículo." : "A company-wide closure, separate from each vehicle's schedule."}</p></CardHeader><CardContent className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_1.5fr_auto]"><Input type="date" value={closure.date} onChange={e => setClosure({ ...closure, date: e.target.value })} /><Input type="time" aria-label={copy.start} value={closure.startsAt} onChange={e => setClosure({ ...closure, startsAt: e.target.value })} /><Input type="time" aria-label={copy.end} value={closure.endsAt} onChange={e => setClosure({ ...closure, endsAt: e.target.value })} /><Input placeholder={copy.label} value={closure.label} onChange={e => setClosure({ ...closure, label: e.target.value })} /><Button onClick={() => { setEditingClosure(null); setConfirmClosure(true); }}><Plus className="mr-1.5 h-4 w-4" />{copy.add}</Button>
      {confirmClosure && <div className="sm:col-span-5 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#f8f3f9] p-3 text-sm"><span>{es ? `Se bloqueará a toda la empresa el ${closure.date}, ${closure.startsAt}–${closure.endsAt} (${timezone}).` : `Company-wide dispatch will be blocked on ${closure.date}, ${closure.startsAt}–${closure.endsAt} (${timezone}).`}</span><div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => setConfirmClosure(false)}>{copy.cancel}</Button><Button size="sm" disabled={closureMutation.isPending} onClick={() => closureMutation.mutate()}><Check className="mr-1 h-4 w-4" />{copy.save}</Button></div></div>}
    </CardContent></Card>}
    {(calendar.isLoading || effective.isLoading) ? <div className="space-y-3">{[0, 1, 2].map(n => <div key={n} className="h-20 animate-pulse rounded-xl bg-muted" />)}</div> : calendar.isError || effective.isError ? <Card><CardContent className="py-10 text-center"><p className="text-sm text-muted-foreground">{copy.loadingError}</p><Button className="mt-3" variant="outline" onClick={() => { void calendar.refetch(); void effective.refetch(); }}>{copy.retry}</Button></CardContent></Card> : <Card className="border-[#e9dfeb]"><CardHeader className="pb-3"><CardTitle className="text-base">{es ? "Actividad por horario" : "Activity by time"}</CardTitle></CardHeader><CardContent className="space-y-2">{daySegments.map((row, index) => {
      const vehicleResource = row.kind === "vehicle" || row.kind === "reservation" || row.kind === "window" || row.kind === "allocation" || row.kind === "person-reservation";
      const dayLabel = row.day ? new Intl.DateTimeFormat(es ? "es-MX" : "en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" }).format(new Date(`${row.day}T12:00:00Z`)) : "";
      const vehicleName = dayLabel ? `${dayLabel} · ${row.name}` : row.name;
      return <article key={`${row.kind}-${row.id}`} className="flex flex-col gap-3 rounded-xl border border-[#eee7ef] p-3 sm:flex-row sm:items-center"><div className="flex min-w-0 flex-1 items-center gap-3"><div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${row.kind === "service" || row.kind === "person-reservation" ? "bg-[#f8ece3] text-[#9b4e18]" : row.kind === "crew" || row.kind === "allocation" ? "bg-[#f3edf5] text-[#824b85]" : "bg-[#f8f3f9] text-[#664c72]"}`}>{row.kind === "service" ? <Wrench className="h-4 w-4" /> : row.kind === "crew" || row.kind === "allocation" || row.kind === "person-reservation" ? <Users className="h-4 w-4" /> : <CarFront className="h-4 w-4" />}</div><div className="min-w-0"><p className="truncate text-sm font-semibold">{vehicleName}</p><p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"><Clock3 className="h-3 w-3" />{formatDateTime(row.start, { timezone })} – {formatTime(row.end, { timezone })}</p>{row.status === "metadata" && <p className="mt-1 text-[11px] text-muted-foreground">{copy.metadata}</p>}{row.kind === "service" && <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">{row.personNames?.length ? row.personNames.map((name, index) => <Link key={`${row.personIds?.[index]}-${name}`} href={`/mover/dashboard/drivers?tab=personal&crewId=${encodeURIComponent(row.personIds?.[index] || "")}`} className="font-semibold text-[#824b85] underline">{name}</Link>) : null}{row.missingPersonnel && <span className="font-semibold text-amber-800">{es ? "Personal pendiente" : "Personnel pending"}</span>}<Link href={`/mover/dashboard/jobs?assignmentId=${encodeURIComponent(row.serviceId || row.id)}`} className="text-[#824b85] underline">{es ? "Abrir servicio" : "Open service"}</Link></div>}{(row.kind === "person-reservation" || row.kind === "allocation") && <div className="mt-2 flex flex-wrap gap-3 text-xs"><Link href={`/mover/dashboard/drivers?tab=personal&crewId=${encodeURIComponent(row.personId || "")}`} className="font-semibold text-[#824b85] underline">{es ? "Abrir persona" : "Open person"}</Link>{row.unitName && <Link href={`/mover/dashboard/fleet?vehicleId=${encodeURIComponent(row.kind === "allocation" ? row.vehicleId : row.resourceIds?.find(id => id !== row.personId) || "")}`} className="font-semibold text-[#824b85] underline">{es ? `Unidad: ${row.unitName}` : `Unit: ${row.unitName}`}</Link>}{row.serviceId && <Link href={`/mover/dashboard/jobs?assignmentId=${encodeURIComponent(row.serviceId)}`} className="text-[#824b85] underline">{es ? "Servicio reservado" : "Booked service"}</Link>}{row.kind === "allocation" && <span className="text-muted-foreground">{es ? "Asignación de unidad · no es una reserva" : "Unit allocation · not a booking"}</span>}</div>}</div></div><div className="flex items-center justify-between gap-2 sm:justify-end"><Badge variant="outline" className={row.status === "available" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : row.status === "tentative" ? "border-amber-300 bg-amber-50 text-amber-900" : row.status === "confirmed" ? "border-[#664c72] bg-[#664c72] text-white" : ""}>{row.kind === "allocation" ? (es ? "Asignación habitual" : "Regular allocation") : statusText(row.status)}</Badge>{vehicleResource && row.kind !== "person-reservation" && <Link href={`/mover/dashboard/fleet?tab=availability&vehicleId=${encodeURIComponent(row.vehicleId)}&date=${dateInZone(row.start, timezone)}`} className="text-xs font-semibold text-[#824b85] underline">{es ? "Abrir vehículo" : "Open vehicle"}</Link>}{row.kind === "closure" && canManage && row.status !== "metadata" && <div className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => { const exception = calendar.data?.exceptions?.find(x => x.id === row.id); if (exception) openEdit(exception); }}>{es ? "Editar" : "Edit"}</Button><Button size="sm" variant="ghost" disabled={deleteClosure.isPending} onClick={() => { if (window.confirm(es ? "¿Eliminar el cierre de empresa?" : "Remove this company closure?")) deleteClosure.mutate(row.id); }}>{es ? "Quitar" : "Remove"}</Button></div>}</div></article>;
    })}{!rows.length && <div className="py-12 text-center"><CalendarDays className="mx-auto h-8 w-8 text-[#9a789f]" /><p className="mt-3 font-medium">{copy.empty}</p></div>}
      {(calendar.data?.schedules?.length || 0) > 0 && <div className="mt-4 border-t pt-4"><p className="text-xs font-semibold">{es ? "Horarios recurrentes heredados · solo metadatos" : "Legacy recurring schedules · metadata only"}</p><p className="mt-1 text-xs text-muted-foreground">{es ? "No restringen disponibilidad efectiva ni se editan desde aquí." : "These do not constrain effective availability and are read-only here."}</p></div>}
    </CardContent></Card>}
    {editingClosure && <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#261c2c]/40 p-4"><Card className="w-full max-w-lg"><CardHeader><CardTitle>{es ? "Editar cierre de empresa" : "Edit company closure"}</CardTitle></CardHeader><CardContent className="space-y-3"><Label>{copy.date}<Input type="date" value={closure.date} onChange={e => setClosure({ ...closure, date: e.target.value })} /></Label><div className="grid grid-cols-2 gap-3"><Label>{copy.start}<Input type="time" value={closure.startsAt} onChange={e => setClosure({ ...closure, startsAt: e.target.value })} /></Label><Label>{copy.end}<Input type="time" value={closure.endsAt} onChange={e => setClosure({ ...closure, endsAt: e.target.value })} /></Label></div><Label>{copy.label}<Input value={closure.label} onChange={e => setClosure({ ...closure, label: e.target.value })} /></Label>{confirmClosure && <p className="rounded-lg bg-[#f8f3f9] p-3 text-xs">{es ? `Se actualizará el cierre ${closure.date}, ${closure.startsAt}–${closure.endsAt} (${timezone}).` : `The closure will be updated for ${closure.date}, ${closure.startsAt}–${closure.endsAt} (${timezone}).`}</p>}<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => { setEditingClosure(null); setConfirmClosure(false); }}>{copy.cancel}</Button><Button onClick={() => confirmClosure ? closureMutation.mutate() : setConfirmClosure(true)} disabled={closureMutation.isPending}>{confirmClosure ? copy.save : copy.confirm}</Button></div></CardContent></Card></div>}
  </div>;
}

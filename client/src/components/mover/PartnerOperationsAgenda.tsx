import { useEffect, useMemo, useState } from "react";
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
import { dispatchRequest } from "./dispatchApi";
import { formatDateTime, formatTime, wallClockToUTC } from "@shared/timezone";

type CalendarPayload = {
  crews?: Array<{ window: { id: string; startsAt: string; endsAt: string; isAvailable?: boolean; label?: string | null }; crew: { id: string; name: string } }>;
  schedules?: Array<{ id: string; dayOfWeek: number; startsAt: string; endsAt: string }>;
  exceptions?: Array<{ id: string; startsAt: string; endsAt: string; kind: string; label?: string | null; timezone?: string }>;
  assignments?: Array<{ id: string; startsAt: string; endsAt: string; status: string; vehicleIds?: string[]; crewIds?: string[]; serviceId?: string | null; vehicleId?: string | null; vehicle?: { id: string; name: string } | null; crew?: { id: string; name: string } | null; service?: { id: string; name?: string } | null }>;
};
type Availability = { timezone: string; vehicles: Array<{ vehicle: { id: string; name: string; isActive: boolean }; intervals: Array<{ startsAt: string; endsAt: string }>; reservations: Array<{ id: string; startsAt: string; endsAt: string; status: "tentative" | "confirmed" }>; windows: Array<{ id: string; startsAt: string; endsAt: string; isAvailable: boolean; label?: string | null }> }> };
const dateString = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const nextDay = (value: string) => { const [y, m, d] = value.split("-").map(Number); const date = new Date(y, m - 1, d + 1, 12); return dateString(date); };
const addDays = (value: string, amount: number) => { const [y, m, d] = value.split("-").map(Number); const date = new Date(y, m - 1, d + amount, 12); return dateString(date); };
const dateInZone = (value: string, timezone: string) => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  const part = (type: string) => parts.find(item => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
};

export function PartnerOperationsAgenda({ operationsView }: { operationsView?: import("./operationsResourceView").OperationsResourceView } = {}) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const membership = usePartnerCompany();
  const active = operationsView || membership.active;
  const can = operationsView ? () => false : membership.can;
  const companyId = active?.company.id || "";
  const accessKey = operationsView ? `${companyId}:${operationsView.scope}` : `${companyId}:${membership.active?.membership.id || ""}:${membership.active?.membership.role || ""}:${[...(membership.active?.permissions || [])].sort().join(",")}`;
  const resourceRead = (resource: string) => operationsView ? `/api/admin/operations/partners/${encodeURIComponent(companyId)}/resources/${resource}` : `/api/partner/dispatch/${resource}`;
  const readKey = (key: string) => operationsView ? ["/api/admin/operations/partners", companyId, operationsView.scope, key] : [key, companyId];
  const timezone = active?.company.operatingTimezone || "America/Mexico_City";
  const canManage = can("availability:manage");
  const qc = useQueryClient();
  const today = dateInZone(new Date().toISOString(), timezone);
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(nextDay(today));
  const [filter, setFilter] = useState("all");
  const [resourceId, setResourceId] = useState("all");
  const [closure, setClosure] = useState({ date: today, startsAt: "00:00", endsAt: "23:59", label: "" });
  const [editingClosure, setEditingClosure] = useState<string | null>(null);
  const [confirmClosure, setConfirmClosure] = useState(false);
  const [closureError, setClosureError] = useState("");
  useEffect(() => {
    setConfirmClosure(false);
    setClosureError("");
    setFilter("all");
    setResourceId("all");
    setEditingClosure(null);
    setClosure({ date: today, startsAt: "00:00", endsAt: "23:59", label: "" });
  }, [accessKey]);
  const datesValid = /^\d{4}-\d{2}-\d{2}$/.test(fromDate) && /^\d{4}-\d{2}-\d{2}$/.test(toDate);
  const from = datesValid ? wallClockToUTC(`${fromDate}T00:00`, timezone).toISOString() : "";
  const to = datesValid ? wallClockToUTC(`${toDate}T00:00`, timezone).toISOString() : "";
  const rangeDays = datesValid ? Math.floor((Date.parse(`${toDate}T12:00:00Z`) - Date.parse(`${fromDate}T12:00:00Z`)) / 86400000) : 0;
  const rangeValid = datesValid && rangeDays >= 1 && rangeDays <= 62;
  const calendar = useQuery({ queryKey: [...readKey("partner-calendar"), from, to], enabled: !!companyId && rangeValid, queryFn: ({ signal }) => dispatchRequest<CalendarPayload>(`${resourceRead("calendar")}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { signal }) });
  const effective = useQuery({ queryKey: [...readKey("partner-effective-availability"), from, to], enabled: !!companyId && rangeValid, queryFn: ({ signal }) => dispatchRequest<Availability>(`${resourceRead("effective-availability")}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { signal }) });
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
    onSuccess: () => { invalidate(); setConfirmClosure(false); setEditingClosure(null); setClosure({ ...closure, label: "" }); toast.success(es ? "Cierre guardado" : "Closure saved"); },
    onError: (error: Error) => { setClosureError(error.message); toast.error(error.message); },
  });
  const deleteClosure = useMutation({ mutationFn: (id: string) => dispatchRequest(`/api/partner/dispatch/calendar/exceptions/${id}`, { method: "DELETE", body: JSON.stringify({ expectedCompanyId: companyId }) }), onSuccess: () => { invalidate(); toast.success(es ? "Cierre eliminado" : "Closure removed"); }, onError: (error: Error) => toast.error(error.message) });
  const vehicles = effective.data?.vehicles || [];
  const vehicleRows = vehicles.flatMap(row => [
    ...row.intervals.map((interval, i) => ({ id: `${row.vehicle.id}-effective-${i}`, kind: "vehicle", name: row.vehicle.name, start: interval.startsAt, end: interval.endsAt, status: "available", vehicleId: row.vehicle.id })),
    ...row.reservations.map(reservation => ({ id: reservation.id, kind: "reservation", name: row.vehicle.name, start: reservation.startsAt, end: reservation.endsAt, status: reservation.status, vehicleId: row.vehicle.id })),
    ...row.windows.filter(w => !w.isAvailable).map(window => ({ id: window.id, kind: "window", name: `${row.vehicle.name}${window.label ? ` · ${window.label}` : ""}`, start: window.startsAt, end: window.endsAt, status: "unavailable", vehicleId: row.vehicle.id })),
  ]);
  const crewRows = (calendar.data?.crews || []).map(row => ({ id: row.window.id, kind: "crew", name: row.crew.name, start: row.window.startsAt, end: row.window.endsAt, status: row.window.isAvailable === false ? "unavailable" : "available", vehicleId: row.crew.id }));
  const serviceRows = (calendar.data?.assignments || []).map(row => ({ id: row.id, kind: "service", name: row.service?.name || row.vehicle?.name || `${es ? "Servicio asignado" : "Assigned service"} · ${row.id.slice(0, 8)}`, start: row.startsAt, end: row.endsAt, status: row.status, vehicleId: row.vehicleId || row.vehicle?.id || row.crew?.id || "", resourceIds: [...(row.vehicleIds || []), ...(row.crewIds || [])] }));
  const closureRows = (calendar.data?.exceptions || []).map(row => ({ id: row.id, kind: "closure", name: row.label || (row.kind === "available" ? (es ? "Disponibilidad heredada · metadato" : "Legacy availability · metadata") : (es ? "Cierre de empresa" : "Company closure")), start: row.startsAt, end: row.endsAt, status: row.kind === "available" ? "metadata" : "blackout", vehicleId: "" }));
  const matchesResource = (row: { vehicleId: string; resourceIds?: string[] }) => resourceId === "all" || row.vehicleId === resourceId || row.resourceIds?.includes(resourceId);
  const rows = useMemo(() => [...vehicleRows, ...crewRows, ...serviceRows, ...closureRows].filter(row => (filter === "all" || (filter === "vehicle" ? ["vehicle", "reservation", "window"].includes(row.kind) : row.kind === filter)) && matchesResource(row)).sort((a, b) => a.start.localeCompare(b.start)), [vehicleRows, crewRows, serviceRows, closureRows, filter, resourceId]);
  const resourceOptions = Array.from(new Map([...vehicles.map(row => ({ id: row.vehicle.id, name: row.vehicle.name })), ...(calendar.data?.crews || []).map(row => ({ id: row.crew.id, name: row.crew.name }))].map(row => [row.id, row])).values());
  const title = es ? "Agenda de operaciones" : "Operations agenda";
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
  return <div className="min-w-0 space-y-5 [overflow-wrap:anywhere] [&_*]:min-w-0 [&_select]:max-w-full [&_input]:max-w-full [&_button]:whitespace-normal">
    {closureError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{closureError}</p>}
    {!!calendar.data?.schedules?.length && <details className="rounded-lg border bg-muted/20 p-3 text-sm">
      <summary className="cursor-pointer font-semibold">{es ? "Consultar horarios de empresa heredados · no abren disponibilidad" : "Review legacy company hours · do not grant availability"}</summary>
      <ul className="mt-2 space-y-1">{calendar.data.schedules.map(schedule => <li key={schedule.id}>{new Intl.DateTimeFormat(es ? "es-MX" : "en-US", { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 4 + schedule.dayOfWeek)))} · {schedule.startsAt}–{schedule.endsAt}</li>)}</ul>
    </details>}
    <header className="rounded-2xl bg-[#382443] px-5 py-5 text-white sm:px-7"><p className="text-[11px] font-bold uppercase tracking-[.22em] text-[#ffb26e]">U-Storage Go · {es ? "Despacho" : "Dispatch"}</p><h2 className="mt-2 text-2xl font-semibold">{title}</h2><p className="mt-1 text-sm text-white/70">{es ? "Vehículos, cuadrillas y servicios en una sola zona horaria." : "Vehicles, crews and assigned services in one company timezone."}</p></header>
    <Card className="border-[#e9dfeb]"><CardContent className="grid gap-4 p-4 sm:grid-cols-5"><div><Label>{copy.date}</Label><Input className="mt-1" type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} /></div><div><Label>{copy.through}</Label><Input className="mt-1" type="date" min={fromDate ? nextDay(fromDate) : undefined} max={fromDate ? addDays(fromDate, 62) : undefined} value={toDate} onChange={e => setToDate(e.target.value)} /></div><div><Label>{es ? "Tipo de recurso" : "Resource type"}</Label><select className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm" value={filter} onChange={e => setFilter(e.target.value)}><option value="all">{copy.all}</option><option value="vehicle">{copy.vehicles}</option><option value="crew">{copy.crews}</option><option value="service">{copy.services}</option><option value="closure">{copy.closures}</option></select></div><div><Label>{es ? "Recurso específico" : "Specific resource"}</Label><select className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm" value={resourceId} onChange={e => setResourceId(e.target.value)}><option value="all">{copy.resources}</option>{resourceOptions.map(resource => <option key={resource.id} value={resource.id}>{resource.name}</option>)}</select></div><div className="flex items-end justify-between gap-2"><div><p className="text-xs text-muted-foreground">{copy.timezone}</p><p className="text-xs font-semibold">{timezone}</p></div><Button size="sm" variant="outline" onClick={() => { setFromDate(today); setToDate(nextDay(today)); }}><RotateCcw className="mr-1 h-3.5 w-3.5" />{es ? "Hoy" : "Today"}</Button></div>{!rangeValid && <p role="alert" className="sm:col-span-5 text-sm text-rose-800">{es ? "El rango debe abarcar entre 1 y 62 días." : "Choose a range from 1 to 62 days."}</p>}</CardContent></Card>
    <div className="grid gap-4 md:grid-cols-3"><Card><CardContent className="flex items-center justify-between p-4"><div><p className="text-xs text-muted-foreground">{copy.vehicles}</p><p className="mt-1 text-2xl font-semibold">{vehicles.length}</p></div><CarFront className="h-5 w-5 text-[#ef7521]" /></CardContent></Card><Card><CardContent className="flex items-center justify-between p-4"><div><p className="text-xs text-muted-foreground">{copy.crews}</p><p className="mt-1 text-2xl font-semibold">{calendar.data?.crews?.length || 0}</p></div><Users className="h-5 w-5 text-[#824b85]" /></CardContent></Card><Card><CardContent className="flex items-center justify-between p-4"><div><p className="text-xs text-muted-foreground">{copy.services}</p><p className="mt-1 text-2xl font-semibold">{calendar.data?.assignments?.length || 0}</p></div><Wrench className="h-5 w-5 text-[#9b4e18]" /></CardContent></Card></div>
    {canManage && <Card className="border-[#eddbcc]"><CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><CalendarDays className="h-4 w-4 text-[#ef7521]" />{copy.closure}</CardTitle><p className="text-xs text-muted-foreground">{es ? "Cierre de toda la empresa, independiente del horario de cada vehículo." : "A company-wide closure, separate from each vehicle's schedule."}</p></CardHeader><CardContent className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_1.5fr_auto]"><Input type="date" value={closure.date} onChange={e => setClosure({ ...closure, date: e.target.value })} /><Input type="time" aria-label={copy.start} value={closure.startsAt} onChange={e => setClosure({ ...closure, startsAt: e.target.value })} /><Input type="time" aria-label={copy.end} value={closure.endsAt} onChange={e => setClosure({ ...closure, endsAt: e.target.value })} /><Input placeholder={copy.label} value={closure.label} onChange={e => setClosure({ ...closure, label: e.target.value })} /><Button onClick={() => { setEditingClosure(null); setConfirmClosure(true); }}><Plus className="mr-1.5 h-4 w-4" />{copy.add}</Button>
      {confirmClosure && <div className="sm:col-span-5 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#f8f3f9] p-3 text-sm"><span>{es ? `Se bloqueará a toda la empresa el ${closure.date}, ${closure.startsAt}–${closure.endsAt} (${timezone}).` : `Company-wide dispatch will be blocked on ${closure.date}, ${closure.startsAt}–${closure.endsAt} (${timezone}).`}</span><div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => setConfirmClosure(false)}>{copy.cancel}</Button><Button size="sm" disabled={closureMutation.isPending} onClick={() => closureMutation.mutate()}><Check className="mr-1 h-4 w-4" />{copy.save}</Button></div></div>}
    </CardContent></Card>}
    {(calendar.isLoading || effective.isLoading) ? <div className="space-y-3">{[0, 1, 2].map(n => <div key={n} className="h-20 animate-pulse rounded-xl bg-muted" />)}</div> : calendar.isError || effective.isError ? <Card><CardContent className="py-10 text-center"><p className="text-sm text-muted-foreground">{copy.loadingError}</p><Button className="mt-3" variant="outline" onClick={() => { void calendar.refetch(); void effective.refetch(); }}>{copy.retry}</Button></CardContent></Card> : <Card className="border-[#e9dfeb]"><CardHeader className="pb-3"><CardTitle className="text-base">{es ? "Actividad por horario" : "Activity by time"}</CardTitle></CardHeader><CardContent className="space-y-2">{rows.map(row => {
      const vehicleResource = row.kind === "vehicle" || row.kind === "reservation" || row.kind === "window";
      const vehicleName = row.name;
      return <article key={`${row.kind}-${row.id}`} className="flex flex-col gap-3 rounded-xl border border-[#eee7ef] p-3 sm:flex-row sm:items-center"><div className="flex min-w-0 flex-1 items-center gap-3"><div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${row.kind === "service" ? "bg-[#f8ece3] text-[#9b4e18]" : row.kind === "crew" ? "bg-[#f3edf5] text-[#824b85]" : "bg-[#f8f3f9] text-[#664c72]"}`}>{row.kind === "service" ? <Wrench className="h-4 w-4" /> : row.kind === "crew" ? <Users className="h-4 w-4" /> : <CarFront className="h-4 w-4" />}</div><div className="min-w-0"><p className="truncate text-sm font-semibold">{vehicleName}</p><p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"><Clock3 className="h-3 w-3" />{formatDateTime(row.start, { timezone })} – {formatTime(row.end, { timezone })}</p>{row.status === "metadata" && <p className="mt-1 text-[11px] text-muted-foreground">{copy.metadata}</p>}</div></div><div className="flex items-center justify-between gap-2 sm:justify-end"><Badge variant="outline" className={row.status === "available" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : row.status === "tentative" ? "border-amber-300 bg-amber-50 text-amber-900" : row.status === "confirmed" ? "border-[#664c72] bg-[#664c72] text-white" : ""}>{statusText(row.status)}</Badge>{vehicleResource && <Link href={`/mover/dashboard/fleet?tab=availability&vehicleId=${encodeURIComponent(row.vehicleId)}&date=${dateInZone(row.start, timezone)}`} className="text-xs font-semibold text-[#824b85] underline">{es ? "Abrir vehículo" : "Open vehicle"}</Link>}{row.kind === "closure" && canManage && row.status !== "metadata" && <div className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => { const exception = calendar.data?.exceptions?.find(x => x.id === row.id); if (exception) openEdit(exception); }}>{es ? "Editar" : "Edit"}</Button><Button size="sm" variant="ghost" disabled={deleteClosure.isPending} onClick={() => { if (window.confirm(es ? "¿Eliminar el cierre de empresa?" : "Remove this company closure?")) deleteClosure.mutate(row.id); }}>{es ? "Quitar" : "Remove"}</Button></div>}</div></article>;
    })}{!rows.length && <div className="py-12 text-center"><CalendarDays className="mx-auto h-8 w-8 text-[#9a789f]" /><p className="mt-3 font-medium">{copy.empty}</p></div>}
      {(calendar.data?.schedules?.length || 0) > 0 && <div className="mt-4 border-t pt-4"><p className="text-xs font-semibold">{es ? "Horarios recurrentes heredados · solo metadatos" : "Legacy recurring schedules · metadata only"}</p><p className="mt-1 text-xs text-muted-foreground">{es ? "No restringen disponibilidad efectiva ni se editan desde aquí." : "These do not constrain effective availability and are read-only here."}</p></div>}
    </CardContent></Card>}
    {editingClosure && <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#261c2c]/40 p-4"><Card className="w-full max-w-lg"><CardHeader><CardTitle>{es ? "Editar cierre de empresa" : "Edit company closure"}</CardTitle></CardHeader><CardContent className="space-y-3"><Label>{copy.date}<Input type="date" value={closure.date} onChange={e => setClosure({ ...closure, date: e.target.value })} /></Label><div className="grid grid-cols-2 gap-3"><Label>{copy.start}<Input type="time" value={closure.startsAt} onChange={e => setClosure({ ...closure, startsAt: e.target.value })} /></Label><Label>{copy.end}<Input type="time" value={closure.endsAt} onChange={e => setClosure({ ...closure, endsAt: e.target.value })} /></Label></div><Label>{copy.label}<Input value={closure.label} onChange={e => setClosure({ ...closure, label: e.target.value })} /></Label>{confirmClosure && <p className="rounded-lg bg-[#f8f3f9] p-3 text-xs">{es ? `Se actualizará el cierre ${closure.date}, ${closure.startsAt}–${closure.endsAt} (${timezone}).` : `The closure will be updated for ${closure.date}, ${closure.startsAt}–${closure.endsAt} (${timezone}).`}</p>}<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => { setEditingClosure(null); setConfirmClosure(false); }}>{copy.cancel}</Button><Button onClick={() => confirmClosure ? closureMutation.mutate() : setConfirmClosure(true)} disabled={closureMutation.isPending}>{confirmClosure ? copy.save : copy.confirm}</Button></div></CardContent></Card></div>}
  </div>;
}

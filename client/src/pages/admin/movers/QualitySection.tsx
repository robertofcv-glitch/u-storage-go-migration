import { useState, type FormEvent } from "react";
import { AlertCircle, ArrowUpRight, BadgeCheck, Clock3, Plus, RefreshCw, ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { MoverQualityView, QualityEvent, QualityIncident } from "@shared/moverQuality";
import { createMoverIncident, updateMoverIncident, useMoverQuality } from "./api";

type Draft = { title: string; reason: string; assigneeId: string; serviceId: string; vehicleId: string; personnelId: string };
const blank: Draft = { title: "", reason: "", assigneeId: "", serviceId: "", vehicleId: "", personnelId: "" };

function dateLabel(value: string, es: boolean) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(es ? "es-MX" : "en-US", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function sourceHref(event: QualityEvent, companyId: string) {
  return `/api/admin/operations/partners/${encodeURIComponent(companyId)}/activity/${encodeURIComponent(event.source)}/${encodeURIComponent(event.sourceId)}`;
}

function ErrorNotice({ error, retry, es }: { error: unknown; retry: () => void; es: boolean }) {
  const status = error instanceof Error ? error.message : "";
  const conflict = status === "409";
  return <div role="alert" className="flex flex-col gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 sm:flex-row sm:items-center sm:justify-between">
    <div className="flex items-start gap-3 text-sm"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive"/><span>{conflict ? (es ? "Este incidente cambió desde que lo abriste. Recarga los datos; no se volverá a enviar automáticamente." : "This incident changed since you opened it. Reload the record; your update will not be replayed automatically.") : (es ? `No se pudo guardar. Error ${status || "de red"}.` : `Could not save. Error ${status || "from network"}.`)}</span></div>
    <Button variant="outline" size="sm" onClick={retry}><RefreshCw className="mr-2 h-3.5 w-3.5"/>{es ? "Recargar" : "Reload"}</Button>
  </div>;
}

function EventHistory({ events, es, partnerId }: { events: QualityEvent[]; es: boolean; partnerId: string }) {
  if (!events.length) return <p className="text-xs text-muted-foreground">{es ? "Aún no hay historial." : "No history recorded yet."}</p>;
  return <ol className="space-y-3 border-l border-border pl-4">
    {events.map((event) => <li key={event.id} className="relative">
      <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-primary"/>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"><span>{dateLabel(event.recordedAt, es)}</span><span aria-hidden="true">·</span><span>{event.action}</span></div>
      <p className="mt-1 text-xs text-muted-foreground">Actor: {event.actorName || event.actorId || (es ? "No registrado" : "Not recorded")}</p>
      {event.reason && <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{event.reason}</p>}
      {event.incidentState && <details className="mt-2 text-xs text-muted-foreground"><summary className="cursor-pointer">{es ? "Estado registrado" : "Recorded state"} · v{event.version}</summary><dl className="mt-2 space-y-1 break-all"><dt>{event.incidentState.title} · {event.incidentState.status}</dt><dd>{es ? "Responsable" : "Assignee"}: {event.incidentState.assigneeId || "—"}</dd><dd>{es ? "Servicio" : "Service"}: {event.incidentState.serviceId || "—"}</dd><dd>{es ? "Vehículo" : "Vehicle"}: {event.incidentState.vehicleId || "—"}</dd><dd>{es ? "Personal" : "Personnel"}: {event.incidentState.personnelId || "—"}</dd></dl></details>}
      <a className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline" href={sourceHref(event, partnerId)}>{es ? `Ver fuente · ${event.source}` : `Open source · ${event.source}`}<ArrowUpRight className="h-3 w-3"/></a>
    </li>)}
  </ol>;
}

function IncidentForm({ id, view, incident, onDone, es }: { id: string; view: MoverQualityView; incident?: QualityIncident; onDone: () => void; es: boolean }) {
  const [draft, setDraft] = useState<Draft>(incident ? {
    title: incident.title, reason: "", assigneeId: incident.assigneeId || "",
    serviceId: incident.serviceId || "", vehicleId: incident.vehicleId || "", personnelId: incident.personnelId || "",
  } : blank);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof Draft, value: string) => setDraft((current) => ({ ...current, [key]: value }));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true); setError(null);
    const input = {
      expectedCompanyId: view.companyId, title: draft.title, reason: draft.reason,
      assigneeId: draft.assigneeId || null, serviceId: draft.serviceId || null,
      vehicleId: draft.vehicleId || null, personnelId: draft.personnelId || null,
    };
    try {
      if (incident) await updateMoverIncident(id, incident.id, { ...input, expectedVersion: incident.version, status: incident.status });
      else await createMoverIncident(id, input);
      onDone();
    } catch (cause) { setError(cause); }
    finally { setSaving(false); }
  };
  const optionSelect = (label: string, value: string, onChange: (value: string) => void, options: { id: string; name: string }[]) => <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">{label}<Select value={value || "__none"} onValueChange={(next) => onChange(next === "__none" ? "" : next)}><SelectTrigger className="min-h-10 py-2 text-sm"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="__none">{es ? "Sin vínculo" : "No link"}</SelectItem>{options.map((option) => <SelectItem key={option.id} value={option.id}>{option.name}</SelectItem>)}</SelectContent></Select></label>;
  const resources = view.resources;
  return <form onSubmit={(event) => void submit(event)} className="space-y-4 rounded-xl border border-primary/20 bg-primary/[0.025] p-4">
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="grid gap-1.5 text-xs font-medium text-muted-foreground sm:col-span-2">{es ? "Título" : "Title"}<input required maxLength={160} value={draft.title} onChange={(event) => set("title", event.target.value)} className="h-10 rounded-lg border bg-background px-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring"/></label>
      <label className="grid gap-1.5 text-xs font-medium text-muted-foreground sm:col-span-2">{es ? "Razón / nota interna" : "Reason / internal-only note"}<textarea required maxLength={2000} value={draft.reason} onChange={(event) => set("reason", event.target.value)} rows={4} className="resize-y rounded-lg border bg-background px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring"/><span className="font-normal">{es ? "Visible solo para operaciones; nunca se muestra a la empresa asociada." : "Visible to operations only; never shown to the partner."}</span></label>
      {optionSelect(es ? "Asignar a" : "Assign to", draft.assigneeId, (value) => set("assigneeId", value), view.assignees.map((person) => ({ id: person.id, name: person.fullName || person.id })))}
      {optionSelect(es ? "Servicio" : "Service", draft.serviceId, (value) => set("serviceId", value), resources.services.map((item) => ({ id: item.id, name: item.id })))}
      {optionSelect(es ? "Vehículo" : "Vehicle", draft.vehicleId, (value) => set("vehicleId", value), resources.vehicles.map((item) => ({ id: item.id, name: item.name || item.id })))}
      {optionSelect(es ? "Personal" : "Personnel", draft.personnelId, (value) => set("personnelId", value), resources.personnel.map((item) => ({ id: item.id, name: item.name || item.id })))}
    </div>
    {!!error && <ErrorNotice error={error} retry={() => window.location.reload()} es={es}/>}
    <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="ghost" onClick={onDone}>{es ? "Cancelar" : "Cancel"}</Button><Button type="submit" disabled={saving}>{saving ? (es ? "Guardando…" : "Saving…") : (es ? "Guardar incidente" : incident ? "Save changes" : "Create incident")}</Button></div>
  </form>;
}

function IncidentCard({ incident, view, id, es, reload }: { incident: QualityIncident; view: MoverQualityView; id: string; es: boolean; reload: () => void }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [pendingStatus, setPendingStatus] = useState<QualityIncident["status"] | null>(null);
  const [transitionReason, setTransitionReason] = useState("");
  const changeStatus = async (next: QualityIncident["status"]) => {
    setBusy(true); setError(null);
    try {
      await updateMoverIncident(id, incident.id, {
        expectedCompanyId: view.companyId, expectedVersion: incident.version, title: incident.title,
        reason: next === "resolved" || incident.status === "resolved" ? transitionReason.trim() : incident.reason,
        assigneeId: incident.assigneeId, serviceId: incident.serviceId, vehicleId: incident.vehicleId,
        personnelId: incident.personnelId, status: next,
      });
      setPendingStatus(null);
      setTransitionReason("");
      reload();
    } catch (cause) { setError(cause); }
    finally { setBusy(false); }
  };
  const statusLabel = incident.status === "in_progress" ? (es ? "En progreso" : "In progress") : incident.status === "resolved" ? (es ? "Resuelto" : "Resolved") : (es ? "Abierto" : "Open");
  return <Card className="overflow-hidden border-border/80">
    <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0 bg-muted/25 px-4 py-4 sm:px-5">
      <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><CardTitle className="text-base">{incident.title}</CardTitle><Badge variant={incident.status === "resolved" ? "secondary" : "outline"}>{statusLabel}</Badge></div><p className="mt-1 text-xs text-muted-foreground">{es ? "Actualizado" : "Updated"} {dateLabel(incident.updatedAt, es)}{incident.assigneeId ? ` · ${view.assignees.find((person) => person.id === incident.assigneeId)?.fullName || incident.assigneeId}` : ` · ${es ? "Sin asignar" : "Unassigned"}`}</p></div>
      {view.canWrite && !editing && <Button variant="outline" size="sm" onClick={() => setEditing(true)}>{es ? "Editar" : "Edit"}</Button>}
    </CardHeader>
    <CardContent className="space-y-4 p-4 sm:p-5">
      {editing && view.canWrite ? <IncidentForm id={id} view={view} incident={incident} es={es} onDone={() => { setEditing(false); reload(); }}/> : <>
        <p className="whitespace-pre-wrap text-sm leading-relaxed">{incident.reason}</p>
        <div className="flex flex-wrap gap-2">{incident.serviceId && <Badge variant="outline">{es ? "Servicio" : "Service"} · {incident.serviceId}</Badge>}{incident.vehicleId && <Badge variant="outline">{es ? "Vehículo" : "Vehicle"} · {view.resources.vehicles.find((item) => item.id === incident.vehicleId)?.name || incident.vehicleId}</Badge>}{incident.personnelId && <Badge variant="outline">{es ? "Personal" : "Personnel"} · {view.resources.personnel.find((item) => item.id === incident.personnelId)?.name || incident.personnelId}</Badge>}</div>
        <div className="border-t pt-4"><h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground"><Clock3 className="h-3.5 w-3.5"/>{es ? "Historial inmutable" : "Immutable history"}</h3><EventHistory events={incident.history} es={es} partnerId={id}/></div>
        {error && <ErrorNotice error={error} retry={() => { setError(null); reload(); }} es={es}/>}
        {view.canWrite && <div className="flex flex-wrap gap-2 border-t pt-4">
          {incident.status === "resolved" ? <Button size="sm" variant="outline" disabled={busy} onClick={() => setPendingStatus("open")}>{es ? "Reabrir incidente" : "Reopen incident"}</Button> : <>
            {incident.status === "open" && <Button size="sm" variant="outline" disabled={busy} onClick={() => void changeStatus("in_progress")}>{es ? "Iniciar trabajo" : "Start work"}</Button>}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setPendingStatus("resolved")}>{es ? "Marcar resuelto" : "Mark resolved"}</Button>
          </>}
        </div>}
        {pendingStatus && <form className="space-y-3 rounded-lg border border-primary/20 bg-primary/[0.025] p-3" onSubmit={(event) => { event.preventDefault(); void changeStatus(pendingStatus); }}>
          <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">{pendingStatus === "resolved" ? (es ? "Razón para resolver · requerida" : "Reason for resolution · required") : (es ? "Razón para reabrir · requerida" : "Reason for reopening · required")}<textarea required maxLength={2000} value={transitionReason} onChange={(event) => setTransitionReason(event.target.value)} rows={3} className="resize-y rounded-lg border bg-background px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring"/><span className="font-normal">{es ? "Nota interna, nunca visible para la empresa asociada." : "Internal-only note; never visible to the partner."}</span></label>
          <div className="flex justify-end gap-2"><Button type="button" size="sm" variant="ghost" onClick={() => { setPendingStatus(null); setTransitionReason(""); }}>{es ? "Cancelar" : "Cancel"}</Button><Button type="submit" size="sm" disabled={busy || !transitionReason.trim()}>{es ? "Confirmar cambio" : "Confirm status change"}</Button></div>
        </form>}
      </>}
    </CardContent>
  </Card>;
}

export function QualitySection({ id, scope }: { id: string; scope: string }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const query = useMoverQuality(id, scope);
  const [creating, setCreating] = useState(false);
  if (query.isLoading) return <section className="space-y-4" aria-label={es ? "Cargando calidad" : "Loading quality"}><div className="workspace-skeleton h-28"/><div className="workspace-skeleton h-48"/><div className="workspace-skeleton h-48"/></section>;
  if (query.isError || !query.data) return <section className="rounded-xl border bg-card p-6"><p role="alert">{(query.error instanceof Error ? query.error.message : "") === "403" ? (es ? "Acceso denegado a la calidad de esta empresa." : "Access to this company’s quality records was denied.") : (es ? "No se pudo cargar la calidad." : "Quality records could not be loaded.")}</p><Button className="mt-4" variant="outline" onClick={() => void query.refetch()}>{es ? "Reintentar" : "Retry"}</Button></section>;
  const view = query.data;
  return <section className="space-y-5">
    <header className="flex flex-col gap-4 border-b border-border/70 pb-5 sm:flex-row sm:items-end sm:justify-between"><div><p className="workspace-kicker">{es ? "EVIDENCIA OPERATIVA" : "OPERATIONAL EVIDENCE"}</p><h2 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">{es ? "Calidad e incidentes" : "Quality & incidents"}</h2><p className="mt-2 max-w-2xl text-sm text-muted-foreground">{es ? "Indicadores basados en registros y una lista de trabajo interna. No son reseñas ni calificaciones." : "Evidence-based indicators and an internal work queue—not reviews or ratings."}</p></div>{view.canWrite && view.incidentsAvailable && <Button onClick={() => setCreating((open) => !open)}><Plus className="mr-2 h-4 w-4"/>{es ? "Nuevo incidente" : "New incident"}</Button>}</header>
    <Card className="border-border/80"><CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><BadgeCheck className="h-4 w-4 text-primary"/>{es ? "Indicadores observados" : "Observed indicators"}</CardTitle></CardHeader><CardContent>
      <div className="mb-4 rounded-lg border border-amber-800/15 bg-amber-500/5 px-3 py-2 text-xs leading-relaxed text-muted-foreground">{es ? "Ventana" : "Window"}: {dateLabel(view.window.from, es)} — {dateLabel(view.window.to, es)}. {view.window.basis}</div>
      {view.indicators.length ? <div className="divide-y">{view.indicators.map((indicator) => <div key={indicator.key} className="grid gap-1 py-3 sm:grid-cols-[minmax(120px,0.8fr)_minmax(0,2fr)] sm:gap-5"><div><p className="text-sm font-semibold">{indicator.key.replaceAll("_", " ")}</p><p className="mt-0.5 text-xs tabular-nums text-muted-foreground">{indicator.numerator === null ? (es ? "No disponible" : "Unavailable") : `${indicator.numerator} / ${indicator.denominator}`}</p></div><div className="text-xs leading-relaxed text-muted-foreground"><p>{indicator.definition}</p><p className="mt-1">{es ? "Cobertura: " : "Coverage: "}{indicator.coverage}</p></div></div>)}</div> : <p className="py-3 text-sm text-muted-foreground">{es ? "No hay indicadores configurados." : "No indicators are configured."}</p>}
      <p className="mt-3 flex items-start gap-2 border-t pt-3 text-xs text-muted-foreground"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0"/>{es ? "El denominador es el conjunto de registros elegibles dentro de la ventana; la cobertura explica qué evidencia pudo observarse. Un valor nulo significa que no está disponible, no cero." : "The denominator is the eligible record set in the window; coverage describes which evidence could be observed. Null means unavailable, not zero."}</p>
    </CardContent></Card>
    <p className="text-sm text-muted-foreground">{es ? "Seguimiento interno de operaciones, no tickets de atención al cliente. Registrar o resolver un incidente no desactiva al Mover, modifica servicios o compromisos, ni realiza cargos o ajustes financieros." : "Internal operational follow-up, not customer-support tickets. Recording or resolving an incident does not deactivate the Mover, change services or commitments, or create charges or financial adjustments."}</p>
    {!view.incidentsAvailable && <div className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">{es ? "La fuente de incidentes no está disponible." : "The incident source is unavailable."}</div>}
    {creating && view.canWrite && view.incidentsAvailable && <IncidentForm id={id} view={view} es={es} onDone={() => { setCreating(false); void query.refetch(); }}/>}
    {view.incidentsAvailable && (view.incidents.length ? <div className="space-y-3">{view.incidents.map((incident) => <IncidentCard key={incident.id} incident={incident} id={id} view={view} es={es} reload={() => void query.refetch()}/>)}</div> : <div className="rounded-xl border border-dashed bg-muted/15 px-5 py-8 text-center"><div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><BadgeCheck className="h-5 w-5"/></div><h3 className="mt-3 text-sm font-semibold">{es ? "Sin incidentes registrados" : "No incidents recorded"}</h3><p className="mt-1 text-sm text-muted-foreground">{es ? "No se infieren puntuaciones ni reseñas." : "No ratings or reviews are inferred."}</p></div>)}
  </section>;
}

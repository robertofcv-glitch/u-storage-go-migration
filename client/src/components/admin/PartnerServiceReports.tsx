import { PlatformSelect } from "@/components/ui/platform-select";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ClipboardList, RefreshCw, Trash2 } from "lucide-react";
import type { PartnerCheck, PartnerEvent, PartnerJob, PartnerCommandResult } from "@shared/partnerJobs";
import { PARTNER_REPORT_KINDS } from "@shared/partnerJobs";
import { SERVICE_LIFECYCLE } from "@shared/serviceLifecycle";
import { PLATFORM_CAPABILITIES, hasPlatformPermission } from "@shared/platformAdmin";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { dispatchRequest } from "@/components/mover/dispatchApi";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PartnerIncidentSummary } from "@/components/mover/PartnerIncidentSummary";

const makeKey = () => crypto.randomUUID();
const enumLabels: Record<string, [string, string]> = {
  readiness: ["Preparación", "Readiness"], departure: ["Salida", "Departure"], arrival: ["Llegada", "Arrival"], loading: ["Carga", "Loading"],
  transport: ["Traslado", "Transport"], unloading: ["Descarga", "Unloading"], completion: ["Finalización", "Completion"],
  incident: ["Incidencia", "Incident"], correction: ["Corrección", "Correction"], delay: ["Retraso", "Delay"], access: ["Acceso", "Access"],
  damage: ["Daño", "Damage"], safety: ["Seguridad", "Safety"], resources: ["Recursos", "Resources"], other: ["Otro", "Other"],
  acknowledged: ["Acusado", "Acknowledged"], rejected: ["Rechazado", "Rejected"], resolved: ["Resuelto", "Resolved"],
  check: ["Verificación", "Check"], report: ["Informe", "Report"], configure: ["Configuración", "Configuration"], review: ["Revisión", "Review"],
  pending: ["Pendiente", "Pending"], completed: ["Completado", "Completed"], blocked: ["Con impedimentos", "Blocked"], not_applicable: ["No aplica", "Not applicable"],
};
const enumLabel = (value: string | undefined, es: boolean) => value ? enumLabels[value]?.[es ? 0 : 1] || value.replace(/[_-]/g, " ") : "—";
const compatibilityLabel = (value: string, es: boolean) => value === "legacy_evidence_only"
  ? (es ? "Solo evidencia heredada" : "Legacy evidence only")
  : value === "unreviewed" ? (es ? "Sin revisar" : "Unreviewed") : value.replace(/[_-]/g, " ");
const lifecycleStageLabel = (stage: string | undefined, es: boolean) => {
  if (!stage) return "—";
  const found = SERVICE_LIFECYCLE.find(item => item.key === stage);
  return found ? (es ? found.es : found.en) : stage.replace(/[_-]/g, " ");
};
const defaultChecks: PartnerCheck[] = [
  { key: "vehicle_confirmed", titleEs: "Vehículo confirmado", titleEn: "Vehicle confirmed", description: "Confirm the intended vehicle and capacity.", applicability: "When a vehicle is assigned", owner: "partner", state: "draft" },
  { key: "crew_plan", titleEs: "Plan de cuadrilla", titleEn: "Crew plan", description: "Record the planned crew for this service.", applicability: "Before departure", owner: "partner", state: "draft" },
  { key: "equipment_materials", titleEs: "Equipo y materiales", titleEn: "Equipment and materials", description: "Review equipment/materials against the agreed scope.", applicability: "Where included in the service scope", owner: "partner", state: "draft" },
  { key: "route_access", titleEs: "Ruta e instrucciones de acceso", titleEn: "Route and access instructions", description: "Review the recorded route and access instructions.", applicability: "Before carrying out the service", owner: "partner", state: "draft" },
];
type Props = { serviceId: string; lang: "es" | "en" };
type ReviewState = Record<string, { decision: "acknowledged" | "rejected" | "resolved"; note: string }>;
type RichEvent = PartnerEvent & { actorName?: string | null };

export function PartnerServiceReports({ serviceId, lang }: Props) {
  const es = lang === "es";
  const identity = useCurrentIdentity();
  const qc = useQueryClient();
  const permissions = (identity.data?.isImpersonated ? identity.data.operatorAccess : identity.data?.user)?.effectivePermissions || [];
  const canPrepare = hasPlatformPermission(permissions, PLATFORM_CAPABILITIES.SERVICE_OPERATIONS_PREPARE);
  const canExecute = hasPlatformPermission(permissions, PLATFORM_CAPABILITIES.SERVICE_OPERATIONS_EXECUTE);
  const [checks, setChecks] = useState<PartnerCheck[]>(defaultChecks);
  const [review, setReview] = useState<ReviewState>({});
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loadedVersion, setLoadedVersion] = useState<string | null>(null);
  const loadedAssignment = useRef<{ companyId: string; assignmentId: string; version: string } | null>(null);
  const requestKeys = useRef(new Map<string, { signature: string; key: string }>());
  const queryKey = ["admin-partner-service", serviceId] as const;
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => dispatchRequest<PartnerJob>(`/api/admin/services/${encodeURIComponent(serviceId)}/partner-workspace`, { signal }),
    staleTime: 0, gcTime: 0, refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  useEffect(() => {
    if (!query.data) return;
    const loaded = loadedAssignment.current;
    if (!loaded || loaded.companyId !== query.data.companyId || loaded.assignmentId !== query.data.assignmentId) {
      loadedAssignment.current = { companyId: query.data.companyId, assignmentId: query.data.assignmentId, version: query.data.version };
      setLoadedVersion(query.data.version);
      setChecks(query.data.checks?.map(item => ({ ...item })) || []);
      setReview({});
      requestKeys.current.clear();
    }
  }, [query.data?.companyId, query.data?.assignmentId]);
  const command = useMutation({
    mutationFn: ({ body }: { body: Record<string, unknown> }) => dispatchRequest<PartnerCommandResult>(`/api/admin/services/${encodeURIComponent(serviceId)}/partner-workspace/commands`, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: async (result, { body }) => {
      setError(""); requestKeys.current.clear();
      await qc.invalidateQueries({ queryKey });
      setLoadedVersion(result.serviceVersion);
      if (body.command === "review") setReview(current => ({ ...current, [String(body.reportId)]: { decision: "acknowledged", note: "" } }));
      setSuccess(es ? "Registro guardado sin cambio de etapa." : "Record saved without a stage change.");
    },
    onError: (err: Error & { status?: number }) => {
      setSuccess(""); setError(err.message);
      if ([403, 404, 409].includes(err.status || 0)) void query.refetch();
    },
  });
  const job = query.data;
  const staleVersion = !!job && !!loadedVersion && (job.version !== loadedVersion ||
    loadedAssignment.current?.companyId !== job.companyId || loadedAssignment.current?.assignmentId !== job.assignmentId);
  const canConfigure = canPrepare && !job?.terminal && !staleVersion;
  const canReview = canExecute && !job?.terminal && !staleVersion;
  const envelope = (key: string) => job ? { key, expectedCompanyId: job.companyId, expectedAssignmentId: job.assignmentId, expectedVersion: loadedVersion || job.version } : {};
  const stableKey = (scope: string, payload: Record<string, unknown>) => {
    const signature = JSON.stringify(payload);
    const prior = requestKeys.current.get(scope);
    if (prior?.signature === signature) return prior.key;
    const key = makeKey();
    requestKeys.current.set(scope, { signature, key });
    return key;
  };
  const updateCheck = (index: number, patch: Partial<PartnerCheck>) => setChecks(items => items.map((check, i) => i === index ? { ...check, ...patch } : check));
  const addCheck = () => {
    if (!canConfigure || checks.length >= 24) return;
    const n = checks.length + 1;
    setChecks(items => [...items, { key: `partner_check_${n}`, titleEs: `Verificación ${n}`, titleEn: `Check ${n}`, description: "", applicability: "", owner: "partner", state: "draft" }]);
  };
  const reloadLatest = async () => {
    const result = await query.refetch();
    if (!result.data) return;
    loadedAssignment.current = { companyId: result.data.companyId, assignmentId: result.data.assignmentId, version: result.data.version };
    setLoadedVersion(result.data.version);
    setChecks(result.data.checks?.map(item => ({ ...item })) || []);
    setReview({});
    requestKeys.current.clear();
    setError("");
  };
  const submitConfig = (event: FormEvent) => {
    event.preventDefault();
    if (!job || !canConfigure) return;
    setError("");
    const payload = { ...envelope(""), command: "configure", checks };
    command.mutate({ body: { ...payload, key: stableKey("configure", payload) } });
  };
  const submitReview = (event: FormEvent, eventItem: PartnerEvent) => {
    event.preventDefault();
    if (!job || !canReview) return;
    const form = review[eventItem.id] || { decision: "acknowledged" as const, note: "" };
    setError("");
    const payload = { ...envelope(""), command: "review", reportId: eventItem.id, decision: form.decision, note: form.note.trim() };
    command.mutate({ body: { ...payload, key: stableKey(`review:${eventItem.id}`, payload) } });
  };
  const t = (esText: string, enText: string) => es ? esText : enText;
  if (query.isLoading) return <div className="space-y-3" aria-label={t("Cargando registro del socio", "Loading partner record")}><div className="h-28 animate-pulse rounded-xl bg-muted" /><div className="h-48 animate-pulse rounded-xl bg-muted" /></div>;
  if (query.isError || !job) {
    const status = (query.error as Error & { status?: number })?.status;
    return <Card className="border-amber-200"><CardContent className="flex flex-col items-start gap-3 py-6 sm:flex-row sm:items-center"><AlertTriangle className="h-6 w-6 text-amber-700" /><div className="flex-1"><h3 className="font-semibold">{status === 409 ? t("Sin asignación aceptada vigente", "No accepted current assignment") : t("Registro de ejecución no disponible", "Execution record unavailable")}</h3><p className="mt-1 text-sm text-muted-foreground">{status === 409 ? t("El espacio de trabajo del socio solo existe para una asignación aceptada actual.", "A partner workspace exists only for a current accepted assignment.") : (query.error as Error)?.message || t("No se pudo cargar el registro.", "Could not load the record.")}</p></div>{status !== 409 && <Button variant="outline" onClick={() => query.refetch()}><RefreshCw />{t("Reintentar", "Retry")}</Button>}</CardContent></Card>;
  }
  const events = (job.events || []) as RichEvent[];
  const reports = events.filter(event => event.type === "report");
  const latestReview = (reportId: string) => events.filter(event => event.type === "review" && event.reportId === reportId).sort((a, b) => +new Date(b.recordedAt) - +new Date(a.recordedAt));
  const latestCheckEvent = (checkKey: string) => events.filter(event => event.type === "check" && event.checkKey === checkKey).sort((a, b) => +new Date(b.recordedAt) - +new Date(a.recordedAt))[0];
  return <div className="min-w-0 max-w-full space-y-5 break-words rounded-xl border border-[#e5d8d2] bg-[#fffdfa] p-4 sm:p-5 [&_button]:max-w-full [&_button]:whitespace-normal">
    <PartnerIncidentSummary job={job} es={es} />
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.16em] text-[#a34f31]">{t("Espacio del socio", "Partner workspace")}</p><h2 className="mt-1 text-xl font-semibold text-[#38213f]">{t("Preparación e informes", "Readiness & reports")}</h2><p className="mt-1 text-sm text-muted-foreground">{job.folio} · {job.assignmentId.slice(0, 8)} · {lifecycleStageLabel(job.stage || job.rawStage, es)}</p></div><Badge variant="outline">{compatibilityLabel(job.compatibility, es)}</Badge></header>
    <div className="rounded-lg border border-[#ead9b9] bg-[#fff8e9] p-3 text-sm text-[#6f4d24]"><strong>{t("Sin efecto en etapa.", "No stage effect.")}</strong> {t("La configuración de preparación es un borrador no bloqueante; las revisiones de informes son decisiones operativas separadas del ciclo canónico.", "Readiness configuration is a non-blocking draft; report reviews are operational decisions separate from the canonical lifecycle.")}</div>
    {job.terminal && <p className="rounded-lg border bg-muted p-3 text-sm">{t("Servicio terminal: espacio de solo lectura. No se puede configurar preparación ni revisar informes.", "Terminal service: workspace is read-only. Readiness cannot be configured and reports cannot be reviewed.")}</p>}
    {staleVersion && <div role="alert" className="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center"><span className="flex-1">{t("La versión del servicio cambió. Los borradores se conservaron y no se reenviarán con una versión nueva automáticamente.", "The service version changed. Drafts were preserved and will not be sent with a new version automatically.")}</span><Button variant="outline" onClick={reloadLatest} disabled={query.isFetching}>{query.isFetching ? t("Actualizando…", "Refreshing…") : t("Descartar borradores y recargar", "Discard drafts & reload")}</Button></div>}
    {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
    {success && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{success}</p>}
    <section className="rounded-lg border bg-white p-4">
      {canConfigure && <Button type="button" variant="outline" className="mb-3" disabled={checks.length >= 24} onClick={() => setChecks(items => [
        ...items, ...defaultChecks.filter(check => !items.some(item => item.key === check.key)).map(check => ({
          ...check,
          description: es ? ({
            vehicle_confirmed: "Revisa el vehículo previsto y su capacidad.",
            crew_plan: "Registra la cuadrilla prevista para este servicio.",
            equipment_materials: "Revisa el equipo y materiales contra el alcance acordado.",
            route_access: "Revisa la ruta y las instrucciones de acceso registradas.",
          }[check.key] || check.description) : check.description,
          applicability: es ? "Cuando aplique al alcance del servicio; sugerencia opcional." : check.applicability,
        })),
      ].slice(0, 24))}>{t("Agregar sugerencias opcionales", "Add optional suggestions")}</Button>}
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="flex items-center gap-2 font-semibold"><ClipboardList className="h-4 w-4 text-[#62426c]" />{t("Configuración de preparación", "Readiness configuration")}</h3><p className="mt-1 text-xs text-muted-foreground">{t("Checks propiedad del socio. Las sugerencias de vehículo, cuadrilla, equipo y ruta no se aprueban automáticamente.", "Partner-owned checks. Suggested vehicle, crew, equipment and route are never automatically approved.")}</p></div>{canConfigure && <Button type="button" variant="outline" onClick={addCheck} disabled={checks.length >= 24}>{t("Agregar verificación", "Add check")}</Button>}</div>
      {canConfigure ? <form onSubmit={submitConfig} className="mt-4 space-y-3">{checks.map((check, index) => <fieldset key={index} className="grid gap-3 rounded-lg bg-[#f8f4f1] p-3 sm:grid-cols-2"><legend className="px-1 text-xs font-semibold text-muted-foreground">{t("Verificación", "Check")} {index + 1}</legend><div><Label htmlFor={`ck-${index}`}>Key</Label><Input id={`ck-${index}`} required pattern="[a-z0-9_]{1,60}" maxLength={60} value={check.key} onChange={e => updateCheck(index, { key: e.target.value })} /></div><div><Label htmlFor={`state-${index}`}>{t("Visibilidad", "Visibility")}</Label><PlatformSelect id={`state-${index}`} value={check.state} onChange={e => updateCheck(index, { state: e.target.value as "draft" | "active" })} className="h-12 w-full rounded-lg border bg-white px-3"><option value="draft">{t("Borrador", "Draft")}</option><option value="active">{t("Activa", "Active")}</option></PlatformSelect></div><div><Label htmlFor={`es-${index}`}>Título · ES</Label><Input id={`es-${index}`} required maxLength={160} value={check.titleEs} onChange={e => updateCheck(index, { titleEs: e.target.value })} /></div><div><Label htmlFor={`en-${index}`}>Title · EN</Label><Input id={`en-${index}`} required maxLength={160} value={check.titleEn} onChange={e => updateCheck(index, { titleEn: e.target.value })} /></div><div><Label htmlFor={`desc-${index}`}>{t("Descripción", "Description")}</Label><Textarea id={`desc-${index}`} required maxLength={2000} value={check.description} onChange={e => updateCheck(index, { description: e.target.value })} /></div><div><Label htmlFor={`app-${index}`}>{t("Aplicabilidad", "Applicability")}</Label><Textarea id={`app-${index}`} required maxLength={2000} value={check.applicability} onChange={e => updateCheck(index, { applicability: e.target.value })} /></div><div className="sm:col-span-2"><Button type="button" variant="ghost" size="sm" aria-label={`${t("Eliminar verificación", "Remove check")} ${index + 1}`} onClick={() => setChecks(items => items.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4" />{t("Eliminar", "Remove")}</Button></div></fieldset>)}<div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{checks.length}/24 · {t("La configuración se aplica a la revisión vigente.", "Configuration applies to the current revision.")}</span><Button disabled={command.isPending || staleVersion}>{command.isPending ? t("Guardando…", "Saving…") : t("Guardar preparación", "Save readiness")}</Button></div></form> : <div className="mt-4 space-y-2">{checks.length ? checks.map(check => <div key={check.key} className="flex flex-wrap justify-between gap-2 rounded-md bg-muted/40 p-3 text-sm"><span>{es ? check.titleEs : check.titleEn}</span><Badge variant="outline">{check.state === "draft" ? t("Borrador", "Draft") : t("Activa", "Active")}</Badge></div>) : <p className="text-sm text-muted-foreground">{t("Sin verificaciones configuradas.", "No checks configured.")}</p>}</div>}
    </section>
    <section className="rounded-lg border bg-white p-4"><h3 className="font-semibold text-[#38213f]">{t("Último registro por verificación", "Latest record by check")}</h3>{checks.length ? <div className="mt-3 space-y-2">{checks.map(check => { const latest = latestCheckEvent(check.key); return <div key={check.key} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/30 p-3 text-sm"><div><p className="font-medium">{es ? check.titleEs : check.titleEn} · {latest ? enumLabel(latest.state, es) : t("Sin registro", "No record")}</p>{latest && <p className="mt-1 text-xs text-muted-foreground">{latest.actorName || latest.actorId || t("No disponible", "Not available")} · {new Date(latest.recordedAt).toLocaleString(es ? "es-MX" : "en-US", { timeZone: job.timezone || undefined })} · {latest.source || t("Fuente no disponible", "Source unavailable")}</p>}</div>{latest?.stale && <Badge variant="outline">{t("Obsoleto", "Stale")}</Badge>}</div>; })}</div> : <p className="mt-2 text-sm text-muted-foreground">{t("Sin verificaciones configuradas.", "No checks configured.")}</p>}</section>
    <section><div className="mb-3 flex items-center justify-between gap-3"><div><h3 className="font-semibold text-[#38213f]">{t("Informes del socio", "Partner reports")}</h3><p className="text-xs text-muted-foreground">{t("Acuse, rechazo y resolución quedan como revisión, no como transición.", "Acknowledgement, rejection and resolution are reviews, not transitions.")}</p></div><Badge variant="secondary">{reports.length}</Badge></div>
      {reports.length ? <div className="space-y-3">{[...reports].reverse().map(report => {
        const form = review[report.id] || { decision: "acknowledged" as const, note: "" };
        const reviews = latestReview(report.id);
        const latest = reviews[0];
        return <article key={report.id} className="rounded-lg border bg-white p-4"><div className="flex flex-wrap justify-between gap-2"><div className="flex items-center gap-2"><Badge variant="outline">{enumLabel(report.kind, es)}</Badge>{report.category && <span className="text-xs text-muted-foreground">{enumLabel(report.category, es)}</span>}{report.stale && <Badge className="border-amber-300 bg-amber-50 text-amber-800" variant="outline">{t("Obsoleto", "Stale")}</Badge>}</div><time className="text-xs text-muted-foreground">{new Date(report.occurredAt || report.recordedAt).toLocaleString(es ? "es-MX" : "en-US", { timeZone: job.timezone || undefined })}</time></div>
          <p className="mt-3 whitespace-pre-wrap text-sm">{report.note || "—"}</p>{report.correctsId && <p className="mt-1 text-xs text-muted-foreground">{t("Corrige el informe", "Corrects report")} {report.correctsId}</p>}
          <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground"><CheckCircle2 className="h-3.5 w-3.5" />{t("Revisión", "Review")}: {latest ? enumLabel(latest.decision, es) : t("Pendiente", "Pending")}</p>
          {reviews.map(reviewEvent => <p key={reviewEvent.id} className="mt-1 text-xs text-muted-foreground">{enumLabel(reviewEvent.decision, es)} · {reviewEvent.actorName || reviewEvent.actorId || t("Operaciones", "Operations")} · {new Date(reviewEvent.recordedAt).toLocaleString(es ? "es-MX" : "en-US", { timeZone: job.timezone || undefined })}{reviewEvent.note ? ` · ${reviewEvent.note}` : ""}</p>)}
          {report.evidenceIds?.map(id => <a key={id} href={`/api/admin/services/${encodeURIComponent(serviceId)}/partner-workspace/evidence/${encodeURIComponent(id)}`} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm text-[#62426c] underline">{t("Ver evidencia", "View evidence")}</a>)}
          {canReview && <form onSubmit={e => submitReview(e, report)} className="mt-4 grid gap-3 border-t pt-3 sm:grid-cols-[150px_1fr_auto] sm:items-end"><div><Label htmlFor={`decision-${report.id}`}>{t("Decisión", "Decision")}</Label><PlatformSelect id={`decision-${report.id}`} value={form.decision} onChange={e => setReview(items => ({ ...items, [report.id]: { ...form, decision: e.target.value as typeof form.decision } }))} className="h-11 w-full rounded-lg border bg-white px-2"><option value="acknowledged" disabled={!!report.stale}>{t("Acusar recibo", "Acknowledge")}</option><option value="rejected">{t("Rechazar", "Reject")}</option><option value="resolved" disabled={!!report.stale}>{t("Resolver", "Resolve")}</option></PlatformSelect></div><div><Label htmlFor={`review-${report.id}`}>{t("Nota de revisión", "Review note")}</Label><Input id={`review-${report.id}`} required maxLength={2000} value={form.note} onChange={e => setReview(items => ({ ...items, [report.id]: { ...form, note: e.target.value } }))} /></div><Button disabled={command.isPending || staleVersion || (report.stale && form.decision !== "rejected")}>{t("Registrar revisión", "Record review")}</Button>{report.stale && <p className="text-xs text-amber-800 sm:col-span-3">{t("Este informe quedó obsoleto respecto a recursos o configuración. Solo se permite rechazar; el acuse o la resolución requieren un informe vigente.", "This report is stale against current resources or configuration. Only rejection is available; acknowledgement or resolution requires a current report.")}</p>}</form>}
        </article>;
      })}</div> : <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">{t("Aún no hay informes para esta asignación.", "No reports for this assignment yet.")}</div>}
    </section>
    <section className="rounded-lg border bg-white p-4"><h3 className="font-semibold text-[#38213f]">{t("Historial completo del espacio", "Full workspace history")}</h3>{events.length ? <ol className="mt-4 space-y-3">{[...events].sort((a, b) => +new Date(a.recordedAt) - +new Date(b.recordedAt)).map(event => <li key={event.id} className="border-l-2 border-[#d8c4b8] pl-4"><div className="flex flex-wrap justify-between gap-2"><p className="font-medium">{event.type === "report" ? enumLabel(event.kind, es) : event.type === "check" ? `${enumLabel("check", es)} · ${event.checkKey || "—"} · ${enumLabel(event.state, es)}` : event.type === "review" ? `${enumLabel("review", es)} · ${enumLabel(event.decision, es)}` : event.type === "lifecycle" ? t("Cambio de etapa", "Stage transition") : enumLabel("configure", es)}</p><time className="text-xs text-muted-foreground">{new Date(event.recordedAt).toLocaleString(es ? "es-MX" : "en-US", { timeZone: job.timezone || undefined })}</time></div><p className="mt-1 text-xs text-muted-foreground">{t("Actor", "Actor")}: {event.actorName || event.actorId || t("No disponible", "Not available")} · {t("Fuente", "Source")}: {event.source || t("No disponible", "Not available")}</p>{event.type === "review" && <p className="text-xs text-muted-foreground">{t("Informe objetivo", "Target report")}: {event.reportId || "—"}</p>}{event.type === "lifecycle" && <p className="text-xs text-muted-foreground">{lifecycleStageLabel(event.fromStage, es)} → {lifecycleStageLabel(event.toStage, es)}</p>}{event.type === "report" && event.occurredAt && <p className="text-xs text-muted-foreground">{t("Ocurrió", "Occurred")}: {new Date(event.occurredAt).toLocaleString(es ? "es-MX" : "en-US", { timeZone: job.timezone || undefined })}</p>}{event.note && <p className="mt-1 whitespace-pre-wrap text-sm">{event.note}</p>}{event.stale && <Badge variant="outline" className="mt-1">{t("Obsoleto", "Stale")}</Badge>}</li>)}</ol> : <p className="mt-3 text-sm text-muted-foreground">{t("Sin actividad registrada.", "No activity recorded.")}</p>}</section>
  </div>;
}

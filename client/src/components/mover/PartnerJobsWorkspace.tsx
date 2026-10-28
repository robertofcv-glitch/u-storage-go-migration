import { PlatformSelect } from "@/components/ui/platform-select";
import { formatAppointment, resolveLocalTime, type Disambiguation } from "@shared/cityTime";
import { ClockOccurrenceChoice } from "@/components/quote/ClockOccurrenceChoice";
import { AppointmentSummary } from "@/components/quote/AppointmentSummary";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight, CalendarDays, FilePlus2, MapPin, RefreshCw, Truck } from "lucide-react";
import type { PartnerCheck, PartnerEvent, PartnerJob, PartnerCommandResult } from "@shared/partnerJobs";
import { PARTNER_REPORT_KINDS } from "@shared/partnerJobs";
import { SERVICE_LIFECYCLE } from "@shared/serviceLifecycle";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { useOperationalSetup } from "@/hooks/useOperationalSetup";
import { OperationalSetupNotice } from "./OperationalSetupNotice";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import { PartnerIncidentSummary } from "./PartnerIncidentSummary";

type EvidenceFile = { fileName: string; contentBase64: string };
type RichPartnerEvent = PartnerEvent & { actorName?: string | null };
const newKey = () => crypto.randomUUID();
const localDateTime = (date: Date) => {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const browserOffset = (value: string, occurrence?: Disambiguation) => {
  if (!value) return "";
  let instant: Date;
  try { instant = resolveLocalTime(value, Intl.DateTimeFormat().resolvedOptions().timeZone, occurrence); } catch { return "Review local clock / Revisar hora local"; }
  const minutes = -instant.getTimezoneOffset();
  return `UTC${minutes >= 0 ? "+" : "−"}${String(Math.floor(Math.abs(minutes) / 60)).padStart(2, "0")}:${String(Math.abs(minutes) % 60).padStart(2, "0")}`;
};
const enumLabels: Record<string, [string, string]> = {
  readiness: ["Preparación", "Readiness"], departure: ["Salida", "Departure"], arrival: ["Llegada", "Arrival"],
  loading: ["Carga", "Loading"], transport: ["Traslado", "Transport"], unloading: ["Descarga", "Unloading"],
  completion: ["Finalización", "Completion"], incident: ["Incidencia", "Incident"], correction: ["Corrección", "Correction"],
  pending: ["Pendiente", "Pending"], completed: ["Completado", "Completed"], blocked: ["Con impedimentos", "Blocked"],
  not_applicable: ["No aplica", "Not applicable"], delay: ["Retraso", "Delay"], access: ["Acceso", "Access"],
  damage: ["Daño", "Damage"], safety: ["Seguridad", "Safety"], resources: ["Recursos", "Resources"], other: ["Otro", "Other"],
};
const enumLabel = (value: string | undefined, es: boolean) => value ? enumLabels[value]?.[es ? 0 : 1] || value.replace(/[_-]/g, " ") : "—";
const compatibilityLabel = (value: string, es: boolean) => {
  const known: Record<string, [string, string]> = {
    compatible: ["Compatible", "Compatible"], legacy: ["Compatibilidad heredada", "Legacy compatibility"],
    current: ["Vigente", "Current"], historical: ["Histórico", "Historical"],
    legacy_evidence_only: ["Solo evidencia heredada", "Legacy evidence only"],
    unreviewed: ["Sin revisar", "Unreviewed"],
  };
  return known[value.toLowerCase()]?.[es ? 0 : 1] || value.replace(/[_-]/g, " ");
};
const labelStage = (job: PartnerJob, es: boolean) => {
  const found = SERVICE_LIFECYCLE.find(item => item.key === job.stage);
  return found ? (es ? found.es : found.en) : (job.stage || job.rawStage || job.compatibility || "—").replace(/[_-]/g, " ");
};
const lifecycleStageLabel = (stage: string | undefined, es: boolean) => {
  if (!stage) return "—";
  const found = SERVICE_LIFECYCLE.find(item => item.key === stage);
  return found ? (es ? found.es : found.en) : stage.replace(/[_-]/g, " ");
};
const labelPreparation = (value: string, es: boolean) => {
  const count = value.match(/^(\d+)\/(\d+)\s+(draft_nonblocking|submitted_nonblocking)$/);
  if (count) return `${count[1]}/${count[2]} · ${count[3] === "draft_nonblocking" ? (es ? "Borrador no bloqueante" : "Non-blocking draft") : (es ? "Enviado no bloqueante" : "Submitted non-blocking")}`;
  const labels: Record<string, [string, string]> = {
    draft_nonblocking: ["Borrador no bloqueante", "Non-blocking draft"],
    submitted_nonblocking: ["Enviado no bloqueante", "Submitted non-blocking"],
    rejected_nonblocking: ["Rechazado · revisar preparación no bloqueante", "Rejected · revise non-blocking readiness"],
    draft: ["Borrador no bloqueante", "Non-blocking draft"],
    ready: ["Preparación registrada", "Readiness recorded"],
    pending: ["Pendiente", "Pending"],
    blocked: ["Con impedimentos", "Blocked"],
    complete: ["Preparación registrada", "Readiness recorded"],
  };
  return labels[value.toLowerCase()]?.[es ? 0 : 1] || value.replace(/[_-]/g, " ");
};
const dateText = (value: string, zone: string | null, lang: string) => {
  return formatAppointment(value, { timezone: zone }, lang === "es" ? "es" : "en");
};
async function asEvidence(file?: File): Promise<EvidenceFile | null> {
  if (!file) return null;
  if (!["image/jpeg", "image/png"].includes(file.type) || file.size > 1024 * 1024) throw new Error("Upload a JPEG or PNG up to 1 MiB.");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the selected image."));
    reader.onload = () => resolve({ fileName: file.name, contentBase64: String(reader.result).split(",")[1] });
    reader.readAsDataURL(file);
  });
}

export function PartnerJobsWorkspace({ serviceId }: { serviceId?: string }) {
  const dispatchRequest = usePartnerRequest();
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const { active } = usePartnerCompany();
  const access = useOperationalSetup();
  const canManage = access.can("dispatch:manage");
  const qc = useQueryClient();
  const [, setLocation] = useLocation();
  const search = useSearch();
  const requestedView = new URLSearchParams(search).get("view") === "history" ? "history" : "active";
  const [view, setView] = useState<"active" | "history">(requestedView);
  const [selectedCheck, setSelectedCheck] = useState<PartnerCheck | null>(null);
  const [checkState, setCheckState] = useState<"pending" | "completed" | "blocked" | "not_applicable">("completed");
  const [checkNote, setCheckNote] = useState("");
  const [reportKind, setReportKind] = useState<(typeof PARTNER_REPORT_KINDS)[number]>("readiness");
  const [reportNote, setReportNote] = useState("");
  const [reportTime, setReportTime] = useState(() => localDateTime(new Date()));
  const [clockOccurrence, setClockOccurrence] = useState<Disambiguation | undefined>();
  const utcOffset = (value: string) => browserOffset(value, clockOccurrence);
  const [reportCategory, setReportCategory] = useState("other");
  const [correctsId, setCorrectsId] = useState("");
  const [reportFile, setReportFile] = useState<File | undefined>();
  const [checkFile, setCheckFile] = useState<File | undefined>();
  const [success, setSuccess] = useState("");
  const requestIdentity = useRef<{ signature: string; key: string } | null>(null);
  const loadedAssignment = useRef<{ companyId: string; assignmentId: string; version: string } | null>(null);
  const [loadedVersion, setLoadedVersion] = useState<string | null>(null);
  useEffect(() => { if (serviceId) setView(requestedView); }, [requestedView, serviceId]);
  const activeList = useQuery({
    queryKey: ["partner-jobs", active?.company.id, view],
    enabled: !!active && access.canRead && !serviceId,
    staleTime: 0, gcTime: 0, refetchOnMount: "always",
    queryFn: ({ signal }) => dispatchRequest<{ jobs: PartnerJob[]; counts: { active: number; history: number }; policy: unknown }>(`/api/partner/services?view=${view}`, { signal }),
  });
  const detail = useQuery({
    queryKey: ["partner-job", active?.company.id, serviceId],
    enabled: !!active && access.canRead && !!serviceId,
    staleTime: 0, gcTime: 0, refetchOnMount: "always",
    queryFn: ({ signal }) => dispatchRequest<PartnerJob>(`/api/partner/services/${encodeURIComponent(serviceId!)}`, { signal }),
  });
  const job = detail.data;
  const historyMode = requestedView === "history" || view === "history" || !!job?.terminal;
  const staleVersion = !!job && !!loadedVersion && (job.version !== loadedVersion ||
    loadedAssignment.current?.companyId !== job.companyId || loadedAssignment.current?.assignmentId !== job.assignmentId);
  const canWrite = canManage && !historyMode && !staleVersion;
  useEffect(() => { if (job?.terminal) setView("history"); }, [job?.terminal]);
  const resetFormState = () => { setSelectedCheck(null); setCheckNote(""); setReportNote(""); setReportTime(localDateTime(new Date())); setReportCategory("other"); setCorrectsId(""); setReportFile(undefined); setCheckFile(undefined); requestIdentity.current = null; };
  useEffect(() => {
    if (!job) return;
    const loaded = loadedAssignment.current;
    if (!loaded || loaded.companyId !== job.companyId || loaded.assignmentId !== job.assignmentId) {
      loadedAssignment.current = { companyId: job.companyId, assignmentId: job.assignmentId, version: job.version };
      setLoadedVersion(job.version);
      resetFormState();
    }
  }, [job?.companyId, job?.assignmentId]);
  const mutate = useMutation({
    mutationFn: async ({ body, evidence }: { body: Record<string, unknown>; evidence?: EvidenceFile | null }) => {
      let evidenceIds: string[] = [];
      if (evidence && job) {
        const saved = await dispatchRequest<{ id: string }>(`/api/partner/services/${encodeURIComponent(job.id)}/evidence`, { method: "POST", body: JSON.stringify({ key: `${String(body.key)}-evidence`, expectedCompanyId: body.expectedCompanyId, expectedAssignmentId: body.expectedAssignmentId, expectedVersion: body.expectedVersion, ...evidence }) });
        evidenceIds = [saved.id];
      }
      return dispatchRequest<PartnerCommandResult>(`/api/partner/services/${encodeURIComponent(job!.id)}/commands`, { method: "POST", body: JSON.stringify({ ...body, evidenceIds }) });
    },
    onSuccess: async result => {
      requestIdentity.current = null;
      await Promise.all([qc.invalidateQueries({ queryKey: ["partner-job", active?.company.id, serviceId] }), qc.invalidateQueries({ queryKey: ["partner-jobs", active?.company.id] })]);
      // Advance only to the version returned by our committed command, never
      // silently adopt an unrelated resource/configuration change.
      setLoadedVersion(result.serviceVersion);
      resetFormState();
      setSuccess(es ? "Registro guardado. No modifica la etapa ni sustituye las aprobaciones." : "Record saved. It does not change the stage or replace approvals.");
    },
    onError: (error: Error & { status?: number }) => {
      setSuccess("");
      if ([403, 404, 409].includes(error.status || 0)) {
        void detail.refetch();
        void qc.invalidateQueries({ queryKey: ["partner-jobs", active?.company.id] });
      }
    },
  });
  const events = useMemo(() => (job?.events || []) as RichPartnerEvent[], [job?.events]);
  const latestCheckEvent = (key: string) => [...events].filter(event => event.type === "check" && event.checkKey === key).sort((a, b) => +new Date(b.recordedAt) - +new Date(a.recordedAt))[0];
  const reviewForReport = (id: string) => [...events].filter(event => event.type === "review" && event.reportId === id).sort((a, b) => +new Date(b.recordedAt) - +new Date(a.recordedAt));
  const reloadLatest = async () => {
    const result = await detail.refetch();
    if (result.data) {
      loadedAssignment.current = { companyId: result.data.companyId, assignmentId: result.data.assignmentId, version: result.data.version };
      setLoadedVersion(result.data.version);
      resetFormState();
    }
  };
  const sendCheck = async (event: FormEvent) => {
    event.preventDefault();
    if (!job || !selectedCheck || !canWrite || staleVersion) return;
    try {
      const evidence = await asEvidence(checkFile);
      const body = { expectedCompanyId: job.companyId, expectedAssignmentId: job.assignmentId, expectedVersion: loadedVersion || job.version, command: "check", checkKey: selectedCheck.key, state: checkState, note: checkNote.trim() };
      mutate.mutate({ body: { ...body, key: requestKey(body, evidence) }, evidence });
    } catch (error) { mutate.reset(); setLocalError(error instanceof Error ? error.message : "Upload failed"); }
  };
  const sendReport = async (event: FormEvent) => {
    event.preventDefault();
    if (!job || !canWrite || staleVersion) return;
    try {
      const evidence = await asEvidence(reportFile);
      const body: Record<string, unknown> = { expectedCompanyId: job.companyId, expectedAssignmentId: job.assignmentId, expectedVersion: loadedVersion || job.version, command: "report", kind: reportKind, occurredAt: resolveLocalTime(reportTime, Intl.DateTimeFormat().resolvedOptions().timeZone, clockOccurrence).toISOString(), note: reportNote.trim(), ...(reportKind === "incident" ? { category: reportCategory } : {}), ...(reportKind === "correction" && correctsId ? { correctsId } : {}) };
      mutate.mutate({ body: { ...body, key: requestKey(body, evidence) }, evidence });
    } catch (error) { mutate.reset(); setLocalError(error instanceof Error ? error.message : "Upload failed"); }
  };
  const requestKey = (body: Record<string, unknown>, evidence: EvidenceFile | null) => {
    const signature = JSON.stringify([body, evidence?.fileName, evidence?.contentBase64]);
    if (requestIdentity.current?.signature === signature) return requestIdentity.current.key;
    const key = newKey();
    requestIdentity.current = { signature, key };
    return key;
  };
  const [localError, setLocalError] = useState("");
  const t = (esText: string, enText: string) => es ? esText : enText;
  const fileInput = (id: string, onChange: (f?: File) => void) => <Input id={id} type="file" accept="image/jpeg,image/png" onChange={e => onChange(e.target.files?.[0])} className="h-auto py-2" />;
  if (!access.canRead) return <OperationalSetupNotice access={access} destination="jobs" />;
  if (!serviceId) {
    if (activeList.isLoading) return <div className="space-y-3" aria-label={t("Cargando servicios", "Loading jobs")}><div className="h-36 animate-pulse rounded-xl bg-muted" /><div className="h-28 animate-pulse rounded-xl bg-muted" /></div>;
    if (activeList.isError) return <Card><CardContent className="py-10 text-center"><p role="alert">{t("No se pudieron cargar los servicios activos.", "Active jobs could not be loaded.")}</p><Button className="mt-4" variant="outline" onClick={() => activeList.refetch()}><RefreshCw />{t("Reintentar", "Retry")}</Button></CardContent></Card>;
    const payload = activeList.data;
    return <section className="space-y-5">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div><p className="text-xs font-bold uppercase tracking-[.18em] text-[#a34f31]">{t("Centro de ejecución", "Execution desk")}</p><h2 className="mt-1 text-2xl font-semibold tracking-tight text-[#38213f]">{t("Servicios activos", "Active jobs")}</h2><p className="mt-1 max-w-xl text-sm text-muted-foreground">{t("Consulta el alcance y registra preparación o incidencias. Ningún registro modifica la etapa del servicio.", "Review scope and record readiness or incidents. Partner entries never change the service stage.")}</p></div>
        <div className="flex rounded-lg border bg-card p-1" aria-label={t("Filtro de servicios", "Job filter")}>
          {(["active", "history"] as const).map(value => <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)} className={`rounded-md px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${view === value ? "bg-[#38213f] text-white" : "text-muted-foreground hover:bg-muted"}`}>{value === "active" ? t("Activos", "Active") : t("Historial", "History")} <span className="ml-1 tabular-nums">{payload?.counts[value] ?? 0}</span></button>)}
        </div>
      </header>
      {payload?.jobs.length ? <div className="space-y-3">{payload.jobs.map(item => <Card key={`${item.id}-${item.assignmentId}`} className="overflow-hidden border-[#e6d9d2] transition-shadow hover:shadow-md">
        <CardContent className="p-0"><div className="grid gap-0 md:grid-cols-[1fr_auto]">
          <div className="space-y-4 p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs font-semibold tracking-wide text-[#92553d]">{item.folio}</span><Badge variant="outline">{labelStage(item, es)}</Badge>{item.terminal && <Badge variant="secondary">{t("Histórico", "History")}</Badge>}</div>
            <div className="flex flex-wrap items-center gap-2 text-sm font-medium"><MapPin className="h-4 w-4 shrink-0 text-[#a34f31]" /><span>{item.route.from || "—"}</span><ArrowRight className="h-4 w-4 text-muted-foreground" /><span>{item.route.to || "—"}</span></div>
            <div className="grid gap-3 text-sm sm:grid-cols-3">
              <div><p className="text-xs uppercase tracking-wide text-muted-foreground">{t("Horario", "Schedule")}</p><p className="mt-1 flex items-start gap-1.5"><CalendarDays className="mt-0.5 h-4 w-4 text-[#62426c]" />{dateText(item.startsAt, item.timezone, i18n.language)}<span className="text-xs text-muted-foreground">{item.timezone || ""}</span></p></div>
              <div><p className="text-xs uppercase tracking-wide text-muted-foreground">{t("Preparación", "Preparation")}</p><p className="mt-1">{item.preparation ? labelPreparation(item.preparation, es) : "—"}</p></div>
              <div><p className="text-xs uppercase tracking-wide text-muted-foreground">{t("Siguiente acción", "Next action")}</p><p className="mt-1">{item.nextAction === "review_checks" ? t("Revisar preparación", "Review readiness") : item.nextAction === "await_operations" ? t("En espera de operaciones", "Awaiting operations") : t("Solo lectura", "Read only")}</p></div>
            </div>
            <div className="grid gap-2 text-xs sm:grid-cols-2"><div><p className="font-semibold uppercase tracking-wide text-muted-foreground">{t("Vehículos", "Vehicles")}</p><p className="mt-1 text-sm text-foreground">{item.vehicles.map(v => v.name || v.id).join(", ") || "—"}</p></div><div><p className="font-semibold uppercase tracking-wide text-muted-foreground">{t("Personal", "Personnel")}</p><p className="mt-1 text-sm text-foreground">{item.personnel.map(person => [person.name || person.id, person.role].filter(Boolean).join(" · ")).join(", ") || "—"}</p></div></div>
          </div>
          <Button variant="ghost" className="m-3 justify-between border-t md:m-0 md:min-h-full md:w-14 md:flex-col md:justify-center md:border-l md:border-t-0 md:rounded-none" aria-label={`${t("Abrir servicio", "Open job")} ${item.folio}`} onClick={() => setLocation(`/mover/dashboard/jobs/${encodeURIComponent(item.id)}${view === "history" ? "?view=history" : ""}`)}><span className="md:hidden">{t("Abrir servicio", "Open job")}</span><ArrowRight /></Button>
        </div></CardContent></Card>)}</div> : <Card className="border-dashed"><CardContent className="py-16 text-center"><Truck className="mx-auto h-10 w-10 text-[#62426c]/60" /><h3 className="mt-3 font-semibold">{view === "active" ? t("No hay servicios activos", "No active jobs yet") : t("Sin servicios en el historial", "No jobs in history")}</h3><p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{t("Las asignaciones pendientes se administran en Asignaciones de despacho.", "Pending offers are managed separately in Dispatch assignments.")}</p></CardContent></Card>}
    </section>;
  }
  if (detail.isLoading) return <div className="space-y-3"><div className="h-14 animate-pulse rounded-lg bg-muted" /><div className="h-64 animate-pulse rounded-xl bg-muted" /></div>;
  if (detail.isError || !job) return <Card><CardContent className="py-10 text-center"><p role="alert">{t("No se pudo cargar este servicio.", "This job could not be loaded.")}</p><div className="mt-4 flex justify-center gap-2"><Button variant="outline" onClick={() => detail.refetch()}>{t("Reintentar", "Retry")}</Button><Button variant="ghost" onClick={() => setLocation("/mover/dashboard/jobs")}>{t("Volver", "Back")}</Button></div></CardContent></Card>;
  const scope = job.scope;
  const info = (title: string, data: Record<string, unknown> | undefined) => <section className="rounded-xl border bg-card p-4"><h3 className="font-semibold text-[#38213f]">{title}</h3>{data && Object.keys(data).length ? <dl className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2">{Object.entries(data).map(([key, value]) => <div key={key}><dt className="text-xs capitalize text-muted-foreground">{key.replace(/[_-]/g, " ")}</dt><dd className="mt-0.5 break-words text-sm">{typeof value === "boolean" ? (value ? t("Sí", "Yes") : t("No", "No")) : String(value ?? "—")}</dd></div>)}</dl> : <p className="mt-2 text-sm text-muted-foreground">—</p>}</section>;
  return <div className="space-y-5">
    {canWrite && !historyMode && <ClockOccurrenceChoice value={clockOccurrence} onChange={setClockOccurrence} es={es} />}
    {success && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{success}</p>}
    <PartnerIncidentSummary job={job} es={es} />
    <AppointmentSummary snapshot={job.appointment} lang={es ? "es" : "en"} />
    <div><Button variant="ghost" className="-ml-3" onClick={() => setLocation("/mover/dashboard/jobs")}><ArrowLeft />{t("Servicios", "Jobs")}</Button></div>
    <header className="rounded-2xl bg-[#38213f] p-5 text-[#fff9f2] sm:p-7"><div className="flex flex-wrap items-start justify-between gap-4"><div><p className="font-mono text-xs uppercase tracking-[.18em] text-[#e6b69e]">{job.folio} · {compatibilityLabel(job.compatibility, es)}</p><h2 className="mt-2 text-2xl font-semibold">{labelStage(job, es)}</h2><p className="mt-1 text-sm text-[#e8dce7]">{dateText(job.startsAt, job.timezone, i18n.language)} — {dateText(job.endsAt, job.timezone, i18n.language)} · {job.timezone || "UTC"}</p></div><Badge className="border-white/25 bg-white/10 text-white">{job.rawStage.replace(/[_-]/g, " ")}</Badge></div><div className="mt-5 flex flex-wrap items-center gap-2 text-sm"><span className="rounded-md bg-white/10 px-3 py-2">{job.route.from || "—"}</span><ArrowRight className="h-4 w-4 text-[#e6b69e]" /><span className="rounded-md bg-white/10 px-3 py-2">{job.route.to || "—"}</span></div></header>
    {historyMode && <p className="rounded-lg border border-[#d8c9bd] bg-[#f7f3ee] p-3 text-sm text-[#594e49]">{t("Registro histórico de solo lectura. No se pueden registrar informes, checks ni evidencia.", "Historical record is read-only. Reports, checks and evidence cannot be submitted.")}</p>}
    {staleVersion && <div role="alert" className="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center"><span className="flex-1">{t("La asignación cambió desde que abriste este espacio. Tus borradores se conservaron, pero no se enviarán con una versión nueva automáticamente.", "The assignment changed after you opened this workspace. Your drafts are preserved, but will not be sent against a newer version automatically.")}</span><Button variant="outline" onClick={reloadLatest} disabled={detail.isFetching}>{detail.isFetching ? t("Actualizando…", "Refreshing…") : t("Descartar borradores y recargar", "Discard drafts & reload")}</Button></div>}
    {job.rawStage !== job.stage && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{t("Etapa normalizada", "Normalized stage")}: {job.stage || "—"} · {t("valor original", "raw value")}: {job.rawStage}</p>}
    <div className="grid gap-3 sm:grid-cols-2"><section className="rounded-xl border bg-card p-4"><h3 className="font-semibold text-[#38213f]">{t("Inventario", "Inventory")}</h3>{scope?.inventory.length ? <ul className="mt-2 divide-y">{scope.inventory.map((item, index) => <li key={`${item.name}-${index}`} className="py-2 text-sm"><span className="font-medium">{item.name || t("Artículo", "Item")}</span><span className="ml-2 text-muted-foreground">{item.quantity ?? "—"}</span>{item.notes && <p className="text-xs text-muted-foreground">{item.notes}</p>}</li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">—</p>}</section>{info(t("Bodega", "Storage"), scope?.storage)}{info(t("Acceso", "Access"), scope?.access)}
    </div>
    <section className="rounded-xl border bg-card p-4"><h3 className="font-semibold text-[#38213f]">{t("Servicios adicionales e instrucciones", "Ancillaries & instructions")}</h3>{scope?.ancillaries.length ? <ul className="mt-2 space-y-1 text-sm">{scope.ancillaries.map((item, i) => <li key={i}>{es ? item.nameEs || item.name || "—" : item.name || item.nameEs || "—"} · {item.quantity ?? "—"}</li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">{t("Sin servicios adicionales registrados.", "No ancillary services recorded.")}</p>}<p className="mt-4 whitespace-pre-wrap text-sm">{scope?.instructions || "—"}</p>{scope?.exception && <p className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">{scope.exception}</p>}</section>
    <section className="rounded-xl border bg-card p-4"><div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.15em] text-[#a34f31]">{t("Registro no bloqueante", "Non-blocking record")}</p><h3 className="mt-1 text-xl font-semibold text-[#38213f]">{t("Preparación del socio", "Partner readiness")}</h3></div><p className="max-w-sm text-xs text-muted-foreground">{t("La preparación es un borrador informativo; no aprueba recursos ni cambia etapas.", "Readiness is an informational draft; it does not approve resources or change stages.")}</p></div>
      {job.checks?.length ? <div className="mt-4 space-y-2">{job.checks.map(check => {
        const latest = latestCheckEvent(check.key);
        return <div key={check.key} className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="font-medium">{es ? check.titleEs : check.titleEn}</p><Badge variant={check.state === "active" ? "secondary" : "outline"}>{check.state === "draft" ? t("Borrador", "Draft") : t("Activa", "Active")}</Badge><Badge variant="outline">{t("Borrador no bloqueante", "Non-blocking draft")}</Badge>{latest && <Badge variant={latest.state === "completed" ? "secondary" : "outline"}>{enumLabel(latest.state, es)}</Badge>}</div><p className="mt-1 text-sm text-muted-foreground">{check.description}</p><p className="text-xs text-muted-foreground">{check.applicability}</p>{latest ? <p className="mt-2 text-xs text-muted-foreground">{t("Último registro", "Latest record")}: {latest.actorName || latest.actorId || t("Socio", "Partner")} · {dateText(latest.recordedAt, job.timezone, i18n.language)}{latest.stale ? ` · ${t("Obsoleto", "Stale")}` : ""}</p> : <p className="mt-2 text-xs text-muted-foreground">{t("Sin registro de ejecución todavía.", "No execution record yet.")}</p>}</div>{canWrite && check.state === "active" && <Button variant="outline" onClick={() => { setSelectedCheck(check); setCheckNote(""); }}>{t("Registrar", "Record")}</Button>}</div>;
      })}</div> : <p className="mt-4 text-sm text-muted-foreground">{t("Operaciones aún no configuró una lista de preparación.", "Operations has not configured readiness checks yet.")}</p>}
      {selectedCheck && canWrite && <form onSubmit={sendCheck} className="mt-4 grid gap-3 rounded-lg bg-[#f8f3ef] p-4 sm:grid-cols-2"><div className="sm:col-span-2"><h4 className="font-semibold">{es ? selectedCheck.titleEs : selectedCheck.titleEn}</h4></div><div><Label htmlFor="check-state">{t("Estado del registro", "Record state")}</Label><PlatformSelect id="check-state" value={checkState} onChange={e => setCheckState(e.target.value as typeof checkState)} className="mt-1 h-11 w-full rounded-lg border bg-card px-3">{(["pending", "completed", "blocked", "not_applicable"] as const).map(state => <option key={state} value={state}>{enumLabel(state, es)}</option>)}</PlatformSelect></div><div><Label htmlFor="check-evidence">{t("Evidencia opcional · JPEG/PNG, 1 MiB máx.", "Optional evidence · JPEG/PNG, 1 MiB max")}</Label>{fileInput("check-evidence", setCheckFile)}</div><div className="sm:col-span-2"><Label htmlFor="check-note">{t("Nota", "Note")}</Label><Textarea id="check-note" required maxLength={2000} value={checkNote} onChange={e => setCheckNote(e.target.value)} /></div><div className="flex flex-wrap gap-2 sm:col-span-2"><Button disabled={mutate.isPending || staleVersion}>{mutate.isPending ? t("Guardando…", "Saving…") : t("Guardar registro", "Save record")}</Button><Button type="button" variant="ghost" onClick={() => setSelectedCheck(null)}>{t("Cancelar", "Cancel")}</Button></div></form>}
    </section>
    <section className="grid gap-4 lg:grid-cols-[.9fr_1.1fr]"><Card><CardContent className="p-4"><h3 className="text-lg font-semibold text-[#38213f]">{t("Registrar informe", "Add report")}</h3><p className="mt-1 text-xs text-muted-foreground">{t("Los informes documentan el servicio; nunca ejecutan una transición.", "Reports document the job; they never execute a stage transition.")}</p>{canWrite ? <form onSubmit={sendReport} className="mt-4 space-y-3"><div><Label htmlFor="report-kind">{t("Tipo", "Report type")}</Label><PlatformSelect id="report-kind" value={reportKind} onChange={e => setReportKind(e.target.value as typeof reportKind)} className="mt-1 h-11 w-full rounded-lg border bg-card px-3">{PARTNER_REPORT_KINDS.map(kind => <option key={kind} value={kind}>{enumLabel(kind, es)}</option>)}</PlatformSelect></div><div><Label htmlFor="report-time">{t("Fecha y hora del evento", "Event date and time")}</Label><Input id="report-time" type="datetime-local" required value={reportTime} onChange={e => setReportTime(e.target.value)} /><p className="mt-1 text-xs text-muted-foreground">{t("Zona horaria del navegador", "Browser time zone")}: {Intl.DateTimeFormat().resolvedOptions().timeZone} · {utcOffset(reportTime)}. {t("Se guarda como instante ISO; la hora local se convierte con este desfase.", "Saved as an ISO instant; local time is converted using this offset.")}</p></div>{reportKind === "incident" && <div><Label htmlFor="report-category">{t("Categoría", "Category")}</Label><PlatformSelect id="report-category" value={reportCategory} onChange={e => setReportCategory(e.target.value)} className="mt-1 h-11 w-full rounded-lg border bg-card px-3">{["delay", "access", "damage", "safety", "resources", "other"].map(v => <option key={v} value={v}>{enumLabel(v, es)}</option>)}</PlatformSelect></div>}{reportKind === "correction" && <div><Label htmlFor="report-corrects">{t("Informe que se corrige", "Report being corrected")}</Label><PlatformSelect id="report-corrects" required value={correctsId} onChange={e => setCorrectsId(e.target.value)} className="mt-1 h-11 w-full rounded-lg border bg-card px-3"><option value="">{t("Selecciona el informe original", "Select the original report")}</option>{events.filter(item => item.type === "report").map(item => <option key={item.id} value={item.id}>{enumLabel(item.kind, es)} · {item.id.slice(0, 8)} · {item.note?.slice(0, 70) || "—"}</option>)}</PlatformSelect><p className="mt-1 text-xs text-muted-foreground">{t("La corrección se agrega como un evento nuevo; el original permanece intacto.", "A correction is appended as a new event; the original remains unchanged.")}</p></div>}<div><Label htmlFor="report-note">{t("Descripción", "Description")}</Label><Textarea id="report-note" required maxLength={2000} value={reportNote} onChange={e => setReportNote(e.target.value)} /></div><div><Label htmlFor="report-evidence">{t("Evidencia · JPEG/PNG, 1 MiB máx.", "Evidence · JPEG/PNG, 1 MiB max")}</Label>{fileInput("report-evidence", setReportFile)}</div>{(localError || mutate.error) && <p role="alert" className="text-sm text-destructive">{localError || (mutate.error as Error).message}</p>}<Button disabled={mutate.isPending || staleVersion || (reportKind === "correction" && !correctsId)}>{mutate.isPending ? t("Guardando…", "Saving…") : t("Enviar informe", "Submit report")}</Button></form> : <p className="mt-4 rounded-md bg-muted p-3 text-sm">{historyMode ? t("El historial es estrictamente de solo lectura; no se pueden adjuntar archivos ni agregar informes.", "History is strictly read-only; files cannot be uploaded and reports cannot be added.") : staleVersion ? t("Recarga la versión vigente antes de enviar o adjuntar evidencia.", "Reload the current version before submitting or attaching evidence.") : t("Acceso de solo lectura.", "Read-only access.")}</p>}</CardContent></Card>
      <Card><CardContent className="p-4"><h3 className="text-lg font-semibold text-[#38213f]">{t("Recursos asignados", "Assigned resources")}</h3><div className="mt-3 grid gap-4 sm:grid-cols-2"><div><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("Vehículos", "Vehicles")}</p>{job.vehicles.length ? job.vehicles.map(v => <p key={v.id} className="mt-1 rounded-md bg-muted/50 px-2 py-1 text-sm">{v.name || v.id}</p>) : <p className="mt-1 text-sm text-muted-foreground">—</p>}</div><div><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("Equipo", "Crew")}</p>{job.personnel.length ? job.personnel.map(p => <p key={p.id} className="mt-1 rounded-md bg-muted/50 px-2 py-1 text-sm">{p.name || p.id}{p.role ? ` · ${p.role}` : ""}</p>) : <p className="mt-1 text-sm text-muted-foreground">—</p>}</div></div></CardContent></Card></section>
    <section className="rounded-xl border bg-card p-4"><h3 className="text-lg font-semibold text-[#38213f]">{t("Historial de actividad", "Activity history")}</h3>{events.length ? <ol className="mt-4 space-y-0">{[...events].sort((a, b) => +new Date(a.recordedAt) - +new Date(b.recordedAt)).map(event => {
      const eventTitle = event.type === "report" ? enumLabel(event.kind, es) : event.type === "check" ? `${event.checkKey || t("Verificación", "Check")} · ${enumLabel(event.state, es)}` : event.type === "review" ? t("Revisión operativa", "Operations review") : event.type === "lifecycle" ? t("Cambio de etapa", "Stage transition") : t("Configuración", "Configuration");
      const target = event.type === "review" ? `${t("Informe objetivo", "Target report")} ${event.reportId?.slice(0, 8) || "—"} · ${enumLabel(event.decision, es)}` : event.type === "lifecycle" ? `${lifecycleStageLabel(event.fromStage, es)} → ${lifecycleStageLabel(event.toStage, es)}` : event.type === "report" && event.correctsId ? `${t("Corrige", "Corrects")} ${event.correctsId.slice(0, 8)}` : event.type === "configure" ? `${event.checks?.length || 0} ${t("checks configurados", "checks configured")}` : "";
      const decisions = event.type === "report" ? reviewForReport(event.id) : [];
      return <li key={event.id} className="relative border-l border-[#d9c6bd] pb-5 pl-5 last:pb-0"><span className="absolute -left-[5px] top-1 h-2.5 w-2.5 rounded-full bg-[#a34f31]" /><div className="flex flex-wrap justify-between gap-2"><p className="font-medium">{eventTitle}</p><time className="text-xs text-muted-foreground">{dateText(event.recordedAt, job.timezone, i18n.language)}</time></div><p className="mt-1 text-xs text-muted-foreground">{t("Actor", "Actor")}: {event.actorName || event.actorId || t("No disponible", "Not available")} · {t("Fuente", "Source")}: {event.source || t("No disponible", "Not available")}</p>{event.type === "report" && event.occurredAt && <p className="text-xs text-muted-foreground">{t("Ocurrió", "Occurred")}: {dateText(event.occurredAt, job.timezone, i18n.language)}</p>}{target && <p className="mt-1 text-xs text-muted-foreground">{target}</p>}{event.note && <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{event.note}</p>}{event.type === "report" && <p className="mt-2 text-xs font-medium">{t("Estado de revisión", "Review status")}: {decisions[0] ? enumLabel(decisions[0].decision, es) : t("Pendiente", "Pending")}</p>}{event.type === "report" && decisions.map(decision => <p key={decision.id} className="mt-1 text-xs text-muted-foreground">{enumLabel(decision.decision, es)} · {decision.actorName || decision.actorId || t("Operaciones", "Operations")} · {dateText(decision.recordedAt, job.timezone, i18n.language)}{decision.note ? ` · ${decision.note}` : ""}</p>)}{event.stale && <Badge className="mt-1" variant="outline">{t("Obsoleto", "Stale")}</Badge>}{event.evidenceIds?.map(id => <a key={id} className="mt-2 inline-flex items-center gap-1 pr-3 text-sm text-[#62426c] underline" href={`/api/partner/services/${encodeURIComponent(job.id)}/evidence/${encodeURIComponent(id)}?partnerCompany=${encodeURIComponent(active?.company.id || "")}`} target="_blank" rel="noreferrer"><FilePlus2 className="h-4 w-4" />{t("Ver evidencia", "View evidence")}</a>)}</li>;
    })}</ol> : <p className="mt-3 text-sm text-muted-foreground">{t("Todavía no hay actividad registrada.", "No activity recorded yet.")}</p>}</section>
  </div>;
}


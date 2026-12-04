import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, CircleAlert, Clock3, RotateCcw, Save, Truck } from "lucide-react";
import { OPERATIONS_REVIEW_SECTIONS, type OperationsReviewSection } from "@shared/servicePreparationWorkflow";
import { serviceBlockerLabel } from "@shared/servicePreparationLabels";
import { serviceCommandPermissions } from "@shared/servicePreparation";
import { hasPlatformPermission } from "@shared/platformAdmin";
import { effectiveServiceAppointment, normalizeServiceWorkingDetails } from "@shared/serviceWorkingDetails";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { ServiceEvidenceReview } from "@/components/quote/ServiceEvidenceReview";
import { ServiceIcon } from "./ServiceJourneyPresentation";

type Lang = "es" | "en";
const labels: Record<OperationsReviewSection, [string, string]> = {
  contact: ["Contacto", "Contact"],
  route: ["Ruta y accesos", "Route & access"],
  inventory: ["Inventario", "Inventory"],
  appointment: ["Fecha y hora", "Date & time"],
  allocation: ["Asignación", "Allocation"],
  handoff: ["Ajustes y entrega", "Adjustments & handoff"],
};
function localAppointment(value: string, timezone: string, lang: Lang) {
  if (!value) return "—";
  if (!timezone) return `${value} · ${lang === "es" ? "zona horaria no disponible" : "time zone unavailable"}`;
  try {
    return new Intl.DateTimeFormat(lang === "es" ? "es-MX" : "en-US", {
      dateStyle: "long", timeStyle: "short", timeZone: timezone,
    }).format(new Date(value));
  } catch { return value; }
}

async function postCommand(serviceId: string, command: string, payload: Record<string, unknown>) {
  const response = await fetch(`/api/admin/services/${encodeURIComponent(serviceId)}/commands/${command}`, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result?.message || "Could not save"), { status: response.status });
  return result;
}

export function ServicePreparationStageWorkspace({
  serviceId, service, accessKey, permissions, lang, active = true, onChanged, onOpenDetails, onOpenHistory, departureControls,
}: {
  serviceId: string; service: any; accessKey: string; permissions: string[]; lang: Lang; active?: boolean;
  onChanged: () => void; onOpenDetails: () => void; onOpenHistory: () => void; departureControls?: ReactNode;
}) {
  const es = lang === "es";
  const text = (a: string, b: string) => es ? a : b;
  const preparation = service.preparation || {};
  const workflow = preparation.preparationWorkflow || service.preparation?.workingDetails?.preparationWorkflow;
  const report = preparation.operationsReview;
  const version = Number.isInteger(preparation.version) ? preparation.version : 0;
  const queryClient = useQueryClient();
  const identityKey = `${serviceId}:${accessKey}`;
  const initializedKey = useRef(identityKey);
  const keys = useRef(new Map<string, string>());
  const lock = useRef(false);
  const [sectionNotes, setSectionNotes] = useState<Record<string, string>>({});
  const [generalNote, setGeneralNote] = useState("");
  const [returnExplanation, setReturnExplanation] = useState("");
  const [selected, setSelected] = useState<OperationsReviewSection[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [stale, setStale] = useState(false);
  const ready = ["ready_for_service", "ready_for_departure", "ready_before_departure"].includes(service.stage);
  const canOperate = serviceCommandPermissions("review_operations").some(permission => hasPlatformPermission(permissions, permission));

  useEffect(() => {
    if (initializedKey.current !== identityKey) {
      initializedKey.current = identityKey;
      setSectionNotes({});
      setGeneralNote("");
      setReturnExplanation("");
      setSelected([]);
      setError("");
      setStale(false);
      keys.current.clear();
    }
  }, [identityKey]);

  const working = normalizeServiceWorkingDetails(service, service.quote || {}, preparation.workingDetails || service.preparation?.workingDetails);
  const currentAppointment = preparation.currentAppointment || service.currentAppointment ||
    effectiveServiceAppointment(service, working, preparation.workspaceAvailable ?? service.workspaceAvailable);
  const route = working.route || {};
  const contact = working.contact || {};
  const allocation = working.allocation || {};
  const vehicles = useMemo(() => Array.isArray(service.resources)
    ? service.resources.map((item: any) => item.vehicle || item)
    : service.resources?.vehicles || [], [service.resources]);
  const personnel = Array.isArray(service.personnel) ? service.personnel : [];
  const hasDrafts = !!generalNote.trim() || !!returnExplanation.trim() || selected.length > 0 ||
    Object.entries(sectionNotes).some(([section, note]) => note !== (workflow?.reviews?.[section]?.note || ""));
  useEffect(() => {
    if (!hasDrafts) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDrafts]);
  const missingReviews = Array.isArray(report?.missing) ? report.missing as string[] : null;
  const actualAssignmentReady = !!service.assignmentId && allocation.method !== "manual";
  const requiresSequentialReview = !!workflow || service.stage === "operations_preparing";
  const blockers = [...new Set([
    ...(preparation.teams?.operations?.blockers || []),
    ...(preparation.teams?.cx?.blockers || []),
    ...(missingReviews || []).map((section: string) => `operations_review:${section}`),
    ...(requiresSequentialReview && !missingReviews ? ["operations_review_report_unavailable"] : []),
    ...(requiresSequentialReview && (!Array.isArray(preparation.teams?.operations?.blockers) || !Array.isArray(preparation.teams?.cx?.blockers))
      ? ["readiness_report_unavailable"] : []),
    ...(requiresSequentialReview && preparation.handoffAvailable !== true ? ["handoff_protections_unavailable"] : []),
    ...(requiresSequentialReview && !actualAssignmentReady ? ["actual_assigned_fleet_required"] : []),
  ])];
  const blockerLabel = (item: string) => item.startsWith("operations_review:")
    ? text(`Falta revisar ${labels[item.slice("operations_review:".length) as OperationsReviewSection]?.[0] || item.slice(18)} con evidencia actual.`,
      `Review ${labels[item.slice("operations_review:".length) as OperationsReviewSection]?.[1] || item.slice(18)} against current evidence.`)
    : item === "operations_review_report_unavailable" ? text("No se pudo verificar el checklist vigente. Actualiza el servicio.", "Current checklist could not be verified. Refresh the service.")
      : item === "handoff_protections_unavailable" ? text("Falta instalar la protección del traspaso a Operaciones.", "Operations handoff protections are unavailable.")
        : item === "readiness_report_unavailable" ? text("No se pudo verificar la disponibilidad actual. Actualiza el servicio.", "Current readiness could not be verified. Refresh the service.")
        : item === "actual_assigned_fleet_required" ? text("Asigna un Mover y vehículos actuales. La asignación manual no habilita esta aprobación.", "Assign a current Mover and vehicles. Manual allocation cannot enable this approval.")
    : serviceBlockerLabel(item, lang);
  const isReturned = !!workflow?.returned && !workflow.returned.resolvedAt;
  const stageIsOperations = service.stage === "operations_preparing";
  const currentApproval = !!workflow?.approval && !workflow.approval.invalidatedAt && preparation.ready === true && report?.approved === true;
  const currentChecklist = !!missingReviews && missingReviews.length === 0 && report?.submitted === true;
  const checklistCurrent = currentChecklist && blockers.length === 0 && !stale && !hasDrafts;
  const reviewedCount = missingReviews
    ? OPERATIONS_REVIEW_SECTIONS.filter(section =>
        workflow?.reviews?.[section]?.status === "confirmed" && !missingReviews.includes(section)).length
    : 0;

  const refresh = async () => {
    const queryKey = [`/api/admin/services/${serviceId}`];
    await queryClient.invalidateQueries({ queryKey }, { throwOnError: true });
    onChanged();
  };

  const run = async (command: string, extra: Record<string, unknown> = {}) => {
    if (lock.current || !canOperate || stale) return;
    lock.current = true;
    setBusy(command);
    setError("");
    const signature = JSON.stringify([identityKey, command, version, extra]);
    if (!keys.current.has(signature)) keys.current.set(signature, crypto.randomUUID());
    let commandSaved = false;
    try {
      await postCommand(serviceId, command, { command, expectedVersion: version, ...extra, key: keys.current.get(signature) });
      commandSaved = true;
      if (command === "note_operations") setGeneralNote(current => current.trim() === extra.note ? "" : current);
      if (command === "return_to_cx") {
        setReturnExplanation("");
        setSelected([]);
      }
      await refresh();
      setStale(false);
    } catch (cause: any) {
      setError(commandSaved
        ? text("El cambio se guardó, pero no se pudo verificar el estado actual. Actualiza antes de continuar.", "The change was saved, but current state could not be verified. Refresh before continuing.")
        : cause?.message || text("No se pudo guardar el cambio.", "Could not save the change."));
      if (commandSaved || cause?.status === 409 || /version|stale|conflict|refresh|actualiz|versión/i.test(cause?.message || "")) {
        setStale(true);
        try { await refresh(); } catch { /* Keep the local draft until a successful reload. */ }
      }
    } finally {
      lock.current = false;
      setBusy("");
    }
  };

  const review = (section: OperationsReviewSection, status: "confirmed" | "unresolved") => {
    const fingerprint = report?.fingerprints?.[section];
    const requiresCurrentEvidence = ["appointment", "allocation"].includes(section);
    if (status === "confirmed" && requiresCurrentEvidence && !fingerprint) {
      setError(text("No hay evidencia actual del servidor para validar esta sección. Actualiza el servicio.", "Current server evidence is unavailable for this review. Refresh the service."));
      return;
    }
    void run("review_operations", { operationsReview: {
      section, status, note: sectionNotes[section] !== undefined ? sectionNotes[section] || undefined : workflow?.reviews?.[section]?.note,
      ...(status === "confirmed" && requiresCurrentEvidence ? { evidenceFingerprint: fingerprint } : {}),
    } });
  };

  const toggleSelected = (section: OperationsReviewSection) => setSelected(current =>
    current.includes(section) ? current.filter(item => item !== section) : [...current, section]);

  if (ready) return <section className="space-y-4" data-testid="service-ready-waiting">
    <header className="min-w-0 rounded-xl border border-[#4e2069]/20 bg-[#f7f1f8] p-4 sm:p-5">
      <p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#ff6c00]">{text("Operaciones · espera de salida", "Operations · waiting for departure")}</p>
      <div className="mt-1 flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-3 text-xl font-semibold text-[#24152e]"><ServiceIcon icon={Clock3} />{text("Lista para servicio", "Ready for service")}</h2>
        <span className="rounded-full border border-[#4e2069]/15 bg-white/80 px-3 py-1 text-xs font-semibold text-[#4e2069]">{text("Lista", "Ready")}</span>
      </div>
      <p className="mt-2 max-w-3xl text-sm text-[#645d53]">{currentApproval
        ? text("La preparación fue aprobada con evidencia vigente. El servicio permanece aquí hasta que Operaciones registre la salida real.", "Preparation was approved against current evidence. The service remains here until Operations records the actual departure.")
        : workflow
          ? text("La aprobación v2 no está vigente o no pudo verificarse. Revisa los requisitos actuales antes de continuar.", "The v2 approval is not current or could not be verified. Review current prerequisites before continuing.")
          : text("Registro listo compatible con la etapa actual; no se fabrica una revisión de Operaciones para servicios históricos. Verifica los avisos vigentes antes de la salida.", "The current stage remains readable; no Operations review is fabricated for historical services. Check current alerts before departure.")}</p>
    </header>
    <div className="grid gap-3 lg:grid-cols-[1.25fr_.75fr]">
      <Card>
        <CardHeader><CardTitle>{text("Resumen del servicio", "Service summary")}</CardTitle></CardHeader>
        <CardContent className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
          <div><p className="text-xs uppercase tracking-wide text-muted-foreground">{text("Cita local", "Local appointment")}</p>
            <p className="mt-1 font-medium">{localAppointment(currentAppointment.serviceStart, currentAppointment.timezone, lang)}</p>
            <p className="text-xs text-muted-foreground">{currentAppointment.city || "—"} · {currentAppointment.timezone || text("Zona horaria no disponible", "Time zone unavailable")}</p></div>
          <div><p className="text-xs uppercase tracking-wide text-muted-foreground">{text("Cliente", "Customer")}</p><p className="mt-1 font-medium">{contact.name || service.customer?.fullName || "—"}</p><p>{contact.phone || contact.email || "—"}</p></div>
          <div className="sm:col-span-2"><p className="text-xs uppercase tracking-wide text-muted-foreground">{text("Ruta", "Route")}</p>
            <p className="mt-1">{route.fromAddress || "—"} <span aria-hidden="true">→</span> {route.toAddress || "—"}</p></div>
          <div className="sm:col-span-2"><p className="text-xs uppercase tracking-wide text-muted-foreground">{text("Mover y equipo", "Mover and crew")}</p>
            <p className="mt-1">{service.mover?.companyName || service.assignment?.companyName || text("Sin Mover asignado", "No Mover assigned")}</p>
            <p>{vehicles.length ? vehicles.map((item: any) => item.name || item.licensePlate || item.id).join(", ") : text("Sin vehículos actuales", "No current vehicles")}</p>
            <p>{personnel.length ? personnel.map((person: any) => person.name || person.id).join(", ") : text("Personal no disponible", "Crew unavailable")}</p></div>
        </CardContent>
      </Card>
      <Card className="min-w-0 border-[#d9d0df] bg-[#fffdfa]">
        <CardHeader><CardTitle>{text("Aprobación y vigencia", "Approval and currency")}</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className={`flex items-center gap-2 font-semibold ${currentApproval ? "text-[#315a3c]" : "text-[#705a3d]"}`}>
            {currentApproval ? <Check className="h-4 w-4" /> : <CircleAlert className="h-4 w-4" />}
            {currentApproval ? text("Aprobación de Operaciones guardada", "Operations approval saved")
              : workflow ? text("Aprobación v2 pendiente o invalidada", "V2 approval pending or invalidated")
                : text("Preparación histórica compatible", "Compatible historical preparation")}
          </p>
          <p>{currentApproval && workflow?.approval?.at ? new Date(workflow.approval.at).toLocaleString(es ? "es-MX" : "en-US") : text("No existe evidencia v2 de aprobación para este registro.", "No v2 approval evidence exists for this record.")}</p>
          {!!blockers.length && <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950">
            <p className="font-semibold">{text("La vigencia requiere atención", "Readiness needs attention")}</p>
            <ul className="mt-1 list-inside list-disc">{blockers.map(item => <li key={item}>{blockerLabel(item)}</li>)}</ul>
          </div>}
          <p className="text-muted-foreground">{text("La aprobación no registra salida, pago ni ejecución.", "Approval does not record departure, payment, or execution.")}</p>
          <Button variant="outline" onClick={onOpenDetails}>{text("Abrir detalles", "Open details")}</Button>
        </CardContent>
      </Card>
    </div>
    {departureControls}
  </section>;

  return <section className="space-y-4" data-testid="service-operations-workspace" data-revision={version}>
    <header className="min-w-0 rounded-xl border border-[#4e2069]/20 bg-[#f7f1f8] p-4 sm:p-5">
      <p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#ff6c00]">{text("Revisión de Operaciones", "Operations review")}</p>
      <div className="mt-1 flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-3 text-xl font-semibold text-[#24152e]"><ServiceIcon icon={Check} />{text("Validar preparación", "Validate preparation")}</h2>
          <p className="mt-1 max-w-3xl text-sm text-[#6d6075]">{text("Revisa la entrega de CX y la evidencia actual. Operaciones valida; no vuelve a capturar los datos.", "Review CX’s handoff and current evidence. Operations validates; it does not re-enter the details.")}</p>
        </div>
        <Button variant="outline" onClick={onOpenDetails}>{text("Editar detalles", "Edit details")}</Button>
      </div>
      <div className="mt-4 border-t border-[#4e2069]/10 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-[#6d6075]">{text("Revisión guardada por secciones", "Saved review by section")}</p>
          <p data-testid="service-operations-progress" className="font-mono text-sm font-semibold tabular-nums text-[#4e2069]">
            {reviewedCount} {text("de", "of")} {OPERATIONS_REVIEW_SECTIONS.length} {text("revisadas", "reviewed")}
          </p>
        </div>
        <div role="progressbar" aria-label={text("Progreso de revisión", "Review progress")} aria-valuemin={0}
          aria-valuemax={OPERATIONS_REVIEW_SECTIONS.length} aria-valuenow={reviewedCount}
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/80">
          <div className="h-full rounded-full bg-[#ff6c00] transition-[width] duration-300"
            style={{ width: `${(reviewedCount / OPERATIONS_REVIEW_SECTIONS.length) * 100}%` }} />
        </div>
      </div>
      {workflow?.submission && <p className="mt-3 border-t border-[#cbd8cd] pt-3 text-xs text-muted-foreground">
        {text("Enviado por", "Submitted by")} {workflow.submission.actorId} · {workflow.submission.at ? new Date(workflow.submission.at).toLocaleString(es ? "es-MX" : "en-US") : ""}
      </p>}
      {workflow?.submission?.response && <p className="mt-2 whitespace-pre-wrap rounded-md bg-white/70 p-3 text-sm"><strong>{text("Respuesta de CX:", "CX response:")}</strong> {workflow.submission.response}</p>}
    </header>
    {!stageIsOperations && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">{text("La fase del servicio cambió. Actualiza antes de continuar.", "The service phase changed. Refresh before continuing.")}</p>}
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <div className="min-w-0 rounded-xl border border-[#d9d0df] bg-[#fffdfa] p-3 text-sm"><p className="text-[10px] font-bold uppercase tracking-[.14em] text-[#6d6075]">{text("Cita guardada · hora de ciudad", "Saved appointment · city time")}</p>
        <p className="mt-1 font-medium">{localAppointment(currentAppointment.serviceStart, currentAppointment.timezone, lang)}</p>
        <p>{currentAppointment.city || "—"} · {currentAppointment.timezone || text("Zona horaria no disponible", "Time zone unavailable")}</p>
      </div>
      <div className="min-w-0 rounded-xl border border-[#d9d0df] bg-[#fffdfa] p-3 text-sm"><p className="text-[10px] font-bold uppercase tracking-[.14em] text-[#6d6075]">{text("Asignación y flota actual", "Current assignment and fleet")}</p>
        <p className="mt-1 font-medium">{service.mover?.companyName || service.assignment?.companyName || text("Mover pendiente", "Mover pending")}</p>
        <p>{text("Asignación", "Assignment")}: {service.assignment?.status || service.fulfillment?.commitment?.status || text("Sin estado confirmado", "No confirmed status")}</p>
        <p>{vehicles.length ? vehicles.map((item: any) => item.name || item.licensePlate || item.id).join(", ") : text("Vehículos pendientes", "Vehicles pending")}</p>
        <p>{personnel.length ? personnel.map((person: any) => person.name || person.id).join(", ") : text("Personal pendiente", "Crew pending")}</p>
        <p>{text("Reserva actual", "Current reservation")}: {service.fulfillment?.currentReservation?.status || text("No confirmada", "Not confirmed")}</p>
        {service.fulfillment?.currentReservation?.issues?.length > 0 && <p className="mt-1 text-amber-800">{service.fulfillment.currentReservation.issues.join(", ")}</p>}
        <p className="mt-1 text-xs text-muted-foreground">{text(`Método declarado: ${allocation.method || "—"}. No equivale a reserva.`, `Declared method: ${allocation.method || "—"}. This is not a reservation.`)}</p>
      </div>
    </div>
    <section className="w-full min-w-0 space-y-2" aria-label={text("Lista de revisión", "Review checklist")}>
      {OPERATIONS_REVIEW_SECTIONS.map(section => {
        const saved = workflow?.reviews?.[section];
        const needsRecheck = saved?.status === "confirmed" && report?.missing?.includes(section);
        const state = needsRecheck ? "stale" : saved?.status || "pending";
        const sectionFingerprint = report?.fingerprints?.[section];
        const reviewDisabled = busy !== "" || stale || !canOperate || !stageIsOperations || !report?.submitted || !sectionFingerprint && ["appointment", "allocation"].includes(section);
        const savedAt = saved?.at ? new Date(saved.at).toLocaleString(es ? "es-MX" : "en-US", { dateStyle: "short", timeStyle: "short" }) : "";
        return <details key={section} className="group min-w-0 overflow-hidden rounded-xl border border-[#d9d0df] bg-[#fffdfa] open:border-[#4e2069]/35 open:shadow-sm" data-testid={`service-operations-review-${section}`}>
          <summary className="flex min-w-0 cursor-pointer list-none items-start gap-3 p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#4e2069] sm:items-center sm:p-4">
            <span className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${state === "confirmed" ? "bg-[#e8f2eb] text-[#286044]" : "bg-[#f3eef3] text-[#4e2069]"}`}>
              {String(OPERATIONS_REVIEW_SECTIONS.indexOf(section) + 1).padStart(2, "0")}
              {state === "confirmed" && <span aria-hidden="true" className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#286044] text-white"><Check className="h-2.5 w-2.5" /></span>}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="font-semibold text-[#24152e]">{labels[section][es ? 0 : 1]}</span>
                <span className={`text-xs font-medium ${state === "confirmed" ? "text-[#286044]" : "text-[#805323]"}`}>
                  {state === "confirmed" ? text("Confirmado", "Confirmed") : state === "unresolved" ? text("Pendiente", "Unresolved") : state === "stale" ? text("Revisar de nuevo", "Re-review") : text("Sin revisar", "Not reviewed")}
                </span>
              </span>
              <span className="mt-1 block break-words text-xs text-[#6d6075]">
                {saved?.actorId && state === "confirmed"
                  ? `${text("Revisado por", "Reviewed by")} ${saved.actorId}${savedAt ? ` · ${savedAt}` : ""}`
                  : text("Contrasta la información guardada con el estado vigente.", "Compare the saved information with the current state.")}
              </span>
            </span>
            <ChevronDown aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-[#6d6075] transition-transform group-open:rotate-180" />
          </summary>
          <div className="min-w-0 space-y-3 border-t border-[#eee7ef] px-3 pb-3 pt-3 text-sm sm:px-4">
            {section === "contact" && <p>{contact.name || "—"} · {contact.phone || contact.email || "—"}</p>}
            {section === "route" && <><p>{route.fromAddress || "—"} → {route.toAddress || "—"}</p><p>{text("Acceso origen", "Origin access")}: {route.originAccess || "—"} · {text("Destino", "Destination")}: {route.destinationAccess || "—"}</p></>}
            {section === "inventory" && <>
              <p>{text(`${working.inventory?.items?.length || 0} renglones operativos`, `${working.inventory?.items?.length || 0} operational lines`)}</p>
              <ul className="list-inside list-disc">{working.inventory?.items?.slice(0, 6).map((item: any, index: number) =>
                <li key={item.id || index}>{item.quantity} × {item.itemName || item.name || "—"}{item.notes ? ` · ${item.notes}` : ""}</li>)}</ul>
              {working.inventory?.items?.length > 6 && <p className="text-muted-foreground">{text("Consulta el inventario completo en Todos los detalles.", "See the complete inventory in All details.")}</p>}
            </>}
            {section === "appointment" && <><p>{localAppointment(currentAppointment.serviceStart, currentAppointment.timezone, lang)}</p><p>{currentAppointment.city || "—"} · {currentAppointment.timezone || "—"}</p></>}
            {section === "allocation" && <><p>{service.mover?.companyName || service.assignment?.companyName || text("Sin Mover actual", "No current Mover")}</p><p>{vehicles.length ? vehicles.map((item: any) => item.name || item.licensePlate || item.id).join(", ") : text("Sin vehículos asignados", "No assigned vehicles")}</p><p>{personnel.length ? personnel.map((person: any) => person.name || person.id).join(", ") : text("Equipo no disponible", "Crew unavailable")}</p><p>{allocation.note || text("Sin nota de asignación", "No allocation note")}</p>
              <p className="text-xs text-muted-foreground">{text("Las preferencias comerciales y los camiones históricos no acreditan esta asignación vigente.", "Commercial vehicle preferences and historical trucks do not establish this current assignment.")}</p></>}
            {section === "handoff" && <p>{working.price?.proposedTotal ? `${working.price.proposedTotal} ${working.price.currency || ""}` : text("Sin ajuste propuesto", "No proposed adjustment")} · {working.delivery?.note || text("Sin nota de entrega", "No handoff note")}</p>}
            {saved?.actorId && <p className="text-xs text-muted-foreground">{text("Guardado por", "Saved by")} {saved.actorId} · {saved.at ? new Date(saved.at).toLocaleString(es ? "es-MX" : "en-US") : ""}</p>}
            <label className="block text-sm">{text("Nota opcional", "Optional note")}
            <Textarea data-testid={`service-operations-note-${section}`} value={sectionNotes[section] ?? saved?.note ?? ""} maxLength={2000} disabled={!canOperate || !stageIsOperations} onChange={event => setSectionNotes(current => ({ ...current, [section]: event.target.value }))} />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button data-testid={`service-operations-save-${section}`} size="sm" disabled={reviewDisabled} onClick={() => review(section, "confirmed")}><Check className="mr-1.5 h-4 w-4" />{text("Confirmar", "Confirm")}</Button>
              <Button size="sm" variant="outline" disabled={busy !== "" || stale || !canOperate || !stageIsOperations || !report?.submitted} onClick={() => review(section, "unresolved")}><CircleAlert className="mr-1.5 h-4 w-4" />{text("Pendiente", "Unresolved")}</Button>
              <Button size="sm" variant="ghost" onClick={onOpenDetails}>{text("Editar", "Edit")}</Button>
            </div>
            {["appointment", "allocation"].includes(section) && <p className="text-xs text-muted-foreground">{text("La confirmación envía la huella vigente del servidor; si la cita o la flota cambian, vuelve a revisar.", "Confirmation sends the server's current fingerprint; review again if the appointment or fleet changes.")}</p>}
          </div>
        </details>;
      })}
    </section>
    {blockers.length > 0 && <section className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" role="status">
      <h3 className="flex items-center gap-2 font-semibold"><CircleAlert className="h-4 w-4" />{text("Disponibilidad factual", "Factual readiness")}</h3>
      <ul className="mt-2 list-inside list-disc">{blockers.map(item => <li key={item}>{blockerLabel(item)}</li>)}</ul>
    </section>}
    <section className="grid gap-4 lg:grid-cols-2">
      <Card><CardHeader><CardTitle>{text("Nota general", "General note")}</CardTitle></CardHeader><CardContent className="space-y-2">
        <Textarea data-testid="service-operations-general-note" value={generalNote} maxLength={2000} disabled={!canOperate || !stageIsOperations || !report?.submitted} onChange={event => setGeneralNote(event.target.value)} aria-label={text("Nota general de Operaciones", "Operations general note")} />
        <Button data-testid="service-operations-save-note" variant="outline" disabled={!generalNote.trim() || !!busy || stale || !canOperate || !stageIsOperations || !report?.submitted} onClick={() => void run("note_operations", { note: generalNote.trim() })}><Save className="mr-2 h-4 w-4" />{text("Guardar nota", "Save note")}</Button>
      </CardContent></Card>
      <Card className="border-[#d8c5b1]"><CardHeader><CardTitle>{text("Devolver a CX", "Return to CX")}</CardTitle>
        <p className="text-sm text-muted-foreground">{text("Selecciona las secciones que CX debe corregir y deja una explicación concreta.", "Select the sections CX must correct and provide a clear explanation.")}</p>
      </CardHeader><CardContent className="space-y-3">
        <div className="grid grid-cols-2 gap-2">{OPERATIONS_REVIEW_SECTIONS.map(section => <label key={section} className="flex items-center gap-2 text-sm">
          <input data-testid={`service-return-section-${section}`} type="checkbox" checked={selected.includes(section)} onChange={() => toggleSelected(section)} disabled={!!busy || stale || !canOperate || !stageIsOperations || !report?.submitted} />
          {labels[section][es ? 0 : 1]}</label>)}</div>
        <Textarea data-testid="service-return-explanation" value={returnExplanation} maxLength={2000} onChange={event => setReturnExplanation(event.target.value)} disabled={!!busy || stale || !canOperate || !stageIsOperations || !report?.submitted} aria-label={text("Explicación para CX", "Explanation for CX")} />
        <Button data-testid="service-return-submit" variant="outline" disabled={!selected.length || !returnExplanation.trim() || !!busy || stale || !canOperate || !stageIsOperations || !report?.submitted} onClick={() => void run("return_to_cx", { unresolvedSections: selected, note: returnExplanation.trim() })}><RotateCcw className="mr-2 h-4 w-4" />{text("Devolver a CX", "Return to CX")}</Button>
      </CardContent></Card>
    </section>
    <Card>
      <CardHeader><CardTitle>{text("Fotos, videos y archivos", "Photos, videos & files")}</CardTitle></CardHeader>
      <CardContent><ServiceEvidenceReview serviceId={serviceId} quoteId={String(service.quoteId || "")} accessKey={accessKey} lang={lang} active={active} onOpenHistory={onOpenHistory} /></CardContent>
    </Card>
    <Button variant="outline" onClick={onOpenHistory}>{text("Ver historial", "View history")}</Button>
    <div data-revision={version} className={`min-w-0 rounded-xl border p-4 shadow-sm ${checklistCurrent ? "border-[#b8c8ba] bg-[#f3f7f1]" : "border-[#d9d0df] bg-[#fffdfa]"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="font-semibold">{checklistCurrent
          ? text("Checklist y preparación vigentes", "Checklist and preparation are current")
          : text("Preparación pendiente de validar", "Preparation still needs validation")}</p>
          <p className="text-sm text-muted-foreground">{text("La aprobación solo se guarda con el checklist completo y los requisitos actuales satisfechos.", "Approval is saved only when the checklist is complete and current prerequisites are satisfied.")}</p></div>
        <Button data-testid="service-complete-operations" disabled={!!busy || stale || hasDrafts || !canOperate || !stageIsOperations || !currentChecklist || preparation.handoffAvailable !== true || !actualAssignmentReady || blockers.length > 0} onClick={() => void run("complete_operations")}><Truck className="mr-2 h-4 w-4" />{text("Marcar como lista", "Mark ready")}</Button>
      </div>
      {hasDrafts && <p role="status" className="mt-2 text-sm text-amber-900">{text("Hay notas o una devolución sin guardar. Guarda o limpia esos borradores antes de marcar como lista.", "There are unsaved notes or return feedback. Save or clear those drafts before marking ready.")}</p>}
      {(!canOperate || !currentChecklist || preparation.handoffAvailable !== true || !actualAssignmentReady || blockers.length > 0 || !stageIsOperations) && <p className="mt-2 text-sm text-amber-900">
        {!canOperate ? text("Tu rol activo no permite validar Operaciones.", "Your active role cannot validate Operations.")
          : !missingReviews ? text("No se pudo verificar el checklist; actualiza el servicio.", "Checklist could not be verified; refresh the service.")
            : !report?.submitted ? text("Esperando una entrega vigente de CX.", "Waiting for a current CX submission.")
              : preparation.handoffAvailable !== true ? text("No está disponible la protección de entrega a Operaciones.", "Operations handoff protection is unavailable.")
                : !actualAssignmentReady ? text("Falta una asignación real de Mover y vehículos; la asignación manual no es suficiente.", "A real Mover and vehicle assignment is required; manual allocation is not sufficient.")
            : missingReviews.length ? text("Confirma cada sección pendiente arriba.", "Confirm each outstanding section above.")
              : blockers.length ? text("Resuelve los requisitos indicados antes de aprobar.", "Resolve the listed prerequisites before approval.")
                : text("La fase cambió; actualiza el servicio.", "The phase changed; refresh the service.")}
      </p>}
    </div>
    {isReturned && workflow.returned?.explanation && <p className="sr-only">{workflow.returned.explanation}</p>}
    {!!error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">{error}</div>}
    {stale && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
      {text("La versión cambió; tus notas locales se conservaron. Revisa el estado actualizado antes de guardar de nuevo.", "The version changed; your local notes were preserved. Review the refreshed state before saving again.")}
      <Button variant="outline" size="sm" className="ml-2" onClick={() => void refresh().then(() => setStale(false)).catch(() => setError(text("No se pudo actualizar el servicio.", "Could not refresh the service.")))}><Clock3 className="mr-1 h-4 w-4" />{text("Actualizar", "Refresh")}</Button>
    </div>}
    {!report?.submitted && <p role="status" className="rounded-lg border p-3 text-sm text-muted-foreground">{text("Aún no hay una entrega vigente de CX.", "There is no current CX submission yet.")}</p>}
  </section>;
}


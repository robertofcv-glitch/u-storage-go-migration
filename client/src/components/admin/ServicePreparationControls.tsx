import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { PREPARATION_ITEMS, serviceCommandPermissions } from "@shared/servicePreparation";
import { hasPlatformPermission } from "@shared/platformAdmin";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { serviceBlockerLabel } from "@shared/servicePreparationLabels";
import { serviceCommandFailureCode, serviceCommandFailureMessage, serviceCommandStatusCode, type ServiceCommandFailureCode } from "@shared/serviceCommandFailure";
import { AlertTriangle, ArrowRight, CheckCircle2, ClipboardCheck } from "lucide-react";
import { ServiceIcon } from "@/components/services/ServiceJourneyPresentation";

class CommandFailure extends Error {
  constructor(public code: ServiceCommandFailureCode, public supportReference?: string) { super(code); }
}

const legacyEvidenceKeys = new Set<string>(Object.values(PREPARATION_ITEMS).flat());
const isFactualBlocker = (blocker: string) => {
  const normalized = blocker.replace(/^preparation:/i, "");
  return !legacyEvidenceKeys.has(normalized) &&
    !/^(not_applicable_not_allowed|handoff_not_allowed):/.test(blocker);
};

export function ServicePreparationControls({ serviceId, stage, preparation, completion, permissions, lang, onChanged, onRefresh }: {
  serviceId: string; stage: string; preparation: any; completion?: any; permissions: string[]; lang: "es" | "en"; onChanged: () => void;
  onRefresh: () => Promise<unknown>;
}) {
  const es = lang === "es";
  const text = (a: string, b: string) => es ? a : b;
  const [reference, setReference] = useState("");
  const [outstanding, setOutstanding] = useState("");
  const [incidents, setIncidents] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const keys = useRef(new Map<string, string>());
  const mutation = useMutation({ retry: false, mutationFn: async ({ command, extra = {} }: { command: string; extra?: any }) => {
    const payload = {
      command,
      expectedVersion: preparation.version,
      ...(reference.trim() ? { evidenceReference: reference.trim() } : {}),
      ...extra,
    };
    const signature = JSON.stringify(payload);
    if (!keys.current.has(signature)) keys.current.set(signature, crypto.randomUUID());
    const response = await fetch(`/api/admin/services/${serviceId}/commands/${command}`, { method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, key: keys.current.get(signature) }) });
    const result = await response.json().catch(() => { throw new CommandFailure("SERVICE_OPERATION_FAILED"); });
    if (!response.ok) throw new CommandFailure(serviceCommandFailureCode(result.code) ? result.code : serviceCommandStatusCode(response.status),
      typeof result.supportReference === "string" && /^[0-9a-f-]{36}$/.test(result.supportReference) ? result.supportReference : undefined);
    return result;
  }, onError: error => {
    if (!(error instanceof CommandFailure) || ["SERVICE_VERSION_CHANGED", "SERVICE_OPERATION_FAILED"].includes(error.code)) setNeedsRefresh(true);
  }, onSuccess: () => { setReference(""); setOutstanding(""); setIncidents(""); setNeedsRefresh(false); onChanged(); } });
  if (!preparation) return null;
  const terminal = ["finished", "completed", "post_service", "service_performed", "closed", "cancelled"].includes(stage);
  const can = (command: string) => serviceCommandPermissions(command).some(permission => hasPlatformPermission(permissions, permission));
  const actions: Record<string, [string, string, string]> = {
    ready_for_service: ["depart", "Registrar salida real", "Record actual departure"],
    ready_for_departure: ["depart", "Registrar salida real", "Record actual departure"],
    ready_before_departure: ["depart", "Registrar salida real", "Record actual departure"],
    en_route: ["start", "Registrar inicio real", "Record actual start"],
    in_progress: ["perform", "Registrar servicio realizado", "Record physical completion"],
  };
  const action = actions[stage];
  const completionBlocker = action?.[0] === "perform" && serviceCommandFailureCode(preparation.completionBlocker)
    ? preparation.completionBlocker as ServiceCommandFailureCode : null;
  const failure = mutation.error instanceof CommandFailure ? mutation.error : null;
  const refresh = async () => {
    setRefreshing(true);
    try { await onRefresh(); setNeedsRefresh(false); mutation.reset(); }
    catch { setNeedsRefresh(true); }
    finally { setRefreshing(false); }
  };
  const sectionReviewComplete = preparation.sectionReview?.completed === true;
  const factualBlockers = [...new Set(["operations", "cx"].flatMap(team =>
    (preparation.teams?.[team]?.blockers || []).filter(isFactualBlocker)
  ))];
  // Once underway, preparation belongs to the departure record, not completion.
  const executionReady = stage === "in_progress" || preparation.ready === true;
  const canRunAction = !!action && !terminal && can(action[0]);
  return <Card className="min-w-0 border-[#4e2069]/20 bg-[#fffdfa]" data-testid="service-preparation" data-revision={preparation.version}>
    <CardHeader className="p-4 sm:p-5">
      <div className="flex items-center gap-3"><ServiceIcon icon={ClipboardCheck} /><CardTitle className="text-base text-[#24152e]">{text("Ejecución del servicio", "Service execution")}</CardTitle></div>
      <div className="grid gap-2 pt-2 text-sm sm:grid-cols-2">
        <p>{text("Revisión de secciones", "Section review")}: <strong>{sectionReviewComplete ? text("Preparación finalizada", "Preparation completed") : text("Pendiente", "Pending")}</strong></p>
        <p className="flex items-start gap-1.5">{executionReady ? <CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[#286044]" /> : <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-800" />}<span>{text("Estado de ejecución", "Execution state")}: <strong>{stage === "in_progress" ? text("En curso", "In progress") : executionReady ? text("Requisitos vigentes", "Prerequisites current") : text("Aún no está listo para la salida real", "Not ready for physical execution")}</strong></span></p>
        {preparation.nextResponsibleTeam && <p>{text("Siguiente responsable", "Next responsible team")}: {preparation.nextResponsibleTeam === "cx" ? text("Atención al cliente", "Customer Care") : text("Operaciones", "Operations")}</p>}
      </div>
    </CardHeader>
    <CardContent className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
      {factualBlockers.length > 0 && <section role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        <h3 className="font-semibold">{stage === "in_progress" ? text("Observaciones de preparación; no bloquean Realizado", "Preparation observations; completion remains available") : text("Pendientes factuales para la ejecución", "Factual execution prerequisites")}</h3>
        <ul className="mt-2 list-inside list-disc">{factualBlockers.map((blocker: string) => <li key={blocker}>{serviceBlockerLabel(blocker, lang)}</li>)}</ul>
      </section>}
      {!executionReady && <p className="text-sm text-muted-foreground">
        {text("Estos requisitos corresponden a la salida y ejecución física; no bloquean la finalización de las seis revisiones de preparación.", "These requirements apply to departure and physical execution; they do not block completion of the six preparation reviews.")}
      </p>}
      {stage === "preparing" && <p role="status" className="text-sm">
        {text("Finaliza la preparación para habilitar el siguiente paso de ejecución. Revisar secciones no registra una salida real.", "Complete preparation to enable the next execution step. Reviewing sections does not record actual departure.")}
      </p>}
      {action && !can(action[0]) && <p role="status" className="text-sm">
        {text("Tu rol activo no permite registrar la ejecución física. Corresponde a Operaciones con permiso de ejecución.", "Your active role cannot record physical execution. This requires Operations execution permission.")}
      </p>}
      {preparation.currentIssues?.length > 0 && <section role="status" className="rounded-lg border border-amber-300 p-3 text-sm">
        <p className="font-semibold">{text("Incidencias actuales; el historial físico se conserva", "Current issues; physical history is preserved")}</p>
        {preparation.currentIssues.filter(isFactualBlocker)
          .map((blocker: string, index: number) => <p key={`${blocker}-${index}`}>{serviceBlockerLabel(blocker, lang)}</p>)}
      </section>}
      {canRunAction && <section className="space-y-3 rounded-xl border border-[#4e2069]/15 bg-white p-4">
        <h3 className="font-semibold">{text("Registrar ejecución real", "Record physical execution")}</h3>
        {completionBlocker && <p role="status" className="text-amber-900">{serviceCommandFailureMessage(completionBlocker, lang)}</p>}
        <label className="block text-sm">{text("Referencia de evidencia de ejecución (obligatoria)", "Execution evidence reference (required)")}
          <Input aria-label="execution evidence reference" disabled={mutation.isPending} value={reference} onChange={event => setReference(event.target.value)} /></label>
        {action[0] === "perform" && <>
          <label className="block text-sm">{text("Pendientes (uno por línea; vacío = ninguno)", "Outstanding items (one per line; blank = none)")}
            <Textarea aria-label="completion outstanding items" disabled={mutation.isPending} value={outstanding} onChange={event => setOutstanding(event.target.value)} /></label>
          <label className="block text-sm">{text("Incidentes (uno por línea; vacío = ninguno)", "Incidents (one per line; blank = none)")}
            <Textarea aria-label="completion incidents" disabled={mutation.isPending} value={incidents} onChange={event => setIncidents(event.target.value)} /></label>
        </>}
        <Button disabled={!executionReady || !!completionBlocker || needsRefresh || refreshing || mutation.isPending || !reference.trim()} onClick={() => mutation.mutate({ command: action[0],
          extra: action[0] === "perform" ? {
            outstandingItems: outstanding.split("\n").map(value => value.trim()).filter(Boolean),
            incidents: incidents.split("\n").map(value => value.trim()).filter(Boolean),
           } : {} })}><ArrowRight aria-hidden="true" className="mr-2 h-4 w-4 shrink-0" />{action[es ? 1 : 2]}</Button>
      </section>}
      {completion && <section data-testid="physical-completion" className="rounded-lg border p-3 text-sm">
        <h3 className="font-semibold">{text("Servicio realizado: historial físico inmutable", "Service performed: immutable physical history")}</h3>
        <p>{completion.completedAt} · {completion.actorId}</p>
        {completion.evidenceReference && <p>{completion.evidenceReference}</p>}
        <p>{text("Pendientes", "Outstanding items")}: {(completion.outstandingItems || []).join("; ") || text("Ninguno", "None")}</p>
        <p>{text("Incidentes", "Incidents")}: {(completion.incidents || []).join("; ") || text("Ninguno", "None")}</p>
        <p>{text("Solicitud de feedback registrada; entrega suprimida. El seguimiento no requiere otra etapa de cierre.", "Feedback request recorded; delivery suppressed. Follow-up requires no further closing stage.")}</p>
      </section>}
      {(mutation.error || needsRefresh) && <section role="alert" className="space-y-2 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-red-800">
        <p>{serviceCommandFailureMessage(failure?.code || "SERVICE_OPERATION_FAILED", lang)}</p>
        <p>{text("Tu evidencia, pendientes e incidentes se conservan mientras permanezcas en esta página.", "Your evidence, outstanding items and incidents are retained while you stay on this page.")}</p>
        {failure?.supportReference && <div>
          <label>{text("Referencia de soporte", "Support reference")}
            <Input aria-label={text("Referencia de soporte", "Support reference")} readOnly value={failure.supportReference} /></label>
          <Button variant="outline" onClick={async () => {
            try { await navigator.clipboard.writeText(failure.supportReference!); setCopyFailed(false); }
            catch { setCopyFailed(true); }
          }}>{text("Copiar referencia", "Copy reference")}</Button>
          {copyFailed && <p>{text("Selecciona y copia la referencia del campo.", "Select and copy the reference from the field.")}</p>}
        </div>}
        <Button variant="outline" disabled={refreshing || mutation.isPending} onClick={refresh}>
          {text("Actualizar estado", "Refresh state")}
        </Button>
      </section>}
    </CardContent>
  </Card>;
}

import { PlatformSelect } from "@/components/ui/platform-select";
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { PREPARATION_ITEMS, serviceCommandPermission, type PreparationEvidence } from "@shared/servicePreparation";
import { hasPlatformPermission } from "@shared/platformAdmin";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { serviceBlockerLabel } from "@shared/servicePreparationLabels";

const labels: Record<string, [string, string]> = {
  equipment: ["Equipo y materiales", "Equipment and materials"], maneuvers: ["Maniobras y capacidad", "Maneuvers and capacity"],
  operational_blockers: ["Incidencias operativas resueltas", "Operational blockers resolved"],
  customer_contact: ["Cliente y contacto confirmados", "Customer and contact confirmed"],
  agreed_scope: ["Alcance acordado", "Agreed scope"], addresses: ["Direcciones confirmadas", "Addresses confirmed"],
  access_permissions: ["Accesos y permisos", "Access and permissions"],
  arrival_preparation: ["Llegada y preparación comunicadas", "Arrival and preparation communicated"],
  special_requirements: ["Requisitos especiales resueltos o entregados", "Special requirements resolved or handed off"],
};
export function ServicePreparationControls({ serviceId, stage, preparation, completion, permissions, lang, onChanged }: {
  serviceId: string; stage: string; preparation: any; completion?: any; permissions: string[]; lang: "es" | "en"; onChanged: () => void;
}) {
  const es = lang === "es";
  const text = (a: string, b: string) => es ? a : b;
  const [draft, setDraft] = useState<Record<string, PreparationEvidence>>({});
  const [reference, setReference] = useState("");
  const [outstanding, setOutstanding] = useState("");
  const [incidents, setIncidents] = useState("");
  const keys = useRef(new Map<string, string>());
  const mutation = useMutation({ mutationFn: async ({ command, extra = {} }: { command: string; extra?: any }) => {
    const payload = { command, expectedVersion: preparation.version, evidenceReference: reference.trim() || undefined, ...extra };
    const signature = JSON.stringify(payload);
    if (!keys.current.has(signature)) keys.current.set(signature, crypto.randomUUID());
    const response = await fetch(`/api/admin/services/${serviceId}/commands/${command}`, { method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, key: keys.current.get(signature) }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || text("No se pudo guardar", "Could not save"));
    return result;
  }, onSuccess: onChanged });
  if (!preparation) return null;
  const terminal = ["finished", "completed", "post_service", "service_performed", "closed", "cancelled"].includes(stage);
  const can = (command: string) => hasPlatformPermission(permissions, serviceCommandPermission(command));
  const actions: Record<string, [string, string, string]> = {
    ready_for_service: ["depart", "Registrar salida real", "Record actual departure"],
    en_route: ["start", "Registrar inicio real", "Record actual start"],
    in_progress: ["perform", "Registrar servicio realizado", "Record physical completion"],
  };
  const action = actions[stage];
  return <Card data-testid="service-preparation" data-revision={preparation.version}><CardHeader><CardTitle>{text("Preparación y ejecución protegida", "Preparation and protected execution")}</CardTitle>
    <p className="text-sm">{text("Siguiente responsable", "Next responsible team")}: {preparation.nextResponsibleTeam === "cx" ? text("Atención al cliente", "Customer Care") : text("Operaciones", "Operations")}
      {" · "}{preparation.ready ? text("Ambas aprobaciones vigentes", "Both approvals current") : text("Aún no está listo", "Not ready yet")}</p>
  </CardHeader><CardContent className="space-y-5">
    <div className="grid gap-4 xl:grid-cols-2">{(["operations", "cx"] as const).map(team => {
      const state = preparation.teams[team];
      const editable = !terminal && can(`edit_${team}`);
      return <section key={team} className="space-y-3 rounded border p-3" data-testid={`preparation-${team}`}>
        <h3 className="font-semibold">{team === "cx" ? text("Atención al cliente", "Customer Care") : text("Operaciones", "Operations")}</h3>
        <p>{state.valid ? text("Aprobación vigente", "Current approval") : text("Pendiente de aprobación vigente", "Current approval required")}</p>
        {state.approval && <div className="break-words text-sm"><p>{state.approval.actorId} · {state.approval.at}</p>
          <p>{text("Evidencia", "Evidence")}: {state.approval.evidenceReference}</p>
          {state.invalidationReason && <p className="text-amber-800">{text("La evidencia o los requisitos cambiaron. Revisa los bloqueos y aprueba otra vez.", "Evidence or prerequisites changed. Review blockers and approve again.")}</p>}</div>}
        {state.blockers.length > 0 && <ul className="list-inside list-disc text-sm text-amber-900">{state.blockers.map((b: string) => <li key={b}>{serviceBlockerLabel(b, lang)}</li>)}</ul>}
        {PREPARATION_ITEMS[team].map(item => {
          const saved = state.items[item];
          const value = draft[item] || saved || { status: "confirmed", reference: "", justification: "" };
          const update = (change: Partial<PreparationEvidence>) => setDraft(d => ({ ...d, [item]: { ...value, ...change } }));
          return <fieldset key={item} disabled={!editable || mutation.isPending} className="space-y-2 rounded border p-2">
            <legend className="text-sm font-medium">{labels[item][es ? 0 : 1]}</legend>
            {!saved && <p className="text-xs text-muted-foreground">{text("Sin evidencia guardada", "No saved evidence")}</p>}
            <label className="block text-sm">{text("Estado", "Status")}<PlatformSelect aria-label={`${item} status`} className="ml-2 rounded border p-1" value={value.status} onChange={e => update({ status: e.target.value as PreparationEvidence["status"] })}>
              <option value="confirmed">{text("Confirmado", "Confirmed")}</option><option value="blocked">{text("Bloqueado", "Blocked")}</option>
              {["equipment", "maneuvers", "access_permissions", "special_requirements"].includes(item) && <option value="not_applicable">{text("No aplica con justificación", "Not applicable with justification")}</option>}
              {item === "special_requirements" && <option value="handed_off">{text("Entrega explícita a responsable", "Explicit handoff to responsible team")}</option>}
            </PlatformSelect></label>
            <label className="block text-sm">{text("Referencia de evidencia", "Evidence reference")}<Input aria-label={`${item} evidence`} value={value.reference} onChange={e => update({ reference: e.target.value })} /></label>
            {value.status !== "confirmed" && <label className="block text-sm">{text("Justificación y responsable", "Justification and responsible team")}<Input aria-label={`${item} justification`} value={value.justification || ""} onChange={e => update({ justification: e.target.value })} /></label>}
            {editable && <Button size="sm" variant="outline" disabled={!value.reference.trim() || (value.status !== "confirmed" && !value.justification?.trim())}
              onClick={() => mutation.mutate({ command: `edit_${team}`, extra: { items: { [item]: value } } })}>{text("Guardar evidencia", "Save evidence")}</Button>}
          </fieldset>;
        })}
        {!terminal && can(`approve_${team}`) && <Button disabled={mutation.isPending || state.blockers.length > 0 || !reference.trim()}
          onClick={() => mutation.mutate({ command: `approve_${team}` })}>{team === "cx" ? text("Aprobar preparación de Atención", "Approve Customer Care preparation") : text("Aprobar preparación de Operaciones", "Approve Operations preparation")}</Button>}
      </section>;
    })}</div>
    {!terminal && <label className="block text-sm">{text("Referencia para aprobación o ejecución (obligatoria)", "Approval or execution reference (required)")}
      <Input aria-label="approval execution reference" value={reference} onChange={e => setReference(e.target.value)} /></label>}
    {!!preparation.currentIssues?.length && <div role="status" className="rounded border border-amber-400 p-3"><p className="font-semibold">{text("Incidencias actuales; el historial real se conserva", "Current issues; actual execution history is preserved")}</p>
      {preparation.currentIssues.map((b: string, i: number) => <p key={i}>{serviceBlockerLabel(b, lang)}</p>)}</div>}
    {action && can(action[0]) && <div className="space-y-3">
      {action[0] === "perform" && <><label className="block text-sm">{text("Pendientes (uno por línea; vacío = ninguno)", "Outstanding items (one per line; blank = none)")}<Textarea aria-label="completion outstanding items" value={outstanding} onChange={e => setOutstanding(e.target.value)} /></label>
        <label className="block text-sm">{text("Incidentes (uno por línea; vacío = ninguno)", "Incidents (one per line; blank = none)")}<Textarea aria-label="completion incidents" value={incidents} onChange={e => setIncidents(e.target.value)} /></label></>}
      <Button disabled={!preparation.ready || mutation.isPending || !reference.trim()} onClick={() => mutation.mutate({ command: action[0],
        extra: action[0] === "perform" ? { outstandingItems: outstanding.split("\n").map(s => s.trim()).filter(Boolean), incidents: incidents.split("\n").map(s => s.trim()).filter(Boolean) } : {} })}>{action[es ? 1 : 2]}</Button>
    </div>}
    {completion && <section data-testid="physical-completion" className="rounded border p-3"><h3 className="font-semibold">{text("Servicio realizado: evidencia inmutable", "Service performed: immutable evidence")}</h3>
      <p>{completion.completedAt} · {completion.actorId}</p><p>{completion.evidenceReference}</p>
      <p>{text("Pendientes", "Outstanding items")}: {completion.outstandingItems.join("; ") || text("Ninguno", "None")}</p>
      <p>{text("Incidentes", "Incidents")}: {completion.incidents.join("; ") || text("Ninguno", "None")}</p>
      <p>{text("Solicitud de feedback registrada; entrega suprimida. El cierre administrativo es independiente.", "Feedback request recorded; delivery suppressed. Administrative closure is separate.")}</p></section>}
    {mutation.error && <p role="alert" className="text-red-700">{mutation.error.message}</p>}
  </CardContent></Card>;
}

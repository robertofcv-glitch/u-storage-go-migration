import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ClipboardCheck, Plus, RefreshCw, ShieldCheck, Trash2, Truck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PlatformSelect } from "@/components/ui/platform-select";
import { Textarea } from "@/components/ui/textarea";
import { useOperationalSetup } from "@/hooks/useOperationalSetup";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { Link } from "wouter";
import { describeSizeBlocker, describeSizeFit, evaluateGroupSizeFit, type ItemRequirement, type SizeFit, type TruckDimensionRow } from "@shared/vehicleFit";

type Role = "driver" | "helper";
type Entry = { crewId: string; vehicleId: string; function: Role };
type Person = { id: string; name: string; capabilities: string[]; habitualVehicleId: string | null; approvals: Record<string, { status: string; valid: boolean; reason?: string }>; available: boolean };
type Allocation = {
  assignment: { id: string; moverProfileId: string; startsAt: string; endsAt: string; updatedAt: string };
  version: number; draft: Entry[]; confirmed: Entry[];
  vehicles: Array<{ id: string; name: string }>; fleet: Array<{ id: string; name: string; truck?: TruckDimensionRow | null }>;
  sizeRequirements?: ItemRequirement[];
  people: Person[]; vehicleValidation: { valid: boolean }; rosterConfirmed: boolean; canReview: boolean; canPrepare?: boolean;
  requests: Array<{ id: string; status: string; vehicleIds: string[]; reason: string }>;
  editable?: boolean;
  readiness?: { operations: boolean; cx: boolean; ready: boolean; departed: boolean };
};
const key = () => crypto.randomUUID();
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "include", headers: { "Content-Type": "application/json" }, ...init });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const message = payload?.message || payload?.error;
    throw Object.assign(new Error(typeof message === "string" ? message : "Could not save allocation. Check the fields and try again."), { status: response.status });
  }
  return response.json();
}

export function ServiceAllocation({ assignmentId, companyId, admin = false, lang }: { assignmentId: string; companyId?: string; admin?: boolean; lang: "es" | "en" }) {
  const es = lang === "es";
  const t = (a: string, b: string) => es ? a : b;
  const permissions = useOperationalSetup(admin);
  const request = usePartnerRequest();
  const selectedCompanyId = usePartnerCompany()?.active?.company.id;
  const companyScope = admin ? companyId : selectedCompanyId;
  const scopeMatches = admin || (!!selectedCompanyId && (!companyId || companyId === selectedCompanyId));
  const base = `/api/${admin ? "admin" : "partner"}/dispatch/assignments/${encodeURIComponent(assignmentId)}/allocation`;
  const qc = useQueryClient();
  const allocation = useQuery({ queryKey: ["service-allocation", base, companyScope], enabled: scopeMatches, queryFn: ({ signal }) => request<Allocation>(base, { signal }), retry: false });
  const [mode, setMode] = useState<"draft" | "confirmed">("draft");
  const [requestUnits, setRequestUnits] = useState<string[]>([]);
  const [replacementUnits, setReplacementUnits] = useState<Record<string, string[]>>({});
  const [reason, setReason] = useState("");
  const [validationUnits, setValidationUnits] = useState<string[] | null>(null);
  const [validationReason, setValidationReason] = useState("");
  const [reviewPerson, setReviewPerson] = useState<Person | null>(null);
  const [reviewRole, setReviewRole] = useState<Role>("driver");
  const [error, setError] = useState("");
  const [local, setLocal] = useState<Entry[] | null>(null);
  const [pendingCommand, setPendingCommand] = useState<{ action: string; key: string; expectedVersion: number; payload: Record<string, unknown> } | null>(null);
  useEffect(() => {
    setLocal(null); setPendingCommand(null); setReviewPerson(null); setError("");
    setRequestUnits([]); setValidationUnits(null); setReplacementUnits({}); setMode("draft");
  }, [base, companyScope]);
  const data = allocation.data;
  const canManage = data?.editable !== false && (admin ? !!(data?.canPrepare ?? data?.canReview) : permissions.can("dispatch:manage"));
  const rows = mode === "draft" ? data?.draft || [] : data?.confirmed || [];
  const entries = local ?? rows;
  const patchEntry = (index: number, patch: Partial<Entry>) => {
    const next = entries.map((row, i) => i === index ? { ...row, ...patch } : row);
    setLocal(next);
  };
  const command = useMutation({
    mutationFn: async (commandBody: { action: string; key: string; expectedVersion: number; payload: Record<string, unknown> }) =>
      request(base, { method: "POST", body: JSON.stringify({ command: commandBody.action, key: commandBody.key, expectedVersion: commandBody.expectedVersion, ...commandBody.payload }) }),
    onSuccess: () => { setError(""); setPendingCommand(null); setLocal(null); void qc.invalidateQueries({ queryKey: ["service-allocation", base, companyScope] });
      void qc.invalidateQueries({ predicate: q => typeof q.queryKey[0] === "string" && (q.queryKey[0].startsWith("/api/admin/services") || q.queryKey[0].startsWith("/api/admin/dispatch/quotes/")) }); },
    onError: (e: Error & { status?: number }) => { setError(e.message); if ([400, 403, 404, 409, 422].includes(e.status || 0)) setPendingCommand(null); },
  });
  const send = (action: string, payload?: Record<string, unknown>) => {
    if (!data) return;
    if (data.editable === false) { setError(t("Consulta el historial; los cambios requieren resolución de Operaciones.", "History only; changes require protected Operations resolution.")); return; }
    if (pendingCommand && command.isError) { command.mutate(pendingCommand); return; }
    const normalized = { reason: payload?.reason || (es ? "Actualización de plantilla del servicio" : "Service roster update"), ...payload };
    const same = pendingCommand?.action === action && JSON.stringify(pendingCommand.payload) === JSON.stringify(normalized);
    const frozen = same ? pendingCommand : { action, key: key(), expectedVersion: data.version, payload: normalized };
    setPendingCommand(frozen);
    command.mutate(frozen);
  };
  const people = data?.people || [];
  const approved = (p: Person, role: Role) => p.approvals[role]?.valid === true;
  const rosterApprovalReady = entries.every(entry => {
    const person = people.find(item => item.id === entry.crewId);
    return !!person && person.available && approved(person, entry.function);
  });
  const suggested = (vehicleId: string, role: Role) => people.find(p => p.available && approved(p, role) && p.habitualVehicleId === vehicleId && !entries.some(e => e.crewId === p.id));
  const addRow = (vehicleId: string) => setLocal([...entries, { crewId: "", vehicleId, function: "helper" }]);
  // Shared fit rule, applied before saving: only a known misfit blocks.
  const sizeRequirements = data?.sizeRequirements || [];
  const sizeFitFor = (ids: string[]): SizeFit | null => !data || !sizeRequirements.length ? null :
    evaluateGroupSizeFit(sizeRequirements, ids.map(id => data.fleet.find(v => v.id === id)?.truck ?? null));
  const selectedUnits = validationUnits ?? data?.vehicles.map(unit => unit.id) ?? [];
  const selectionSize = selectedUnits.length ? sizeFitFor(selectedUnits) : null;
  const commitDraft = () => send("draft", { roster: entries.filter(e => e.crewId && e.vehicleId) });
  return <Card className="mt-4 overflow-hidden border-[#e6dce9]">
    <CardHeader className="bg-[#faf7fb] pb-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><CardTitle className="flex items-center gap-2 text-base text-[#382443]"><ClipboardCheck className="h-4 w-4 text-[#824b85]" />{t("Asignación por servicio", "Service allocation")}</CardTitle><p className="mt-1 text-xs text-muted-foreground">{t("La validación de unidades, el borrador y la confirmación son pasos distintos. Esto no autoriza la salida.", "Unit validation, a provisional draft, and roster confirmation are separate. This does not approve departure.")}</p></div><Button variant="outline" size="sm" onClick={() => void allocation.refetch()} disabled={allocation.isFetching}><RefreshCw className={`mr-2 h-3.5 w-3.5 ${allocation.isFetching ? "animate-spin" : ""}`} />{t("Actualizar", "Refresh")}</Button></div></CardHeader>
    <CardContent className="space-y-4 p-4">
      {allocation.isLoading && <div role="status" className="space-y-2"><div className="h-6 animate-pulse rounded bg-[#f1ebf3]" /><div className="h-20 animate-pulse rounded bg-[#f7f3f8]" /></div>}
      {allocation.isError && <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900"><span>{(allocation.error as Error).message || t("No se pudo cargar la asignación.", "Could not load allocation.")}</span><Button size="sm" variant="outline" onClick={() => void allocation.refetch()}>{t("Reintentar", "Retry")}</Button></div>}
      {data && <>
        <div className="grid gap-2 sm:grid-cols-3">
          <div className="rounded-lg border p-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("Validación de unidades", "Unit validation")}</p><Badge className="mt-2" variant={data.vehicleValidation.valid ? "secondary" : "outline"}>{data.vehicleValidation.valid ? t("Validada", "Validated") : t("Pendiente", "Pending")}</Badge></div>
          <div className="rounded-lg border p-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("Borrador provisional", "Provisional draft")}</p><p className="mt-2 text-sm">{data.draft.length} {t("personas", "people")}</p><Button className="mt-2 w-full" size="sm" variant="outline" onClick={commitDraft} disabled={!canManage || command.isPending}>{t("Guardar borrador", "Save draft")}</Button></div>
          <div className="rounded-lg border p-3"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("Plantilla confirmada", "Confirmed roster")}</p><p className="mt-2 text-sm">{data.rosterConfirmed ? t("Confirmada", "Confirmed") : t("Sin confirmar", "Not confirmed")}</p><Button className="mt-2 w-full" size="sm" onClick={() => send("confirm", { roster: entries.filter(e => e.crewId && e.vehicleId) })} disabled={!canManage || command.isPending || command.isError || !data.vehicleValidation.valid || !rosterApprovalReady}>{t("Confirmar plantilla", "Confirm roster")}</Button>{!rosterApprovalReady && <p className="mt-2 text-xs text-amber-900">{t("Las personas pendientes pueden quedar en borrador; confirma solo con aprobaciones vigentes y disponibilidad.", "Pending people may stay in draft; confirm only with current approvals and availability.")}</p>}</div>
        </div>
        {data.readiness && <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-xs" aria-label={t("Preparación final", "Final readiness")}>
          <strong>{t("Preparación final", "Final readiness")}</strong>
          <Badge variant="outline">{t("Operaciones", "Operations")}: {data.readiness.operations ? t("Vigente", "Valid") : t("Pendiente", "Pending")}</Badge>
          <Badge variant="outline">CX: {data.readiness.cx ? t("Vigente", "Valid") : t("Pendiente", "Pending")}</Badge>
          <Badge variant="outline">{data.readiness.departed ? t("Salida registrada", "Departed") : data.readiness.ready ? t("Lista para salida", "Ready for departure") : t("Salida bloqueada", "Departure blocked")}</Badge>
        </div>}
        {canManage && admin && <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-semibold">{t("Seleccionar unidades", "Select service units")}</summary>
          <p className="mt-2 text-xs text-muted-foreground">{t("Operaciones valida la selección exacta. Cambiar unidades requiere volver a confirmar la plantilla y la preparación.", "Operations validates the exact selection. Changing units requires fresh staffing and readiness confirmation.")}</p>
          <div className="my-3 flex flex-wrap gap-2">{data.fleet.map(v => <label key={v.id} className="flex items-center gap-2 rounded border p-2 text-sm">
            <input type="checkbox" checked={(validationUnits ?? data.vehicles.map(unit => unit.id)).includes(v.id)} onChange={e => {
              const current = validationUnits ?? data.vehicles.map(unit => unit.id);
              setValidationUnits(e.target.checked ? [...current, v.id] : current.filter(id => id !== v.id));
            }} />{v.name}<SizeMark fit={sizeFitFor([v.id])} es={es} /></label>)}</div>
          {selectionSize?.state === "not_fit" && <p role="alert" data-testid="allocation-size-not-fit" className="mb-2 rounded border border-orange-200 bg-orange-50 p-2 text-xs text-orange-950">{t("Ningún vehículo seleccionado lleva", "No selected vehicle carries")}: {selectionSize.blockers.map(b => describeSizeBlocker(b, lang)).join("; ")}</p>}
          {selectionSize?.state === "unknown" && <p data-testid="allocation-size-unknown" className="mb-2 text-xs text-muted-foreground">{t("Medidas sin confirmar", "Dimensions not confirmed")}: {selectionSize.unconfirmed.join(", ")}</p>}
          <Textarea aria-label={t("Motivo de selección", "Unit selection reason")} value={validationReason} onChange={e => setValidationReason(e.target.value)} />
          <Button className="mt-2" size="sm" variant="outline" disabled={command.isPending || !validationReason.trim() || !(validationUnits ?? data.vehicles.map(v => v.id)).length || selectionSize?.state === "not_fit"}
            onClick={() => send("validate_vehicles", { vehicleIds: validationUnits ?? data.vehicles.map(v => v.id), reason: validationReason.trim() })}>{t("Validar unidades", "Validate units")}</Button>
        </details>}
        <div className="flex flex-wrap items-center gap-2 border-b pb-3">
          <Button size="sm" variant={mode === "draft" ? "default" : "outline"} onClick={() => { setMode("draft"); setLocal(null); }}>{t("Editar borrador", "Edit draft")}</Button>
          <Button size="sm" variant={mode === "confirmed" ? "default" : "outline"} onClick={() => { setMode("confirmed"); setLocal(null); }}>{t("Ver confirmada", "View confirmed")}</Button>
          <span className="text-xs text-muted-foreground">{t("Las sugerencias habituales nunca se aplican ni confirman automáticamente.", "Habitual suggestions are never applied or confirmed automatically.")}</span>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {data.vehicles.map(vehicle => <section key={vehicle.id} data-testid={`allocation-unit-${vehicle.id}`} className="rounded-xl border border-[#e9dfeb] bg-[#fdfbfd] p-3">
            <header className="flex items-center justify-between gap-2 border-b pb-2"><div className="flex items-center gap-2 font-semibold text-[#382443]"><Truck className="h-4 w-4" />{vehicle.name}</div><Badge variant="outline">{entries.filter(e => e.vehicleId === vehicle.id).length}</Badge></header>
            <div className="mt-2 space-y-2">{entries.map((entry, index) => entry.vehicleId === vehicle.id && <div key={`${entry.crewId}-${index}`} className="grid grid-cols-[minmax(0,1fr)_100px_110px_auto] items-center gap-2">
              <PlatformSelect data-testid={`allocation-person-${index}`} disabled={!canManage} aria-label={t("Persona", "Person")} className="h-9 min-w-0 rounded-md border bg-background px-2 text-sm" value={entry.crewId} onChange={e => patchEntry(index, { crewId: e.target.value })}>
                <option value="">{t("Selecciona persona", "Select person")}</option>
                {people.filter(p => p.available || p.id === entry.crewId).map(p => <option key={p.id} value={p.id}>{p.name}{!approved(p, entry.function) ? ` · ${t("aprobación pendiente", "approval pending")}` : ""}</option>)}
              </PlatformSelect>
              <PlatformSelect data-testid={`allocation-function-${index}`} disabled={!canManage} aria-label={t("Función", "Function")} className="h-9 rounded-md border bg-background px-2 text-sm" value={entry.function} onChange={e => patchEntry(index, { function: e.target.value as Role })}><option value="driver">{t("Conductor", "Driver")}</option><option value="helper">{t("Auxiliar", "Helper")}</option></PlatformSelect>
              <PlatformSelect data-testid={`allocation-vehicle-${index}`} disabled={!canManage} aria-label={t("Unidad asignada", "Assigned unit")} className="h-9 rounded-md border bg-background px-2 text-sm" value={entry.vehicleId} onChange={e => patchEntry(index, { vehicleId: e.target.value })}>{data.vehicles.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</PlatformSelect>
              <Button size="icon" variant="ghost" disabled={!canManage} aria-label={t("Quitar persona", "Remove person")} onClick={() => setLocal(entries.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4" /></Button>
              {entry.crewId && people.some(person => person.id === entry.crewId && !approved(person, entry.function)) && <Badge variant="outline" className="col-span-4 border-amber-300 bg-amber-50 text-amber-900">{t("Credenciales pendientes · permitido en borrador", "Credentials pending · allowed in draft")}</Badge>}
              {entry.crewId && data.canReview && <Button size="sm" variant="ghost" className="col-span-3 justify-start" onClick={() => setReviewPerson(people.find(p => p.id === entry.crewId) || null)}><ShieldCheck className="mr-2 h-4 w-4" />{t("Revisar credenciales", "Review credentials")}</Button>}
            </div>)}</div>
            {(["driver", "helper"] as const).map(role => {
              const match = suggested(vehicle.id, role);
              return match ? <p key={`suggest-${role}`} className="flex items-center justify-between rounded bg-[#f4eff6] px-2 py-1 text-xs text-[#55405d]">{t("Sugerencia habitual", "Habitual suggestion")} · {role}: {match.name}<Button size="sm" variant="ghost" disabled={!canManage} onClick={() => setLocal([...entries, { crewId: match.id, vehicleId: vehicle.id, function: role }])}>{t("Añadir", "Add")}</Button></p> : null;
            })}
            {mode === "draft" && <Button size="sm" variant="outline" className="mt-2 w-full" disabled={!canManage} onClick={() => addRow(vehicle.id)}><Plus className="mr-1 h-4 w-4" />{t("Añadir persona", "Add person")}</Button>}
            {!entries.some(e => e.vehicleId === vehicle.id) && <p className="py-3 text-center text-xs text-muted-foreground">{t("Sin personas en esta unidad", "No people assigned to this unit")}</p>}
          </section>)}
        </div>
        {!!people.length && <section className="rounded-lg border border-[#e9dfeb] p-3"><div><h3 className="font-semibold text-[#382443]">{t("Personal y credenciales", "Personnel & credentials")}</h3><p className="text-xs text-muted-foreground">{t("Revisa requisitos según tu autoridad; el gerente puede abrir y cargar evidencia.", "Review requirements only with assigned authority; managers can open and upload evidence.")}</p></div><div className="mt-3 flex flex-wrap gap-2">{people.map(person => <span key={person.id} className="inline-flex items-center gap-1.5 rounded-md border bg-white p-1">{data.canReview && <Button size="sm" variant="ghost" onClick={() => setReviewPerson(person)}><ShieldCheck className="mr-1.5 h-3.5 w-3.5" />{person.name}</Button>}{!data.canReview && <span className="px-2 text-sm font-medium">{person.name}</span>}{!admin && <Link href={`/mover/dashboard/documents?crewId=${encodeURIComponent(person.id)}&partnerCompany=${encodeURIComponent(companyScope || "")}`} className="rounded px-2 py-1.5 text-xs font-semibold text-[#824b85] hover:bg-[#f8f3f9]">{t("Evidencia", "Evidence")}</Link>}</span>)}</div></section>}
        {data.requests.map(item => <div key={item.id} className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm"><div><Badge variant="outline">{item.status}</Badge><p className="mt-1">{item.reason || t("Solicitud de unidades", "Unit request")}</p><p className="text-xs text-muted-foreground">{t("Unidades solicitadas", "Requested units")}: {item.vehicleIds.join(", ")}</p></div>{admin && item.status === "pending" && <div className="space-y-2"><p className="text-xs font-semibold">{t("Elige deliberadamente unidades aprobadas", "Deliberately select replacement units")}</p><div className="flex flex-wrap gap-2">{data.fleet.map(vehicle => <label key={vehicle.id} className="flex items-center gap-2 rounded border bg-white px-2 py-1.5"><input data-testid={`replacement-unit-${item.id}-${vehicle.id}`} type="checkbox" checked={(replacementUnits[item.id] || []).includes(vehicle.id)} onChange={e => setReplacementUnits(current => ({ ...current, [item.id]: e.target.checked ? [...(current[item.id] || []), vehicle.id] : (current[item.id] || []).filter(id => id !== vehicle.id) }))} />{vehicle.name}<SizeMark fit={sizeFitFor([vehicle.id])} es={es} /></label>)}</div>{sizeFitFor(replacementUnits[item.id] || [])?.state === "not_fit" && <p role="alert" className="text-xs text-orange-950">{describeSizeFit(sizeFitFor(replacementUnits[item.id] || [])!, lang)}</p>}<Textarea aria-label={t("Motivo de decisión de solicitud", "Vehicle request decision reason")} placeholder={t("Motivo requerido para denegar", "Reason required to deny")} value={reason} onChange={e => setReason(e.target.value)} /><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => send("validate_vehicles", { vehicleIds: replacementUnits[item.id] || [], requestId: item.id, reason: t("Reemplazo seleccionado por Operaciones", "Replacement selected by Operations") })} disabled={!(replacementUnits[item.id] || []).length || command.isPending || command.isError || sizeFitFor(replacementUnits[item.id] || [])?.state === "not_fit"}>{t("Aplicar unidades seleccionadas", "Apply selected units")}</Button><Button size="sm" variant="destructive" onClick={() => send("deny_vehicle", { requestId: item.id, reason: reason.trim() })} disabled={!reason.trim() || command.isPending || command.isError}>{t("Denegar", "Deny")}</Button></div></div>}</div>)}
        {!admin && <div className="space-y-2 rounded-lg border bg-[#fcfaf8] p-3"><Label>{t("Solicitar unidades de reemplazo", "Request replacement units")}</Label><div className="flex flex-wrap gap-2">{data.fleet.map(v => <label key={v.id} className="flex items-center gap-2 rounded border bg-white px-2 py-1.5 text-sm"><input type="checkbox" disabled={!canManage} checked={requestUnits.includes(v.id)} onChange={e => setRequestUnits(e.target.checked ? [...requestUnits, v.id] : requestUnits.filter(id => id !== v.id))} />{v.name}</label>)}</div><Textarea disabled={!canManage} aria-label={t("Motivo", "Reason")} placeholder={t("Motivo de la solicitud", "Reason for request")} value={reason} onChange={e => setReason(e.target.value)} /><Button size="sm" onClick={() => send("request_vehicle", { vehicleIds: requestUnits, reason: reason.trim() })} disabled={!canManage || !requestUnits.length || !reason.trim() || command.isPending}>{t("Enviar solicitud", "Send request")}</Button></div>}
        {!canManage && <p className="text-xs text-muted-foreground">{t("Acceso de solo lectura.", "Read-only access.")}</p>}
        {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900"><span className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error}</span>{pendingCommand && command.isError && <Button size="sm" variant="outline" onClick={() => command.mutate(pendingCommand)}>{t("Reintentar mismo comando", "Retry same command")}</Button>}</div>}
        <p className="text-xs text-muted-foreground">{t("La preparación del equipo no representa aprobación de salida.", "Staffing readiness is not departure approval.")} · v{data.version}</p>
      </>}
      <CredentialReview person={reviewPerson} assignmentId={assignmentId} companyId={companyId || data?.assignment.moverProfileId} lang={lang} onClose={() => setReviewPerson(null)} />
    </CardContent>
  </Card>;
}

function SizeMark({ fit, es }: { fit: SizeFit | null; es: boolean }) {
  if (!fit) return null;
  if (fit.state === "fit") return null;
  if (fit.state === "unknown") return <Badge variant="outline" data-testid="unit-size-unknown" className="text-[10px]">{es ? "Medidas sin confirmar" : "Dimensions not confirmed"}</Badge>;
  return <Badge variant="outline" data-testid="unit-size-not-fit" className="border-orange-300 text-[10px] text-orange-900">{fit.blockers.map(b => describeSizeBlocker(b, es ? "es" : "en")).join("; ")}</Badge>;
}

export function CredentialReview({ person, assignmentId, companyId, lang, onClose }: { person: Person | null; assignmentId?: string; companyId?: string; lang: "es" | "en"; onClose: () => void }) {
  void assignmentId;
  const es = lang === "es";
  const t = (a: string, b: string) => es ? a : b;
  const [role, setRole] = useState<Role>("driver");
  const [reason, setReason] = useState("");
  const [evidenceReference, setEvidenceReference] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [pendingDecision, setPendingDecision] = useState<{ status: string; key: string; body: Record<string, unknown> } | null>(null);
  const qc = useQueryClient();
  useEffect(() => {
    setRole("driver"); setReason(""); setEvidenceReference(""); setNote(""); setError(""); setPendingDecision(null);
  }, [person?.id]);
  const endpoint = person ? `/api/admin/dispatch/personnel/${encodeURIComponent(person.id)}/credentials?companyId=${encodeURIComponent(companyId || "")}` : "";
  const detail = useQuery({ queryKey: ["credential-review", endpoint], enabled: !!person && !!companyId, retry: false, queryFn: ({ signal }) => request<any>(endpoint, { signal }) });
  const decide = useMutation({
    mutationFn: (commandBody: { status: string; key: string; body: Record<string, unknown> }) => request(`/api/admin/dispatch/personnel/${person?.id}/credentials`, { method: "POST", body: JSON.stringify({ ...commandBody.body, key: commandBody.key }) }),
    onSuccess: () => { setError(""); setPendingDecision(null); void qc.invalidateQueries({ queryKey: ["credential-review", endpoint] }); void qc.invalidateQueries({ queryKey: ["service-allocation"] }); void qc.invalidateQueries({ queryKey: ["person-capabilities"] }); },
    onError: (e: Error & { status?: number }) => { setError(e.message); if ([400, 403, 404, 409, 422].includes(e.status || 0)) setPendingDecision(null); },
  });
  const submitDecision = (status: string) => {
    if (!detail.data?.canReview || !person || !companyId) return;
    if (pendingDecision && decide.isError) { decide.mutate(pendingDecision); return; }
    const body = { companyId, function: role, status, reason: reason.trim(), evidenceReference: evidenceReference.trim(), expectedVersion: detail.data.profile.version };
    const same = pendingDecision?.status === status && JSON.stringify(pendingDecision.body) === JSON.stringify(body);
    const frozen = same ? pendingDecision : { status, key: key(), body };
    setPendingDecision(frozen);
    decide.mutate(frozen);
  };
  const reviewDoc = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => request(`/api/admin/dispatch/personnel/${encodeURIComponent(person?.id || "")}/credential-documents/${encodeURIComponent(id)}/review`, { method: "PUT", body: JSON.stringify({ companyId, status, reviewNote: note }) }),
    onSuccess: () => { setError(""); void qc.invalidateQueries({ queryKey: ["credential-review", endpoint] }); },
     onError: (e: Error) => setError(e.message),
  });
  return <Dialog open={!!person} onOpenChange={open => !open && onClose()}><DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-2xl"><DialogHeader><DialogTitle>{t("Revisión de credenciales", "Credential review")} · {person?.name}</DialogTitle></DialogHeader>
    {!companyId && <p role="alert" className="text-sm text-rose-800">{t("No se identificó la empresa para esta revisión.", "Company is required for this review.")}</p>}
    {detail.isLoading && <div className="space-y-2"><div className="h-6 animate-pulse rounded bg-muted" /><div className="h-16 animate-pulse rounded bg-muted" /></div>}
    {detail.isError && <p role="alert" className="text-sm text-rose-800">{t("No se pudo cargar el expediente.", "Could not load the credential record.")}</p>}
    {detail.data && <div className="space-y-4">
      <section><h3 className="font-semibold">{t("Requisitos", "Requirements")}</h3>{detail.data.requirements?.map((r: any) => <div key={r.id} className="mt-2 rounded-lg border p-3"><div className="flex flex-wrap justify-between gap-2"><span>{r.nameEs || r.id}</span><Badge variant="outline">{r.state}</Badge></div>{r.documentId && <div className="mt-2 flex flex-wrap items-center gap-2"><a className="text-sm underline" href={`/api/admin/dispatch/personnel/${encodeURIComponent(person?.id || "")}/credential-documents/${encodeURIComponent(r.documentId)}/file?companyId=${encodeURIComponent(companyId || "")}`} target="_blank" rel="noreferrer">{t("Ver evidencia permitida", "View permitted evidence")}</a>{detail.data.canReview && <><Button size="sm" variant="outline" disabled={!note.trim() || reviewDoc.isPending} onClick={() => reviewDoc.mutate({ id: r.documentId, status: "approved" })}>{t("Aprobar documento", "Approve document")}</Button><Button size="sm" variant="outline" disabled={!note.trim() || reviewDoc.isPending} onClick={() => reviewDoc.mutate({ id: r.documentId, status: "changes_requested" })}>{t("Solicitar cambios", "Request changes")}</Button><Button size="sm" variant="destructive" disabled={!note.trim() || reviewDoc.isPending} onClick={() => reviewDoc.mutate({ id: r.documentId, status: "rejected" })}>{t("Rechazar documento", "Reject document")}</Button></>}</div>}</div>)}</section>
      <section><h3 className="font-semibold">{t("Historial de decisiones", "Decision history")}</h3>{detail.data.decisions?.length ? detail.data.decisions.map((d: any, i: number) => <p key={d.id || i} className="border-b py-2 text-sm">{d.function} · {d.status} · {d.reason || "—"}</p>) : <p className="text-sm text-muted-foreground">{t("Sin decisiones registradas.", "No decisions recorded.")}</p>}</section>
      <section><h3 className="font-semibold">{t("Servicios afectados / próximos", "Affected / upcoming work")}</h3>{detail.data.affectedServices?.map((service: any) => <p key={service.id} className="py-1 text-sm">#{service.assignmentId || service.id}</p>)}</section>
      {detail.data.canReview ? <>
        <div className="grid gap-3 sm:grid-cols-2"><div><Label>{t("Función revisada", "Function reviewed")}</Label><PlatformSelect className="mt-1 h-10 w-full rounded-md border bg-background px-3" value={role} onChange={e => setRole(e.target.value as Role)}><option value="driver">{t("Conductor", "Driver")}</option><option value="helper">{t("Auxiliar", "Helper")}</option></PlatformSelect></div><div><Label>{t("Motivo de decisión", "Decision reason")}</Label><Input aria-label={t("Motivo de decisión", "Decision reason")} className="mt-1" value={reason} onChange={e => setReason(e.target.value)} /></div><div><Label>{t("Referencia de evidencia (requerida)", "Evidence reference (required)")}</Label><Input aria-label={t("Referencia de evidencia (requerida)", "Evidence reference (required)")} className="mt-1" required value={evidenceReference} onChange={e => setEvidenceReference(e.target.value)} /></div><div className="sm:col-span-2"><Label>{t("Nota de revisión documental (requerida para decidir documentos)", "Document review note (required for document decisions)")}</Label><Textarea aria-label={t("Nota de revisión documental (requerida para decidir documentos)", "Document review note (required for document decisions)")} className="mt-1" value={note} onChange={e => setNote(e.target.value)} /></div></div>
        {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm text-rose-800">{error}{pendingDecision && decide.isError && <Button size="sm" variant="outline" onClick={() => decide.mutate(pendingDecision)}>{t("Reintentar misma decisión", "Retry same decision")}</Button>}</div>}
        <div className="flex flex-wrap gap-2"><Button disabled={!reason.trim() || !evidenceReference.trim() || decide.isPending || decide.isError} onClick={() => submitDecision("approved")}><Check className="mr-1 h-4 w-4" />{t("Aprobar función", "Approve function")}</Button><Button variant="outline" disabled={!reason.trim() || !evidenceReference.trim() || decide.isPending || decide.isError} onClick={() => submitDecision("changes_requested")}>{t("Solicitar cambios", "Request changes")}</Button><Button variant="destructive" disabled={!reason.trim() || !evidenceReference.trim() || decide.isPending || decide.isError} onClick={() => submitDecision("rejected")}>{t("Rechazar", "Reject")}</Button><Button variant="destructive" disabled={!reason.trim() || !evidenceReference.trim() || decide.isPending || decide.isError} onClick={() => submitDecision("suspended")}>{t("Suspender", "Suspend")}</Button></div>
      </> : <p className="rounded-md border bg-muted p-3 text-sm text-muted-foreground">{t("Vista de lectura: no tienes autorización para registrar decisiones.", "Read-only: you are not authorized to record decisions.")}</p>}
    </div>}
    <DialogFooter><Button variant="outline" onClick={onClose}>{t("Cerrar", "Close")}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

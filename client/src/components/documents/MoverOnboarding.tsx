import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { useTranslation } from "react-i18next";
import { AlertCircle, ArrowLeft, CalendarClock, CheckCircle2, FileText, History, Loader2, Mail, Phone, ShieldAlert, ShieldCheck } from "lucide-react";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

type Waivability = "allowed" | "forbidden" | "unknown";
type RequirementState = "approved" | "waived" | "missing" | "expired" | "submitted" | "rejected" | "changes_requested" | string;
type WaiverEvent = { id?: string; documentTypeId?: string; scope?: string; targetId?: string; action?: string; reason?: string | null; effectiveAt?: string | null; expiresAt?: string | null; createdAt?: string; actorId?: string | null; actorName?: string | null; version?: number; policyVersion?: number | null };
type Requirement = {
  documentTypeId: string; nameEs: string; nameEn: string; scope: string; targetId?: string | null; targetName?: string | null;
  state: RequirementState; documentId?: string | null; waiverVersion?: number; waiverAvailable?: boolean; waiver?: { reason?: string | null; effectiveAt?: string | null; expiresAt?: string | null; action?: string; actorId?: string | null; [key: string]: unknown } | null;
  policy?: { version?: number; waivability?: Waivability; reason?: string | null }; history?: WaiverEvent[];
};
type MoverOnboarding = { id: string; companyName: string; lifecycle?: string | null; profileComplete?: boolean; contact?: { name?: string | null; email?: string | null; phone?: string | null } | null; available?: boolean; waiverAvailable?: boolean; requirements?: Requirement[] };

const stateText: Record<string, [string, string]> = {
  approved: ["Aprobado", "Approved"], waived: ["Exención vigente", "Waiver active"], missing: ["Falta", "Missing"],
  expired: ["Vencido", "Expired"], submitted: ["En revisión", "Under review"], rejected: ["Rechazado", "Rejected"],
  changes_requested: ["Cambios solicitados", "Changes requested"],
};
const label = (state: string, es: boolean) => stateText[state]?.[es ? 0 : 1] || state;
const localDate = (value?: string | null, es = false) => value ? new Date(value).toLocaleString(es ? "es-MX" : "en-US") : "—";
const localDateTimeInput = (date = new Date()) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const waiverTargetKey = (event: WaiverEvent) => `${event.documentTypeId || ""}:${event.scope || ""}:${event.targetId || ""}`;
function canManageWaivers(identity: ReturnType<typeof useCurrentIdentity>) {
  const data = identity.data;
  const principal = data?.isImpersonated ? data.operatorAccess : data?.user;
  return identity.isSuccess && data?.isImpersonated !== true && principal?.activePlatformRole === "super_admin"
    && principal?.platformRoles?.includes("super_admin") === true;
}

export function MoverOnboarding({ moverId, scope = "" }: { moverId?: string; scope?: string }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const identity = useCurrentIdentity();
  const canManage = canManageWaivers(identity);
  const search = useSearch();
  const [, navigate] = useLocation();
  const params = new URLSearchParams(search);
  const selectedId = moverId || params.get("onboardingMover") || "";
  const lifecycleFilter = params.get("lifecycle") || "all";
  const queryClient = useQueryClient();
  const [activeWaiver, setActiveWaiver] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [effectiveAt, setEffectiveAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [showRetainedHistory, setShowRetainedHistory] = useState(false);
  const [policyDrafts, setPolicyDrafts] = useState<Record<string, { waivability: Waivability; reason: string }>>({});
  const roleScope = JSON.stringify([scope, selectedId, identity.sessionId, identity.data?.user?.id, identity.data?.isImpersonated, canManage]);
  useEffect(() => {
    setActiveWaiver(null);
    setReason("");
    setEffectiveAt("");
    setExpiresAt("");
    setShowRetainedHistory(false);
    setPolicyDrafts({});
  }, [roleScope]);
  const queueQuery = useQuery<MoverOnboarding[]>({
    queryKey: ["admin-mover-onboarding", roleScope], enabled: !moverId, retry: false, gcTime: 0,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/mover-onboarding", { credentials: "include", signal });
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    },
  });
  const detailQuery = useQuery<MoverOnboarding>({
    queryKey: ["admin-mover-onboarding", selectedId, roleScope], enabled: !!selectedId, retry: false, gcTime: 0,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/admin/movers/${encodeURIComponent(selectedId)}/onboarding`, { credentials: "include", signal });
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    },
  });
  const retainedHistoryQuery = useQuery<WaiverEvent[] | { events?: WaiverEvent[]; history?: WaiverEvent[] }>({
    queryKey: ["admin-mover-document-waivers", selectedId, roleScope],
    enabled: canManage && showRetainedHistory && !!selectedId,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/admin/movers/${encodeURIComponent(selectedId)}/document-waivers`, { credentials: "include", signal });
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    },
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin-mover-onboarding"] });
    if (selectedId) {
      void queryClient.invalidateQueries({ queryKey: ["admin-mover-onboarding", selectedId] });
      void queryClient.invalidateQueries({ queryKey: [`/api/admin/operations/partners/${encodeURIComponent(selectedId)}/readiness`] });
      void queryClient.invalidateQueries({ queryKey: ["admin-mover-document-waivers", selectedId] });
    }
    void queryClient.invalidateQueries({
      predicate: query => typeof query.queryKey[0] === "string"
        && query.queryKey[0].startsWith("/api/admin/operations/partners/")
        && query.queryKey[0].endsWith("/readiness"),
    });
  };
  const saveWaiver = useMutation({
    mutationFn: async ({ requirement, action }: { requirement: Requirement; action: "grant" | "revoke" }) => {
      const text = reason.trim();
      if (!text) throw new Error(es ? "Escribe un motivo." : "Enter a reason.");
      if (action === "grant" && !effectiveAt) throw new Error(es ? "Indica cuándo inicia la exención." : "Choose when the waiver takes effect.");
      const response = await fetch(`/api/admin/movers/${encodeURIComponent(selectedId)}/document-waivers`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documentTypeId: requirement.documentTypeId, scope: requirement.scope,
          targetId: requirement.targetId || (requirement.scope === "company" ? "company" : ""), action,
          expectedVersion: requirement.waiverVersion ?? 0, reason: text,
          ...(action === "grant" ? { policyVersion: requirement.policy?.version ?? 0 } : {}),
          effectiveAt: action === "grant" ? new Date(effectiveAt).toISOString() : new Date().toISOString(),
          expiresAt: action === "grant" && expiresAt ? new Date(expiresAt).toISOString() : null,
        }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.message || payload.error || (response.status === 409
          ? (es ? "El registro cambió. Actualiza e intenta de nuevo." : "This record changed. Refresh and try again.")
          : (es ? `No se pudo guardar la exención (${response.status}).` : `Could not save waiver (${response.status}).`)));
      }
      return response.json();
    },
    onSuccess: () => { setReason(""); setEffectiveAt(""); setExpiresAt(""); setActiveWaiver(null); refresh(); },
  });
  const savePolicy = useMutation({
    mutationFn: async ({ requirement, policy }: { requirement: Requirement; policy: { waivability: Waivability; reason: string } }) => {
      const response = await fetch(`/api/admin/document-types/${encodeURIComponent(requirement.documentTypeId)}/waiver-policy`, {
        method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedVersion: requirement.policy?.version ?? 0, waivability: policy.waivability, reason: policy.reason.trim() }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.message || payload.error || (es ? "No se pudo guardar la política." : "Could not save waiver policy."));
      }
      return response.json();
    },
    onSuccess: refresh,
  });
  const list = useMemo(() => (queueQuery.data || []).filter((company) => lifecycleFilter === "all" || company.lifecycle === lifecycleFilter), [queueQuery.data, lifecycleFilter]);
  const updateUrl = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(search);
    Object.entries(changes).forEach(([key, value]) => value ? next.set(key, value) : next.delete(key));
    navigate(`/admin/dashboard/partner-documents${next.size ? `?${next.toString()}` : ""}`);
  };
  const backToQueue = () => updateUrl({ onboardingMover: null });

  if (!moverId && !selectedId) {
    const lifecycleValues = Array.from(new Set((queueQuery.data || []).map(company => company.lifecycle).filter((value): value is string => !!value)));
    return <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="workspace-kicker">{es ? "INCORPORACIÓN" : "ONBOARDING"}</p><h2 className="mt-1 text-2xl">{es ? "Requisitos de Movers" : "Mover onboarding requirements"}</h2><p className="mt-1 text-sm text-muted-foreground">{es ? "Pasos obligatorios, responsables y siguiente acción." : "Required steps, responsible contact and next action."}</p></div>
        <div className="w-full sm:w-60"><Label htmlFor="onboarding-lifecycle">{es ? "Ciclo de vida" : "Lifecycle"}</Label><Select value={lifecycleFilter} onValueChange={value => updateUrl({ lifecycle: value === "all" ? null : value })}><SelectTrigger id="onboarding-lifecycle"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todos" : "All lifecycle states"}</SelectItem>{lifecycleValues.map(value => <SelectItem key={value} value={value}>{value.replaceAll("_", " ")}</SelectItem>)}</SelectContent></Select></div>
      </div>
      {queueQuery.isLoading ? <div className="space-y-3">{[0, 1, 2].map(index => <div key={index} className="workspace-skeleton h-24" />)}</div>
        : queueQuery.isError ? <Card><CardContent className="flex flex-col items-center gap-3 py-10 text-center"><AlertCircle className="h-8 w-8 text-destructive" /><p>{es ? "No se pudo cargar la incorporación." : "Onboarding queue could not be loaded."}</p><Button variant="outline" onClick={() => void queueQuery.refetch()}>{es ? "Reintentar" : "Retry"}</Button></CardContent></Card>
          : !list.length ? <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">{es ? "No hay Movers para este filtro." : "No Movers match this filter."}</CardContent></Card>
            : <div className="space-y-3">{list.map(company => {
              const requirements = company.requirements || [];
              const outstanding = requirements.find(item => !["approved", "waived"].includes(item.state));
              const pendingCount = requirements.filter(item => !["approved", "waived"].includes(item.state)).length + (company.profileComplete === false ? 1 : 0);
              return <button key={company.id} type="button" onClick={() => updateUrl({ onboardingMover: company.id })} className="w-full rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary/50 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold">{company.companyName}</h3><p className="mt-1 text-xs text-muted-foreground">{company.lifecycle || (es ? "Ciclo desconocido" : "Lifecycle unknown")} · {requirements.length} {es ? "requisitos" : "requirements"}</p></div><div className="flex flex-wrap gap-1.5"><Badge variant="outline">{company.available === false ? (es ? "Datos técnicos no disponibles" : "Technical data unavailable") : `${requirements.filter(item => item.state === "approved").length}/${requirements.length} ${es ? "aprobados" : "approved"}`}</Badge><Badge variant="outline" className={company.waiverAvailable === true ? "" : "border-amber-300 text-amber-800"}>{company.waiverAvailable === true ? (es ? "Exenciones disponibles" : "Waivers available") : (es ? "Prerrequisitos de exención no disponibles" : "Waiver prerequisites unavailable")}</Badge></div></div>
                <p className="mt-3 text-sm">{company.available === false && !requirements.length ? (es ? "No se pudo obtener el estado técnico de los requisitos." : "Technical requirement status could not be retrieved.") : company.profileComplete === false ? <><span className="font-medium">{es ? "Siguiente acción:" : "Next action:"}</span> {es ? "Completar el perfil de empresa." : "Complete the company profile."}</> : outstanding ? <><span className="font-medium">{es ? "Siguiente acción:" : "Next action:"}</span> {es ? outstanding.nameEs : outstanding.nameEn}{outstanding.targetName ? ` · ${outstanding.targetName}` : ""} — {label(outstanding.state, es)}</> : (es ? "Todos los requisitos tienen estado terminal." : "All requirements are in a terminal state.")} · {pendingCount} {es ? "pendientes" : "outstanding"}</p>
              </button>;
            })}</div>}
    </section>;
  }

  if (detailQuery.isLoading) return <section className="space-y-3"><div className="workspace-skeleton h-12" /><div className="workspace-skeleton h-64" /></section>;
  if (detailQuery.isError || !detailQuery.data) return <section role="alert" className="rounded-xl border bg-card p-5"><p>{detailQuery.error?.message === "403" ? (es ? "Acceso denegado a la incorporación." : "Access to onboarding was denied.") : (es ? "La incorporación técnica no está disponible." : "Technical onboarding data is unavailable.")}</p><div className="mt-3 flex gap-2"><Button variant="outline" onClick={() => void detailQuery.refetch()}>{es ? "Reintentar" : "Retry"}</Button>{!moverId && <Button variant="ghost" onClick={backToQueue}><ArrowLeft className="mr-2 h-4 w-4" />{es ? "Volver a la cola" : "Back to queue"}</Button>}</div></section>;

  const company = detailQuery.data;
  const requirements = company.requirements || [];
  const outstandingCount = requirements.filter(item => !["approved", "waived"].includes(item.state)).length + (company.profileComplete === false ? 1 : 0);
  const pendingRequirement = requirements.find(item => !["approved", "waived"].includes(item.state));
  const waiverAvailable = company.waiverAvailable === true;
  const retainedHistory = Array.isArray(retainedHistoryQuery.data)
    ? retainedHistoryQuery.data
    : retainedHistoryQuery.data?.events || retainedHistoryQuery.data?.history || [];
  const latestRetainedByTarget = new Map<string, WaiverEvent>();
  const visibleRequirementKeys = new Set(requirements.map(requirement => `${requirement.documentTypeId}:${requirement.scope}:${requirement.targetId || ""}`));
  [...retainedHistory].sort((a, b) => (b.version ?? 0) - (a.version ?? 0)
    || Date.parse(b.createdAt || "") - Date.parse(a.createdAt || "")).forEach(event => {
    const key = waiverTargetKey(event);
    if (!latestRetainedByTarget.has(key)) latestRetainedByTarget.set(key, event);
  });
  return <section className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>{!moverId && <Button variant="ghost" size="sm" className="-ml-3 mb-2" onClick={backToQueue}><ArrowLeft className="mr-2 h-4 w-4" />{es ? "Volver a la cola" : "Back to onboarding queue"}</Button>}<p className="workspace-kicker">{es ? "PASOS REQUERIDOS" : "REQUIRED STEPS"}</p><h2 className="mt-1 text-2xl">{company.companyName}</h2><p className="mt-1 text-sm text-muted-foreground">{company.lifecycle || (es ? "Ciclo desconocido" : "Lifecycle unknown")} · {outstandingCount} {es ? "pendientes" : "outstanding"}</p></div>
      <div className="flex flex-wrap gap-2"><Badge variant={company.available === false ? "outline" : "secondary"} className={company.available === false ? "border-amber-300 text-amber-800" : ""}>{company.available === false ? (es ? "Datos técnicos no disponibles" : "Technical data unavailable") : (es ? "Requisitos cargados" : "Requirements available")}</Badge><Badge variant="outline" className={!waiverAvailable ? "border-amber-300 text-amber-800" : ""}>{waiverAvailable ? (es ? "Exenciones disponibles" : "Waivers available") : (es ? "Prerrequisitos de exención no disponibles" : "Waiver prerequisites unavailable")}</Badge></div>
    </div>
    <Card><CardHeader className="pb-3"><CardTitle className="text-base">{es ? "Contacto responsable" : "Responsible contact"}</CardTitle><CardDescription>{es ? "Contacto de la empresa; la disponibilidad del sistema se muestra por separado." : "Company contact; system availability is reported separately."}</CardDescription></CardHeader><CardContent className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      <span>{company.contact?.name || (es ? "Nombre no disponible" : "Name unavailable")}</span>{company.contact?.email && <a className="inline-flex items-center gap-1.5 text-primary underline-offset-4 hover:underline" href={`mailto:${company.contact.email}`}><Mail className="h-4 w-4" />{company.contact.email}</a>}{company.contact?.phone && <a className="inline-flex items-center gap-1.5 text-primary underline-offset-4 hover:underline" href={`tel:${company.contact.phone}`}><Phone className="h-4 w-4" />{company.contact.phone}</a>}
    </CardContent></Card>
    <Card><CardContent className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="font-medium">{es ? "Perfil de empresa" : "Company profile"}</p><p className="text-sm text-muted-foreground">{company.profileComplete === true ? (es ? "Información requerida completa." : "Required information is complete.") : company.profileComplete === false ? (es ? "Falta completar información requerida del perfil." : "Required profile information is incomplete.") : (es ? "Estado de perfil no disponible." : "Profile completion state unavailable.")}</p></div><Badge variant={company.profileComplete === true ? "secondary" : "outline"}>{company.profileComplete === true ? (es ? "Completo" : "Complete") : company.profileComplete === false ? (es ? "Pendiente" : "Outstanding") : (es ? "Desconocido" : "Unknown")}</Badge></CardContent></Card>
    <Card className="border-action/20 bg-action/[0.035]"><CardContent className="flex items-start gap-3 p-4"><CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-action" /><p className="text-sm">{company.profileComplete === false ? <><strong>{es ? "Siguiente acción:" : "Next action:"}</strong> {es ? "Completar el perfil de empresa." : "Complete the company profile."}</> : pendingRequirement ? <><strong>{es ? "Siguiente acción:" : "Next action:"}</strong> {es ? pendingRequirement.nameEs : pendingRequirement.nameEn}{pendingRequirement.targetName ? ` · ${pendingRequirement.targetName}` : ""} — {label(pendingRequirement.state, es)}</> : company.available === false && !requirements.length ? (es ? "No es posible determinar la siguiente acción porque los datos técnicos no están disponibles." : "Next action cannot be determined because technical data is unavailable.") : (es ? "No hay requisitos pendientes." : "No outstanding requirements.")}</p></CardContent></Card>
    {canManage && <Card><CardContent className="p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-medium">{es ? "Auditoría completa de exenciones" : "Complete waiver audit"}</p><p className="text-xs text-muted-foreground">{es ? "Incluye eventos retenidos de requisitos archivados o inactivos." : "Includes retained events for archived or inactive requirements."}</p></div><Button variant="outline" size="sm" onClick={() => setShowRetainedHistory(value => !value)}>{showRetainedHistory ? (es ? "Ocultar historial" : "Hide history") : (es ? "Inspeccionar historial retenido" : "Inspect retained history")}</Button></div>
      {showRetainedHistory && (retainedHistoryQuery.isLoading ? <div className="workspace-skeleton mt-3 h-20" /> : retainedHistoryQuery.isError ? <div role="alert" className="mt-3 flex items-center justify-between gap-3 text-sm"><span>{es ? "No se pudo cargar el historial completo." : "Complete waiver history could not be loaded."}</span><Button variant="link" onClick={() => void retainedHistoryQuery.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div> : retainedHistory.length ? <ol className="mt-4 space-y-2">{retainedHistory.map((event, index) => {
        const auditKey = `audit:${waiverTargetKey(event)}`;
        const latestGrant = event.action === "grant" && latestRetainedByTarget.get(waiverTargetKey(event)) === event;
        const revocable = latestGrant && !!event.documentTypeId && !!event.scope && !!event.targetId
          && !visibleRequirementKeys.has(waiverTargetKey(event));
        const auditRequirement: Requirement = {
          documentTypeId: event.documentTypeId || "", nameEs: event.documentTypeId || "", nameEn: event.documentTypeId || "",
          scope: event.scope || "company", targetId: event.targetId || "", state: "expired", waiverVersion: event.version || 0,
          policy: { version: event.policyVersion || 0, waivability: "unknown" }, waiver: event, history: [event],
        };
        const auditFormOpen = activeWaiver === auditKey;
        return <li key={event.id || `${event.documentTypeId}:${event.version}:${index}`} className="border-l-2 border-muted pl-3 text-xs"><p className="font-medium">{event.documentTypeId || (es ? "Requisito archivado" : "Archived requirement")} · {event.scope || "—"} · {event.targetId || "—"} · {event.action || "—"} · {es ? "Versión" : "Version"} {event.version ?? "—"} · {es ? "Versión de política" : "Policy version"} {event.policyVersion ?? "—"}</p><p className="mt-0.5 text-muted-foreground">{event.reason || "—"} · {event.actorName || event.actorId || (es ? "Actor desconocido" : "Unknown actor")} · {es ? "Efectiva" : "Effective"} {localDate(event.effectiveAt, es)} · {es ? "Vence" : "Expires"} {localDate(event.expiresAt, es)} · {localDate(event.createdAt, es)}</p>
          {revocable && <div className="mt-2 space-y-2"><Button variant="outline" size="sm" onClick={() => { setActiveWaiver(auditFormOpen ? null : auditKey); setReason(""); }} disabled={!waiverAvailable}>{es ? "Revocar exención retenida" : "Revoke retained waiver"}</Button>{auditFormOpen && <div className="space-y-2"><Label htmlFor={`retained-waiver-reason-${event.id || index}`}>{es ? "Motivo obligatorio" : "Required reason"}</Label><Textarea id={`retained-waiver-reason-${event.id || index}`} value={reason} onChange={input => setReason(input.target.value)} rows={2} />{saveWaiver.isError && <p role="alert" className="text-sm text-destructive">{saveWaiver.error.message}</p>}<Button size="sm" onClick={() => saveWaiver.mutate({ requirement: auditRequirement, action: "revoke" })} disabled={!waiverAvailable || saveWaiver.isPending || !reason.trim()}>{saveWaiver.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{es ? "Confirmar revocación" : "Confirm revoke"}</Button></div>}</div>}
        </li>;
      })}</ol> : <p className="mt-3 text-sm text-muted-foreground">{es ? "No hay eventos de exención retenidos." : "No retained waiver events."}</p>)}
    </CardContent></Card>}
    <div className="space-y-3">
      {requirements.map((requirement) => {
        const policy = requirement.policy || {};
        const draftPolicy = policyDrafts[requirement.documentTypeId] || { waivability: policy.waivability || "unknown", reason: policy.reason || "" };
        const waiverOpen = activeWaiver === `${requirement.documentTypeId}:${requirement.scope}:${requirement.targetId || ""}`;
        const latestWaiver = [...(requirement.history || [])].sort((a, b) =>
          (b.version ?? 0) - (a.version ?? 0) || Date.parse(b.createdAt || "") - Date.parse(a.createdAt || ""))[0];
        const latestAction = latestWaiver?.action || requirement.waiver?.action;
        const latestGrant = latestAction === "grant" || latestAction === "granted";
        const requirementLabel = es ? requirement.nameEs : requirement.nameEn;
        const requirementKey = `${requirement.documentTypeId}:${requirement.scope}:${requirement.targetId || ""}`;
        const controlsAvailable = waiverAvailable && requirement.waiverAvailable !== false;
        return <Card key={`${requirement.documentTypeId}:${requirement.scope}:${requirement.targetId || ""}`} data-testid={`onboarding-requirement-${requirement.documentTypeId}-${requirement.scope}-${requirement.targetId || "none"}`} className={requirement.state === "missing" || requirement.state === "expired" ? "border-amber-300/70" : ""}>
          <CardHeader className="pb-3"><div className="flex flex-wrap items-start justify-between gap-3"><div className="flex min-w-0 gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted"><FileText className="h-4 w-4 text-action" /></span><div><CardTitle className="text-base">{es ? requirement.nameEs : requirement.nameEn}</CardTitle><CardDescription className="mt-1">{requirement.scope}{requirement.targetName ? ` · ${requirement.targetName}` : ""}</CardDescription></div></div>
            <Badge variant={requirement.state === "approved" ? "secondary" : "outline"} className={requirement.state === "waived" ? "border-amber-300 bg-amber-50 text-amber-900" : requirement.state === "rejected" || requirement.state === "expired" ? "border-destructive/30 text-destructive" : ""}>{requirement.state === "approved" ? <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> : null}{label(requirement.state, es)}</Badge>
          </div></CardHeader>
          <CardContent className="space-y-3">
            {requirement.documentId ? <a className="inline-flex items-center gap-2 text-sm font-medium text-primary underline-offset-4 hover:underline" href={(() => { const next = new URLSearchParams(search); next.set("tab", "reviews"); next.set("document", requirement.documentId!); return `/admin/dashboard/partner-documents?${next.toString()}`; })()}><FileText className="h-4 w-4" />{es ? "Abrir documento exacto para revisión" : "Open exact document for review"}</a> : <p className="text-sm text-muted-foreground">{es ? "No hay un archivo vinculado a este requisito." : "No file is linked to this requirement."}</p>}
            {requirement.state === "waived" && <div className="rounded-lg border border-amber-300/70 bg-amber-50/60 p-3 text-sm text-amber-950"><p className="flex items-center gap-2 font-medium"><ShieldAlert className="h-4 w-4" />{es ? "Exención registrada; no significa aprobación ni cumplimiento legal." : "Waived; this is not approval or legal compliance."}</p><p className="mt-1 text-xs">{requirement.waiver?.reason || "—"} · {es ? "Vigente desde" : "Effective"} {localDate(requirement.waiver?.effectiveAt, es)} · {es ? "Hasta" : "Until"} {localDate(requirement.waiver?.expiresAt, es)}</p></div>}
            {requirement.state !== "waived" && <p className="text-xs text-muted-foreground">{requirement.state === "approved" ? (es ? "Aprobación documental. No reemplaza otros controles de preparación." : "Document approval; does not replace other readiness checks.") : pendingRequirement === requirement ? (es ? "Siguiente acción pendiente." : "Next outstanding action.") : (es ? "Paso requerido." : "Required step.")}</p>}
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span>{es ? "Política de exención:" : "Waiver policy:"} {policy.waivability || "unknown"}</span><span>· {es ? "Versión" : "Version"} {policy.version ?? 0}</span>{policy.reason && <span>· {policy.reason}</span>}</div>
            {canManage && <div className="space-y-3 rounded-lg border border-dashed p-3">
              <div className="grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
                <div className="space-y-1"><Label htmlFor={`waivability-${requirementKey}`}>{es ? "Permitir exención" : "Waivability"}</Label><Select value={draftPolicy.waivability} onValueChange={(value: Waivability) => setPolicyDrafts(current => ({ ...current, [requirement.documentTypeId]: { ...draftPolicy, waivability: value } }))}><SelectTrigger id={`waivability-${requirementKey}`} aria-label={`${es ? "Política de exención" : "Waiver policy"} · ${requirementLabel}`} disabled={!controlsAvailable}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="allowed">{es ? "Permitida" : "Allowed"}</SelectItem><SelectItem value="forbidden">{es ? "Prohibida" : "Forbidden"}</SelectItem><SelectItem value="unknown">{es ? "Desconocida" : "Unknown"}</SelectItem></SelectContent></Select></div>
                <div className="space-y-1"><Label htmlFor={`policy-reason-${requirementKey}`}>{es ? "Motivo de política" : "Policy rationale"}</Label><Input id={`policy-reason-${requirementKey}`} aria-label={`${es ? "Motivo de política" : "Policy rationale"} · ${requirementLabel}`} disabled={!controlsAvailable} value={draftPolicy.reason} onChange={event => setPolicyDrafts(current => ({ ...current, [requirement.documentTypeId]: { ...draftPolicy, reason: event.target.value } }))} placeholder={es ? "Razón de configuración" : "Policy configuration rationale"} /></div>
                <Button variant="outline" onClick={() => savePolicy.mutate({ requirement, policy: draftPolicy })} disabled={!controlsAvailable || savePolicy.isPending || !draftPolicy.reason.trim()}>{savePolicy.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-2 h-4 w-4" />}{es ? "Guardar política" : "Save policy"}</Button>
              </div>
              {savePolicy.isError && <p role="alert" className="text-sm text-destructive">{savePolicy.error.message}</p>}
              {latestGrant && <Button variant="outline" size="sm" onClick={() => { setActiveWaiver(waiverOpen ? null : requirementKey); setReason(""); }} disabled={!controlsAvailable}>{es ? "Revocar exención" : "Revoke waiver"}</Button>}
              {!latestGrant && <Button variant="outline" size="sm" onClick={() => { setActiveWaiver(waiverOpen ? null : requirementKey); setReason(""); setEffectiveAt(localDateTimeInput()); }} disabled={!controlsAvailable || policy.waivability !== "allowed"}>{es ? "Conceder exención" : "Grant waiver"}</Button>}
              {!controlsAvailable && <p role="status" className="text-xs text-muted-foreground">{es ? "Faltan prerrequisitos técnicos para administrar exenciones." : "Technical prerequisites for waiver administration are unavailable."}</p>}
              {policy.waivability !== "allowed" && <p className="text-xs text-muted-foreground">{es ? "Las exenciones solo se pueden administrar cuando la política está permitida." : "Waivers can only be managed when policy allows them."}</p>}
              {waiverOpen && <div className="space-y-3 rounded-md bg-muted/40 p-3">
                <div className="space-y-1"><Label htmlFor={`waiver-reason-${requirementKey}`}>{es ? "Motivo obligatorio" : "Required reason"}</Label><Textarea id={`waiver-reason-${requirementKey}`} value={reason} onChange={event => setReason(event.target.value)} rows={2} /></div>
                {!latestGrant && <div className="grid gap-3 sm:grid-cols-2"><div className="space-y-1"><Label htmlFor={`waiver-effective-${requirementKey}`}>{es ? "Vigente desde" : "Effective at"}</Label><Input id={`waiver-effective-${requirementKey}`} type="datetime-local" value={effectiveAt} onChange={event => setEffectiveAt(event.target.value)} /></div><div className="space-y-1"><Label htmlFor={`waiver-expiry-${requirementKey}`}>{es ? "Vencimiento (opcional)" : "Expiry (optional)"}</Label><Input id={`waiver-expiry-${requirementKey}`} type="datetime-local" value={expiresAt} onChange={event => setExpiresAt(event.target.value)} /></div></div>}
                {saveWaiver.isError && <p role="alert" className="text-sm text-destructive">{saveWaiver.error.message}</p>}
                <Button size="sm" onClick={() => saveWaiver.mutate({ requirement, action: latestGrant ? "revoke" : "grant" })} disabled={saveWaiver.isPending || !reason.trim() || (!latestGrant && (!controlsAvailable || policy.waivability !== "allowed" || !effectiveAt)) || (latestGrant && !controlsAvailable)}>{saveWaiver.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{latestGrant ? (es ? "Confirmar revocación" : "Confirm revoke") : (es ? "Confirmar exención" : "Confirm waiver")}</Button>
              </div>}
            </div>}
            {!!requirement.history?.length && <details className="rounded-lg border p-3"><summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium"><History className="h-4 w-4" />{es ? "Historial de exenciones" : "Waiver history"} <Badge variant="outline">{requirement.history.length}</Badge></summary><ol className="mt-3 space-y-2">{requirement.history.map((event, eventIndex) => <li key={event.id || event.version || eventIndex} className="border-l-2 border-muted pl-3 text-xs"><p className="font-medium">{event.action || (es ? "Cambio de exención" : "Waiver event")} · {es ? "Versión" : "Version"} {event.version ?? "—"} · {es ? "Versión de política" : "Policy version"} {event.policyVersion ?? "—"} · {event.actorName || event.actorId || (es ? "Actor desconocido" : "Unknown actor")}</p><p className="mt-0.5 text-muted-foreground">{event.reason || "—"} · {es ? "Efectiva" : "Effective"} {localDate(event.effectiveAt, es)} · {es ? "Vence" : "Expires"} {localDate(event.expiresAt, es)} · {localDate(event.createdAt, es)}</p></li>)}</ol></details>}
          </CardContent>
        </Card>;
      })}
      {!requirements.length && <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">{company.available === false ? (es ? "El estado de los pasos requeridos no está disponible técnicamente." : "Required-step status is technically unavailable.") : (es ? "No se reportaron pasos requeridos." : "No required onboarding steps were reported.")}</CardContent></Card>}
    </div>
    <p className="flex items-start gap-2 rounded-lg border border-dashed p-3 text-xs leading-relaxed text-muted-foreground"><CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />{es ? "Una exención es una decisión administrativa temporal y auditable. Nunca cambia un documento a aprobado ni declara cumplimiento legal." : "A waiver is a temporary, auditable administrative decision. It never changes a document to approved or declares legal compliance."}</p>
  </section>;
}

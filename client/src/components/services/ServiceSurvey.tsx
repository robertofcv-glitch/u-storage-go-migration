import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, ChevronDown, ChevronUp, ClipboardCheck, ExternalLink, MessageCircle, Send, ShieldCheck, Star } from "lucide-react";
import { useLocation, useSearch } from "wouter";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { canUseServiceSurvey, INITIAL_SERVICE_SURVEY, SURVEY_SCALE5, surveyDefinition, type SurveyDefinition, type SurveyQuestion, type SurveySubmission } from "@shared/serviceSurvey";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Lang = "es" | "en";
type SurveyVersion = { id: string; definition: SurveyDefinition; publishedBy?: string | null; publishedAt?: string | null };
const endpoint = (id: string) => `/api/admin/services/${encodeURIComponent(id)}/survey`;
async function api<T>(url: string, method = "GET", body?: unknown, credentials: RequestCredentials = "include"): Promise<T> {
  const response = await fetch(url, { method, credentials, headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined, referrerPolicy: "no-referrer" });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(result?.message || `Request failed (${response.status})`);
  }
  return response.json();
}
type SurveyRecord = {
  ready: boolean; eligible: boolean; projection: { status: "rated" | "unrated" | "unavailable"; overall: number | null };
  invitation: { id: string; expiresAt?: string; revokedAt?: string | null; answeredAt?: string | null; versionId?: string } | null;
  delivery: { state: string; recipient?: string; createdAt?: string; safeError?: string } | null;
  sharing?: { state: string; preparedAt: string; preparedBy: string } | null;
  automaticIssue?: { at: string } | null;
  response: null | { answers: Record<string, { value: number | string; reason?: string }>; comments?: string; respondentName?: string;
    overall: number | null; incomplete: boolean; mode: string; collectedAt?: string; recordedAt?: string; recordedBy?: string; source?: string; evidence?: string };
  definition: SurveyDefinition | null;
  versionId?: string | null;
  availableVersions?: SurveyVersion[];
  permissions: { configure?: boolean; historical?: boolean; send?: boolean; view?: boolean };
};
function displayAnswer(question: SurveyQuestion, value: number | string | undefined, lang: Lang) {
  if (value == null) return lang === "es" ? "Sin respuesta" : "No answer";
  if (value === "missing") return lang === "es" ? "No aparece" : "Missing";
  if (value === "illegible") return lang === "es" ? "Ilegible" : "Illegible";
  if (value === "not_applicable") return lang === "es" ? "No me tocó pagar / No aplica" : "Not applicable";
  if (question.kind === "rating5") return `${value} · ${SURVEY_SCALE5[Number(value) - 1]}`;
  return `${value}/10${Number(value) === 1 ? " · Nada probable" : Number(value) === 10 ? " · Muy probable" : ""}`;
}

function Scale({ q, value, onChange, lang }: { q: SurveyQuestion; value?: number | string; onChange: (v: number | string) => void; lang: Lang }) {
  const max = q.kind === "rating5" ? 5 : 10;
  return <div className={`grid gap-2 ${max === 10 ? "grid-cols-5 sm:grid-cols-10" : "grid-cols-5"}`} role="radiogroup" aria-label={q.text}>
    {Array.from({ length: max }, (_, i) => i + 1).map(n => <button key={n} type="button" role="radio" aria-label={q.kind === "rating5" ? `${n} ${SURVEY_SCALE5[n - 1]}` : String(n)} aria-checked={value === n} onClick={() => onChange(n)}
      className={`min-h-11 rounded-xl border text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069] ${value === n ? "border-[#4e2069] bg-[#4e2069] text-white" : "border-[#4e2069]/15 bg-white text-[#392542] hover:bg-[#f5eff7]"}`}>{n}{q.kind === "rating5" && <span aria-hidden="true" className="block text-[10px] font-normal">{SURVEY_SCALE5[n - 1]}</span>}</button>)}
    {q.kind === "rating5" && <div className="col-span-5 flex justify-between text-[11px] text-muted-foreground"><span>{lang === "es" ? "Muy mal" : "Very poor"}</span><span>{lang === "es" ? "Excelente" : "Excellent"}</span></div>}
    {q.kind === "rating5" && <span className="sr-only">{SURVEY_SCALE5.map((label, index) => `${index + 1} ${label}`).join(" · ")}</span>}
    {q.kind === "recommend10" && <div className="col-span-5 flex justify-between text-[11px] text-muted-foreground sm:col-span-10"><span>{lang === "es" ? "Nada probable" : "Not likely"}</span><span>{lang === "es" ? "Muy probable" : "Very likely"}</span></div>}
  </div>;
}

export function SurveyQuestionnaire({ definition, historical = false, value, onChange, lang = "es" }: {
  definition: SurveyDefinition; historical?: boolean; value: SurveySubmission; onChange: (next: SurveySubmission) => void; lang?: Lang;
}) {
  const active = definition.questions.filter(q => historical || q.active);
  const changeAnswer = (q: SurveyQuestion, answer: { value: number | string; reason?: string } | null) => {
    const answers = { ...value.answers };
    if (answer) answers[q.id] = answer as any; else delete answers[q.id];
    onChange({ ...value, answers });
  };
  return <div className="space-y-5">
    {active.map((q, index) => {
      const answer = value.answers[q.id];
      const selected = answer?.value;
      const options = q.options.filter(option => historical || option.active);
      const low = typeof selected === "number" && selected <= 2 && q.kind === "rating5";
      return <fieldset id={`survey-question-${q.id}`} key={q.id} className="space-y-3 border-b border-[#4e2069]/10 pb-5">
        <legend className="mb-3 text-sm font-semibold leading-relaxed text-[#392542]"><span className="mr-2 font-mono text-xs text-[#b85631]">{String(index + 1).padStart(2, "0")}</span>{q.text}{q.required && !historical ? <span className="ml-1 text-[#b85631]" aria-label={lang === "es" ? "obligatoria" : "required"}>*</span> : null}</legend>
        <Scale q={q} value={typeof selected === "number" ? selected : undefined} onChange={v => changeAnswer(q, { value: v })} lang={lang} />
        {q.notApplicable && <div className="flex flex-wrap items-center gap-2"><Button type="button" size="sm" variant={selected === "not_applicable" ? "default" : "outline"} onClick={() => selected === "not_applicable" ? changeAnswer(q, null) : changeAnswer(q, { value: "not_applicable" })}>{lang === "es" ? "No me tocó pagar / No aplica" : "Not applicable"}</Button></div>}
        {low && options.length > 0 && <div className="space-y-2"><Label>{lang === "es" ? "Si marcó 1 o 2, ¿qué falló? (opcional)" : "If you chose 1 or 2, what went wrong? (optional)"}</Label>
          <div className="flex flex-wrap gap-2">{options.map(option => <Button key={option.id} type="button" size="sm" variant={answer?.reason === option.id ? "default" : "outline"}
            onClick={() => changeAnswer(q, { value: selected as number, reason: answer?.reason === option.id ? undefined : option.id })}>{option.label}</Button>)}</div>
        </div>}
        {historical && <div className="flex gap-2"><Button type="button" size="sm" variant={selected === "missing" ? "secondary" : "outline"} onClick={() => changeAnswer(q, { value: "missing" })}>{lang === "es" ? "No aparece" : "Missing"}</Button>
          <Button type="button" size="sm" variant={selected === "illegible" ? "secondary" : "outline"} onClick={() => changeAnswer(q, { value: "illegible" })}>{lang === "es" ? "Ilegible" : "Illegible"}</Button></div>}
      </fieldset>;
    })}
    <div className="space-y-3"><div><Label>{lang === "es" ? "Comentarios (opcional): ¿Qué podemos mejorar?" : "Comments (optional): what can we improve?"}</Label><Textarea maxLength={4000} value={value.comments || ""} onChange={e => onChange({ ...value, comments: e.target.value })} /></div>
      <div><Label>{lang === "es" ? "Nombre (opcional)" : "Name (optional)"}</Label><Input maxLength={160} value={value.respondentName || ""} onChange={e => onChange({ ...value, respondentName: e.target.value })} /></div>
    </div>
  </div>;
}

export function ServiceSurveyPanel({ serviceId, lang = "es", service }: { serviceId: string; lang?: Lang; service?: any }) {
  const qc = useQueryClient();
  const identity = useCurrentIdentity();
  const principal = identity.data?.isImpersonated ? identity.data.operatorAccess : identity.data?.user;
  const rolePermissions = principal?.effectivePermissions || [];
  const canView = canUseServiceSurvey(rolePermissions, "view");
  const accessKey = `${identity.sessionId}:${identity.data?.user?.id}:${principal?.activePlatformRole}:${rolePermissions.join(",")}`;
  const query = useQuery<SurveyRecord>({ queryKey: [endpoint(serviceId), accessKey], enabled: identity.isSuccess && canView,
    retry: false, staleTime: 0, refetchOnWindowFocus: true,
    refetchInterval: query => query.state.data?.response ? false : 30_000,
    queryFn: () => api<SurveyRecord>(endpoint(serviceId)) });
  const projectionStatus = query.data?.projection?.status;
  const projectionOverall = query.data?.projection?.overall;
  useEffect(() => {
    if (!query.data) return;
    void qc.invalidateQueries({ queryKey: ["/api/admin/services"] });
    void qc.invalidateQueries({ queryKey: [`/api/admin/services/${serviceId}`] });
  }, [projectionStatus, projectionOverall, serviceId, qc]);
  const [historical, setHistorical] = useState(false);
  const [selectedHistoricalVersionId, setSelectedHistoricalVersionId] = useState("");
  const [collectedAt, setCollectedAt] = useState("");
  const [source, setSource] = useState("");
  const [evidence, setEvidence] = useState("");
  const [message, setMessage] = useState("");
  const [inviteUrl, setInviteUrl] = useState("");
  const [preparedWhatsapp, setPreparedWhatsapp] = useState("");
  const [form, setForm] = useState<SurveySubmission>({ answers: {}, comments: "", respondentName: "" });
  const mutate = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api<any>(`${endpoint(serviceId)}${path}`, "POST", body ?? {}),
    onSuccess: async (result, variables) => {
      setMessage(variables.path === "/whatsapp" ? (lang === "es" ? "Mensaje de WhatsApp preparado; no confirma envío." : "WhatsApp message prepared; delivery is not confirmed.") :
        variables.path === "/email" ? result?.message || (lang === "es" ? "Solicitud de correo registrada." : "Email request recorded.") : (lang === "es" ? "Encuesta actualizada." : "Survey updated."));
      if (result?.url) setInviteUrl(result.url);
      if (result?.whatsappUrl) setPreparedWhatsapp(result.whatsappUrl);
      await Promise.all([qc.invalidateQueries({ queryKey: [endpoint(serviceId)] }), qc.invalidateQueries({ queryKey: [`/api/admin/services/${serviceId}`] }), qc.invalidateQueries({ queryKey: ["/api/admin/services"] })]);
    },
    onError: error => setMessage((error as Error).message),
  });
  const record = query.data;
  const availableVersions = useMemo<SurveyVersion[]>(() => {
    if (record?.availableVersions?.length) return record.availableVersions;
    return record?.definition && record.versionId ? [{ id: record.versionId, definition: record.definition }] : [];
  }, [record?.availableVersions, record?.definition, record?.versionId]);
  const canHistorical = !!record?.permissions?.historical;
  const projection = record?.projection;
  const isFinished = ["finished", "completed", "post_service", "service_performed", "closed"].includes(service?.stage || service?.operationalStage || "");
  const deliveryLabels: Record<string, string> = { pending: "Correo programado", sending: "Envío en curso", accepted: "Aceptado por proveedor",
    failed: "Envío no aceptado", review: "Aceptación no confirmada", suppressed: "Envío suprimido", retired: "Envío retirado",
    provider_unavailable: "Proveedor no disponible", missing_contact: "Falta correo válido" };
  useEffect(() => {
    if (!historical) return;
    const invitationVersionId = record?.invitation?.versionId;
    if (invitationVersionId) { setSelectedHistoricalVersionId(invitationVersionId); return; }
    if (availableVersions.length === 1) { setSelectedHistoricalVersionId(availableVersions[0].id); return; }
    if (selectedHistoricalVersionId && !availableVersions.some(version => version.id === selectedHistoricalVersionId))
      setSelectedHistoricalVersionId("");
  }, [historical, record?.invitation?.versionId, availableVersions, selectedHistoricalVersionId]);
  useEffect(() => { if (historical) setForm({ answers: {}, comments: "", respondentName: "" }); }, [historical]);
  if (!identity.isSuccess || !canView) return null;
  if (query.isLoading) return <Card><CardContent className="space-y-3 p-5"><div className="workspace-skeleton h-5" /><div className="workspace-skeleton h-24" /></CardContent></Card>;
  if (query.isError || !record) return <Card><CardContent className="flex flex-wrap items-center justify-between gap-3 p-5"><span role="alert">{lang === "es" ? "No se pudo cargar la encuesta." : "Survey could not be loaded."}</span><Button variant="outline" onClick={() => query.refetch()}>{lang === "es" ? "Reintentar" : "Retry"}</Button></CardContent></Card>;
  const activeRecord: SurveyRecord = record;
  const lockedVersionId = activeRecord.invitation?.versionId;
  const viewVersionId = lockedVersionId || (activeRecord.response ? activeRecord.versionId : selectedHistoricalVersionId);
  const selectedVersion = availableVersions.find(version => version.id === viewVersionId);
  const responseDefinition = activeRecord.response ? selectedVersion?.definition || activeRecord.definition :
    lockedVersionId ? selectedVersion?.definition || activeRecord.definition :
    availableVersions.length > 1 ? selectedVersion?.definition : selectedVersion?.definition || activeRecord.definition;
  const saveHistorical = () => {
    const versionId = lockedVersionId || (availableVersions.length > 1 ? selectedHistoricalVersionId : selectedHistoricalVersionId || activeRecord.versionId);
    if (!responseDefinition || !versionId || !collectedAt || !source.trim() || !evidence.trim()) return;
    const body = { submission: form, collectedAt: new Date(collectedAt).toISOString(), source: source.trim(), evidence: evidence.trim(), versionId };
    mutate.mutate({ path: "/historical", body });
  };
  return <Card className="overflow-hidden border-[#4e2069]/15">
    <CardHeader className="border-b bg-[#f9f5fa]"><CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base"><span className="flex items-center gap-2"><ClipboardCheck className="h-4 w-4 text-[#b85631]" />{lang === "es" ? "Encuesta de servicio" : "Service survey"}</span>
      <Badge className={projection?.status === "rated" ? "bg-emerald-100 text-emerald-900" : projection?.status === "unavailable" ? "bg-amber-100 text-amber-950" : "bg-[#eee7f0] text-[#392542]"}>{projection?.status === "rated" ? `${isFinished ? "Terminado · Calificado" : "Encuesta terminada · Calificado"}${projection.overall != null ? ` · ${projection.overall}/5` : ""}` : projection?.status === "unrated" ? record.response ? (isFinished ? "Terminado · Sin calificar" : "Encuesta terminada · Sin calificar") : isFinished ? "Terminado · Sin calificar" : "Encuesta pendiente" : projection?.status === "unavailable" ? `${isFinished ? "Terminado · " : ""}Calificación no disponible` : "Pendiente"}</Badge>
    </CardTitle></CardHeader>
    <CardContent className="space-y-4 p-4 sm:p-5">
      {!record.ready && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{lang === "es" ? "La encuesta no está lista en este entorno." : "Surveys are not ready in this environment."}</p>}
      {record.automaticIssue && !record.invitation && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">No se pudo preparar la encuesta automática. Revisa Encuestas y solicita el envío manualmente. El servicio conserva su ejecución registrada.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border p-3"><p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{lang === "es" ? "Invitación" : "Invitation"}</p><p className="mt-1 text-sm">{record.invitation ? record.invitation.revokedAt ? (lang === "es" ? "Revocada" : "Revoked") : record.invitation.answeredAt ? (lang === "es" ? "Respondida" : "Answered") : record.invitation.expiresAt && new Date(record.invitation.expiresAt) <= new Date() ? "Vencida" : (lang === "es" ? "Activa" : "Active") : (lang === "es" ? "Sin invitación" : "No invitation")}</p>{record.invitation?.expiresAt && <p className="text-xs text-muted-foreground">{lang === "es" ? "Vence" : "Expires"}: {new Date(record.invitation.expiresAt).toLocaleString()}</p>}</div>
        <div className="rounded-lg border p-3"><p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{lang === "es" ? "Entrega por correo" : "Email delivery"}</p><p className="mt-1 text-sm">{record.delivery ? deliveryLabels[record.delivery.state] || record.delivery.state : (lang === "es" ? "Sin intento de entrega" : "No delivery attempt")}</p>{record.delivery?.state === "accepted" && <p className="text-xs text-muted-foreground">No confirma entrega ni lectura.</p>}{record.delivery?.recipient && <p className="text-xs">{record.delivery.recipient}</p>}{record.delivery?.safeError && <p className="mt-1 text-xs text-amber-900">{record.delivery.safeError}</p>}</div>
        <div className="rounded-lg border p-3"><p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">WhatsApp</p><p className="mt-1 text-sm">{record.sharing ? "Mensaje preparado" : "Sin mensaje preparado"}</p><p className="text-xs text-muted-foreground">{record.sharing ? `${new Date(record.sharing.preparedAt).toLocaleString()} · No confirma envío ni entrega.` : "La preparación no confirma envío ni entrega."}</p></div>
      </div>
      {record.permissions?.view && record.response && <section className="rounded-xl border border-[#4e2069]/15 bg-[#fffdfa] p-4">
        <h3 className="flex items-center gap-2 font-semibold"><ShieldCheck className="h-4 w-4 text-emerald-700" />{lang === "es" ? "Encuesta terminada" : "Survey completed"} {record.response.overall != null && <span className="ml-auto inline-flex items-center gap-1 font-mono"><Star className="h-4 w-4 fill-[#c17b36] text-[#c17b36]" />{record.response.overall}/5</span>}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{record.response.mode === "historical" ? (lang === "es" ? "Registro histórico/manual" : "Historical/manual record") : (lang === "es" ? "Respuesta del cliente" : "Customer response")}{record.response.incomplete ? ` · ${lang === "es" ? "Detalle incompleto" : "Incomplete detail"}` : ""}{record.response.collectedAt ? ` · ${lang === "es" ? "Recopilada" : "Collected"}: ${new Date(record.response.collectedAt).toLocaleString()}` : ""}{record.response.recordedAt ? ` · ${lang === "es" ? "Registrada" : "Recorded"}: ${new Date(record.response.recordedAt).toLocaleString()}` : ""}</p>
        {record.response.mode === "historical" && <p className="mt-1 text-xs">{[record.response.source, record.response.evidence, record.response.recordedBy].filter(Boolean).join(" · ")}</p>}
        <details className="mt-3"><summary className="cursor-pointer text-sm font-medium">{lang === "es" ? "Ver respuestas" : "View answers"}</summary>
          <div className="mt-3 space-y-2 text-sm">{responseDefinition?.questions.filter(q => q.active).map((q, i) => <p key={q.id}><strong>{i + 1}. {q.text}</strong><br />{displayAnswer(q, record.response?.answers[q.id]?.value, lang)}{record.response?.answers[q.id]?.reason ? ` · ${q.options.find(o => o.id === record.response?.answers[q.id].reason)?.label || ""}` : ""}</p>)}{record.response.respondentName && <p>{record.response.respondentName}</p>}{record.response.comments && <p className="whitespace-pre-wrap">{record.response.comments}</p>}</div>
        </details>
      </section>}
      {record.permissions?.send && record.eligible && !record.response && <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!record.ready || mutate.isPending} onClick={() => mutate.mutate({ path: "/invite" })}><Send className="mr-2 h-4 w-4" />{record.invitation ? (lang === "es" ? "Ver enlace" : "View link") : (lang === "es" ? "Crear enlace" : "Create link")}</Button>
        <Button size="sm" variant="outline" disabled={!record.ready || mutate.isPending} onClick={() => mutate.mutate({ path: "/email", body: { resend: !!record.delivery } })}>{record.delivery ? (lang === "es" ? "Reenviar correo" : "Resend email") : (lang === "es" ? "Solicitar correo" : "Request email")}</Button>
        <Button size="sm" variant="outline" disabled={!record.ready || mutate.isPending} onClick={async () => {
          const preparedWindow = window.open("about:blank", "_blank");
          if (preparedWindow) preparedWindow.opener = null;
          try {
            const result = await mutate.mutateAsync({ path: "/whatsapp" });
            if (preparedWindow && result.whatsappUrl) preparedWindow.location.href = result.whatsappUrl;
            else preparedWindow?.close();
          } catch { preparedWindow?.close(); }
        }}><MessageCircle className="mr-2 h-4 w-4" />Enviar WhatsApp</Button>
        {record.invitation && !record.invitation.revokedAt && <Button size="sm" variant="ghost" disabled={mutate.isPending} onClick={() => { if (window.confirm(lang === "es" ? "¿Revocar esta invitación?" : "Revoke this invitation?")) mutate.mutate({ path: "/revoke" }); }}>{lang === "es" ? "Revocar" : "Revoke"}</Button>}
      </div>}
      {inviteUrl && <div className="flex flex-wrap items-center gap-2 rounded-lg bg-[#f4eef6] p-3 text-sm"><a className="break-all underline" href={inviteUrl} target="_blank" rel="noreferrer">{inviteUrl}</a><Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(new URL(inviteUrl, location.origin).toString()); setMessage(lang === "es" ? "Enlace copiado." : "Link copied."); }}>{lang === "es" ? "Copiar" : "Copy"}</Button><ExternalLink className="h-4 w-4" /></div>}
      {preparedWhatsapp && <a href={preparedWhatsapp} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center rounded-lg border border-[#4e2069]/20 bg-[#f5eff7] px-4 text-sm font-semibold text-[#392542]">{lang === "es" ? "Abrir WhatsApp preparado" : "Open prepared WhatsApp"}</a>}
      {message && <p role="status" className="text-sm text-[#5d4664]">{message}</p>}
      {canHistorical && !record.response && (responseDefinition || availableVersions.length > 0) && <section className="border-t pt-4">
        <Button type="button" variant="ghost" className="px-0" onClick={() => setHistorical(v => !v)}>{historical ? (lang === "es" ? "Cerrar registro histórico" : "Close historical entry") : (lang === "es" ? "Registrar encuesta histórica" : "Record historical survey")}</Button>
        {historical && <div className="mt-3 space-y-4 rounded-xl bg-[#faf7fb] p-4">
          <p className="text-sm text-muted-foreground">{lang === "es" ? "Conserva lo que aparece en el formulario original. No completes respuestas faltantes con una calificación." : "Record only what the source form shows. Do not infer missing ratings."}</p>
          {lockedVersionId ? <p className="rounded-lg border bg-white p-3 text-sm">{lang === "es" ? "Versión fijada por la invitación" : "Version locked by invitation"}: <span className="font-mono">{lockedVersionId}</span></p> :
            availableVersions.length > 1 && <div className="max-w-xl space-y-2"><Label htmlFor="historical-survey-version">{lang === "es" ? "Versión del formulario recopilado" : "Collected form version"}</Label>
              <Select value={selectedHistoricalVersionId} onValueChange={versionId => { setSelectedHistoricalVersionId(versionId); setForm({ answers: {}, comments: "", respondentName: "" }); }}>
                <SelectTrigger id="historical-survey-version" className="w-full bg-white"><SelectValue placeholder={lang === "es" ? "Selecciona la versión impresa" : "Choose the printed version"} /></SelectTrigger>
                <SelectContent>{availableVersions.map(version => <SelectItem key={version.id} value={version.id}>{version.id}{version.publishedAt ? ` · ${new Date(version.publishedAt).toLocaleDateString()}` : ""}</SelectItem>)}</SelectContent>
              </Select>
            </div>}
          {responseDefinition ? <SurveyQuestionnaire definition={responseDefinition} historical value={form} onChange={setForm} lang={lang} /> :
            <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{lang === "es" ? "Elige la versión publicada que corresponde al formulario impreso." : "Choose the published version matching the printed form."}</p>}
          <div className="grid gap-3 sm:grid-cols-3"><div><Label htmlFor="survey-collected-at">{lang === "es" ? "Fecha de recopilación" : "Collection date"}</Label><Input id="survey-collected-at" type="datetime-local" value={collectedAt} onChange={e => setCollectedAt(e.target.value)} /></div><div><Label htmlFor="survey-source">{lang === "es" ? "Origen" : "Source"}</Label><Input id="survey-source" value={source} onChange={e => setSource(e.target.value)} placeholder={lang === "es" ? "Formulario impreso…" : "Printed form…"} /></div><div><Label htmlFor="survey-evidence">{lang === "es" ? "Evidencia / referencia" : "Evidence / reference"}</Label><Input id="survey-evidence" value={evidence} onChange={e => setEvidence(e.target.value)} /></div></div>
          <p className="text-xs text-muted-foreground">{lang === "es" ? "Fecha de registro: el sistema la asignará al guardar, junto con el responsable activo." : "Recorded date: the system assigns it on save, with the active staff identity."}</p>
          <Button size="sm" disabled={!collectedAt || !source.trim() || !evidence.trim() || !responseDefinition || !(lockedVersionId || selectedHistoricalVersionId || (availableVersions.length <= 1 && record.versionId)) || mutate.isPending} onClick={saveHistorical}>{lang === "es" ? "Guardar histórico" : "Save historical"}</Button>
        </div>}
      </section>}
      {!record.eligible && <p className="text-sm text-muted-foreground">{lang === "es" ? "La invitación está disponible cuando el servicio alcanza En servicio o su destino terminado." : "Invitations are available once the service reaches In service or its finished destination."}</p>}
      {service?.survey?.status === "unavailable" && <p className="flex items-start gap-2 text-sm text-amber-900"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{lang === "es" ? "El registro de calificación no se pudo verificar." : "The rating record could not be verified."}</p>}
    </CardContent>
  </Card>;
}

function newQuestion(): SurveyQuestion {
  const id = crypto.randomUUID();
  return { id, revision: 1, text: "", kind: "rating5", overall: false, required: true, active: true, options: [], notApplicable: false };
}
export function ServiceSurveyConfiguration() {
  const [location, setLocation] = useLocation();
  const search = useSearch();
  useEffect(() => {
    const params = new URLSearchParams(search);
    if (params.get("workspace") !== "admin-customer-care") {
      params.set("workspace", "admin-customer-care");
      setLocation(`${location.split("?")[0]}?${params}`, { replace: true });
    }
  }, [location, search, setLocation]);
  const identity = useCurrentIdentity();
  const principal = identity.data?.isImpersonated ? identity.data.operatorAccess : identity.data?.user;
  const configurePermissions = principal?.effectivePermissions || [];
  const canConfigure = canUseServiceSurvey(configurePermissions, "configure") &&
    (configurePermissions.includes("*") || configurePermissions.includes("module:ratings"));
  const config = useQuery<any>({ queryKey: ["/api/admin/service-surveys/config"], enabled: identity.isSuccess && canConfigure, retry: false,
    queryFn: () => api("/api/admin/service-surveys/config") });
  const [definition, setDefinition] = useState<SurveyDefinition>(INITIAL_SERVICE_SURVEY);
  const [trigger, setTrigger] = useState<"in_progress" | "service_performed" | "disabled">("service_performed");
  const [inactive, setInactive] = useState(false);
  const [preview, setPreview] = useState(false);
  const [previewSubmission, setPreviewSubmission] = useState<SurveySubmission>({ answers: {}, comments: "", respondentName: "" });
  const [previewSent, setPreviewSent] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => { if (config.data?.definition) setDefinition(config.data.definition); if (config.data?.trigger) setTrigger(config.data.trigger); }, [config.data]);
  const validation = useMemo(() => surveyDefinition.safeParse(definition), [definition]);
  const publishedQuestionIds = useMemo(() => new Set<string>((config.data?.definition?.questions || []).map((question: SurveyQuestion) => question.id)), [config.data?.definition]);
  const previewComplete = definition.questions.filter(question => question.active && question.required).every(question => {
    const answer = previewSubmission.answers[question.id];
    return !!answer && (answer.value !== "not_applicable" || question.notApplicable);
  });
  const togglePreview = () => {
    if (!preview) {
      setPreviewSubmission({ answers: {}, comments: "", respondentName: "" });
      setPreviewSent(false);
    }
    setPreview(value => !value);
  };
  const resetPreview = () => {
    setPreviewSubmission({ answers: {}, comments: "", respondentName: "" });
    setPreviewSent(false);
  };
  const publish = useMutation({ mutationFn: () => api("/api/admin/service-surveys/config", "POST", { expectedVersionId: config.data?.versionId || null, definition, trigger }),
    onSuccess: async () => { setNotice("Nueva revisión publicada."); await config.refetch(); }, onError: e => setNotice((e as Error).message) });
  const updateQuestion = (index: number, patch: Partial<SurveyQuestion>) => setDefinition(old => ({ ...old, questions: old.questions.map((q, i) => i === index ? { ...q, ...patch } : q) }));
  const reorder = (i: number, delta: number) => setDefinition(old => { const questions = [...old.questions]; const j = i + delta; if (j < 0 || j >= questions.length) return old; [questions[i], questions[j]] = [questions[j], questions[i]]; return { ...old, questions }; });
  if (!canConfigure) return <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-950">{`Encuestas requiere action:ratings:manage. La visibilidad de Atención al cliente no concede este permiso.`}</div>;
  if (config.isLoading || identity.isPending) return <div className="space-y-3"><div className="workspace-skeleton h-12" /><div className="workspace-skeleton h-56" /></div>;
  if (config.isError) return <Card><CardContent className="flex items-center justify-between gap-3 p-5"><p role="alert">No se pudo cargar la configuración.</p><Button variant="outline" onClick={() => config.refetch()}>Reintentar</Button></CardContent></Card>;
  if (config.data?.permissions?.configure !== true) return <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-950">La configuración no está autorizada para esta identidad activa.</div>;
  return <div className="w-full space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#b85631]">Atención al cliente · Servicios</p><h1 className="mt-1 text-2xl font-semibold text-[#351d3d]">Encuestas</h1><p className="mt-1 max-w-2xl text-sm text-muted-foreground">Cuestionario publicado, historial de versiones y regla de invitación automática.</p></div><Badge variant="outline">{config.data?.ready ? `Versión ${config.data.versionId || "lista"}` : "No disponible"}</Badge></header>
    {!config.data?.ready && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">La configuración informa que el servicio de encuestas aún no está listo.</p>}
    <Card><CardHeader><CardTitle>Publicación y activación</CardTitle></CardHeader><CardContent className="grid gap-4 md:grid-cols-[1fr_280px]">
      <div className="space-y-3"><Label htmlFor="survey-title">Título</Label><Input id="survey-title" maxLength={160} value={definition.title} onChange={e => setDefinition({ ...definition, title: e.target.value })} /><Label htmlFor="survey-intro">Introducción</Label><Textarea id="survey-intro" maxLength={2000} value={definition.intro} onChange={e => setDefinition({ ...definition, intro: e.target.value })} /><Label htmlFor="survey-closing">Agradecimiento final</Label><Textarea id="survey-closing" maxLength={1000} value={definition.closing} onChange={e => setDefinition({ ...definition, closing: e.target.value })} /></div>
      <div className="space-y-3 rounded-xl bg-[#f8f4f9] p-4"><Label htmlFor="survey-trigger">Invitación automática</Label><Select value={trigger} onValueChange={value => setTrigger(value as "in_progress" | "service_performed" | "disabled")}><SelectTrigger id="survey-trigger" className="h-10 w-full bg-white"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="service_performed">Servicio realizado</SelectItem><SelectItem value="in_progress">En servicio</SelectItem><SelectItem value="disabled">Desactivada</SelectItem></SelectContent></Select>
        <p className="text-xs text-muted-foreground">Las solicitudes manuales comparten una invitación. La respuesta no modifica la etapa ni la evidencia de ejecución.</p>
        <Button className="w-full" disabled={!validation.success || publish.isPending || !config.data?.ready} onClick={() => publish.mutate()}>{publish.isPending ? "Publicando…" : "Publicar revisión"}</Button>
        <Button variant="outline" className="w-full" onClick={togglePreview}>{preview ? "Cerrar vista previa" : "Vista previa"}</Button>
        <p className="text-xs text-muted-foreground">Cada publicación crea una revisión inmutable; invitaciones abiertas conservan su versión.</p>
      </div>
    </CardContent></Card>
    {!validation.success && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm">{validation.error.issues.map(issue => issue.message).join(" · ")}</p>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    <section aria-labelledby="survey-version-history-title" className="space-y-3">
      <div><h2 id="survey-version-history-title" className="text-lg font-semibold">Historial de versiones</h2><p className="text-sm text-muted-foreground">Las versiones publicadas son inmutables. Abrir una vista no reemplaza el borrador de edición.</p></div>
      {Array.isArray(config.data?.versions) && config.data.versions.length > 0 ? config.data.versions.map((version: SurveyVersion) => <Card key={version.id}>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-mono text-sm font-semibold text-[#4e2069]">{version.id}</p><p className="mt-1 text-xs text-muted-foreground">Publicado: {version.publishedAt ? new Date(version.publishedAt).toLocaleString() : "Fecha no disponible"} · Por: {version.publishedBy || "Responsable no disponible"}</p></div>
            {version.id === config.data.versionId && <Badge variant="outline">Actual</Badge>}</div>
          <details className="rounded-lg border bg-[#fffdfa] p-3"><summary className="cursor-pointer text-sm font-semibold">Ver cuestionario congelado</summary>
            <div className="mt-3 space-y-3">{version.definition.questions.map((question, index) => <div key={question.id} className="border-l-2 border-[#d9c4bd] pl-3 text-sm">
              <p className="font-medium">{index + 1}. {question.text}{question.overall ? " · Calificación general" : ""}</p>
              <p className="text-xs text-muted-foreground">{question.kind === "rating5" ? "Escala 1–5" : "Escala 1–10"} · {question.required ? "Obligatoria" : "Opcional"} · {question.active ? "Activa" : "Inactiva"}{question.notApplicable ? " · No aplica" : ""}</p>
              {question.options.length > 0 && <ul className="mt-1 list-inside list-disc text-xs">{question.options.map(option => <li key={option.id}>{option.label}{option.active ? "" : " · Inactiva"}</li>)}</ul>}
            </div>)}</div>
            <p className="mt-3 text-sm text-muted-foreground">{version.definition.title} · {version.definition.closing}</p>
          </details>
        </CardContent>
      </Card>) : <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">El historial de versiones no está disponible en esta respuesta de configuración.</p>}
    </section>
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Preguntas y opciones</h2><div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setInactive(v => !v)}>{inactive ? "Ver activas" : "Ver inactivas"}</Button><Button size="sm" onClick={() => setDefinition(old => ({ ...old, questions: [...old.questions, newQuestion()] }))}>Añadir pregunta</Button></div></div>
    <p className="text-sm text-muted-foreground">Desactivar excluye del próximo cuestionario; no borra el historial ni cambia las respuestas ya emitidas.</p>
    {definition.questions.map((q, i) => (inactive ? !q.active : q.active) && <Card key={q.id}><CardContent className="space-y-3 p-4">
      <div className="flex items-start gap-2"><span className="pt-2 font-mono text-xs text-[#b85631]">{String(i + 1).padStart(2, "0")}</span><div className="min-w-0 flex-1 space-y-2"><Input maxLength={800} value={q.text} onChange={e => updateQuestion(i, { text: e.target.value })} placeholder="Texto de la pregunta" />
        <div className="flex flex-wrap items-center gap-4 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={q.required} onChange={e => updateQuestion(i, { required: e.target.checked })} />Obligatoria</label><label className="flex items-center gap-2"><input type="checkbox" checked={q.overall} disabled={publishedQuestionIds.has(q.id)} onChange={e => { if (e.target.checked) setDefinition(old => ({ ...old, questions: old.questions.map((item, index) => item.overall && item.active ? { ...item, active: false } : index === i ? { ...item, overall: true } : item) })); else updateQuestion(i, { overall: false }); }} />Calificación general</label><label className="flex items-center gap-2"><input type="checkbox" checked={q.notApplicable} disabled={q.kind === "recommend10"} onChange={e => updateQuestion(i, { notApplicable: e.target.checked })} />No aplica</label>
          <Select value={q.kind} onValueChange={kind => updateQuestion(i, { kind: kind as SurveyQuestion["kind"], options: kind === "recommend10" ? [] : q.options, notApplicable: kind === "recommend10" ? false : q.notApplicable })}><SelectTrigger className="h-9 w-[150px] bg-white" disabled={publishedQuestionIds.has(q.id)} aria-label="Escala de respuesta"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="rating5">Escala 1–5</SelectItem><SelectItem value="recommend10">Escala 1–10</SelectItem></SelectContent></Select></div>
        {publishedQuestionIds.has(q.id) && <p className="text-xs text-muted-foreground">La escala y el indicador general pertenecen a una revisión publicada. Para cambiarlos, duplica con nueva identidad y desactiva esta pregunta.</p>}
        {q.options.map((option, oi) => <div key={option.id} className="flex flex-wrap gap-2"><Input className="min-w-[160px] flex-1" value={option.label} maxLength={300} onChange={e => updateQuestion(i, { options: q.options.map((o, n) => n === oi ? { ...o, label: e.target.value } : o) })} />
          <Button size="icon" variant="ghost" aria-label="Subir opción" disabled={oi === 0} onClick={() => updateQuestion(i, { options: q.options.map((o, n, list) => n === oi - 1 ? list[oi] : n === oi ? list[oi - 1] : o) })}><ChevronUp className="h-4 w-4" /></Button>
          <Button size="icon" variant="ghost" aria-label="Bajar opción" disabled={oi === q.options.length - 1} onClick={() => updateQuestion(i, { options: q.options.map((o, n, list) => n === oi ? list[oi + 1] : n === oi + 1 ? list[oi] : o) })}><ChevronDown className="h-4 w-4" /></Button>
          <Button size="sm" variant="outline" onClick={() => updateQuestion(i, { options: q.options.map((o, n) => n === oi ? { ...o, active: !o.active } : o) })}>{option.active ? "Desactivar" : "Reactivar"}</Button></div>)}
        {q.kind === "rating5" && <Button size="sm" variant="ghost" onClick={() => updateQuestion(i, { options: [...q.options, { id: crypto.randomUUID(), label: "", active: true }] })}>Añadir opción</Button>}</div>
        <div className="flex flex-col gap-1"><Button size="icon" variant="ghost" aria-label="Subir" disabled={i === 0} onClick={() => reorder(i, -1)}><ChevronUp className="h-4 w-4" /></Button><Button size="icon" variant="ghost" aria-label="Bajar" disabled={i === definition.questions.length - 1} onClick={() => reorder(i, 1)}><ChevronDown className="h-4 w-4" /></Button>
          <Button size="sm" variant="outline" onClick={() => setDefinition(old => { const clone: SurveyQuestion = { ...q, id: crypto.randomUUID(), revision: 1, overall: false, options: q.options.map(option => ({ ...option, id: crypto.randomUUID() })) }; const questions = [...old.questions]; questions.splice(i + 1, 0, clone); return { ...old, questions }; })}>Duplicar nueva</Button>
          <Button size="sm" variant="outline" onClick={() => updateQuestion(i, { active: !q.active })}>{q.active ? "Desactivar" : "Reactivar"}</Button></div>
      </div></CardContent></Card>)}
    {preview && <Card className="border-[#b85631]/30"><CardHeader><CardTitle>Vista previa · {definition.title}</CardTitle></CardHeader><CardContent><p className="mb-4 text-sm">{definition.intro}</p>{previewSent ? <div role="status" className="space-y-3 rounded-lg bg-emerald-50 p-4 text-sm text-emerald-950"><p>Vista de respuesta completada · {definition.closing}</p><Button size="sm" variant="outline" onClick={resetPreview}>Nueva prueba</Button></div> : <><SurveyQuestionnaire definition={definition} value={previewSubmission} onChange={setPreviewSubmission} /><div className="mt-4 flex flex-wrap gap-2"><Button size="sm" disabled={!previewComplete} onClick={() => setPreviewSent(true)}>Enviar prueba</Button><Button size="sm" variant="outline" onClick={resetPreview}>Reiniciar prueba</Button></div></>}</CardContent></Card>}
  </div>;
}

export function PublicServiceSurvey() {
  const [state, setState] = useState<any>(null);
  const [submission, setSubmission] = useState<SurveySubmission>({ answers: {}, comments: "", respondentName: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const token = window.location.hash.slice(1);
  const definition = state?.definition as SurveyDefinition | undefined;
  useEffect(() => {
    const referrerMeta = document.createElement("meta");
    referrerMeta.name = "referrer";
    referrerMeta.content = "no-referrer";
    document.head.appendChild(referrerMeta);
    if (!token) { setState({ state: "invalid" }); return () => referrerMeta.remove(); }
    let live = true;
    api<any>(`/api/service-surveys/public/${encodeURIComponent(token)}`, "GET", undefined, "omit").then(body => { if (live) setState(body); })
      .catch(() => { if (live) setState({ state: "unavailable" }); });
    return () => { live = false; referrerMeta.remove(); };
  }, [token, retryNonce]);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError("");
    const missingQuestion = definition?.questions.find(q => q.active && q.required && !submission.answers[q.id]);
    if (missingQuestion) { setError(`Responda: ${missingQuestion.text}`); document.getElementById(`survey-question-${missingQuestion.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    try {
      setBusy(true);
      const answer = await api<any>(`/api/service-surveys/public/${encodeURIComponent(token)}`, "POST", submission, "omit");
      setState((current: any) => ({ ...current, ...answer }));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const copy: Record<string, string> = { answered: "Esta encuesta ya fue respondida. Gracias por compartir su experiencia.", revoked: "Este enlace fue desactivado. Si necesita ayuda, comuníquese con nuestro equipo.", expired: "Este enlace venció y ya no acepta respuestas.", invalid: "No pudimos validar este enlace.", unavailable: "La encuesta no está disponible temporalmente. Inténtelo más tarde." };
  const closing = state?.closing || state?.definition?.closing || "¡Gracias por su tiempo!";
  return <main className="min-h-[100dvh] bg-[#f4eff4] px-4 py-8 text-[#392542] sm:py-12">
    <div className="mx-auto max-w-[680px]">
      <header className="mb-5 flex items-center justify-between rounded-2xl bg-[#351d3d] px-5 py-4 text-white shadow-sm"><div><p className="text-[10px] font-bold uppercase tracking-[.2em] text-[#efb48d]">U-Storage Go</p><p className="mt-1 text-lg font-semibold">Mudanzas con cuidado</p></div><span className="rounded-full border border-white/25 px-3 py-1 text-xs">Encuesta privada</span></header>
      {state?.state === "open" && definition ? <article className="overflow-hidden rounded-2xl border border-[#4e2069]/10 bg-[#fffdfa] shadow-sm">
        <div className="border-b border-[#4e2069]/10 bg-[#fbf7fb] p-5 sm:p-8"><p className="text-xs font-bold uppercase tracking-[.15em] text-[#b85631]">Su experiencia · {state.serviceReference || "Servicio"}</p><h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{definition.title}</h1><p className="mt-3 text-sm leading-relaxed text-[#65556b]">{definition.intro}</p></div>
        <form onSubmit={submit} className="space-y-5 p-5 sm:p-8"><SurveyQuestionnaire definition={definition} value={submission} onChange={setSubmission} />
          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">{error}</p>}
          <Button className="h-12 w-full bg-[#4e2069] text-base hover:bg-[#3b1951]" disabled={busy}>{busy ? "Enviando…" : "Enviar encuesta"}</Button>
          <p className="text-center text-xs text-muted-foreground">Sus respuestas son privadas y se comparten únicamente con el equipo de servicio.</p>
        </form>
      </article> : state?.state === "answered" ? <section className="rounded-2xl bg-[#fffdfa] p-7 text-center shadow-sm sm:p-12"><div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-100 text-emerald-800"><Check className="h-7 w-7" /></div><h1 className="mt-5 text-2xl font-semibold">Encuesta terminada</h1><p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">{closing}</p></section> : !state ? <section aria-label="Cargando encuesta" className="space-y-3 rounded-2xl bg-[#fffdfa] p-6"><div className="workspace-skeleton h-8" /><div className="workspace-skeleton h-24" /><div className="workspace-skeleton h-40" /></section> : <section className="rounded-2xl bg-[#fffdfa] p-7 text-center shadow-sm sm:p-12"><div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[#f4eff4] text-[#4e2069]"><AlertCircle className="h-7 w-7" /></div><h1 className="mt-5 text-2xl font-semibold">Encuesta no disponible</h1><p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">{copy[state.state] || copy.unavailable}</p>{state.state === "unavailable" && <Button className="mt-5" variant="outline" onClick={() => { setState(null); setRetryNonce(value => value + 1); }}>Reintentar</Button>}</section>}
      <footer className="mt-5 text-center text-xs text-[#716575]">U-Storage Go · Atención al cliente</footer>
    </div>
  </main>;
}

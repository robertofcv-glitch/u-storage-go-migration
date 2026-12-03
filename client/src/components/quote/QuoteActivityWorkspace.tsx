import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { enUS, es } from "date-fns/locale";
import { AlertTriangle, CalendarClock, Check, CircleHelp, Mail, Plus, RefreshCw, RotateCcw, ShieldCheck, Undo2 } from "lucide-react";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { canReadCommunicationInbox } from "@shared/communicationAccess";
import { EmailInbox } from "@/components/admin/email-inbox/EmailInbox";
import { OpportunityTimeline } from "@/components/quote/OpportunityTimeline";
import { SharedDossier } from "@/components/quote/SharedDossier";
import "./quote-activity-layout.css";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

type Lang = "es" | "en";
type ActivityType = "outbound_contact" | "inbound_contact" | "call" | "unanswered_call" | "external_message" | "follow_up" | "change_request" | "service_update" | "other";
type Classification = "commercial" | "customer_service";
type Channel = "phone" | "email" | "whatsapp" | "other";
type Outcome = "contacted" | "no_answer" | "callback_requested" | "changes_requested" | "resolved" | "recorded";

interface ManualActivity {
  id: string;
  actorName: string;
  actorId: string;
  createdAt: string;
  metadata: {
    type: ActivityType;
    classification: Classification;
    channel?: Channel;
    outcome?: Outcome;
    notes: string;
    occurredAt: string;
    customerId?: string;
    targetId?: string;
    followupAttemptId?: string;
    reason?: string;
    operation: "record" | "correct" | "void";
  };
  state: "active" | "superseded" | "voided";
}

interface ActivitiesResponse {
  canManage: boolean;
  customerId: string | null;
  activities: ManualActivity[];
  followupAttempts?: Array<{
    id: string;
    channel: string;
    outcome: string;
    offerRevisionId: string | null;
    evidenceReference: string | null;
    createdAt: string;
  }>;
}

interface ActivityDraft {
  type: ActivityType;
  classification: Classification;
  channel: Channel;
  outcome: Outcome;
  notes: string;
  occurredAt: string;
  followupAttemptId: string;
}

interface Props {
  quoteId: string;
  lang: Lang;
  active: boolean;
  onNavigateToStage: () => void;
  documents?: ReactNode;
  serviceId?: string;
  serviceHistory?: ReactNode;
  compact?: boolean;
  onOpenHistory?: () => void;
}

const presets: Array<{ value: ActivityType; es: string; en: string; classification: Classification }> = [
  { value: "outbound_contact", es: "Contacto saliente", en: "Outbound contact", classification: "commercial" },
  { value: "inbound_contact", es: "Contacto entrante", en: "Inbound contact", classification: "commercial" },
  { value: "call", es: "Llamada", en: "Call", classification: "commercial" },
  { value: "unanswered_call", es: "Llamada sin respuesta", en: "Unanswered call", classification: "commercial" },
  { value: "external_message", es: "Mensaje enviado fuera de la plataforma", en: "Message sent outside the platform", classification: "commercial" },
  { value: "follow_up", es: "Seguimiento", en: "Follow-up", classification: "commercial" },
  { value: "change_request", es: "Solicitud de cambio / nueva cotización", en: "Change request / requote", classification: "commercial" },
  { value: "service_update", es: "Actualización de servicio", en: "Service update", classification: "customer_service" },
  { value: "other", es: "Otra actividad", en: "Other activity", classification: "commercial" },
];

const outcomes: Array<{ value: Outcome; es: string; en: string }> = [
  { value: "contacted", es: "Se estableció contacto", en: "Contacted" },
  { value: "no_answer", es: "Sin respuesta", en: "No answer" },
  { value: "callback_requested", es: "Solicitó devolución de llamada", en: "Callback requested" },
  { value: "changes_requested", es: "Solicitó cambios", en: "Changes requested" },
  { value: "resolved", es: "Resuelto", en: "Resolved" },
  { value: "recorded", es: "Solo registrado", en: "Recorded only" },
];

const isContactType = (type: ActivityType) =>
  ["outbound_contact", "inbound_contact", "call", "unanswered_call", "external_message", "follow_up"].includes(type);

function localDateTime(value = new Date()) {
  const offset = value.getTimezoneOffset();
  return new Date(value.getTime() - offset * 60_000).toISOString().slice(0, 16);
}

function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function formatTime(value: string, lang: Lang) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? (lang === "es" ? "Fecha no disponible" : "Date unavailable")
    : format(date, "PP · p", { locale: lang === "es" ? es : enUS });
}

function initialDraft(): ActivityDraft {
  return { type: "outbound_contact", classification: "commercial", channel: "phone", outcome: "contacted", notes: "", occurredAt: localDateTime(), followupAttemptId: "" };
}

function activityTitle(type: ActivityType, lang: Lang) {
  return presets.find((preset) => preset.value === type)?.[lang] ?? (lang === "es" ? "Actividad" : "Activity");
}

function ActivityForm({
  lang, draft, setDraft, reason, setReason, correcting, onCancel, onSubmit, pending,
  followupAttempts,
}: {
  lang: Lang;
  draft: ActivityDraft;
  setDraft: (draft: ActivityDraft) => void;
  reason: string;
  setReason: (reason: string) => void;
  correcting: boolean;
  onCancel: () => void;
  onSubmit: () => void;
  pending: boolean;
  followupAttempts: NonNullable<ActivitiesResponse["followupAttempts"]>;
}) {
  const es = lang === "es";
  const contact = isContactType(draft.type);
  const updateType = (type: ActivityType) => {
    const preset = presets.find((item) => item.value === type);
    setDraft({
      ...draft,
      type,
      classification: preset?.classification ?? draft.classification,
      ...(type !== "follow_up" ? { followupAttemptId: "" } : {}),
      ...(["call", "unanswered_call"].includes(type) ? { channel: "phone" as Channel } : {}),
      ...(type === "unanswered_call" ? { outcome: "no_answer" as Outcome } : {}),
    });
  };
  const ready = draft.notes.trim().length >= 10 && draft.notes.trim().length <= 4000
    && !Number.isNaN(new Date(draft.occurredAt).getTime())
    && (!contact || (!!draft.channel && !!draft.outcome))
    && (!correcting || reason.trim().length >= 10);
  return (
    <div className="space-y-4">
      {correcting && <div className="space-y-2">
        <Label htmlFor="activity-correction-reason">{es ? "Motivo de la corrección" : "Why this correction is needed"}</Label>
        <Textarea id="activity-correction-reason" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder={es ? "Explica qué dato se corrige y por qué." : "Explain what is being corrected and why."} />
      </div>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="activity-type">{es ? "Actividad" : "Activity"}</Label>
          <Select value={draft.type} onValueChange={(value) => updateType(value as ActivityType)}>
            <SelectTrigger id="activity-type"><SelectValue /></SelectTrigger>
            <SelectContent>{presets.map((item) => <SelectItem key={item.value} value={item.value}>{item[lang]}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="activity-classification">{es ? "Clasificación" : "Classification"}</Label>
          <Select value={draft.classification} onValueChange={(value) => setDraft({ ...draft, classification: value as Classification })}>
            <SelectTrigger id="activity-classification"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="commercial">{es ? "Comercial" : "Commercial"}</SelectItem>
              <SelectItem value="customer_service">{es ? "Atención al cliente" : "Customer service"}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {contact && <>
          {draft.type === "follow_up" && followupAttempts.length > 0 && <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="activity-followup-attempt">{es ? "Vincular seguimiento existente (opcional)" : "Link existing follow-up (optional)"}</Label>
            <Select value={draft.followupAttemptId || "__none__"} onValueChange={(value) => {
              if (value === "__none__") {
                setDraft({ ...draft, followupAttemptId: "" });
                return;
              }
              const attempt = followupAttempts.find((item) => item.id === value);
              if (!attempt) return;
              const channel = (["phone", "email", "whatsapp", "other"] as string[]).includes(attempt.channel) ? attempt.channel as Channel : "other";
              const outcome = (outcomes.some((item) => item.value === attempt.outcome) ? attempt.outcome : "recorded") as Outcome;
              setDraft({ ...draft, followupAttemptId: attempt.id, channel, outcome });
            }}>
              <SelectTrigger id="activity-followup-attempt"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">{es ? "Sin vincular — esta nota no califica como seguimiento" : "Not linked — this note does not qualify as a follow-up"}</SelectItem>
                {followupAttempts.map((attempt) => <SelectItem key={attempt.id} value={attempt.id}>
                  {formatTime(attempt.createdAt, lang)} · {attempt.channel} · {attempt.outcome}{attempt.offerRevisionId ? ` · ${es ? "revisión" : "revision"} ${attempt.offerRevisionId.slice(0, 8)}` : ""}{attempt.evidenceReference ? ` · ${attempt.evidenceReference}` : ""}
                </SelectItem>)}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{es ? "Solo vincular evidencia existente permite asociar este registro al libro de seguimiento; una nota nueva no crea evidencia válida." : "Only linking existing evidence associates this record with the follow-up ledger; a new note does not create qualifying evidence."}</p>
          </div>}
          <div className="space-y-2">
            <Label htmlFor="activity-channel">{es ? "Canal" : "Channel"}</Label>
            <Select value={draft.channel} onValueChange={(value) => setDraft({ ...draft, channel: value as Channel })}>
              <SelectTrigger id="activity-channel"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="phone">{es ? "Teléfono" : "Phone"}</SelectItem>
                <SelectItem value="email">Email</SelectItem>
                <SelectItem value="whatsapp">WhatsApp</SelectItem>
                <SelectItem value="other">{es ? "Otro" : "Other"}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="activity-outcome">{es ? "Resultado" : "Outcome"}</Label>
            <Select value={draft.outcome} onValueChange={(value) => setDraft({ ...draft, outcome: value as Outcome })}>
              <SelectTrigger id="activity-outcome"><SelectValue /></SelectTrigger>
              <SelectContent>{outcomes.map((item) => <SelectItem key={item.value} value={item.value}>{item[lang]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </>}
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="activity-occurred-at">{es ? "Cuándo ocurrió" : "When it happened"}</Label>
          <Input id="activity-occurred-at" type="datetime-local" value={draft.occurredAt} onChange={(event) => setDraft({ ...draft, occurredAt: event.target.value })} />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="activity-notes">{es ? "Notas (10–4000 caracteres)" : "Notes (10–4000 characters)"}</Label>
        <Textarea id="activity-notes" value={draft.notes} maxLength={4000} rows={4} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} placeholder={es ? "Registra los hechos, sin asumir que un correo externo se envió desde Ruku Move." : "Record what happened; do not imply an external email was sent by Ruku Move."} />
        <p className="text-right text-xs text-muted-foreground">{draft.notes.trim().length}/4000</p>
      </div>
      <DialogFooter className="gap-2 sm:gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>{es ? "Cancelar" : "Cancel"}</Button>
        <Button type="button" onClick={onSubmit} disabled={!ready || pending}>
          {pending && <RefreshCw className="mr-2 h-4 w-4 animate-spin" />}
          {correcting ? (es ? "Guardar corrección" : "Save correction") : (es ? "Registrar actividad" : "Record activity")}
        </Button>
      </DialogFooter>
    </div>
  );
}

export function QuoteActivityWorkspace(props: Props) {
  const identity = useCurrentIdentity();
  return <ActivityWorkspace key={`${props.quoteId}:${JSON.stringify(identity.data)}`} {...props} />;
}

function ActivityWorkspace({ quoteId, lang, active, onNavigateToStage, compact, onOpenHistory, serviceId, serviceHistory }: Props) {
  const es = lang === "es";
  const queryClient = useQueryClient();
  const identity = useCurrentIdentity();
  const sectionId = useId();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [draft, setDraft] = useState<ActivityDraft>(initialDraft);
  const [editing, setEditing] = useState<ManualActivity | null>(null);
  const [voidTarget, setVoidTarget] = useState<ManualActivity | null>(null);
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState("");
  const requestKey = useRef("");
  const queryKey = [`/api/admin/quotes/${quoteId}/manual-activities`, JSON.stringify(identity.data)];
  const activityQuery = useQuery<ActivitiesResponse>({
    queryKey,
    enabled: !!quoteId && active,
    retry: false,
    refetchInterval: active ? 15_000 : false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/manual-activities`, { credentials: "include", headers: { Accept: "application/json" } });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message || (es ? "No se pudo cargar la actividad." : "Could not load activity."));
      return body;
    },
  });
  const effectivePermissions = identity.data?.isImpersonated
    ? identity.data.operatorAccess?.effectivePermissions || []
    : identity.data?.user?.effectivePermissions || [];
  const inboxAllowed = canReadCommunicationInbox(effectivePermissions);
  const postActivity = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/manual-activities`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ key: requestKey.current || (requestKey.current = newKey()), expectedCustomerId: activityQuery.data?.customerId ?? null, ...payload }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || (es ? "No se pudo guardar la actividad." : "Could not save activity."));
      return body;
    },
    onSuccess: () => {
      requestKey.current = "";
      setDialogOpen(false);
      setEditing(null);
      setVoidTarget(null);
      setDraft(initialDraft());
      setReason("");
      setFormError("");
      void queryClient.invalidateQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/timeline`] });
       void queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/final-review`] });
       if (serviceId) void queryClient.invalidateQueries({ queryKey: [`/api/admin/services/${serviceId}`] });
    },
    onError: (error: Error) => setFormError(error.message),
  });
  const data = activityQuery.data;
  const priorCustomer = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!data) return;
    if (priorCustomer.current !== undefined && priorCustomer.current !== data.customerId) {
      setDialogOpen(false); setEditing(null); setVoidTarget(null);
      setDraft(initialDraft()); setReason(""); setFormError(""); requestKey.current = "";
    }
    priorCustomer.current = data.customerId;
  }, [data?.customerId]);
  const rows = useMemo(() => [...(data?.activities ?? [])].filter(row => row.metadata.operation !== "void").sort((a, b) => {
    const time = new Date(b.metadata.occurredAt).getTime() - new Date(a.metadata.occurredAt).getTime();
    return Number.isFinite(time) ? time : 0;
  }), [data?.activities]);
  const openNew = () => { requestKey.current = ""; setEditing(null); setDraft(initialDraft()); setReason(""); setFormError(""); setDialogOpen(true); };
  const openCorrection = (item: ManualActivity) => {
    requestKey.current = "";
    setEditing(item);
    setDraft({
      type: item.metadata.type, classification: item.metadata.classification,
      channel: item.metadata.channel ?? "phone", outcome: item.metadata.outcome ?? "recorded",
        notes: item.metadata.notes, occurredAt: localDateTime(new Date(item.metadata.occurredAt)), followupAttemptId: item.metadata.followupAttemptId ?? "",
    });
    setReason("");
    setFormError("");
    setDialogOpen(true);
  };
  const submitRecord = () => {
    setFormError("");
    const activity = {
      ...draft,
      followupAttemptId: draft.type === "follow_up" && draft.followupAttemptId ? draft.followupAttemptId : undefined,
      notes: draft.notes.trim(),
      occurredAt: new Date(draft.occurredAt).toISOString(),
      ...(draft.type === "follow_up" && draft.followupAttemptId ? { followupAttemptId: draft.followupAttemptId } : {}),
      ...(!isContactType(draft.type) ? { channel: undefined, outcome: undefined } : {}),
    };
    if (editing) {
      postActivity.mutate({ operation: "correct", targetId: editing.id, reason: reason.trim(), activity });
    } else {
      postActivity.mutate({ operation: "record", activity });
    }
  };
  const submitVoid = () => {
    if (!voidTarget) return;
    postActivity.mutate({ operation: "void", targetId: voidTarget.id, reason: reason.trim() });
  };

  return (
    <div className="quote-activity-workspace col-span-full min-w-0 space-y-4">
      {compact ? <div className="space-y-3 rounded-xl border p-4">
        <OpportunityTimeline quoteId={quoteId} lang={lang} active={active} accessKey={JSON.stringify(identity.data)} compact />
        <div className="flex flex-wrap gap-2">
          {data?.canManage && !activityQuery.isError && <Button size="sm" variant="outline" onClick={openNew}>{es ? "Registrar actividad" : "Record activity"}</Button>}
          <Button size="sm" variant="ghost" onClick={onOpenHistory}>{es ? "Actividad e historial" : "Activity & history"}</Button>
        </div>
      </div> : <>
      <nav aria-label={es ? "Secciones de actividad" : "Activity sections"} className="flex flex-wrap gap-2 text-sm">
        {[
          ["working", es ? "Actividad y conversaciones" : "Activity & conversations"],
          ["documents", es ? "Fotos, archivos y documentos" : "Photos, files & documents"],
          ["manual", es ? "Registros manuales" : "Manual records"],
          ["timeline", es ? "Actividad e historial" : "Activity & history"],
        ].map(([key, label]) => <a key={key} href={`#${sectionId}-${key}`} className="inline-flex min-h-10 items-center rounded-md border bg-card px-3 py-2 underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-[#714e79]">{label}</a>)}
      </nav>
      <section id={`${sectionId}-working`} tabIndex={-1} className="quote-activity-section">
      <div className="quote-activity-working-area" data-testid="activity-working-area">
      <Card className="min-w-0 self-start border-[#4e2069]/15 bg-[#fffdfa] shadow-sm" data-testid="activity-recording">
        <CardHeader className="gap-3">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2 text-base sm:text-lg"><Plus className="h-5 w-5 shrink-0 text-[#714e79]" />{es ? "Registrar actividad" : "Record activity"}</CardTitle>
            <CardDescription className="mt-1 max-w-2xl leading-relaxed">
              {es ? "Registra llamadas, mensajes externos u otros hechos de esta cotización." : "Record calls, external messages, or other events for this quote."}
            </CardDescription>
          </div>
          {data?.canManage && <Button onClick={openNew} className="shrink-0"><Plus className="mr-2 h-4 w-4" />{es ? "Registrar actividad" : "Record activity"}</Button>}
        </CardHeader>
        <CardContent>
          <div className="mb-4 flex items-start gap-2 rounded-lg border border-[#d8c99e] bg-[#faf5e5] px-3 py-2.5 text-sm text-[#65572f]">
              <CircleHelp className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{es ? "Un registro manual no envía correos ni WhatsApp, no cambia etapas ni acredita por sí solo el seguimiento. Para enviar un correo, usa la bandeja." : "A manual record does not send email or WhatsApp, change stages, or qualify as follow-up by itself. To send email, use the inbox."}</p>
          </div>
          {activityQuery.isLoading ? <div aria-label={es ? "Cargando actividad" : "Loading activity"} className="space-y-4 py-2">
            {[0, 1, 2].map((item) => <div key={item} className="flex gap-3"><div className="h-8 w-8 animate-pulse rounded-full bg-[#e9e1e8]" /><div className="flex-1 space-y-2"><div className="h-4 w-2/5 animate-pulse rounded bg-[#e9e1e8]" /><div className="h-3 w-4/5 animate-pulse rounded bg-[#f0eaef]" /></div></div>)}
          </div> : activityQuery.isError ? <div role="alert" className="rounded-xl border border-[#e7c5bd] bg-[#fbefeb] p-4 text-sm text-[#713b33]">
            <div className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><p className="min-w-0 flex-1">{activityQuery.error instanceof Error ? activityQuery.error.message : (es ? "No se pudo cargar la actividad." : "Could not load activity.")}</p></div>
            <Button className="mt-3" variant="outline" size="sm" onClick={() => void activityQuery.refetch()}>{es ? "Reintentar" : "Retry"}</Button>
          </div> : <>
            {!data?.canManage && <div className="mb-3 rounded-lg border border-[#d9ced9] bg-[#faf7f8] px-3 py-2 text-sm text-[#625765]"><ShieldCheck className="mr-2 inline h-4 w-4" />{es ? "Vista de solo lectura: tu acceso actual no permite registrar cambios." : "Read-only view: your current access does not allow recording changes."}</div>}
            {data?.canManage && <div className="border-t border-[#e8e0e8] pt-4">
              <p className="text-sm text-[#625765]">{es ? "Las decisiones comerciales se realizan en el espacio de etapa y revisión." : "Make commercial decisions in the stage and review workspace."}</p>
              <Button type="button" variant="outline" size="sm" className="mt-2 h-auto whitespace-normal text-left" onClick={onNavigateToStage}><Check className="mr-2 h-4 w-4 shrink-0" />{es ? "Abrir etapa" : "Open stage"}</Button>
            </div>}
          </>}
        </CardContent>
      </Card>

      <section aria-label={es ? "Conversaciones del cliente" : "Customer conversations"} className="min-w-0" data-testid="activity-inbox">
        {activityQuery.isLoading || identity.isLoading ? <div className="workspace-skeleton h-52 animate-pulse rounded-xl" /> : activityQuery.isError ? <p role="alert">{es ? "No se pudo verificar el cliente; la bandeja no se abrirá." : "The customer could not be verified; the inbox will not open."}</p> : !data?.customerId ? <Card className="border-dashed border-[#cfc3d1] bg-[#faf7f8]">
          <CardContent className="flex min-h-48 flex-col items-center justify-center px-5 py-8 text-center">
            <Mail className="h-8 w-8 text-[#745c7b]" />
            <h2 className="mt-3 font-semibold text-[#443747]">{es ? "No hay un cliente vinculado" : "No linked customer"}</h2>
            <p className="mt-1 max-w-lg text-sm text-[#776a79]">{es ? "No encontramos una identidad de cliente canónica para esta cotización. No se mostrarán conversaciones generales. Esto solo afecta las conversaciones; el expediente y el historial se consultan por separado abajo." : "A canonical customer identity could not be resolved for this quote. General conversations will not be shown. This only affects conversations; the dossier and history remain independently available below."}</p>
          </CardContent>
        </Card> : identity.isError || !inboxAllowed ? <Card className="border-[#d9ced9] bg-[#faf7f8]">
          <CardContent className="flex min-h-40 items-start gap-3 p-5 text-sm text-[#625765]">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#745c7b]" />
            <div><h2 className="font-semibold text-[#443747]">{es ? "Acceso a conversaciones no disponible" : "Conversation access unavailable"}</h2><p className="mt-1">{es ? "Tu acceso actual no permite leer la bandeja de comunicaciones." : "Your current access does not allow reading the communications inbox."}</p></div>
          </CardContent>
        </Card> : <div className="min-w-0" key={`${quoteId}:${data.customerId}:${JSON.stringify(identity.data)}`}>
          <EmailInbox scope={{ customerContextQuoteId: quoteId, customerId: data.customerId }} embedded active={active} />
        </div>}
      </section>
      </div>
      </section>

      <section id={`${sectionId}-documents`} tabIndex={-1} className="quote-activity-section min-w-0" data-testid="activity-documents">
        <SharedDossier quoteId={quoteId} accessKey={JSON.stringify(identity.data)} serviceId={serviceId} lang={lang} active={active && identity.isSuccess} section="history" />
      </section>

      <details id={`${sectionId}-manual`} className="quote-activity-section min-w-0 rounded-xl border bg-card p-4" data-testid="activity-manual-history">
        <summary className="cursor-pointer font-semibold">{es ? "Gestionar registros manuales" : "Manage manual records"} ({rows.length})</summary>
        <p className="my-3 text-sm text-muted-foreground">{es ? "Consulta, corrige o anula registros sin eliminar la evidencia original. El historial completo está abajo." : "Review, correct, or void records without deleting original evidence. Full history is below."}</p>
            {activityQuery.isError ? <p role="alert">{es ? "Los registros manuales no se pudieron consultar. Reintenta en Registrar actividad; esto no indica que estén vacíos." : "Manual records could not be retrieved. Retry in Record activity; this does not mean they are empty."}</p> : rows.length === 0 ? <div className="flex min-h-36 flex-col items-center justify-center rounded-xl border border-dashed border-[#d9ced9] bg-[#faf7f8] px-5 py-7 text-center">
              <CalendarClock className="h-8 w-8 text-[#745c7b]" />
              <p className="mt-3 font-semibold text-[#443747]">{es ? "Aún no hay registros manuales" : "No manual records yet"}</p>
              <p className="mt-1 max-w-md text-sm text-[#776a79]">{es ? "Registra una conversación o un evento ocurrido fuera de Ruku Move para conservar su evidencia." : "Record an interaction or event that happened outside Ruku Move to preserve its evidence."}</p>
            </div> : <ol className="space-y-0">
              {rows.map((item, index) => {
                const meta = item.metadata;
                const isContact = isContactType(meta.type);
                return <li key={item.id} className="relative pl-10 sm:pl-12" data-testid={`manual-activity-${item.id}`}>
                  {index < rows.length - 1 && <span aria-hidden="true" className="absolute bottom-0 left-[15px] top-8 w-px bg-[#e4dce4] sm:left-[17px]" />}
                  <span className="absolute left-0 top-1 grid h-8 w-8 place-items-center rounded-full border border-[#d9ced9] bg-[#fbf8fb] text-[#725d78] sm:h-9 sm:w-9"><Mail className="h-4 w-4" /></span>
                  <article className={`pb-5 ${index === rows.length - 1 ? "pb-1" : ""}`}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="break-words text-sm font-semibold text-[#342b36] sm:text-[15px]">{activityTitle(meta.type, lang)}</h3>
                      <Badge variant="outline" className="border-[#d7b4a2] bg-[#f7e8dd] text-[#75452d]">{meta.classification === "commercial" ? (es ? "Comercial" : "Commercial") : (es ? "Atención al cliente" : "Customer service")}</Badge>
                      {item.state !== "active" && <Badge variant="outline" className={item.state === "superseded" ? "border-[#d8c99e] bg-[#f5efd9] text-[#70602e]" : "border-[#e7c5bd] bg-[#fbefeb] text-[#713b33]"}>{item.state === "superseded" ? (es ? "Sustituido" : "Superseded") : (es ? "Anulado" : "Voided")}</Badge>}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#706672]">
                      <span>{es ? "Ocurrió" : "Occurred"} <time dateTime={meta.occurredAt}>{formatTime(meta.occurredAt, lang)}</time></span>
                      {isContact && meta.channel && <><span aria-hidden="true">·</span><span>{meta.channel}</span></>}
                    </div>
                    <p className="mt-1 text-xs text-[#8a808c]">{es ? "Detalle completo, autor y hora de captura en la línea de tiempo." : "Full details, author, and recording time are in the unified timeline."}</p>
                    {item.state === "active" && data?.canManage && <div className="mt-2 flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={() => openCorrection(item)}><RotateCcw className="mr-1.5 h-3.5 w-3.5" />{es ? "Corregir" : "Correct"}</Button>
                      <Button type="button" size="sm" variant="ghost" className="text-[#713b33] hover:bg-[#fbefeb]" onClick={() => { requestKey.current = ""; setVoidTarget(item); setReason(""); setFormError(""); }}><Undo2 className="mr-1.5 h-3.5 w-3.5" />{es ? "Anular" : "Void"}</Button>
                    </div>}
                  </article>
                </li>;
              })}
            </ol>}
      </details>
      <section id={`${sectionId}-timeline`} tabIndex={-1} className="quote-activity-section min-w-0" data-testid="activity-final-timeline">
        <OpportunityTimeline quoteId={quoteId} lang={lang} active={active} accessKey={JSON.stringify(identity.data)} fallback={serviceHistory} />
      </section>
      </>}

      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!postActivity.isPending) setDialogOpen(open); }}>
        <DialogContent className="max-h-[92dvh] w-[calc(100%-1rem)] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? (es ? "Corregir actividad" : "Correct activity") : (es ? "Registrar actividad" : "Record activity")}</DialogTitle>
            <DialogDescription>{es ? "El registro original se conservará en el historial con autor y hora de captura." : "The original record will remain in history with its author and recording time."}</DialogDescription>
          </DialogHeader>
          {formError && <div role="alert" className="rounded-md border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">{formError}</div>}
          <ActivityForm lang={lang} draft={draft} setDraft={setDraft} reason={reason} setReason={setReason} correcting={!!editing} onCancel={() => setDialogOpen(false)} onSubmit={submitRecord} pending={postActivity.isPending} followupAttempts={data?.followupAttempts ?? []} />
        </DialogContent>
      </Dialog>

      <Dialog open={!!voidTarget} onOpenChange={(open) => { if (!open && !postActivity.isPending) setVoidTarget(null); }}>
        <DialogContent className="w-[calc(100%-1rem)] max-w-lg">
          <DialogHeader>
            <DialogTitle>{es ? "Anular este registro" : "Void this record"}</DialogTitle>
            <DialogDescription>{es ? "El registro original no se eliminará. Indica por qué deja de ser válido." : "The original record will not be deleted. Explain why it is no longer valid."}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2"><Label htmlFor="activity-void-reason">{es ? "Motivo" : "Reason"}</Label><Textarea id="activity-void-reason" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} /></div>
          {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setVoidTarget(null)}>{es ? "Cancelar" : "Cancel"}</Button>
            <Button variant="destructive" onClick={submitVoid} disabled={reason.trim().length < 10 || postActivity.isPending}>{es ? "Confirmar anulación" : "Confirm void"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

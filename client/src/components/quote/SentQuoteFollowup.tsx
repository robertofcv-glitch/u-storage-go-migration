import { PlatformSelect } from "@/components/ui/platform-select";
import { formatAmount } from "@shared/numberPresentation";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, FileText, Mail, MessageCircle, RefreshCw, Send, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CommercialActionGuidance, CommercialFieldError } from "./CommercialActionGuidance";
import { SentQuoteSettlement, type SettlementData } from "@/components/quote/SentQuoteSettlement";
import { formatAppointment, resolveLocalTime, type Disambiguation } from "@shared/cityTime";

type Lang = "es" | "en";
type Reminder = {
  id: string; offerRevisionId: string; channel: "email" | "manual_whatsapp";
  status: string; createdAt: string; providerId?: string | null; safeError?: string | null; manualUrl?: string;
};
type Finance = {
  offer?: { id: string; amount: string; currency: string; deadline?: string | null; version?: number | null; snapshot?: Record<string, unknown> | null } | null;
  deadline?: string | null; timezone?: string; received?: string; verified?: string; balance?: string;
  payable?: boolean; paymentRequestStatus?: string; providerReversals?: boolean; additionalFundsReviewRequired?: boolean;
  paymentLinkIncluded?: boolean;
  confirmation?: SettlementData["finance"]["confirmation"];
  exceptions?: Array<{ id: string; status?: string; exception?: string; amount?: string; currency?: string; reference?: string }>;
  receipts?: Array<{ id: string; source?: string; status?: string; amount?: string; currency?: string; reference?: string; evidenceReference?: string; effectiveAt?: string; createdAt?: string; providerManaged?: boolean }>;
  followups?: Array<{ id: string; offerRevisionId?: string; channel: string; outcome: string; evidenceReference?: string; createdAt: string }>;
  canOperate?: boolean; canVerify?: boolean;
};
type FollowupData = SettlementData & {
  finance: Finance & SettlementData["finance"];
  acknowledgment: { acceptedAt: string; offerRevisionId: string } | null;
  sendEvidence: { currentSend: boolean; providerEvidence: {
    offerRevisionId?: string; revisionId?: string; amount?: string | number; currency?: string; messageId?: string;
  } | null; acceptedAt?: string | null } | null;
  lastProviderEvidence: { type: string; reason?: string | null; evidenceReference?: string | null; createdAt: string } | null;
  reminders: Reminder[];
  toku: { links: Array<{ id: string; offerRevisionId: string; status: string; providerState?: string | null }>; events: Array<{ eventId: string; eventType: string; state: string; safeError?: string | null; receivedAt: string }>; blocked: boolean };
  canOperate: boolean; canRecover: boolean; emailReady: boolean;
};
type ReminderPreview = {
  blocked: boolean;
  channel: "email" | "manual_whatsapp";
  offerVersion: number | string | null;
  subject: string;
  body: string;
  recipient: string;
  expiresAt: string | null;
  notice: string | null;
};

const tx = (lang: Lang, es: string, en: string) => lang === "es" ? es : en;
const money = (value?: string | null, currency = "MXN") => value == null || value === "" || !Number.isFinite(Number(value))
  ? "—" : `${formatAmount(value, "en-US")} ${currency}`;
const stateLabel = (lang: Lang, state: string) => ({
  queued: tx(lang, "En cola", "Queued"),
  provider_accepted: tx(lang, "Aceptado por proveedor", "Provider accepted"),
  delivered: tx(lang, "Entregado", "Delivered"),
  failed: tx(lang, "Fallido", "Failed"),
  ambiguous: tx(lang, "Resultado ambiguo", "Ambiguous"),
  suppressed: tx(lang, "Suprimido", "Suppressed"),
  manual_share_only: tx(lang, "Compartir manualmente", "Manual share only"),
  sending: tx(lang, "Resultado ambiguo", "Ambiguous"),
}[state] || humanStatus(state));
const humanStatus = (state?: string | null) => state
  ? state.replaceAll("_", " ").replaceAll("-", " ").replace(/\b\w/g, letter => letter.toUpperCase())
  : "—";
const safeStatusMessage = (lang: Lang, value?: string | null) => {
  if (!value) return "";
  const safeMessages: Record<string, [string, string]> = {
    in_progress_or_interrupted: ["En curso o interrumpido", "In progress or interrupted"],
    dispatch_in_progress_or_interrupted_do_not_resend: ["El envío sigue en curso o fue interrumpido. No lo vuelvas a enviar; espera la actualización del estado.", "Dispatch is in progress or was interrupted. Do not resend; wait for its status to update."],
    funds_recorded_review_before_contact: ["Hay fondos registrados. Revisa la evidencia antes de volver a contactar.", "Funds are recorded. Review the evidence before contacting the customer again."],
    expired_or_deactivated_payment_cta: ["La acción de pago venció o fue desactivada.", "The payment action expired or was deactivated."],
    provider_payment_readiness_unavailable: ["La disponibilidad del proveedor de pagos no se pudo confirmar.", "Payment provider readiness could not be confirmed."],
  };
  if (safeMessages[value]) return tx(lang, ...safeMessages[value]);
  if (/^[a-z0-9_]+$/i.test(value) && value.includes("_")) {
    return tx(lang, "Detalle del proveedor no disponible.", "Provider detail is unavailable.");
  }
  return humanStatus(value);
};
const localizedStatus = (lang: Lang, value?: string | null) => {
  if (!value) return "—";
  const labels: Record<string, [string, string]> = {
    bank_transfer: ["Transferencia bancaria", "Bank transfer"],
    external_other: ["Otro externo", "Other external"],
    toku_declaration: ["Declaración de Toku", "Toku declaration"],
    toku_provider: ["Toku · evidencia autenticada", "Toku · authenticated evidence"],
    awaiting_validation: ["Pendiente de validación", "Awaiting validation"],
    reconciliation: ["Requiere conciliación", "Reconciliation required"],
    phone: ["Teléfono", "Phone"],
    email: ["Correo", "Email"],
    whatsapp: ["WhatsApp", "WhatsApp"],
    sms: ["SMS", "SMS"],
    no_response: ["Sin respuesta", "No response"],
    contacted: ["Contactado", "Contacted"],
    declined: ["Rechazado", "Declined"],
    postponed: ["Pospuesto", "Postponed"],
    pending: ["Pendiente", "Pending"],
    verified: ["Verificado", "Verified"],
    open: ["Abierta", "Open"],
    duplicate_replay: ["Duplicado", "Duplicate replay"],
  };
  return labels[value.toLowerCase()] ? tx(lang, ...labels[value.toLowerCase()]) : humanStatus(value);
};
const request = async (path: string, body?: Record<string, unknown>) => {
  const response = await fetch(path, {
    method: body ? "POST" : "GET", credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || `Request failed (${response.status})`);
  return response.json();
};
const amountTotal = (rows: Array<{ amount?: string; currency?: string; status?: string }> | undefined, include: (row: { amount?: string; currency?: string; status?: string }) => boolean, currency: string) => {
  if (!rows) return null;
  const pending = rows.filter(include);
  if (pending.some(row => row.amount == null || row.amount === "" || !Number.isFinite(Number(row.amount)) || row.currency !== currency)) return null;
  return pending.reduce((sum, row) => sum + Number(row.amount), 0);
};

export function SentQuoteFollowup({ quoteId, lang, onOpenFinance, advancedWithoutSending = false }: {
  quoteId: string; lang: Lang; onOpenFinance?: () => void;
  /** Administrative Enviada placement: never claim an email or payment link was delivered. */
  advancedWithoutSending?: boolean;
}) {
  const cache = useQueryClient();
  const path = `/api/admin/quotes/${quoteId}/sent-followup`;
  const financePath = `/api/admin/quotes/${quoteId}/finance`;
  const key = [path];
  const [channel, setChannel] = useState<"email" | "manual_whatsapp">("email");
  const [preview, setPreview] = useState<{ payload: ReminderPreview; quoteId: string; revisionId: string; version: number | null; channel: "email" | "manual_whatsapp"; dataUpdatedAt: number } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [receipt, setReceipt] = useState({ source: "bank_transfer", amount: "", currency: "MXN", effectiveAt: "", reference: "", evidenceReference: "" });
  const [contact, setContact] = useState({ channel: "phone", outcome: "", evidenceReference: "" });
  const [recoveryReason, setRecoveryReason] = useState<Record<string, string>>({});
  const [storedEventId, setStoredEventId] = useState("");
  const [storedEventReason, setStoredEventReason] = useState("");
  const [manualUrls, setManualUrls] = useState<Record<string, string>>({});
  const [dispatching, setDispatching] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<Record<string, string>>({});
  const finance = useQuery<FollowupData>({
    queryKey: key, queryFn: () => request(path), enabled: !!quoteId,
    refetchInterval: 15000, refetchIntervalInBackground: false,
  });

  useEffect(() => {
    setChannel("email");
    setPreview(null);
    setPreviewLoading(false);
    setReceipt({ source: "bank_transfer", amount: "", currency: "MXN", effectiveAt: "", reference: "", evidenceReference: "" });
    setContact({ channel: "phone", outcome: "", evidenceReference: "" });
    setRecoveryReason({});
    setStoredEventId("");
    setStoredEventReason("");
    setManualUrls({});
    setDispatching(false);
    setError("");
    attempt.current = {};
  }, [quoteId]);
  useEffect(() => {
    if (finance.data?.canOperate === false) {
      setReceipt({ source: "bank_transfer", amount: "", currency: "MXN", effectiveAt: "", reference: "", evidenceReference: "" });
      setContact({ channel: "phone", outcome: "", evidenceReference: "" });
      setManualUrls({});
      setStoredEventId("");
      setStoredEventReason("");
    }
  }, [finance.data?.canOperate]);
  useEffect(() => {
    const dto = finance.data?.finance;
    const fundsPresent = Number(dto?.received || 0) > 0 || Number(dto?.verified || 0) > 0 || !!dto?.receipts?.length;
    if (fundsPresent) setManualUrls({});
  }, [finance.data?.finance?.received, finance.data?.finance?.verified, finance.data?.finance?.receipts?.length]);

  const refresh = async () => Promise.all([
    cache.invalidateQueries({ queryKey: key }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/finance`] }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/commercial`] }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/history`] }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
  ]);
  const operation = useMutation({
    mutationFn: (payload: Record<string, unknown>) => request(
      ["receipt", "followup"].includes(String(payload.action)) ? financePath : path,
      payload,
    ),
    onSuccess: async () => { setError(""); await refresh(); },
    onError: (cause) => setError((cause as Error).message),
  });
  const ensureKey = (signature: string) => attempt.current[signature] || (attempt.current[signature] = crypto.randomUUID());
  const data = finance.data;
  const currentOffer = data?.finance?.offer;
  const canOperate = data?.canOperate === true;
  const currency = currentOffer?.currency || receipt.currency || "MXN";
  const deadline = data?.finance?.deadline || currentOffer?.deadline || null;
  const previewIsCurrent = !!preview && preview.quoteId === quoteId && preview.revisionId === currentOffer?.id
    && preview.version === (currentOffer?.version ?? null) && preview.channel === channel
    && preview.dataUpdatedAt === finance.dataUpdatedAt && !finance.isFetching
    && String(preview.payload.offerVersion ?? "") === String(currentOffer?.version ?? "");
  useEffect(() => {
    if (preview && (preview.quoteId !== quoteId || preview.revisionId !== currentOffer?.id
      || preview.version !== (currentOffer?.version ?? null) || preview.channel !== channel
      || preview.dataUpdatedAt !== finance.dataUpdatedAt)) setPreview(null);
  }, [preview, quoteId, currentOffer?.id, currentOffer?.version, channel, finance.dataUpdatedAt]);
  const expired = deadline ? new Date(deadline).getTime() <= Date.now() : false;
  const [receiptDisambiguation, setReceiptDisambiguation] = useState("");
  const financialZone = data?.finance?.timezone || "";
  const date = (value?: string | null) => formatAppointment(value, { timezone: financialZone }, lang);
  const effectiveInstant = (() => {
    try { return resolveLocalTime(receipt.effectiveAt, financialZone, (receiptDisambiguation || undefined) as Disambiguation | undefined); }
    catch { return null; }
  })();
  const receiptValid = /^\d+(\.\d{1,2})?$/.test(receipt.amount) && Number(receipt.amount) > 0
    && /^[A-Z]{3}$/.test(receipt.currency) && !!effectiveInstant && !!receipt.reference.trim() && !!receipt.evidenceReference.trim();
  const submitReceipt = () => {
    if (!currentOffer || !receiptValid) return;
    const fields = {
      action: "receipt", source: receipt.source, offerRevisionId: currentOffer.id, amount: receipt.amount,
      currency: receipt.currency, effectiveAt: effectiveInstant!.toISOString(),
      reference: receipt.reference.trim(), evidenceReference: receipt.evidenceReference.trim(),
      transactionFee: "0", feeEvidence: "",
    };
    const signature = JSON.stringify(fields);
    operation.mutate({ ...fields, key: ensureKey(signature) });
  };
  const sendReminder = async () => {
    if (!currentOffer || !data?.canOperate || !previewIsCurrent || preview?.payload.blocked) return;
    const queuedFields = { action: "reminder", offerRevisionId: currentOffer.id, channel };
    const signature = JSON.stringify(queuedFields);
    const idempotencyKey = ensureKey(signature);
    try {
      setDispatching(true);
      setError("");
      const queued = await request(path, { ...queuedFields, key: idempotencyKey }) as Reminder;
      await refresh();
      if (queued?.id) {
        const dispatched = await request(path, { action: "dispatch", reminderId: queued.id });
        if (dispatched?.manualUrl) setManualUrls(current => ({ ...current, [queued.id]: dispatched.manualUrl }));
      }
      delete attempt.current[signature];
      setPreview(null);
      await refresh();
    } catch (cause) {
      setError((cause as Error).message);
      await refresh();
    } finally { setDispatching(false); }
  };
  const dispatchQueued = async (reminderId: string) => {
    try {
      setError("");
      setDispatching(true);
      const dispatched = await request(path, { action: "dispatch", reminderId });
      if (dispatched?.manualUrl) setManualUrls(current => ({ ...current, [reminderId]: dispatched.manualUrl }));
      await refresh();
    } catch (cause) { setError((cause as Error).message); await refresh(); }
    finally { setDispatching(false); }
  };
  const makePreview = async () => {
    if (!currentOffer || !canOperate || finance.isFetching) return;
    setPreviewLoading(true);
    setError("");
    const dataUpdatedAt = finance.dataUpdatedAt;
    try {
      const payload = await request(path, { action: "preview", offerRevisionId: currentOffer.id, channel }) as ReminderPreview;
      const latestUpdatedAt = cache.getQueryState(key)?.dataUpdatedAt ?? 0;
      if (latestUpdatedAt !== dataUpdatedAt || payload.channel !== channel
        || String(payload.offerVersion ?? "") !== String(currentOffer.version ?? "")) {
        setPreview(null);
        setError(tx(lang, "La oferta cambió o la vista previa no coincide. Vuelve a actualizarla antes de enviar.", "The offer changed or the preview does not match. Refresh the preview before sending."));
        return;
      }
      setPreview({ payload, quoteId, revisionId: currentOffer.id, version: currentOffer.version ?? null, channel, dataUpdatedAt });
    } catch (cause) {
      setError((cause as Error).message);
      setPreview(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  if (finance.isLoading) return <Card className="overflow-hidden border-[#4e2069]/20 bg-[#fffdfa]">
    <CardContent className="space-y-3 p-5" aria-label={tx(lang, "Cargando seguimiento", "Loading follow-up")}>
      <div className="h-5 w-48 animate-pulse rounded bg-[#eee6f0]" />
      <div className="grid gap-3 sm:grid-cols-2"><div className="h-24 animate-pulse rounded-xl bg-[#f7f1f8]" /><div className="h-24 animate-pulse rounded-xl bg-[#f7f1f8]" /></div>
      <div className="h-32 animate-pulse rounded-xl bg-[#f7f1f8]" />
    </CardContent>
  </Card>;
  if (finance.isError || !data) return <Card className="border-[#e6b4ac] bg-[#fff8f6]">
    <CardContent className="flex flex-wrap items-center justify-between gap-3 p-5">
      <p role="alert" className="text-sm text-[#8e352c]">{tx(lang, "No se pudo verificar el seguimiento ni el estado financiero. No se muestra como impago o verificado.", "Follow-up and finance status could not be verified. It is not shown as unpaid or verified.")}</p>
      <Button variant="outline" onClick={() => finance.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{tx(lang, "Reintentar", "Retry")}</Button>
    </CardContent>
  </Card>;
  const moneyVerified = data.finance.verified == null ? "—" : money(data.finance.verified, currency);
  const received = data.finance.received == null ? "—" : money(data.finance.received, currency);
  const balance = data.finance.balance == null ? "—" : money(data.finance.balance, currency);
  const providerEvents = data.toku?.events || [];
  const hasTokuEvidence = !!data.toku?.links?.length || !!providerEvents.length
    || !!data.finance.receipts?.some(row => row.providerManaged || row.source?.toLowerCase().startsWith("toku"));
  const fundsPresent = Number(data.finance.received || 0) > 0 || Number(data.finance.verified || 0) > 0 || !!data.finance.receipts?.length;
  const canShareManualUrl = canOperate && !fundsPresent && !finance.isFetching;
  const pendingReceiptTotal = amountTotal(data.finance.receipts, row => !["verified", "duplicate_replay"].includes(String(row.status || "").toLowerCase()), currency);
  const isOpenException = (row: { status?: string }) => !["resolved", "reconciled", "closed", "verified"].includes(String(row.status || "").toLowerCase());
  const pendingExceptions = data.finance.exceptions?.filter(isOpenException);
  const exceptionTotal = amountTotal(data.finance.exceptions, isOpenException, currency);
  const statusTone = (status: string) => ["delivered", "provider_accepted"].includes(status)
    ? "border-[#b7d8c5] bg-[#edf7f1] text-[#28513b]"
    : ["failed", "ambiguous"].includes(status) ? "border-[#e6b4ac] bg-[#fff3f0] text-[#8e352c]" : "border-[#d9d0df] bg-white text-[#514657]";
  return <Card id="sent-quote-followup" className="overflow-hidden border-[#4e2069]/20 bg-[#fffdfa] shadow-sm" data-testid="sent-quote-followup">
    <CardHeader className="border-b border-[#4e2069]/10 bg-[#f7f1f8]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-[11px] font-bold uppercase tracking-[.18em] text-[#ff6c00]">{tx(lang, "Seguimiento de oferta", "Offer follow-up")}</p>
          <CardTitle className="mt-1 text-[#24152e]">{advancedWithoutSending
            ? tx(lang, "Avanzada sin enviar · control de respuesta", "Advanced without sending · response control")
            : tx(lang, "Oferta enviada · control de respuesta", "Sent offer · response control")}</CardTitle>
          <CardDescription className="mt-1">{tx(lang, "La entrega, la aceptación y el dinero son evidencias distintas.", "Delivery, acceptance, and funds are separate evidence.")}</CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={() => onOpenFinance?.()}>{tx(lang, "Abrir finanzas", "Open finance")}</Button>
      </div>
    </CardHeader>
    <CardContent className="space-y-5 p-4 sm:p-5">
      {error && <div role="alert" className="rounded-lg border border-[#e6b4ac] bg-[#fff3f0] p-3 text-sm text-[#8e352c]">{error}</div>}
      <SentQuoteSettlement key={quoteId} quoteId={quoteId} lang={lang} data={data} refresh={refresh}
        sendVerified={!advancedWithoutSending && data.sendEvidence?.currentSend === true} />
      {advancedWithoutSending && <p role="note" data-testid="sent-followup-not-sent" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        {tx(lang, "Avance administrativo: no hay correo enviado al cliente ni liga de pago entregada registrados. Este seguimiento no acredita entrega, pago ni aceptación.", "Administrative move: no customer email send or delivered payment link is recorded. This follow-up does not establish delivery, payment or acceptance.")}
      </p>}
      {!advancedWithoutSending && currentOffer && data.finance.paymentLinkIncluded === false && <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
        {tx(lang, "Esta revisión se envió sin enlace de pago. El correo y PDF originales se conservan. Para incluir un enlace después, usa la reapertura controlada y prepara una nueva revisión autorizada; vincularlo a este envío histórico no está permitido. No se enviará nada automáticamente.", "This revision was sent without a payment link. The original email and PDF are retained. Use controlled reopening and prepare an authorized new revision to include a link later; binding to this historical send is not supported. Nothing is sent automatically.")}
      </p>}
      <section className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg bg-[#f7f1f8] px-3 py-2 text-xs text-[#514657]" aria-label={tx(lang, "Resumen financiero", "Finance summary")}>
        <span>{tx(lang, "Vencimiento", "Deadline")}: <b className={expired ? "text-[#8e352c]" : "text-[#351d3d]"}>{date(deadline)}</b> · {data.finance.timezone || "UTC"}</span>
        <span>{tx(lang, "Recibido", "Received")}: <b>{received}</b></span>
        <span>{tx(lang, "Verificado", "Verified")}: <b>{moneyVerified}</b></span>
        <span>{tx(lang, "Saldo", "Balance")}: <b>{balance}</b></span>
      </section>

      {expired && <div role="note" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{tx(lang, "La oferta venció. No hay acción activa de pago. Puedes registrar evidencia recibida o compartir un mensaje solo para contacto; para una nueva oferta usa la reapertura controlada y una nueva revisión. Los fondos permanecen bloqueados hasta conciliación.", "This offer has expired. No active payment action is available. You may record received evidence or share a contact-only message; use guarded reopening and a new review for a new offer. Funds remain blocked pending reconciliation.")}</div>}

      <section className="space-y-3 rounded-xl border border-[#e5dfe8] bg-white p-4">
        <div className="flex items-start gap-2"><Send className="mt-0.5 h-4 w-4 text-[#ff6c00]" /><div><h3 className="font-semibold text-[#24152e]">{tx(lang, "Contacto deliberado", "Deliberate contact")}</h3><p className="text-xs text-[#6d6075]">{tx(lang, "Revisa el mensaje exacto de esta revisión antes de crear el envío.", "Review the exact message for this revision before creating the send.")}</p></div></div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1"><Label>{tx(lang, "Canal", "Channel")}</Label><PlatformSelect className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={channel} onChange={event => { setChannel(event.target.value as "email" | "manual_whatsapp"); setPreview(null); }}><option value="email" disabled={!data.emailReady}>Email</option><option value="manual_whatsapp">WhatsApp · {tx(lang, "compartir manualmente", "manual share")}</option></PlatformSelect></div>
          <Button variant="outline" disabled={!canOperate || !currentOffer?.id || previewLoading || finance.isFetching} onClick={makePreview}>{previewLoading ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}{tx(lang, "Vista previa", "Preview message")}</Button>
        </div>
        {!data.emailReady && channel === "email" && <p className="text-xs text-[#8e352c]">{tx(lang, "El correo no está disponible: falta una configuración de envío aprobada.", "Email is unavailable because an approved sending mailbox is not ready.")}</p>}
        {!canOperate && <p className="text-xs text-[#6d6075]">{tx(lang, "Operación no disponible; consulta permisos o estado de la cotización.", "Operation unavailable; check permissions or quote status.")}</p>}
        {channel === "manual_whatsapp" && <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-950">{tx(lang, "WhatsApp se comparte manualmente. Crear o abrir un enlace no demuestra que el mensaje se haya enviado, entregado ni leído.", "WhatsApp is shared manually. Creating or opening a link is not proof that a message was sent, delivered, or read.")}</p>}
        {preview && previewIsCurrent && <div className="space-y-3 rounded-lg border border-[#d9d0df] bg-[#fbf9fc] p-3" data-testid="sent-followup-preview" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold text-[#351d3d]">{tx(lang, "Mensaje exacto · revisión", "Exact message · revision")} v{String(preview.payload.offerVersion)}</h4><span className="font-mono text-[11px] text-[#6d6075]">{currentOffer?.id}</span></div>
          <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
            <dt className="font-semibold text-[#6d6075]">{tx(lang, "Destinatario", "Recipient")}</dt><dd className="break-all text-[#351d3d]">{preview.payload.recipient || "—"}</dd>
            {preview.payload.subject && <><dt className="font-semibold text-[#6d6075]">{tx(lang, "Asunto", "Subject")}</dt><dd className="text-[#351d3d]">{preview.payload.subject}</dd></>}
            {preview.payload.expiresAt && <><dt className="font-semibold text-[#6d6075]">{tx(lang, "Vigente hasta", "Expires")}</dt><dd className="text-[#351d3d]">{date(preview.payload.expiresAt)}</dd></>}
          </dl>
          <div className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-[#e5dfe8] bg-white p-3 text-sm text-[#351d3d]" data-testid="sent-followup-preview-body">{preview.payload.body}</div>
          {preview.payload.notice && <p className="text-xs text-[#6d6075]">{preview.payload.notice}</p>}
          {preview.payload.blocked && <p role="alert" className="rounded-md border border-[#e6b4ac] bg-[#fff3f0] p-2 text-sm text-[#8e352c]">{preview.payload.notice || tx(lang, "El servidor bloqueó este envío. No se enviará.", "The server blocked this send. Nothing will be sent.")}</p>}
          <div className="flex flex-col gap-2 border-t border-[#e5dfe8] pt-3 sm:flex-row sm:items-center sm:justify-between">
            {channel === "manual_whatsapp" && <span className="text-xs text-amber-900">{tx(lang, "Enlace manual ≠ evidencia de envío", "Manual link ≠ proof of sending")}</span>}
            <Button className="sm:ml-auto" disabled={!canOperate || !previewIsCurrent || preview.payload.blocked || operation.isPending || dispatching || (channel === "email" && !data.emailReady) || (expired && channel !== "manual_whatsapp")} onClick={sendReminder}>
              {channel === "email" ? <Mail className="mr-2 h-4 w-4" /> : <MessageCircle className="mr-2 h-4 w-4" />}
               {channel === "email" ? tx(lang, "Enviar correo", "Send email") : tx(lang, "Crear enlace", "Create share link")}
            </Button>
          </div>
          <CommercialActionGuidance lang={lang} blockers={[
            (operation.isPending || dispatching) && { message: tx(lang, "Operación pendiente. No vuelvas a enviar.", "Operation pending. Do not send again.") },
            expired && channel !== "manual_whatsapp" && { message: tx(lang, "La oferta venció. Requiere una revisión controlada.", "The offer expired. Controlled revision is required.") },
            !data.emailReady && channel === "email" && { message: tx(lang, "El correo aprobado no está disponible.", "The approved sending mailbox is unavailable.") },
          ]} />
        </div>}
      </section>

      <section className="space-y-2">
        <h3 className="font-semibold text-[#24152e]">{tx(lang, "Historial de recordatorios", "Reminder history")}</h3>
        {!data.reminders.length ? <p className="rounded-lg border border-dashed border-[#c8bdce] p-3 text-sm text-[#6d6075]">{tx(lang, "Aún no hay recordatorios registrados.", "No reminders recorded yet.")}</p> :
          data.reminders.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e5dfe8] bg-white p-3">
            <div className="min-w-0"><p className="break-all text-sm font-semibold text-[#351d3d]">{item.channel === "email" ? "Email" : "WhatsApp · manual"} <span className="font-mono text-xs font-normal text-[#6d6075]">· {item.offerRevisionId}</span></p><p className="mt-1 text-xs text-[#6d6075]">{date(item.createdAt)}{item.providerId ? ` · ${item.providerId}` : ""}{item.safeError ? ` · ${safeStatusMessage(lang, item.safeError)}` : ""}</p></div>
            <div className="flex flex-wrap items-center gap-2"><Badge variant="outline" className={statusTone(item.status)}>{stateLabel(lang, item.status)}</Badge>
              {item.status === "queued" && <Button size="sm" variant="outline" disabled={!canOperate || operation.isPending || dispatching} onClick={() => dispatchQueued(item.id)}>{tx(lang, "Despachar", "Dispatch")}</Button>}
               {canShareManualUrl && (manualUrls[item.id] || item.manualUrl) && <Button size="sm" variant="outline" onClick={() => window.open(manualUrls[item.id] || item.manualUrl, "_blank", "noopener,noreferrer")}>{tx(lang, "Abrir enlace", "Open contact link")}</Button>}
            </div>
            {item.channel === "manual_whatsapp" && <p className="w-full text-xs text-amber-900">{tx(lang, "Compartir manualmente no demuestra que el mensaje se envió, entregó o leyó.", "Manual sharing is not proof that the message was sent, delivered, or read.")}</p>}
          </div>)}
      </section>

      <details className="rounded-xl border border-[#e5dfe8] bg-white">
        <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold text-[#4e2069] marker:hidden">
          {tx(lang, "Detalles de diagnóstico y evidencia", "Diagnostic details & evidence")}
          <span className="ml-2 text-xs font-normal text-[#6d6075]">· {tx(lang, "comprobantes", "receipts")} {data.finance.receipts?.length || 0} · {tx(lang, "eventos", "events")} {providerEvents.length}</span>
        </summary>
        <div className="space-y-4 border-t border-[#e5dfe8] p-3 sm:p-4">
          {data.toku?.blocked && hasTokuEvidence && <div role="alert" className="flex gap-2 rounded-xl border border-[#e6b4ac] bg-[#fff3f0] p-3 text-sm text-[#8e352c]"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /><span>{tx(lang, "Toku está bloqueado para esta cotización. No se enviarán acciones de pago hasta resolver la revisión.", "Toku is blocked for this quote. Payment actions remain unavailable until the review is resolved.")}</span></div>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-[#e5dfe8] bg-[#fbf9f6] p-3 text-sm"><p className="text-[11px] font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Comprobantes pendientes", "Pending receipt total")}</p><p className="mt-1 font-semibold text-[#351d3d]">{pendingReceiptTotal == null ? "—" : money(String(pendingReceiptTotal), currency)}</p></div>
            <div className="rounded-lg border border-[#e5dfe8] bg-[#fbf9f6] p-3 text-sm"><p className="text-[11px] font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Excepciones abiertas", "Open exceptions")}</p><p className="mt-1 font-semibold text-[#351d3d]">{exceptionTotal == null ? "—" : money(String(exceptionTotal), currency)} · {pendingExceptions?.length ?? "—"}</p>{data.finance.additionalFundsReviewRequired && <p className="mt-1 text-xs text-amber-900">{tx(lang, "Revisión de fondos adicionales requerida.", "Additional-funds review required.")}</p>}{data.finance.providerReversals && <p className="mt-1 text-xs text-amber-900">{tx(lang, "Hay reversos; el bruto histórico no significa saldo pagado.", "Reversals exist; historical gross does not mean the balance is paid.")}</p>}</div>
          </div>
          <section className="space-y-3 rounded-xl border border-[#e5dfe8] bg-white p-4">
            <div><h3 className="font-semibold text-[#24152e]">{tx(lang, "Registrar fondos recibidos", "Record received funds")}</h3><p className="text-xs text-[#6d6075]">{tx(lang, "Esto captura evidencia pendiente, incluso tras el vencimiento; no verifica ni liquida el pago.", "This captures pending evidence, including after expiry; it does not verify or settle payment.")}</p></div>
            {!currentOffer ? <p className="rounded-lg bg-[#fbf9f6] p-3 text-sm text-[#6d6075]">{tx(lang, "No hay una revisión de oferta disponible. El estado financiero no se puede inferir.", "No offer revision is available. Finance status cannot be inferred.")}</p> : <>
              <div className="grid gap-2 sm:grid-cols-2" data-testid="sent-followup-receipt">
                <div><Label>{tx(lang, "Origen", "Source")}</Label><PlatformSelect className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={receipt.source} onChange={event => setReceipt({ ...receipt, source: event.target.value })}><option value="bank_transfer">{tx(lang, "Transferencia bancaria", "Bank transfer")}</option><option value="external_other">{tx(lang, "Otro externo", "Other external")}</option><option value="toku_declaration">Toku · {tx(lang, "declaración", "declaration")}</option></PlatformSelect></div>
                {(["amount", "currency", "reference", "evidenceReference"] as const).map(field => {
                  const label = field === "amount" ? tx(lang, "Importe", "Amount") : field === "currency" ? tx(lang, "Moneda", "Currency") : field === "reference" ? tx(lang, "Referencia", "Reference") : tx(lang, "Referencia de evidencia", "Evidence reference");
                  const invalid = field === "amount" ? !/^\d+(\.\d{1,2})?$/.test(receipt.amount) || Number(receipt.amount) <= 0
                    : field === "currency" ? !/^[A-Z]{3}$/.test(receipt.currency) : !receipt[field].trim();
                  const id = `receipt-${field}-${quoteId}`;
                  return <div key={field}><Label htmlFor={id}>{label}</Label><Input id={id} aria-invalid={invalid} aria-describedby={`${id}-error`}
                    inputMode={field === "amount" ? "decimal" : undefined} maxLength={field === "currency" ? 3 : undefined}
                    value={receipt[field]} onChange={event => { setReceipt({ ...receipt, [field]: field === "currency" ? event.target.value.toUpperCase() : event.target.value }); setError(""); }} />
                    <CommercialFieldError id={`${id}-error`} message={invalid ? field === "amount" ? tx(lang, "Escribe un importe positivo con hasta dos decimales.", "Enter a positive amount with up to two decimals.") : field === "currency" ? tx(lang, "Usa tres letras para la moneda.", "Use three letters for the currency.") : tx(lang, "Completa esta referencia.", "Complete this reference.") : undefined} />
                  </div>;
                })}
                <div><Label>{tx(lang, "Fecha efectiva (zona contractual del origen)", "Effective at (contractual origin timezone)")} · {financialZone || tx(lang, "Revisar zona", "Timezone needs review")}</Label><Input type="datetime-local" value={receipt.effectiveAt} onChange={event => setReceipt({ ...receipt, effectiveAt: event.target.value })} /><PlatformSelect aria-label={tx(lang, "Hora repetida del pago", "Payment repeated hour")} value={receiptDisambiguation} onChange={event => setReceiptDisambiguation(event.target.value)}><option value="">{tx(lang, "Elegir ocurrencia si se repite", "Choose occurrence if repeated")}</option><option value="earlier">{tx(lang, "Primera", "Earlier")}</option><option value="later">{tx(lang, "Segunda", "Later")}</option></PlatformSelect></div>
              </div>
              <CommercialActionGuidance lang={lang} blockers={[
                !canOperate && { message: tx(lang, "La etapa o tus permisos no permiten registrar fondos.", "The current stage or your permissions do not allow recording funds.") },
                !receiptValid && { message: tx(lang, "Completa importe positivo, moneda de tres letras, fecha válida en la zona indicada, referencia y evidencia. Registrar no verifica el pago.", "Complete a positive amount, three-letter currency, valid date in the indicated timezone, reference and evidence. Recording does not verify payment.") },
                operation.isPending && { message: tx(lang, "Guardado pendiente.", "Save pending.") },
              ]} />
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <Button disabled={!canOperate || !receiptValid || !currentOffer?.id || operation.isPending} onClick={submitReceipt}>{tx(lang, "Registrar evidencia", "Record evidence")}</Button>
            </>}
          </section>
          <div className="rounded-xl border border-[#e5dfe8] bg-white p-3 text-sm"><p className="font-semibold text-[#351d3d]">{tx(lang, "Evidencia de envío vigente", "Current-send evidence")}</p>{data.sendEvidence ? <><p className="mt-1">{data.sendEvidence.currentSend ? tx(lang, "Hay evidencia asociada a la versión vigente.", "Evidence is associated with the current revision.") : tx(lang, "No hay confirmación de envío de la versión vigente.", "No current-revision send confirmation.")}</p><p className="mt-1 text-xs text-[#6d6075]">{tx(lang, "Revisión", "Revision")}: {data.sendEvidence.providerEvidence?.offerRevisionId || data.sendEvidence.providerEvidence?.revisionId || "—"} · {tx(lang, "Importe", "Amount")}: {data.sendEvidence.providerEvidence?.amount != null ? money(String(data.sendEvidence.providerEvidence.amount), data.sendEvidence.providerEvidence?.currency || currency) : "—"}</p></> : <p className="mt-1 text-[#6d6075]">{tx(lang, "No se proporcionó evidencia de envío; el estado no se infiere.", "Send evidence was not returned; status is not inferred.")}</p>}</div>
          {data.sendEvidence?.providerEvidence && <p className="text-xs text-[#6d6075]">
            {tx(lang, "Aceptación por proveedor", "Provider acceptance")}: {date(data.sendEvidence.acceptedAt)} ·
            {tx(lang, "Evidencia", "Evidence")}: {data.sendEvidence.providerEvidence.messageId || "—"}.
            {" "}{tx(lang, "No demuestra entrega ni lectura.", "This does not prove delivery or reading.")}
          </p>}
      <section className="space-y-2 rounded-xl border border-[#e5dfe8] bg-white p-4">
        <h3 className="font-semibold text-[#24152e]">{tx(lang, "Respuesta y evidencia del proveedor", "Acknowledgment & provider evidence")}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg bg-[#fbf9f6] p-3 text-sm"><p className="text-xs font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Aceptación", "Acknowledgment")}</p>{data.acknowledgment ? <p className="mt-1 text-[#351d3d]">{date(data.acknowledgment.acceptedAt)}<span className="mt-1 block break-all font-mono text-xs">{data.acknowledgment.offerRevisionId}</span></p> : <p className="mt-1 text-[#6d6075]">{tx(lang, "Sin aceptación registrada", "No acknowledgment recorded")}</p>}</div>
          <div className="rounded-lg bg-[#fbf9f6] p-3 text-sm"><p className="text-xs font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Última evidencia Toku", "Latest Toku evidence")}</p>{data.lastProviderEvidence ? <p className="mt-1 break-words text-[#351d3d]">{localizedStatus(lang, data.lastProviderEvidence.type)} · {safeStatusMessage(lang, data.lastProviderEvidence.reason)}<span className="mt-1 block text-xs">{data.lastProviderEvidence.evidenceReference || "—"} · {date(data.lastProviderEvidence.createdAt)}</span></p> : <p className="mt-1 text-[#6d6075]">{tx(lang, "Sin evidencia reciente", "No recent evidence")}</p>}</div>
        </div>
      </section>

      {!!data.toku?.links?.length && <section className="space-y-2 rounded-xl border border-[#e5dfe8] bg-white p-4"><h3 className="font-semibold text-[#24152e]">{tx(lang, "Vínculos de pago Toku", "Toku payment links")}</h3>{data.toku.links.map(link => <div key={link.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e5dfe8] pt-2 text-sm"><span className="break-all font-mono text-xs">{link.id} · {link.offerRevisionId}</span><span><Badge variant="outline">{localizedStatus(lang, link.status)}</Badge> {link.providerState && <Badge variant="outline" className="ml-1">{localizedStatus(lang, link.providerState)}</Badge>}</span></div>)}</section>}

      {!!data.finance.exceptions?.length && <section className="rounded-xl border border-amber-200 bg-amber-50 p-4"><h3 className="flex items-center gap-2 font-semibold text-amber-950"><AlertCircle className="h-4 w-4" />{tx(lang, "Excepciones de pago", "Payment exceptions")}</h3><div className="mt-2 space-y-2">{data.finance.exceptions.map(row => <div key={row.id} className="flex flex-wrap justify-between gap-2 border-t border-amber-200 pt-2 text-sm"><span>{row.exception ? localizedStatus(lang, row.exception) : tx(lang, "Pendiente", "Pending")} · {money(row.amount, row.currency || currency)} · {row.reference || "—"}</span><Badge variant="outline">{localizedStatus(lang, row.status || "open")}</Badge></div>)}</div><p className="mt-2 text-xs text-amber-950">{tx(lang, "La verificación y conciliación con autoridad financiera permanecen en la pestaña Finanzas.", "Verification and reconciliation authority remain in the Finance tab.")}</p></section>}
      {!!data.finance.receipts?.length && <section className="space-y-2"><h3 className="font-semibold text-[#24152e]">{tx(lang, "Comprobantes registrados", "Recorded receipts")}</h3>{data.finance.receipts.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e5dfe8] bg-white p-3 text-sm"><div><p>{localizedStatus(lang, row.source)} · {money(row.amount, row.currency || currency)} · {row.reference || "—"} · {row.evidenceReference || "—"}</p><p className="mt-1 text-xs text-[#6d6075]">{date(row.effectiveAt || row.createdAt)}</p></div><Badge variant="outline">{localizedStatus(lang, row.status || "pending")}</Badge></div>)}</section>}

      {data.canRecover && <section className="space-y-3 rounded-xl border border-[#e5dfe8] bg-white p-4">
        <div><h3 className="font-semibold text-[#24152e]">{tx(lang, "Recuperación de eventos Toku", "Toku event recovery")}</h3><p className="text-xs text-[#6d6075]">{tx(lang, "Solo se aceptan IDs de eventos firmados que ya existen. El servidor consulta al proveedor de forma autenticada y primero confirma que el evento corresponde a esta cotización. Reintentar un evento no liquida ni registra pagos y no permite liquidar por referencia manual.", "Only IDs for existing signed events are accepted. The server looks up provider details with authenticated access and first confirms the event belongs to this quote. Replaying an event does not settle or record payment and does not allow manual-reference settlement.")}</p></div>
        {data.toku.blocked && <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{tx(lang, "La recuperación no está disponible mientras el proveedor esté bloqueado.", "Recovery is unavailable while the provider is blocked.")}</p>}
        {providerEvents.map(event => <div key={event.eventId} className="space-y-2 rounded-lg border border-[#e5dfe8] p-3">
          <div className="flex flex-wrap justify-between gap-2 text-sm"><span className="break-all font-mono">{event.eventId} · {humanStatus(event.eventType)}</span><Badge variant="outline">{humanStatus(event.state)}</Badge></div><p className="text-xs text-[#6d6075]">{date(event.receivedAt)}{event.safeError ? ` · ${safeStatusMessage(lang, event.safeError)}` : ""}</p>
          {["failed", "ambiguous", "retryable"].includes(event.state.toLowerCase()) && <div className="flex flex-wrap gap-2"><Input aria-label={tx(lang, "Motivo de recuperación", "Recovery reason")} className="min-w-[220px] flex-1" value={recoveryReason[event.eventId] || ""} onChange={e => setRecoveryReason({ ...recoveryReason, [event.eventId]: e.target.value })} placeholder={tx(lang, "Motivo requerido", "Reason required")} /><Button variant="outline" disabled={!data.canRecover || data.toku.blocked || !recoveryReason[event.eventId]?.trim() || operation.isPending} onClick={() => operation.mutate({ action: "recover", eventId: event.eventId, reason: recoveryReason[event.eventId].trim() })}><RefreshCw className="mr-2 h-4 w-4" />{tx(lang, "Recuperar evento", "Recover event")}</Button></div>}
        </div>)}
        <div className="space-y-2 rounded-lg border border-dashed border-[#c8bdce] p-3" data-testid="stored-event-recovery">
          <p className="text-sm font-semibold text-[#351d3d]">{tx(lang, "Evento firmado sin transacción local", "Signed event without a local transaction")}</p>
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <div><Label>{tx(lang, "ID del evento almacenado", "Stored event ID")}</Label><Input value={storedEventId} onChange={event => setStoredEventId(event.target.value)} /></div>
            <div><Label>{tx(lang, "Motivo", "Reason")}</Label><Input value={storedEventReason} onChange={event => setStoredEventReason(event.target.value)} /></div>
            <Button className="sm:self-end" variant="outline" disabled={!data.canRecover || data.toku.blocked || !storedEventId.trim() || !storedEventReason.trim() || operation.isPending} onClick={() => operation.mutate(
              { action: "recover", eventId: storedEventId.trim(), reason: storedEventReason.trim() },
              { onSuccess: () => { setStoredEventId(""); setStoredEventReason(""); } },
            )}><RefreshCw className="mr-2 h-4 w-4" />{tx(lang, "Consultar y recuperar", "Look up and recover")}</Button>
          </div>
        </div>
      </section>}

        </div>
      </details>

      <section className="space-y-3 rounded-xl border border-[#e5dfe8] bg-white p-4">
        <div><h3 className="font-semibold text-[#24152e]">{tx(lang, "Contacto registrado", "Recorded contact")}</h3><p className="text-xs text-[#6d6075]">{tx(lang, "El contacto requiere canal, resultado y evidencia, ligado a la versión exacta.", "Contact requires channel, outcome, and evidence, tied to the exact revision.")}</p></div>
        <div className="grid gap-2 sm:grid-cols-3" data-testid="sent-followup-contact">
          <div><Label>{tx(lang, "Canal", "Channel")}</Label><PlatformSelect className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={contact.channel} onChange={e => setContact({ ...contact, channel: e.target.value })}><option value="phone">{tx(lang, "Teléfono", "Phone")}</option><option value="email">Email</option><option value="whatsapp">WhatsApp</option><option value="sms">SMS</option></PlatformSelect></div>
          <div><Label htmlFor={`followup-outcome-${quoteId}`}>{tx(lang, "Resultado", "Outcome")}</Label><PlatformSelect id={`followup-outcome-${quoteId}`} aria-invalid={!contact.outcome} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={contact.outcome} onChange={e => { setContact({ ...contact, outcome: e.target.value }); setError(""); }}><option value="">{tx(lang, "Seleccionar", "Select")}</option><option value="no_response">{tx(lang, "Sin respuesta", "No response")}</option><option value="contacted">{tx(lang, "Contactado", "Contacted")}</option><option value="declined">{tx(lang, "Rechazó", "Declined")}</option><option value="postponed">{tx(lang, "Pospuesto", "Postponed")}</option></PlatformSelect></div>
          <div><Label htmlFor={`followup-evidence-${quoteId}`}>{tx(lang, "Evidencia", "Evidence")}</Label><Input id={`followup-evidence-${quoteId}`} aria-invalid={!contact.evidenceReference.trim()} value={contact.evidenceReference} onChange={e => { setContact({ ...contact, evidenceReference: e.target.value }); setError(""); }} /></div>
        </div>
        <CommercialActionGuidance lang={lang} blockers={[
          !canOperate && { message: tx(lang, "No tienes permiso vigente o la etapa no admite esta acción.", "Your current permissions or stage do not allow this action.") },
          !currentOffer?.id && { message: tx(lang, "Falta una revisión de oferta vigente.", "A current offer revision is required.") },
          !contact.outcome && { message: tx(lang, "Selecciona el resultado del contacto.", "Select the contact outcome."), fieldId: `followup-outcome-${quoteId}` },
          !contact.evidenceReference.trim() && { message: tx(lang, "Registra la evidencia del contacto.", "Record the contact evidence."), fieldId: `followup-evidence-${quoteId}` },
          operation.isPending && { message: tx(lang, "Guardado pendiente.", "Save pending.") },
        ]} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button variant="outline" disabled={!canOperate || !currentOffer?.id || !contact.outcome || !contact.evidenceReference.trim() || operation.isPending} onClick={() => {
          const fields = { action: "followup", offerRevisionId: currentOffer?.id, channel: contact.channel, outcome: contact.outcome, evidenceReference: contact.evidenceReference.trim() };
          const signature = JSON.stringify(fields);
          operation.mutate({ ...fields, key: ensureKey(signature) });
        }}><CheckCircle2 className="mr-2 h-4 w-4" />{tx(lang, "Registrar contacto", "Record contact")}</Button>
        {!!data.finance.followups?.length && <ol className="space-y-2 border-t pt-3">{data.finance.followups.map(item => <li key={item.id} className="text-xs text-[#514657]"><b>{localizedStatus(lang, item.channel)}</b> · {localizedStatus(lang, item.outcome)} · {date(item.createdAt)} · {item.evidenceReference || "—"}{item.offerRevisionId && <span className="break-all font-mono"> · {item.offerRevisionId}</span>}</li>)}</ol>}
      </section>
    </CardContent>
  </Card>;
}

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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CommercialActionGuidance, CommercialFieldError } from "./CommercialActionGuidance";
import { SentQuoteSettlement, type SettlementData } from "@/components/quote/SentQuoteSettlement";
import { formatAppointment, resolveLocalTime, type Disambiguation } from "@shared/cityTime";
import { projectSentFollowup, type SentFollowupRead, type SentFollowupSection } from "@shared/sentFollowupRead";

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
  receipts?: Array<{ id: string; offerRevisionId?: string; source?: string; status?: string; amount?: string; currency?: string; reference?: string; evidenceReference?: string; effectiveAt?: string; createdAt?: string; providerManaged?: boolean }>;
  followups?: Array<{ id: string; offerRevisionId?: string; channel: string; outcome: string; evidenceReference?: string; createdAt: string }>;
  canOperate?: boolean; canVerify?: boolean;
  historicalUnsent?: boolean; historicalPaymentEligible?: boolean; guidedVerificationReady?: boolean;
};
type FollowupData = SettlementData & {
  sections?: SentFollowupRead["sections"];
  revisionId?: string | null;
  revisionVersion?: number | null;
  finance: Finance & SettlementData["finance"];
  acknowledgment: { acceptedAt: string; offerRevisionId: string } | null;
  sendEvidence: { currentSend: boolean; providerEvidence: {
    offerRevisionId?: string; revisionId?: string; amount?: string | number; currency?: string; messageId?: string;
  } | null; acceptedAt?: string | null } | null;
  lastProviderEvidence: { type: string; reason?: string | null; evidenceReference?: string | null; createdAt: string } | null;
  reminders: Reminder[];
  toku: { links: Array<{ id: string; offerRevisionId: string; status: string; providerState?: string | null }>; events: Array<{ eventId: string; eventType: string; state: string; safeError?: string | null; receivedAt: string }>; blocked: boolean };
  canOperate: boolean; canRecover: boolean; emailReady: boolean;
  acceptanceFromPayment?: boolean;
};
type Purpose = "payment" | "move";
type ReminderPreview = {
  blocked: string | boolean | null;
  channel: "email" | "manual_whatsapp";
  offerVersion: number | string | null;
  subject: string;
  body: string;
  recipient: string;
  expiresAt: string | null;
  notice: string | null;
  previewToken?: string;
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
    superseded_revision: ["La revisión cambió. Actualiza la cotización.", "The revision changed. Refresh the quote."],
    closed_or_cancelled: ["La etapa no admite este recordatorio. Si no hubo envío, elige seguimiento de mudanza.", "This stage does not allow this reminder. If the quote was not sent, choose move follow-up."],
    send_or_payment_window_unavailable: ["No hay envío vigente ni plazo de pago confirmado.", "No current send or confirmed payment window."],
    contact_changed_or_unavailable: ["El contacto de la revisión cambió o no está disponible.", "The contact for this revision changed or is unavailable."],
    reminder_preview_changed: ["El mensaje cambió. Genera otra vista previa antes de enviar.", "The message changed. Preview it again before sending."],
    recent_reminder_already_recorded: ["Ya se registró un recordatorio reciente por este canal.", "A reminder was recently recorded for this channel."],
    provider_rejected_or_transport_paused: ["El proveedor rechazó el mensaje o el envío está pausado.", "The provider rejected the message or outbound is paused."],
    acceptance_unconfirmed_do_not_resend: ["No se pudo confirmar la aceptación del proveedor. No lo reenvíes.", "Provider acceptance is unknown. Do not resend."],
    historical_email_cutoff: ["La política de correo excluye esta cotización histórica. Usa WhatsApp para contacto manual.", "Email policy excludes this historical quote. Use WhatsApp for manual contact."],
  };
  if (safeMessages[value]) return tx(lang, ...safeMessages[value]);
  if (/^[a-z0-9_]+$/i.test(value) && value.includes("_")) {
    return tx(lang, "Detalle del proveedor no disponible.", "Provider detail is unavailable.");
  }
  return value;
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
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw Object.assign(new Error(failure?.message || `Request failed (${response.status})`), {
      status: response.status, supportReference: failure?.supportReference,
    });
  }
  return response.json();
};
const amountTotal = (rows: Array<{ amount?: string; currency?: string; status?: string }> | undefined, include: (row: { amount?: string; currency?: string; status?: string }) => boolean, currency: string) => {
  if (!rows) return null;
  const pending = rows.filter(include);
  if (pending.some(row => row.amount == null || row.amount === "" || !Number.isFinite(Number(row.amount)) || row.currency !== currency)) return null;
  return pending.reduce((sum, row) => sum + Number(row.amount), 0);
};

export function SentQuoteFollowup({ quoteId, lang, onOpenFinance, advancedWithoutSending = false, moveContext }: {
  quoteId: string; lang: Lang; onOpenFinance?: () => void;
  moveContext?: string;
  /** Administrative Enviada placement: never claim an email or payment link was delivered. */
  advancedWithoutSending?: boolean;
}) {
  const cache = useQueryClient();
  const path = `/api/admin/quotes/${quoteId}/sent-followup`;
  const financePath = `/api/admin/quotes/${quoteId}/finance`;
  const key = [path];
  const [channel, setChannel] = useState<"email" | "manual_whatsapp">("email");
  const [purpose, setPurpose] = useState<Purpose>(advancedWithoutSending ? "move" : "payment");
  const [dialog, setDialog] = useState<"payment" | "reminder" | null>(null);
  const [verifyReason, setVerifyReason] = useState("");
  const [termsEvidence, setTermsEvidence] = useState("");
  const [paymentOutcome, setPaymentOutcome] = useState("");
  const [receiptToVerify, setSelectedReceiptId] = useState("");
  const [openedRevision, setOpenedRevision] = useState("");
  const [preview, setPreview] = useState<{ payload: ReminderPreview; quoteId: string; revisionId: string; version: number | null; channel: "email" | "manual_whatsapp"; purpose: Purpose } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [receipt, setReceipt] = useState({ source: "bank_transfer", amount: "", currency: "MXN", effectiveAt: "", reference: "", evidenceReference: "" });
  const [contact, setContact] = useState({ channel: "phone", outcome: "", evidenceReference: "" });
  const [recoveryReason, setRecoveryReason] = useState<Record<string, string>>({});
  const [storedEventId, setStoredEventId] = useState("");
  const [storedEventReason, setStoredEventReason] = useState("");
  const [dispatching, setDispatching] = useState(false);
  const [error, setError] = useState("");
  const [retrying, setRetrying] = useState<SentFollowupSection | null>(null);
  const attempt = useRef<Record<string, string>>({});
  const finance = useQuery<FollowupData>({
    queryKey: key, queryFn: () => request(path), enabled: !!quoteId,
    retry: false, refetchOnWindowFocus: false,
    refetchInterval: query => Object.values(query.state.data?.sections || {}).some(s => s?.status === "unavailable") ? false : 15000,
    refetchIntervalInBackground: false,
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
    setDispatching(false);
    setError("");
    attempt.current = {};
  }, [quoteId]);
  useEffect(() => {
    if (finance.data?.canOperate === false) {
      setReceipt({ source: "bank_transfer", amount: "", currency: "MXN", effectiveAt: "", reference: "", evidenceReference: "" });
      setContact({ channel: "phone", outcome: "", evidenceReference: "" });
      setStoredEventId("");
      setStoredEventReason("");
    }
  }, [finance.data?.canOperate]);

  const refresh = async () => Promise.all([
    cache.invalidateQueries({ queryKey: key }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/finance`] }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/commercial`] }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/history`] }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/timeline`] }),
  ]);
  const operation = useMutation({
    onMutate: () => ({ identity: currentIdentity.current }),
    mutationFn: (payload: Record<string, unknown>) => request(
      ["receipt", "followup", "verify", "reconcile"].includes(String(payload.action)) ? financePath : path,
      payload,
    ),
    onSuccess: async (result, variables, context) => {
      if (context?.identity !== currentIdentity.current) return;
      setError("");
      if (["receipt", "verify", "reconcile"].includes(String(variables.action))) {
        setDialog(null);
        setPaymentOutcome(result.status === "verified"
          ? tx(lang, "Pago verificado. No se confirmó ninguna reserva.", "Payment verified. No booking was confirmed.")
          : result.status === "reconciliation"
            ? tx(lang, "Comprobante guardado. Requiere conciliación en Ofertas y pagos.", "Receipt saved. It needs reconciliation in Offers & payments.")
            : tx(lang, "Comprobante guardado. Pendiente de verificación.", "Receipt saved. Awaiting verification."));
        setReceipt({ source: "bank_transfer", amount: "", currency: String(variables.currency || currentOffer?.currency || "MXN"), effectiveAt: "", reference: "", evidenceReference: "" });
        setVerifyReason(""); setTermsEvidence("");
      }
      await refresh();
    },
    onError: (cause, _variables, context) => {
      if (context?.identity === currentIdentity.current) setError((cause as Error).message);
    },
  });
  const ensureKey = (signature: string) => attempt.current[signature] || (attempt.current[signature] = crypto.randomUUID());
  // A failed refresh is not permission to keep presenting cached financial authority.
  const data = finance.isError ? undefined : finance.data;
  const sectionReady = (name: SentFollowupSection) => !!data && (!data.sections || data.sections[name]?.status === "available");
  const financeReady = sectionReady("finance");
  const currentOffer = data?.finance?.offer;
  const historical = advancedWithoutSending || data?.finance.historicalUnsent === true;
  const canVerify = financeReady && data?.finance.canVerify === true && data?.finance.guidedVerificationReady === true;
  const selectedReceiptId = canVerify ? receiptToVerify : "";
  useEffect(() => {
    if (!canVerify) setSelectedReceiptId("");
  }, [canVerify]);
  const canRecord = financeReady && !!currentOffer && (!historical || data?.finance.historicalPaymentEligible === true);
  const pendingExternal = data?.finance.receipts?.filter(row => row.offerRevisionId === currentOffer?.id && !row.providerManaged &&
    ["bank_transfer", "external_other"].includes(row.source || "") && row.status === "awaiting_validation") || [];
  const existingReceipt = pendingExternal.find(row => row.id === selectedReceiptId);
  const canOperate = data?.canOperate === true;
  const identity = `${quoteId}:${currentOffer?.id}:${currentOffer?.version}:${historical}`;
  const currentIdentity = useRef(identity);
  currentIdentity.current = identity;
  const previewDependenciesReady = financeReady && sectionReady("delivery");
  const dependenciesReady = previewDependenciesReady && sectionReady("reminders");
  const previewAuthority = useRef(previewDependenciesReady);
  previewAuthority.current = previewDependenciesReady;
  const previewEpoch = useRef(0);
  useEffect(() => {
    previewEpoch.current++;
    setPreview(null); setPreviewLoading(false); setDialog(null);
    setRetrying(null);
    setSelectedReceiptId(""); setVerifyReason(""); setTermsEvidence(""); setPaymentOutcome("");
    setReceipt({ source: "bank_transfer", amount: "", currency: "MXN", effectiveAt: "", reference: "", evidenceReference: "" });
    setContact({ channel: "phone", outcome: "", evidenceReference: "" });
    setRecoveryReason({}); setStoredEventId(""); setStoredEventReason("");
    // Retain idempotency keys across a degraded read: an ambiguous command may have succeeded.
  }, [identity, financeReady, dependenciesReady, previewDependenciesReady]);
  const tokuReady = sectionReady("toku");
  useEffect(() => {
    if (!tokuReady) { setRecoveryReason({}); setStoredEventId(""); setStoredEventReason(""); }
  }, [tokuReady]);
  const retrySection = async (section: SentFollowupSection) => {
    const captured = currentIdentity.current;
    setRetrying(section);
    try {
      const result = await request(`${path}?section=${section}`) as SentFollowupRead;
      if (currentIdentity.current !== captured) return;
      const before = cache.getQueryData<FollowupData>(key);
      if (!before || before.revisionId !== result.revisionId || before.revisionVersion !== result.revisionVersion) {
        await finance.refetch();
        return;
      }
      cache.setQueryData<FollowupData>(key, previous => {
        return projectSentFollowup({ ...result, sections: { ...previous?.sections, ...result.sections } }) as FollowupData;
      });
    } catch (cause) {
      // A core/authorization failure invalidates the complete projection, not only one section.
      await finance.refetch();
    } finally { if (currentIdentity.current === captured) setRetrying(null); }
  };
  const currency = currentOffer?.currency || receipt.currency || "MXN";
  const frozenMove = currentOffer?.snapshot?.quote as { fromAddress?: string; toAddress?: string } | undefined;
  const displayedMove = [frozenMove?.fromAddress, frozenMove?.toAddress].filter(Boolean).join(" → ") || moveContext;
  const deadline = data?.finance?.deadline || currentOffer?.deadline || null;
  const previewIsCurrent = !!preview && preview.quoteId === quoteId && preview.revisionId === currentOffer?.id
    && preview.version === (currentOffer?.version ?? null) && preview.channel === channel && preview.purpose === purpose
    && !finance.isFetching && !finance.isError
    && (preview.payload.blocked || String(preview.payload.offerVersion ?? "") === String(currentOffer?.version ?? ""));
  useEffect(() => {
    if (preview && (preview.quoteId !== quoteId || preview.revisionId !== currentOffer?.id
      || preview.version !== (currentOffer?.version ?? null) || preview.channel !== channel || preview.purpose !== purpose)) setPreview(null);
  }, [preview, quoteId, currentOffer?.id, currentOffer?.version, channel, purpose]);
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
  const submitReceipt = (verify: boolean) => {
    if (!currentOffer || currentOffer.id !== openedRevision || !canRecord || finance.isFetching ||
        (selectedReceiptId && !existingReceipt) || (verify && (!canVerify || !verifyReason.trim() || historical && !termsEvidence.trim()))) return;
    if (existingReceipt && verify) {
      operation.mutate({ action: "verify", receiptId: existingReceipt.id, reason: verifyReason.trim(),
        evidenceReference: receipt.evidenceReference.trim() || existingReceipt.evidenceReference,
        settlement: { ...(historical ? { historicalTermsEvidence: termsEvidence.trim() } : {}) } });
      return;
    }
    if (!receiptValid || existingReceipt) return;
    const fields = {
      action: "receipt", source: receipt.source, offerRevisionId: currentOffer.id, amount: receipt.amount,
      currency: receipt.currency, effectiveAt: effectiveInstant!.toISOString(),
      reference: receipt.reference.trim(), evidenceReference: receipt.evidenceReference.trim(),
      transactionFee: "0", feeEvidence: "",
      ...(verify ? { verification: { reason: verifyReason.trim(), ...(historical ? { historicalTermsEvidence: termsEvidence.trim() } : {}) } } : {}),
    };
    const signature = JSON.stringify(fields);
    operation.mutate({ ...fields, key: ensureKey(signature) });
  };
  const sendReminder = async () => {
    if (!currentOffer || !dependenciesReady || !data?.canOperate || !previewIsCurrent || preview?.payload.blocked) return;
    const queuedFields = { action: "reminder", offerRevisionId: currentOffer.id, channel, purpose, previewToken: preview?.payload.previewToken };
    const signature = JSON.stringify(queuedFields);
    const idempotencyKey = ensureKey(signature);
    try {
      setDispatching(true);
      setError("");
      const queued = await request(path, { ...queuedFields, key: idempotencyKey }) as Reminder;
      await refresh();
      if (queued?.id) {
        await request(path, { action: "dispatch", reminderId: queued.id });
      }
      delete attempt.current[signature];
      setPreview(null);
      setDialog(null);
      await refresh();
    } catch (cause) {
      setError(safeStatusMessage(lang, (cause as Error).message));
      await refresh();
    } finally { setDispatching(false); }
  };
  const dispatchQueued = async (reminderId: string) => {
    try {
      setError("");
      setDispatching(true);
      await request(path, { action: "dispatch", reminderId });
      await refresh();
    } catch (cause) { setError((cause as Error).message); await refresh(); }
    finally { setDispatching(false); }
  };
  const makePreview = async () => {
    if (!currentOffer || !canOperate || !previewDependenciesReady || finance.isFetching) return;
    const captured = currentIdentity.current;
    const epoch = previewEpoch.current;
    setPreviewLoading(true);
    setError("");
    try {
      const payload = await request(path, { action: "preview", offerRevisionId: currentOffer.id, channel, purpose }) as ReminderPreview;
      if (captured !== currentIdentity.current || epoch !== previewEpoch.current || !previewAuthority.current) return;
      if (payload.channel !== channel
        || (!payload.blocked && String(payload.offerVersion ?? "") !== String(currentOffer.version ?? ""))) {
        setPreview(null);
        setError(tx(lang, "La oferta cambió o la vista previa no coincide. Vuelve a actualizarla antes de enviar.", "The offer changed or the preview does not match. Refresh the preview before sending."));
        return;
      }
      setPreview({ payload, quoteId, revisionId: currentOffer.id, version: currentOffer.version ?? null, channel, purpose });
    } catch (cause) {
      if (captured === currentIdentity.current && epoch === previewEpoch.current) {
        setError((cause as Error).message);
        setPreview(null);
      }
    } finally {
      if (captured === currentIdentity.current && epoch === previewEpoch.current) setPreviewLoading(false);
    }
  };

  if (finance.isLoading) return <Card className="overflow-hidden border-[#4e2069]/20 bg-[#fffdfa]">
    <CardContent className="space-y-3 p-5" aria-label={tx(lang, "Cargando seguimiento", "Loading follow-up")}>
      <div className="h-5 w-48 animate-pulse rounded bg-[#eee6f0]" />
      <div className="grid gap-3 sm:grid-cols-2"><div className="h-24 animate-pulse rounded-xl bg-[#f7f1f8]" /><div className="h-24 animate-pulse rounded-xl bg-[#f7f1f8]" /></div>
      <div className="h-32 animate-pulse rounded-xl bg-[#f7f1f8]" />
    </CardContent>
  </Card>;
  if (finance.isError || !data) return <Card className="border-amber-200 bg-amber-50">
    <CardContent className="flex flex-wrap items-center justify-between gap-3 p-5">
      <p role="note" className="text-sm">{tx(lang, "No se pudo cargar la información de Enviada. El estado financiero sigue sin verificar.", "Sent information could not be loaded. Finance remains unverified.")}
        {(finance.error as Error & { supportReference?: string })?.supportReference && <> {tx(lang, "Referencia", "Reference")}: {(finance.error as Error & { supportReference?: string }).supportReference}</>}
      </p>
      {onOpenFinance && <Button variant="outline" onClick={onOpenFinance}>{tx(lang, "Ofertas y pagos", "Offers & payments")}</Button>}
      <Button variant="outline" onClick={() => finance.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{tx(lang, "Reintentar", "Retry")}</Button>
    </CardContent>
  </Card>;
  const providerEvents = data.toku?.events || [];
  const noAcknowledgment = sectionReady("delivery") ? tx(lang, "Sin aceptación registrada", "No acknowledgment recorded") : tx(lang, "Aceptación sin verificar", "Acknowledgment unverified");
  const noProviderEvidence = sectionReady("provider") ? tx(lang, "Sin evidencia reciente", "No recent evidence") : tx(lang, "Evidencia no disponible", "Evidence unavailable");
  const hasTokuEvidence = !!data.toku?.links?.length || !!providerEvents.length
    || !!data.finance.receipts?.some(row => row.providerManaged || row.source?.toLowerCase().startsWith("toku"));
  const fundsPresent = Number(data.finance.received || 0) > 0 || Number(data.finance.verified || 0) > 0 || !!data.finance.receipts?.length;
  const canShareManualUrl = canOperate && dependenciesReady && !fundsPresent && !finance.isFetching;
  const openManual = async (id: string) => {
    const tab = window.open("about:blank", "_blank");
    if (!tab) { setError(tx(lang, "Permite ventanas emergentes para abrir WhatsApp.", "Allow pop-ups to open WhatsApp.")); return; }
    tab.opener = null;
    try {
      const result = await request(path, { action: "dispatch", reminderId: id });
      if (typeof result.manualUrl !== "string" || !result.manualUrl.startsWith("https://wa.me/")) {
        tab.close();
        setError(safeStatusMessage(lang, result.safeError) || tx(lang, "El enlace ya no está disponible.", "The link is no longer available."));
      } else tab.location.replace(result.manualUrl);
    } catch (cause) { tab.close(); setError(safeStatusMessage(lang, (cause as Error).message)); }
  };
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
        <div><CardTitle role="heading" aria-level={2} className="text-[#24152e]">{historical
            ? tx(lang, "Avanzada sin enviar", "Advanced without sending")
            : tx(lang, "Enviada al cliente", "Sent to customer")}</CardTitle>
          {displayedMove && <CardDescription className="mt-1">{displayedMove}</CardDescription>}
          {!!currentOffer?.snapshot?.agreedServiceStart && <CardDescription>{tx(lang, "Inicio acordado", "Agreed start")}: {date(String(currentOffer.snapshot.agreedServiceStart))}</CardDescription>}
        </div>
        {onOpenFinance && <Button variant="outline" size="sm" onClick={onOpenFinance}>{tx(lang, "Ofertas y pagos", "Offers & payments")}</Button>}
      </div>
    </CardHeader>
    <CardContent className="space-y-5 p-4 sm:p-5">
      <SentQuoteSettlement key={`${identity}:${financeReady}:${sectionReady("confirmation")}`} quoteId={quoteId} lang={lang} data={data} refresh={refresh}
        historical={historical} sendVerified={!historical && data.sendEvidence?.currentSend === true} />
      {Object.entries(data.sections || {}).map(([name, section]) => section?.status === "unavailable" && <div
        key={name} role="note" data-testid={`sent-unavailable-${name}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
        <p>{({
          finance: tx(lang, "Pagos sin verificar. No se infieren saldos ni se habilitan recordatorios de pago.", "Payments unverified. Balances are not inferred and payment reminders remain unavailable."),
          readiness: tx(lang, "No se pudo comprobar la verificación guiada. Esto no impide consultar ni registrar contactos.", "Guided verification readiness is unavailable. Viewing and recording contacts remain available."),
          contacts: tx(lang, "Historial de contactos no disponible. Puedes registrar un contacto nuevo.", "Contact history unavailable. You can record a new contact."),
          reminders: tx(lang, "Historial de recordatorios no disponible. Reintenta antes de preparar otro envío.", "Reminder history unavailable. Retry before preparing another send."),
          delivery: tx(lang, "Envío y aceptación sin verificar. No se presume entrega.", "Sending and acceptance unverified. Delivery is not assumed."),
          provider: tx(lang, "Última evidencia del proveedor no disponible.", "Latest provider evidence unavailable."),
          toku: tx(lang, "Diagnóstico Toku no disponible. No impide el trabajo ajeno al proveedor.", "Toku diagnostics unavailable. Unrelated work remains available."),
          email: tx(lang, "Disponibilidad de correo sin verificar. No impide consultar ni usar otros canales autorizados.", "Email readiness unverified. Viewing and other authorized channels remain available."),
          revisions: tx(lang, "Historial de revisiones no disponible. Se conserva la oferta vigente.", "Revision history unavailable. The current offer remains visible."),
          confirmation: tx(lang, "Reserva sin verificar. Reintenta antes de confirmar; puedes continuar con otras tareas.", "Booking eligibility unverified. Retry before confirming; other work remains available."),
        } as Record<string, string>)[name]}<span className="block text-xs">{tx(lang, "Referencia", "Reference")}: {section.supportReference} · {section.stage} · {section.errorClass}</span></p>
        <Button size="sm" variant="outline" disabled={!!retrying || finance.isFetching} onClick={() => retrySection(name as SentFollowupSection)}>{tx(lang, "Reintentar sección", "Retry section")}</Button>
      </div>)}
      {error && !dialog && <div role="alert" className="rounded-lg border border-[#e6b4ac] bg-[#fff3f0] p-3 text-sm text-[#8e352c]">{error}</div>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!canOperate || !canRecord} onClick={() => {
          setOpenedRevision(currentOffer!.id); setSelectedReceiptId(canVerify ? pendingExternal[0]?.id || "" : "");
          setReceipt(current => ({ ...current, currency: currentOffer!.currency }));
          setError(""); setDialog("payment");
        }}>{canVerify ? tx(lang, "Confirmar pago", "Confirm payment") : tx(lang, "Registrar evidencia", "Record evidence")}</Button>
        <Button variant="outline" disabled={!canOperate || !currentOffer || !previewDependenciesReady} onClick={() => {
          setPurpose(historical || expired || data.finance.paymentLinkIncluded === false ? "move" : "payment"); setPreview(null); setError(""); setDialog("reminder");
        }}>{tx(lang, "Enviar recordatorio", "Send reminder")}</Button>
      </div>
      {!dependenciesReady && <p className="text-sm text-muted-foreground">{tx(lang, "Para enviar un recordatorio se necesitan pagos, evidencia de envío e historial de recordatorios verificados. Los contactos y la revisión de documentos siguen disponibles.", "Sending a reminder requires verified finance, send evidence and reminder history. Contacts and document review remain available.")}</p>}
      {!financeReady && <p className="text-sm text-muted-foreground">{tx(lang, "Reintenta Pagos antes de registrar o verificar fondos.", "Retry Payments before recording or verifying funds.")}</p>}
      {financeReady && sectionReady("readiness") && data.finance.canVerify && !data.finance.guidedVerificationReady &&
        <p role="note" className="text-sm text-muted-foreground">{tx(lang, "La verificación guiada no está habilitada en esta base de datos. Puedes continuar consultando y, si la oferta fue enviada, registrar evidencia sin verificarla.", "Guided verification is not enabled in this database. Viewing remains available and a sent offer still supports recording unverified evidence.")}</p>}
      {paymentOutcome && <p role="status" className="text-sm">{paymentOutcome}</p>}
      {!canOperate && <p className="text-sm text-muted-foreground">{tx(lang, "Tu acceso no permite cambiar pagos ni enviar recordatorios.", "Your access does not allow payment changes or reminders.")}</p>}
      {!historical && canOperate && !currentOffer && <p className="text-sm text-muted-foreground">{tx(lang, "No se pudo identificar la revisión vigente. Revisa Ofertas y pagos.", "The current revision could not be identified. Review Offers & payments.")}</p>}
      {data.acceptanceFromPayment && !historical && <p className="text-sm">{tx(lang, "Aceptación comercial respaldada por el pago verificado; no se registró un clic del cliente.", "Commercial acceptance is supported by verified payment; no customer click was recorded by this action.")}</p>}
      {historical && <p role="note" data-testid="sent-followup-not-sent" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        {tx(lang, "Sin envío de cotización ni enlace de pago. Verificar un pago histórico no confirma ni cierra el servicio.", "No quote or payment link was sent. Verifying a historical payment does not book or close the move.")}
        {!canRecord && <> {tx(lang, "Se necesita una revisión preparada del acuerdo exacto y la configuración de verificación histórica.", "A prepared revision of the exact agreement and historical verification setup are required.")}</>}
      </p>}
      {!historical && deadline && <p className="text-xs text-muted-foreground">{tx(lang, "Vencimiento", "Deadline")}: {date(deadline)}{expired && <> · {tx(lang, "Oferta vencida", "Offer expired")}</>}</p>}
      <Dialog open={dialog === "reminder"} onOpenChange={value => { if (!value && !dispatching) { setDialog(null); setPreview(null); setError(""); } }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>{tx(lang, "Enviar recordatorio", "Send reminder")}</DialogTitle>
          <DialogDescription>{tx(lang, "Revisa el mensaje exacto antes de enviarlo.", "Review the exact message before sending.")}</DialogDescription></DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <section className="space-y-3">
        <div className="flex items-start gap-2"><Send className="mt-0.5 h-4 w-4 text-[#ff6c00]" /><div><h3 className="font-semibold text-[#24152e]">{tx(lang, "Contacto deliberado", "Deliberate contact")}</h3><p className="text-xs text-[#6d6075]">{tx(lang, "Revisa el mensaje exacto de esta revisión antes de crear el envío.", "Review the exact message for this revision before creating the send.")}</p></div></div>
        <PlatformSelect aria-label={tx(lang, "Motivo del recordatorio", "Reminder purpose")} value={purpose} disabled={historical || dispatching} onChange={event => { setPurpose(event.target.value as Purpose); setPreview(null); }}>
          <option value="payment" disabled={historical}>{tx(lang, "Recordatorio de pago", "Payment reminder")}</option>
          <option value="move">{tx(lang, "Seguimiento de mudanza", "Move follow-up")}</option>
        </PlatformSelect>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1"><Label>{tx(lang, "Canal", "Channel")}</Label><PlatformSelect className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={channel} onChange={event => { setChannel(event.target.value as "email" | "manual_whatsapp"); setPreview(null); }}><option value="email" disabled={!data.emailReady}>Email</option><option value="manual_whatsapp">WhatsApp · {tx(lang, "compartir manualmente", "manual share")}</option></PlatformSelect></div>
          <Button variant="outline" disabled={!canOperate || !previewDependenciesReady || !currentOffer?.id || previewLoading || finance.isFetching} onClick={makePreview}>{previewLoading ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}{tx(lang, "Vista previa", "Preview message")}</Button>
        </div>
        {!data.emailReady && channel === "email" && <p className="text-xs text-[#8e352c]">{tx(lang, "El correo no está disponible: falta una configuración de envío aprobada.", "Email is unavailable because an approved sending mailbox is not ready.")}</p>}
        {!canOperate && <p className="text-xs text-[#6d6075]">{tx(lang, "Operación no disponible; consulta permisos o estado de la cotización.", "Operation unavailable; check permissions or quote status.")}</p>}
        {channel === "manual_whatsapp" && <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-950">{tx(lang, "WhatsApp se comparte manualmente. Crear o abrir un enlace no demuestra que el mensaje se haya enviado, entregado ni leído.", "WhatsApp is shared manually. Creating or opening a link is not proof that a message was sent, delivered, or read.")}</p>}
        {preview && previewIsCurrent && (preview.payload.blocked ? <p role="alert" className="text-sm text-destructive">{typeof preview.payload.blocked === "string" ? safeStatusMessage(lang, preview.payload.blocked) : preview.payload.notice}</p> : <div className="space-y-3 rounded-lg border border-[#d9d0df] bg-[#fbf9fc] p-3" data-testid="sent-followup-preview" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold text-[#351d3d]">{tx(lang, "Mensaje exacto · revisión", "Exact message · revision")} v{String(preview.payload.offerVersion)}</h4><span className="font-mono text-[11px] text-[#6d6075]">{currentOffer?.id}</span></div>
          <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
            <dt className="font-semibold text-[#6d6075]">{tx(lang, "Destinatario", "Recipient")}</dt><dd className="break-all text-[#351d3d]">{preview.payload.recipient || "—"}</dd>
            {preview.payload.subject && <><dt className="font-semibold text-[#6d6075]">{tx(lang, "Asunto", "Subject")}</dt><dd className="text-[#351d3d]">{preview.payload.subject}</dd></>}
            {preview.payload.expiresAt && <><dt className="font-semibold text-[#6d6075]">{tx(lang, "Vigente hasta", "Expires")}</dt><dd className="text-[#351d3d]">{date(preview.payload.expiresAt)}</dd></>}
          </dl>
          <div className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-[#e5dfe8] bg-white p-3 text-sm text-[#351d3d]" data-testid="sent-followup-preview-body">{preview.payload.body}</div>
          {preview.payload.notice && <p className="text-xs text-[#6d6075]">{preview.payload.notice}</p>}
          <div className="flex flex-col gap-2 border-t border-[#e5dfe8] pt-3 sm:flex-row sm:items-center sm:justify-between">
            {channel === "manual_whatsapp" && <span className="text-xs text-amber-900">{tx(lang, "Enlace manual ≠ evidencia de envío", "Manual link ≠ proof of sending")}</span>}
            <Button className="sm:ml-auto" disabled={!canOperate || !dependenciesReady || !previewIsCurrent || !preview.payload.previewToken || operation.isPending || dispatching || (channel === "email" && !data.emailReady)} onClick={sendReminder}>
              {channel === "email" ? <Mail className="mr-2 h-4 w-4" /> : <MessageCircle className="mr-2 h-4 w-4" />}
               {channel === "email" ? tx(lang, "Enviar correo", "Send email") : tx(lang, "Crear enlace", "Create share link")}
            </Button>
          </div>
          <CommercialActionGuidance lang={lang} blockers={[
            (operation.isPending || dispatching) && { message: tx(lang, "Operación pendiente. No vuelvas a enviar.", "Operation pending. Do not send again.") },
            !data.emailReady && channel === "email" && { message: tx(lang, "El correo aprobado no está disponible.", "The approved sending mailbox is unavailable.") },
          ]} />
        </div>)}
      </section>
      </DialogContent></Dialog>

      {!!data.reminders?.length && <details className="space-y-2 rounded-lg border p-3">
        <summary className="cursor-pointer text-sm font-medium">{tx(lang, "Recordatorios", "Reminders")} · {stateLabel(lang, data.reminders[0].status)}</summary>
        {data.reminders.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e5dfe8] bg-white p-3">
            <div className="min-w-0"><p className="break-all text-sm font-semibold text-[#351d3d]">{item.channel === "email" ? "Email" : "WhatsApp · manual"} <span className="font-mono text-xs font-normal text-[#6d6075]">· {item.offerRevisionId}</span></p><p className="mt-1 text-xs text-[#6d6075]">{date(item.createdAt)}{item.providerId ? ` · ${item.providerId}` : ""}{item.safeError ? ` · ${safeStatusMessage(lang, item.safeError)}` : ""}</p></div>
            <div className="flex flex-wrap items-center gap-2"><Badge variant="outline" className={statusTone(item.status)}>{stateLabel(lang, item.status)}</Badge>
              {item.status === "queued" && <Button size="sm" variant="outline" disabled={!canOperate || !dependenciesReady || operation.isPending || dispatching} onClick={() => dispatchQueued(item.id)}>{tx(lang, "Despachar", "Dispatch")}</Button>}
               {canShareManualUrl && item.status === "manual_share_only" && item.offerRevisionId === currentOffer?.id && <Button size="sm" variant="outline" onClick={() => void openManual(item.id)}>{tx(lang, "Abrir WhatsApp", "Open WhatsApp")}</Button>}
            </div>
            {item.channel === "manual_whatsapp" && <p className="w-full text-xs text-amber-900">{tx(lang, "Compartir manualmente no demuestra que el mensaje se envió, entregó o leyó.", "Manual sharing is not proof that the message was sent, delivered, or read.")}</p>}
          </div>)}
      </details>}

      <Dialog open={dialog === "payment"} onOpenChange={value => { if (!value && !operation.isPending) { setDialog(null); setError(""); } }}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
          <DialogHeader><DialogTitle>{canVerify ? tx(lang, "Confirmar pago", "Confirm payment") : tx(lang, "Registrar evidencia", "Record evidence")}</DialogTitle>
            <DialogDescription>{tx(lang, "Verificar fondos externos no confirma la reserva. Las excepciones se revisan en Ofertas y pagos.", "Verifying external funds does not book the move. Review exceptions in Offers & payments.")}</DialogDescription>
          </DialogHeader>
          <section className="space-y-3">
            {!currentOffer ? <p className="rounded-lg bg-[#fbf9f6] p-3 text-sm text-[#6d6075]">{tx(lang, "No hay una revisión de oferta disponible. El estado financiero no se puede inferir.", "No offer revision is available. Finance status cannot be inferred.")}</p> : <>
              {canVerify && pendingExternal.length > 0 && <PlatformSelect aria-label={tx(lang, "Comprobante a verificar", "Receipt to verify")} value={selectedReceiptId} onChange={e => setSelectedReceiptId(e.target.value)}>
                <option value="">{tx(lang, "Registrar otro comprobante", "Record another receipt")}</option>
                {pendingExternal.map(row => <option key={row.id} value={row.id}>{money(row.amount, row.currency)} · {row.reference}</option>)}
              </PlatformSelect>}
              {existingReceipt && <p className="text-sm">{money(existingReceipt.amount, existingReceipt.currency)} · {date(existingReceipt.effectiveAt)} · {existingReceipt.reference} · {existingReceipt.evidenceReference}</p>}
              {!existingReceipt && <div className="grid gap-2 sm:grid-cols-2" data-testid="sent-followup-receipt">
                <div><Label htmlFor={`payment-source-${quoteId}`}>{tx(lang, "Origen", "Source")}</Label><PlatformSelect id={`payment-source-${quoteId}`} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={receipt.source} onChange={event => setReceipt({ ...receipt, source: event.target.value })}><option value="bank_transfer">{tx(lang, "Transferencia bancaria", "Bank transfer")}</option><option value="external_other">{tx(lang, "Otro externo", "Other external")}</option></PlatformSelect></div>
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
              </div>}
              {canVerify && <div className="space-y-2">
                <Label htmlFor={`payment-verification-${quoteId}`}>{tx(lang, "Motivo de verificación", "Verification reason")}</Label>
                <Input id={`payment-verification-${quoteId}`} maxLength={2000} value={verifyReason} onChange={e => setVerifyReason(e.target.value)} />
                {historical && <>
                  <Label htmlFor={`payment-terms-${quoteId}`}>{tx(lang, "Evidencia del acuerdo histórico exacto", "Evidence of exact historical agreement")}</Label>
                  <Input id={`payment-terms-${quoteId}`} maxLength={2000} value={termsEvidence} onChange={e => setTermsEvidence(e.target.value)} />
                  <p className="text-xs text-muted-foreground">{tx(lang, "Indica dónde consta el acuerdo con el cliente para el precio, fecha y alcance de esta revisión.", "Identify the evidence that the customer agreed to this revision's price, date and scope.")}</p>
                </>}
              </div>}
              <CommercialActionGuidance lang={lang} blockers={[
                !canOperate && { message: tx(lang, "La etapa o tus permisos no permiten registrar fondos.", "The current stage or your permissions do not allow recording funds.") },
                !existingReceipt && !receiptValid && { message: tx(lang, "Completa importe positivo, moneda de tres letras, fecha válida en la zona indicada, referencia y evidencia.", "Complete a positive amount, three-letter currency, valid date in the indicated timezone, reference and evidence.") },
                currentOffer.id !== openedRevision && { message: tx(lang, "Cambió la revisión. Cierra y vuelve a abrir el formulario.", "The revision changed. Close and reopen this form.") },
                operation.isPending && { message: tx(lang, "Guardado pendiente.", "Save pending.") },
              ]} />
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <div className="flex flex-wrap gap-2">
                {canVerify && <Button disabled={!canOperate || !canRecord || finance.isFetching || currentOffer.id !== openedRevision || operation.isPending ||
                  (!existingReceipt && (!receiptValid || !!selectedReceiptId)) || !verifyReason.trim() || (historical && !termsEvidence.trim())}
                  onClick={() => submitReceipt(true)}>{existingReceipt ? tx(lang, "Verificar pago", "Verify payment") : tx(lang, "Registrar y verificar", "Record and verify")}</Button>}
                {!selectedReceiptId && <Button variant={canVerify ? "outline" : "default"} disabled={!canOperate || !canRecord || finance.isFetching || currentOffer.id !== openedRevision || !receiptValid || operation.isPending}
                  onClick={() => submitReceipt(false)}>{tx(lang, "Guardar comprobante", "Save receipt")}</Button>}
              </div>
            </>}
          </section>
      </DialogContent></Dialog>
      <details className="rounded-xl border border-[#e5dfe8] bg-white">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">{tx(lang, "Detalles de diagnóstico y evidencia", "Diagnostic details & evidence")}</summary>
        <div className="space-y-4 border-t border-[#e5dfe8] p-3 sm:p-4">
          {data.toku?.blocked && hasTokuEvidence && <p role="alert" className="text-sm text-destructive">{tx(lang, "Toku está bloqueado para esta cotización.", "Toku is blocked for this quote.")}</p>}
          {!historical && data.finance.paymentLinkIncluded === false && <p className="text-sm">{tx(lang, "Esta revisión se envió sin enlace de pago. Usa una nueva revisión autorizada si hace falta un enlace.", "This revision was sent without a payment link. Use an authorized new revision if a link is needed.")}</p>}
          <p className="text-sm">{tx(lang, "Comprobantes pendientes", "Pending receipt total")}: {pendingReceiptTotal == null ? "—" : money(String(pendingReceiptTotal), currency)}
            {" · "}{tx(lang, "Excepciones abiertas", "Open exceptions")}: {pendingExceptions?.length ?? "—"} ({exceptionTotal == null ? "—" : money(String(exceptionTotal), currency)})</p>
          <div className="rounded-xl border border-[#e5dfe8] bg-white p-3 text-sm"><p className="font-semibold text-[#351d3d]">{tx(lang, "Evidencia de envío vigente", "Current-send evidence")}</p>{data.sendEvidence ? <><p className="mt-1">{data.sendEvidence.currentSend ? tx(lang, "Hay evidencia asociada a la versión vigente.", "Evidence is associated with the current revision.") : tx(lang, "No hay confirmación de envío de la versión vigente.", "No current-revision send confirmation.")}</p><p className="mt-1 text-xs text-[#6d6075]">{tx(lang, "Revisión", "Revision")}: {data.sendEvidence.providerEvidence?.offerRevisionId || data.sendEvidence.providerEvidence?.revisionId || "—"} · {tx(lang, "Importe", "Amount")}: {data.sendEvidence.providerEvidence?.amount != null ? money(String(data.sendEvidence.providerEvidence.amount), data.sendEvidence.providerEvidence?.currency || currency) : "—"}</p></> : <p className="mt-1 text-[#6d6075]">{tx(lang, "No se proporcionó evidencia de envío; el estado no se infiere.", "Send evidence was not returned; status is not inferred.")}</p>}</div>
          {data.sendEvidence?.providerEvidence && <p className="text-xs text-[#6d6075]">
            {tx(lang, "Aceptación por proveedor", "Provider acceptance")}: {date(data.sendEvidence.acceptedAt)} ·
            {tx(lang, "Evidencia", "Evidence")}: {data.sendEvidence.providerEvidence.messageId || "—"}.
            {" "}{tx(lang, "No demuestra entrega ni lectura.", "This does not prove delivery or reading.")}
          </p>}
      <section className="space-y-2 rounded-xl border border-[#e5dfe8] bg-white p-4">
        <h3 className="font-semibold text-[#24152e]">{tx(lang, "Respuesta y evidencia del proveedor", "Acknowledgment & provider evidence")}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg bg-[#fbf9f6] p-3 text-sm"><p className="text-xs font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Aceptación", "Acknowledgment")}</p>{data.acknowledgment ? <p className="mt-1 text-[#351d3d]">{date(data.acknowledgment.acceptedAt)}<span className="mt-1 block break-all font-mono text-xs">{data.acknowledgment.offerRevisionId}</span></p> : <p className="mt-1 text-[#6d6075]">{noAcknowledgment}</p>}</div>
          <div className="rounded-lg bg-[#fbf9f6] p-3 text-sm"><p className="text-xs font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Última evidencia Toku", "Latest Toku evidence")}</p>{data.lastProviderEvidence ? <p className="mt-1 break-words text-[#351d3d]">{localizedStatus(lang, data.lastProviderEvidence.type)} · {safeStatusMessage(lang, data.lastProviderEvidence.reason)}<span className="mt-1 block text-xs">{data.lastProviderEvidence.evidenceReference || "—"} · {date(data.lastProviderEvidence.createdAt)}</span></p> : <p className="mt-1 text-[#6d6075]">{noProviderEvidence}</p>}</div>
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
          historical && { message: tx(lang, "Este registro requiere una oferta realmente enviada; el avance administrativo no acredita envío.", "This record requires an actually sent offer; administrative placement is not send evidence.") },
          !currentOffer?.id && { message: tx(lang, "Falta una revisión de oferta vigente.", "A current offer revision is required.") },
          !contact.outcome && { message: tx(lang, "Selecciona el resultado del contacto.", "Select the contact outcome."), fieldId: `followup-outcome-${quoteId}` },
          !contact.evidenceReference.trim() && { message: tx(lang, "Registra la evidencia del contacto.", "Record the contact evidence."), fieldId: `followup-evidence-${quoteId}` },
          operation.isPending && { message: tx(lang, "Guardado pendiente.", "Save pending.") },
        ]} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button variant="outline" disabled={!canOperate || historical || !currentOffer?.id || !contact.outcome || !contact.evidenceReference.trim() || operation.isPending} onClick={() => {
          const fields = { action: "followup", offerRevisionId: currentOffer?.id, channel: contact.channel, outcome: contact.outcome, evidenceReference: contact.evidenceReference.trim() };
          const signature = JSON.stringify(fields);
          operation.mutate({ ...fields, key: ensureKey(signature) });
        }}><CheckCircle2 className="mr-2 h-4 w-4" />{tx(lang, "Registrar contacto", "Record contact")}</Button>
        {!!data.finance.followups?.length && <ol className="space-y-2 border-t pt-3">{data.finance.followups.map(item => <li key={item.id} className="text-xs text-[#514657]"><b>{localizedStatus(lang, item.channel)}</b> · {localizedStatus(lang, item.outcome)} · {date(item.createdAt)} · {item.evidenceReference || "—"}{item.offerRevisionId && <span className="break-all font-mono"> · {item.offerRevisionId}</span>}</li>)}</ol>}
      </section>
    </CardContent>
  </Card>;
}

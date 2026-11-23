import { PlatformSelect } from "@/components/ui/platform-select";
import { formatAmount } from "@shared/numberPresentation";
import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertCircle, CircleDollarSign, Clipboard, ExternalLink, Plus, RefreshCw, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { paymentPolicyText } from "@shared/quoteFinance";
import { formatAppointment, resolveLocalTime, type Disambiguation } from "@shared/cityTime";
import { isValidTimezone } from "@shared/timezone";

type Lang = "es" | "en";
type Receipt = {
  id: string; amount: string; currency: string; status: string; reference?: string;
  evidenceReference?: string; effectiveAt?: string; verifiedAt?: string;
};
type Charge = {
  id: string; offerRevisionId: string; amount: string; currency: string; concept: string;
  expiresAt?: string; paymentInstructions?: string; hostedUrl?: string;
  status: "prepared" | "ready" | "sent" | "partially_paid" | "paid" | "expired" | "closed";
  sentAt?: string; verifiedAt?: string; verified?: boolean | string; balance?: string; receipts?: Receipt[]; providerManaged?: boolean;
};
type Offer = {
  id: string; amount: string; currency: string; deadline?: string;
  deliveryState?: string; acceptedAt?: string; supersededAt?: string; sentAt?: string; verifiedAt?: string;
  paymentRequest?: { hostedUrl?: string };
  snapshot?: { paymentPolicy?: { version?: string }; policyVersion?: string; serviceTimezone?: string; appointmentContext?: { financialTimezone?: string; pickup?: { city?: string; timezone?: string } } };
};
type Finance = {
  offer?: Offer | null; charges?: Charge[] | null; canOperate?: boolean; canVerify?: boolean; canApprove?: boolean; canSupervise?: boolean; canCreateCharge?: boolean;
  state?: { deliveryState?: string; acceptedAt?: string; supersededAt?: string }; sentAt?: string; verifiedAt?: string;
  received?: string; verified?: string; balance?: string;
  payable?: boolean; deadline?: string | null; timezone?: string | null; paymentRequestStatus?: string; providerReversals?: boolean;
  additionalFundsReviewRequired?: boolean;
  exceptions?: Array<{ id: string }>;
  refundPreview?: { calculation?: { paid?: string; fee?: string; taxes?: string; eligible?: string | null; currency?: string }; policy?: { version?: string } | null };
  refundPath?: string; refundNotice?: string; cancellation?: {
    id?: string;
    status?: string; remainingRefundable?: string; calculation?: { paid?: string; fee?: string; taxes?: string; alreadyReturned?: string; eligible?: string; nonRefundable?: string; currency?: string; band?: string; eligibility?: string };
    policy?: string | { version?: string };
  } | null;
  remainingRefundable?: string; refundProviderManaged?: boolean; refunds?: Array<{ id: string; amount: string; status: string; providerManaged?: boolean }>;
};

const tx = (lang: Lang, es: string, en: string) => lang === "es" ? es : en;
const money = (value?: string | null, currency = "MXN", lang: Lang = "en") => value == null || value === ""
  ? "—"
  : `${formatAmount(value, lang)} ${currency}`;
const validHttpsUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !/(stripe|toku)/i.test(url.hostname);
  } catch { return false; }
};
const validHostedUrl = (value: string) => validHttpsUrl(value) || /^\/api\/additional-payment-requests\/[^/?#]+$/.test(value);
const validOfferPaymentUrl = (value: string) => validHostedUrl(value) || /^https:\/\//i.test(value) || /^\/(?!\/)/.test(value);
const statusLabel = (value: string | undefined, lang: Lang) => {
  const status = (value || "").toLowerCase().replaceAll("-", "_").replaceAll(" ", "_");
  if (status === "sent") return tx(lang, "Enviado", "Sent");
  if (status === "queued" || status === "sending") return tx(lang, "Envío pendiente", "Send pending");
  if (status === "review") return tx(lang, "Envío sin resolver", "Unresolved send");
  if (["accepted", "accepted_by_provider"].includes(status)) return tx(lang, "Aceptado por proveedor", "Accepted by provider");
  if (["prepared", "draft", "created"].includes(status)) return tx(lang, "Preparado", "Prepared");
  if (["ready"].includes(status)) return tx(lang, "Listo", "Ready");
  if (["failed", "error", "rejected"].includes(status)) return tx(lang, "Fallido", "Failed");
  if (["partially_paid", "partial"].includes(status)) return tx(lang, "Pago parcial", "Partially paid");
  if (["paid"].includes(status)) return tx(lang, "Pago registrado", "Payment recorded");
  if (["verified", "fully_verified"].includes(status)) return tx(lang, "Verificado", "Verified");
  if (["expired"].includes(status)) return tx(lang, "Vencido", "Expired");
  if (["closed"].includes(status)) return tx(lang, "Cerrado", "Closed");
  if (status === "application_only") return tx(lang, "Solicitud manual · vigencia local", "Manual request · local expiry");
  if (status === "external_unverified") return tx(lang, "Enlace externo · vigencia externa no verificada", "External link · external expiry unverified");
  if (status === "pending_approval") return tx(lang, "Pendiente de aprobación", "Awaiting approval");
  if (status === "cancelled") return tx(lang, "Cancelación aprobada", "Cancellation approved");
  if (status === "approved_pending_execution") return tx(lang, "Autorizado · sin ejecutar", "Authorized · not executed");
  if (status === "processing") return tx(lang, "En procesamiento", "Processing");
  if (status === "succeeded") return tx(lang, "Completado con evidencia", "Completed with evidence");
  if (status === "awaiting_validation" || status === "reconciliation") return tx(lang, "Pendiente de revisión", "Pending review");
  if (["pending", "unresolved", "unknown", ""].includes(status)) return tx(lang, "Sin resolver", "Unresolved");
  return tx(lang, "Sin resolver", "Unresolved");
};
const initialCharge = () => ({ amount: "", currency: "MXN", concept: "", expiresAt: "", paymentInstructions: "" });
const initialLink = () => ({ hostedUrl: "", authorization: "", evidenceReference: "" });
const initialReceipt = () => ({ amount: "", currency: "MXN", reference: "", evidenceReference: "", effectiveAt: "" });
const cancelCodes = ["customer_requested", "duplicate_request", "invalid_request", "provider_unable_to_fulfil", "force_majeure", "other"];
const cancelLabels: Record<string, [string, string]> = {
  customer_requested: ["Solicitud del cliente", "Customer request"], duplicate_request: ["Solicitud duplicada", "Duplicate request"],
  invalid_request: ["Solicitud no válida", "Invalid request"], provider_unable_to_fulfil: ["Proveedor no puede cumplir", "Provider unable to fulfil"],
  force_majeure: ["Fuerza mayor", "Force majeure"], other: ["Otro motivo", "Other reason"],
};

export function OfferFinanceWorkspace({
  quoteId, lang, finance, onRefresh,
}: { quoteId: string; lang: Lang; finance?: Finance; onRefresh: () => Promise<unknown> }) {
  const [dialog, setDialog] = useState<"charge" | "refund" | null>(null);
  const [selectedCharge, setSelectedCharge] = useState<string | null>(null);
  const [charge, setCharge] = useState(initialCharge);
  const [link, setLink] = useState(initialLink);
  const [receipt, setReceipt] = useState(initialReceipt);
  const [verify, setVerify] = useState({ reason: "", evidenceReference: "", reference: "" });
  const [refundAmount, setRefundAmount] = useState("");
  const [cancelDraft, setCancelDraft] = useState({ reasonCode: "customer_requested", reason: "", initiator: "customer", evidenceReference: "" });
  const [approvalReason, setApprovalReason] = useState("");
  const [error, setError] = useState("");
  const [lastAttempt, setLastAttempt] = useState<{ body: Record<string, unknown>; endpoint?: string } | null>(null);
  const [copied, setCopied] = useState("");
  const keys = useRef<Record<string, string>>({});
  const pendingRequest = useRef(false);

  useEffect(() => {
    setDialog(null); setSelectedCharge(null); setCharge(initialCharge()); setLink(initialLink());
    setReceipt(initialReceipt()); setVerify({ reason: "", evidenceReference: "", reference: "" });
    setRefundAmount(""); setCancelDraft({ reasonCode: "customer_requested", reason: "", initiator: "customer", evidenceReference: "" });
    setApprovalReason(""); setError(""); setLastAttempt(null); keys.current = {}; pendingRequest.current = false; setCopied("");
  }, [quoteId]);

  const currentOffer = finance?.offer;
  const financialZone = currentOffer?.snapshot?.appointmentContext?.financialTimezone || currentOffer?.snapshot?.serviceTimezone || finance?.timezone || "";
  const [financialDisambiguation, setFinancialDisambiguation] = useState("");
  const localDate = (value: string | undefined, language: Lang) =>
    formatAppointment(value, { timezone: financialZone }, language);
  const resolvedInput = (value: string) => {
    try { return resolveLocalTime(value, financialZone, (financialDisambiguation || undefined) as Disambiguation | undefined); }
    catch { return null; }
  };
  const clockError = (value: string) => {
    if (!value) return null;
    try { resolveLocalTime(value, financialZone, (financialDisambiguation || undefined) as Disambiguation | undefined); return null; }
    catch (error) { return (error as Error).message; }
  };
  const offerState = finance?.state || currentOffer;
  const offerSentAt = finance?.state?.acceptedAt || currentOffer?.sentAt || finance?.sentAt;
  const offerVerifiedAt = currentOffer?.verifiedAt || finance?.verifiedAt;
  const charges = finance?.charges || [];
  const mutation = useMutation({
    mutationFn: async ({ body, endpoint }: { body: Record<string, unknown>; endpoint?: string }) => {
      const response = await fetch(endpoint || `/api/admin/quotes/${quoteId}/additional-charges`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      if (!response.ok) {
        const problem = await response.json().catch(() => null);
        throw new Error(problem?.message || problem?.error || `Request failed (${response.status})`);
      }
      return response.json();
    },
    onSuccess: async (_result, variables) => {
      setError("");
      setLastAttempt(null);
      if (typeof variables.body.key === "string") {
        for (const [signature, key] of Object.entries(keys.current)) if (key === variables.body.key) delete keys.current[signature];
      }
      if (variables.body.action === "create") setCharge(initialCharge());
      if (variables.body.action === "link") setLink(initialLink());
      if (variables.body.action === "receipt") setReceipt(initialReceipt());
      if (variables.body.action === "verify") setVerify({ reason: "", evidenceReference: "", reference: "" });
      if (variables.body.action === "sent") setSelectedCharge(null);
      if (variables.body.action === "refund") setRefundAmount("");
      if (variables.body.action === "cancel") setCancelDraft({ reasonCode: "customer_requested", reason: "", initiator: "customer", evidenceReference: "" });
      if (variables.body.action === "approve_cancel") setApprovalReason("");
      if (!["cancel", "approve_cancel"].includes(String(variables.body.action))) setDialog(null);
      await onRefresh();
    },
    onError: reason => setError((reason as Error).message),
    onSettled: () => { pendingRequest.current = false; },
  });
  const now = Date.now();
  const chargeExpired = (item: Charge) => item.status === "expired" || (!!item.expiresAt && new Date(item.expiresAt).getTime() <= now);
  const remainingRefundable = finance?.remainingRefundable;
  const pendingRefunds = (finance?.refunds || []).filter(item => ["processing", "pending", "pending_approval", "approved_pending_execution"].includes(item.status.toLowerCase()));
  const pendingAmount = pendingRefunds.reduce((total, item) => total + Number(item.amount || 0), 0);
  const calculation = finance?.cancellation?.calculation || finance?.refundPreview?.calculation;
  const paymentRequestUrl = currentOffer?.paymentRequest?.hostedUrl || "";
  const effectiveDeadline = finance?.deadline || undefined;
  const deadlineTime = effectiveDeadline ? new Date(effectiveDeadline).getTime() : NaN;
  const deadlineValid = Number.isFinite(deadlineTime);
  const deadlineExpired = deadlineValid && deadlineTime <= now;
  const offerLinkAvailable = !!paymentRequestUrl && !!finance?.payable && deadlineValid && !deadlineExpired && validOfferPaymentUrl(paymentRequestUrl);
  const showRemainingRefundable = finance?.cancellation?.status === "cancelled" && remainingRefundable != null;
  const verifiedAmount = Number(finance?.verified || 0);
  const grossOfferAmount = Number(currentOffer?.amount || 0);
  const paymentSummary = finance?.providerReversals
    ? tx(lang, "Reverso registrado · requiere conciliación", "Reversal recorded · reconciliation required")
    : finance?.exceptions?.length
      ? tx(lang, "Requiere conciliación", "Reconciliation required")
    : verifiedAmount >= grossOfferAmount && grossOfferAmount > 0
      ? tx(lang, "Pago totalmente verificado", "Fully verified")
      : verifiedAmount > 0
        ? tx(lang, "Pago verificado parcialmente", "Partially verified")
        : Number(finance?.received || 0) > 0
          ? tx(lang, "Comprobante recibido · pendiente de verificación", "Receipt recorded · verification pending")
          : tx(lang, "Pago pendiente", "Payment pending");

  const submit = (body: Record<string, unknown>, endpoint?: string, needsKey = false) => {
    if (pendingRequest.current) return;
    setError("");
    const signature = JSON.stringify(body);
    const attempt = { endpoint, body: needsKey ? { ...body, key: keys.current[signature] || (keys.current[signature] = crypto.randomUUID()) } : body };
    setLastAttempt(attempt);
    pendingRequest.current = true;
    mutation.mutate(attempt);
  };
  const retry = () => {
    if (!lastAttempt || pendingRequest.current) return;
    pendingRequest.current = true;
    mutation.mutate(lastAttempt);
  };
  const copy = async (value: string, id: string) => {
    try { await navigator.clipboard.writeText(new URL(value, window.location.origin).href); setCopied(id); window.setTimeout(() => setCopied(""), 1800); }
    catch { setError(tx(lang, "No se pudo copiar el enlace.", "Could not copy the link.")); }
  };
  const dateToIso = (value: string) => value ? resolvedInput(value)?.toISOString() : undefined;

  return <section className="space-y-4" aria-label={tx(lang, "Resumen financiero", "Finance overview")}>
    <p className="text-sm">{tx(lang, "Fechas financieras: zona contractual del origen", "Financial dates: contractual origin timezone")} · {financialZone || tx(lang, "Pendiente de revisión; no se pueden ingresar fechas", "Needs review; date entry unavailable")}</p>
    {finance?.canOperate && <label className="block text-sm">{tx(lang, "Si una hora se repite por cambio de horario", "If a clock time repeats at a seasonal transition")}<PlatformSelect className="ml-2 rounded border p-2" value={financialDisambiguation} onChange={event => setFinancialDisambiguation(event.target.value)}><option value="">{tx(lang, "Solicitar elección si es necesario", "Require explicit choice when needed")}</option><option value="earlier">{tx(lang, "Primera ocurrencia", "Earlier occurrence")}</option><option value="later">{tx(lang, "Segunda ocurrencia", "Later occurrence")}</option></PlatformSelect></label>}
    {finance?.additionalFundsReviewRequired && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{tx(lang, "Hay dinero adicional registrado que requiere revisión financiera individual. No se puede aprobar la cancelación ni autorizar nuevos reembolsos con la política de la oferta original.", "Additional funds are recorded and need individual finance review. Cancellation approval and new refund authorizations cannot use the original-offer policy.")}</div>}
    {finance?.providerReversals && <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{tx(lang, "Se registró un reverso. El total bruto verificado es histórico y no representa un pago completo vigente; requiere conciliación.", "A reversal is recorded. Gross verified total is historical and does not represent a currently fully paid balance; reconciliation is required.")}</p>}
    {currentOffer && currentOffer.snapshot?.paymentPolicy?.version !== "approved-commercial-v1" && currentOffer.snapshot?.policyVersion !== "approved-commercial-v1" && <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{tx(lang, "Oferta heredada: revisa términos y política antes de operar. La fecha vigente se muestra desde Finanzas.", "Legacy offer: review its terms and policy before operating. The effective deadline is shown from Finance.")}</p>}
    {finance?.cancellation?.calculation?.eligibility === "pending_finance_review" && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{tx(lang, "El reembolso requiere revisión individual de política y evidencia; no se calcula un saldo por suposición.", "Refund requires individual policy and evidence review; no balance is estimated.")}</p>}
    <div className="grid gap-3 sm:grid-cols-[1.2fr_.8fr]">
      <article className="rounded-xl border border-[#d9d0df] bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Oferta vigente", "Current offer")}</p>
            {currentOffer ? <>
              <p className="mt-1 text-2xl font-bold tracking-tight text-[#351d3d]">{money(currentOffer.amount, currentOffer.currency, lang)}</p>
              <p className="mt-1 text-xs text-[#6d6075]">{tx(lang, "Versión", "Revision")} {currentOffer.id}</p>
            </> : <p className="mt-2 text-sm text-[#6d6075]">{tx(lang, "No hay una oferta financiera vigente.", "There is no current finance offer.")}</p>}
          </div>
          <Badge variant="outline" className="max-w-full whitespace-normal">{statusLabel(offerState?.deliveryState || finance?.paymentRequestStatus, lang)}</Badge>
        </div>
        {currentOffer && <div className="mt-4 grid gap-x-4 gap-y-2 border-t border-[#eee8ef] pt-3 text-xs sm:grid-cols-2">
          <p><b>{tx(lang, "Envío aceptado por proveedor", "Send accepted by provider")}:</b> {localDate(offerSentAt, lang)}</p>
          <p><b>{tx(lang, "Alcance del registro", "What this record means")}:</b> {offerSentAt ? tx(lang, "Aceptación registrada; no demuestra envío efectivo, entrega ni lectura.", "Acceptance recorded; it does not prove a send occurred, delivery, or reading.") : tx(lang, "Sin aceptación de envío registrada. Preparar una oferta o un enlace no confirma el envío.", "No send acceptance is recorded. Preparing an offer or link does not confirm sending.")}</p>
          <p><b>{finance?.providerReversals ? tx(lang, "Verificación bruta · histórica", "Gross verification · historical") : tx(lang, "Pago verificado", "Payment verified")}:</b> {localDate(offerVerifiedAt, lang)}</p>
          {offerState?.supersededAt && <p><b>{tx(lang, "Sustituida", "Superseded")}:</b> {localDate(offerState.supersededAt, lang)}</p>}
          <p><b>{tx(lang, "Vigencia efectiva", "Effective deadline")}:</b> {localDate(effectiveDeadline, lang)}</p>
        </div>}
        {currentOffer && <div className="mt-3 grid grid-cols-3 gap-2 border-t border-[#eee8ef] pt-3">
          <div><p className="text-[10px] font-semibold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Recibido · registro", "Received · recorded")}</p><p className="mt-1 text-sm font-bold text-[#351d3d]">{money(finance?.received, currentOffer.currency, lang)}</p></div>
          <div><p className="text-[10px] font-semibold uppercase tracking-wide text-[#6d6075]">{finance?.providerReversals ? tx(lang, "Bruto verificado · histórico", "Gross verified · historical") : tx(lang, "Verificado", "Verified")}</p><p className="mt-1 text-sm font-bold text-[#351d3d]">{money(finance?.verified, currentOffer.currency, lang)}</p></div>
          <div><p className="text-[10px] font-semibold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Saldo pendiente", "Balance due")}</p><p className="mt-1 text-sm font-bold text-[#351d3d]">{finance?.providerReversals ? tx(lang, "Por conciliar", "Under review") : money(finance?.balance, currentOffer.currency, lang)}</p></div>
        </div>}
        {currentOffer && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#eee8ef] pt-3">
          <div><p className="text-xs font-semibold text-[#351d3d]">{tx(lang, "Estado del pago", "Payment status")}: {paymentSummary}</p><p className="text-xs text-[#6d6075]">{finance?.providerReversals ? tx(lang, "Estado bruto histórico · conciliación requerida", "Historical gross status · reconciliation required") : statusLabel(finance?.paymentRequestStatus, lang)}</p></div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={!offerLinkAvailable} onClick={() => void copy(paymentRequestUrl, "offer")}>{copied === "offer" ? tx(lang, "Copiado", "Copied") : tx(lang, "Copiar solicitud", "Copy request")}</Button>
            {offerLinkAvailable ? <Button size="sm" variant="outline" asChild><a href={new URL(paymentRequestUrl, window.location.origin).href} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1 h-4 w-4" />{tx(lang, "Abrir solicitud", "Open request")}</a></Button> : <Button size="sm" variant="outline" disabled><ExternalLink className="mr-1 h-4 w-4" />{tx(lang, deadlineExpired ? "Solicitud vencida" : !paymentRequestUrl ? "Sin solicitud" : !deadlineValid ? "Sin vigencia efectiva" : "No disponible", deadlineExpired ? "Request expired" : !paymentRequestUrl ? "No request" : !deadlineValid ? "No effective deadline" : "Unavailable")}</Button>}
          </div>
          {!finance?.payable && <p className="w-full text-xs text-[#6d6075]">{tx(lang, "La oferta no admite pagos en este momento.", "The offer does not accept payments right now.")}</p>}
          {deadlineExpired && <p className="w-full text-xs text-[#8e352c]">{tx(lang, "La fecha efectiva venció; el enlace está deshabilitado.", "The effective deadline passed; the link is disabled.")}</p>}
          {!deadlineValid && <p className="w-full text-xs text-[#8e352c]">{tx(lang, "No hay una fecha efectiva válida; el enlace está deshabilitado.", "No valid effective deadline; the link is disabled.")}</p>}
        </div>}
        <p className="mt-3 rounded-lg bg-[#f7f1f8] p-3 text-xs leading-relaxed text-[#514657]">
          {tx(lang, "Este panel registra evidencia; no envía mensajes, no realiza débitos ni garantiza que un pago o enlace tenga éxito.", "This panel records evidence; it does not send messages, debit funds, or guarantee a payment or link will succeed.")}
        </p>
      </article>
      <article className="rounded-xl border border-[#d9d0df] bg-[#fbf9f6] p-4">
        <div className="flex items-center gap-2 text-[#351d3d]"><CircleDollarSign className="h-4 w-4 text-[#ff6c00]" /><h3 className="font-semibold">{tx(lang, "Reembolso", "Refund")}</h3></div>
        <p className="mt-3 text-xs text-[#6d6075]">{!finance?.cancellation ? tx(lang, "Requiere revisión de política y registro de cancelación.", "Requires policy review and a recorded cancellation.") : tx(lang, "Saldo reservado restante · no es el pago original", "Remaining reserved balance · not the original payment")}</p>
        <p className="mt-1 text-xl font-bold text-[#351d3d]">{!showRemainingRefundable ? tx(lang, "Requiere revisión de política", "Requires policy review") : money(remainingRefundable, finance?.cancellation?.calculation?.currency || currentOffer?.currency || "MXN", lang)}</p>
        <Button variant="outline" size="sm" className="mt-3" onClick={() => { setError(""); setDialog("refund"); }}>
          {tx(lang, "Reembolsar", "Refund")}
        </Button>
      </article>
    </div>

    <article className="rounded-xl border border-[#d9d0df] bg-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eee8ef] p-4">
        <div><h3 className="font-semibold text-[#24152e]">{tx(lang, "Cargos adicionales", "Additional charges")}</h3><p className="mt-1 text-xs text-[#6d6075]">{tx(lang, "Cobros manuales; no crean enlaces, mensajes ni débitos automáticamente.", "Manual collection; does not automatically create links, messages, or debits.")}</p></div>
        <Button size="sm" disabled={!finance?.canCreateCharge || !currentOffer} onClick={() => { setCharge({ ...initialCharge(), currency: currentOffer?.currency || "MXN" }); setError(""); setDialog("charge"); }}><Plus className="mr-1.5 h-4 w-4" />{tx(lang, "Cobro adicional", "Additional charge")}</Button>
      </header>
      {finance?.charges === null ? <div className="p-4 text-sm text-amber-950">{tx(lang, "Cargos adicionales no verificables: el historial de ajustes no está disponible.", "Additional charges cannot be verified: adjustment history is unavailable.")}</div> : charges.length === 0 ? <div className="p-4 text-sm text-[#6d6075]">{tx(lang, "Todavía no hay cargos adicionales.", "No additional charges yet.")}</div> : <div className="divide-y divide-[#eee8ef]">
        {charges.map(item => {
          const expired = chargeExpired(item);
          const closed = item.status === "closed";
          const href = validHostedUrl(item.hostedUrl || "") && !expired && !closed ? item.hostedUrl : "";
          const expanded = selectedCharge === item.id;
          return <div key={item.id} className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold text-[#351d3d]">{item.concept} <span className="font-normal text-[#6d6075]">· {money(item.amount, item.currency, lang)}</span></p>
                <p className="mt-1 text-xs text-[#6d6075]">{tx(lang, "Saldo", "Balance")}: {money(item.balance, item.currency, lang)} · {tx(lang, "Vence", "Expires")}: {localDate(item.expiresAt, lang)}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2"><Badge variant="outline">{statusLabel(item.status, lang)}</Badge><span className="text-xs text-[#6d6075]">{tx(lang, "Oferta", "Offer")} {item.offerRevisionId}</span></div>
              </div>
              <div className="flex flex-wrap gap-2">
                {href ? <>
                  <Button size="sm" variant="outline" onClick={() => void copy(href, item.id)} aria-label={tx(lang, "Copiar enlace de pago", "Copy payment link")}><Clipboard className="mr-1.5 h-4 w-4" />{copied === item.id ? tx(lang, "Copiado", "Copied") : tx(lang, "Copiar enlace", "Copy link")}</Button>
                  <Button size="sm" variant="outline" asChild><a href={new URL(href, window.location.origin).href} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1.5 h-4 w-4" />{tx(lang, "Abrir", "Open")}</a></Button>
                </> : <Button size="sm" variant="outline" disabled aria-label={tx(lang, "Enlace vencido o no disponible", "Link expired or unavailable")}><ExternalLink className="mr-1.5 h-4 w-4" />{tx(lang, closed ? "Cargo cerrado" : expired ? "Enlace vencido" : "Sin enlace", closed ? "Charge closed" : expired ? "Link expired" : "No link")}</Button>}
                <Button size="sm" variant="ghost" aria-expanded={expanded} onClick={() => { setSelectedCharge(expanded ? null : item.id); setReceipt({ ...initialReceipt(), currency: item.currency }); setLink(initialLink()); setVerify({ reason: "", evidenceReference: "", reference: "" }); setError(""); }}>{expanded ? tx(lang, "Cerrar detalles", "Close details") : tx(lang, "Detalles y acciones", "Details & actions")}</Button>
              </div>
            </div>
            {expanded && <div className="mt-4 space-y-4 rounded-lg bg-[#fbf9f6] p-3">
              <div className="grid gap-2 text-xs sm:grid-cols-2">
                <p><b>{tx(lang, "Instrucciones", "Instructions")}:</b> {item.paymentInstructions || "—"}</p>
                <p><b>{tx(lang, "Enlace hospedado", "Hosted link")}:</b> {href || "—"}</p>
                <p><b>{tx(lang, "Envío manual registrado", "Manual send recorded")}:</b> {localDate(item.sentAt, lang)} · {tx(lang, "registro solamente; no envía mensaje", "record only; does not send a message")}</p>
                <p><b>{tx(lang, "Verificación", "Verification")}:</b> {Number(item.verified) > 0 ? `${tx(lang, "Verificado", "Verified")} · ${localDate(item.verifiedAt, lang)}` : tx(lang, "Pendiente", "Pending")}</p>
              </div>
              {(expired || closed) && <p role="note" className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-950">{tx(lang, closed ? "Cargo cerrado: no se puede generar otro enlace, registrar envío ni verificar aquí." : "Cargo vencido: no se puede generar otro enlace, registrar envío ni verificar aquí.", closed ? "Charge closed: another link cannot be generated, nor can a send or verification be recorded here." : "Charge expired: another link cannot be generated, nor can a send or verification be recorded here.")}</p>}
              {!item.hostedUrl && finance?.canOperate && !expired && !closed && <div className="grid gap-2 sm:grid-cols-2">
                <div><Label>{tx(lang, "URL https externo (opcional)", "External https URL (optional)")}</Label><Input aria-label={tx(lang, "URL https externo opcional", "Optional external https URL")} type="url" value={link.hostedUrl} onChange={event => setLink({ ...link, hostedUrl: event.target.value })} /></div>
                <div><Label>{tx(lang, "Autorización externa", "External authorization")}</Label><Input aria-label={tx(lang, "Autorización externa", "External authorization")} value={link.authorization} onChange={event => setLink({ ...link, authorization: event.target.value })} /></div>
                <div className="sm:col-span-2"><Label>{tx(lang, "Referencia de evidencia", "Evidence reference")}</Label><Input aria-label={tx(lang, "Referencia de evidencia del enlace", "Link evidence reference")} value={link.evidenceReference} onChange={event => setLink({ ...link, evidenceReference: event.target.value })} /></div>
                <p className="text-xs text-[#6d6075] sm:col-span-2">{tx(lang, "Deja vacío el enlace para generar una solicitud de pago por transferencia con las instrucciones guardadas. Stripe/Toku administrados no se aceptan aquí: usa su espacio autorizado. No se envían mensajes.", "Leave the URL blank to generate a bank-transfer payment request using the saved instructions. Managed Stripe/Toku are not accepted here: use their authorized workspace. No messages are sent.")}</p>
                <Button size="sm" className="sm:col-span-2" disabled={(!!link.hostedUrl && !validHttpsUrl(link.hostedUrl)) || !link.authorization.trim() || !link.evidenceReference.trim() || mutation.isPending} onClick={() => submit({ action: "link", chargeId: item.id, ...(link.hostedUrl.trim() ? { hostedUrl: link.hostedUrl.trim() } : {}), authorization: link.authorization.trim(), evidenceReference: link.evidenceReference.trim() }, undefined, true)}>{tx(lang, link.hostedUrl.trim() ? "Registrar enlace externo autorizado" : "Generar solicitud de pago", link.hostedUrl.trim() ? "Record authorized external link" : "Generate payment request")}</Button>
              </div>}
              {item.status !== "paid" && <div className="grid gap-2 sm:grid-cols-2">
                <div><Label>{tx(lang, "Importe recibido", "Receipt amount")}</Label><Input aria-label={tx(lang, "Importe recibido", "Receipt amount")} inputMode="decimal" value={receipt.amount} onChange={event => setReceipt({ ...receipt, amount: event.target.value })} /></div>
                <div><Label>{tx(lang, "Moneda", "Currency")}</Label><Input aria-label={tx(lang, "Moneda del comprobante", "Receipt currency")} maxLength={3} value={receipt.currency} onChange={event => setReceipt({ ...receipt, currency: event.target.value.toUpperCase() })} /></div>
                <div><Label>{tx(lang, "Referencia", "Reference")}</Label><Input aria-label={tx(lang, "Referencia del comprobante", "Receipt reference")} value={receipt.reference} onChange={event => setReceipt({ ...receipt, reference: event.target.value })} /></div>
                <div><Label>{tx(lang, "Fecha efectiva", "Effective at")} · {financialZone}</Label><Input aria-label={tx(lang, "Fecha efectiva del pago", "Payment effective date")} type="datetime-local" value={receipt.effectiveAt} onChange={event => setReceipt({ ...receipt, effectiveAt: event.target.value })} />{clockError(receipt.effectiveAt) && <p role="alert" className="text-xs text-destructive">{clockError(receipt.effectiveAt)}</p>}</div>
                <div className="sm:col-span-2"><Label>{tx(lang, "Evidencia del pago", "Payment evidence")}</Label><Input aria-label={tx(lang, "Referencia de evidencia del pago", "Payment evidence reference")} value={receipt.evidenceReference} onChange={event => setReceipt({ ...receipt, evidenceReference: event.target.value })} /></div>
                <Button size="sm" disabled={!finance?.canOperate || !/^\d+(\.\d{1,2})?$/.test(receipt.amount) || Number(receipt.amount) <= 0 || !/^[A-Z]{3}$/.test(receipt.currency) || !receipt.reference.trim() || !receipt.evidenceReference.trim() || !resolvedInput(receipt.effectiveAt) || mutation.isPending}
                  onClick={() => submit({ action: "receipt", chargeId: item.id, ...receipt, effectiveAt: dateToIso(receipt.effectiveAt) }, undefined, true)}>{tx(lang, "Registrar recibido · no verificado", "Record receipt · unverified")}</Button>
                <p className="self-center text-xs text-[#6d6075]">{tx(lang, "Registrar un comprobante no verifica el pago.", "Recording a receipt does not verify payment.")}</p>
              </div>}
              {!!item.receipts?.length && <div className="space-y-2">
                <h4 className="text-sm font-semibold">{tx(lang, "Comprobantes", "Receipts")}</h4>
                {item.receipts.map(row => <div key={row.id} className="rounded-md border border-[#e5dfe8] bg-white p-3 text-xs">
                  <div className="flex flex-wrap justify-between gap-2"><span>{money(row.amount, row.currency, lang)} · {row.reference || "—"}</span><Badge variant="outline">{statusLabel(row.status, lang)}</Badge></div>
                  <p className="mt-1 text-[#6d6075]">{row.evidenceReference || "—"} · {localDate(row.effectiveAt, lang)}{row.verifiedAt ? ` · ${tx(lang, "Verificado", "Verified")} ${localDate(row.verifiedAt, lang)}` : ""}</p>
                  {row.status.toLowerCase() !== "verified" && <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <div><Label>{tx(lang, "Motivo de verificación", "Verification reason")}</Label><Input aria-label={tx(lang, "Motivo de verificación", "Verification reason")} value={verify.reason} onChange={event => setVerify({ ...verify, reason: event.target.value })} /></div>
                    <div><Label>{tx(lang, "Evidencia adicional", "Additional evidence")}</Label><Input aria-label={tx(lang, "Evidencia adicional", "Additional evidence")} value={verify.evidenceReference} onChange={event => setVerify({ ...verify, evidenceReference: event.target.value })} /></div>
                    <Button size="sm" className="sm:col-span-2" disabled={expired || closed || !finance?.canVerify || !verify.reason.trim() || !verify.evidenceReference.trim() || mutation.isPending} onClick={() => submit({ action: "verify", chargeId: item.id, receiptId: row.id, reason: verify.reason.trim(), evidenceReference: verify.evidenceReference.trim() })}><ShieldCheck className="mr-1.5 h-4 w-4" />{tx(lang, "Verificar con evidencia", "Verify with evidence")}</Button>
                  </div>}
                </div>)}
              </div>}
              {item.status !== "paid" && !expired && !closed && <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                <div><Label>{tx(lang, "Referencia del envío manual", "Manual send reference")}</Label><Input aria-label={tx(lang, "Referencia del envío manual", "Manual send reference")} value={verify.reference} onChange={event => setVerify({ ...verify, reference: event.target.value })} /></div>
                <div><Label>{tx(lang, "Evidencia del envío", "Send evidence")}</Label><Input aria-label={tx(lang, "Evidencia del envío", "Send evidence")} value={verify.evidenceReference} onChange={event => setVerify({ ...verify, evidenceReference: event.target.value })} /></div>
                <p className="text-xs text-[#6d6075] sm:col-span-2">{tx(lang, "Esto solo registra un envío manual ya realizado; no se envía ningún mensaje.", "This only records a manual send already performed; no message is sent.")}</p>
                <Button size="sm" disabled={!finance?.canOperate || !verify.reference.trim() || !verify.evidenceReference.trim() || mutation.isPending} onClick={() => submit({ action: "sent", chargeId: item.id, reference: verify.reference.trim(), evidenceReference: verify.evidenceReference.trim() }, undefined, true)}>{tx(lang, "Registrar envío manual", "Record manual send")}</Button>
              </div>}
            </div>}
          </div>;
        })}
      </div>}
      {!finance?.canOperate && <p className="border-t border-[#eee8ef] px-4 py-3 text-xs text-[#6d6075]">{tx(lang, "Permiso de operación requerido para crear cargos o registrar cambios.", "Operational permission is required to create charges or record changes.")}</p>}
    </article>

    {error && !dialog && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e6b4ac] bg-[#fff3f0] p-3 text-sm text-[#8e352c]"><span><AlertCircle className="mr-2 inline h-4 w-4" />{error}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={mutation.isPending || !lastAttempt} onClick={retry}><RefreshCw className="mr-1 h-3.5 w-3.5" />{tx(lang, "Reintentar", "Retry")}</Button><Button size="sm" variant="ghost" disabled={mutation.isPending} onClick={() => setError("")}>{tx(lang, "Cerrar", "Dismiss")}</Button></div></div>}
    {mutation.isPending && <p role="status" className="text-xs text-[#6d6075]">{tx(lang, "Guardando evidencia…", "Saving evidence…")}</p>}

    <Dialog open={dialog === "charge"} onOpenChange={open => !open && setDialog(null)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader><DialogTitle>{tx(lang, "Cobro adicional", "Additional charge")}</DialogTitle><DialogDescription>{tx(lang, "El cargo se guarda preparado. No se envía ningún mensaje ni se realiza un débito.", "The charge is saved as prepared. No message is sent and no debit is made.")}</DialogDescription></DialogHeader>
        {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e6b4ac] bg-[#fff3f0] p-3 text-sm text-[#8e352c]"><span><AlertCircle className="mr-2 inline h-4 w-4" />{error}</span><Button size="sm" variant="outline" disabled={mutation.isPending || !lastAttempt} onClick={retry}><RefreshCw className="mr-1 h-3.5 w-3.5" />{tx(lang, "Reintentar", "Retry")}</Button></div>}
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label>{tx(lang, "Importe", "Amount")}</Label><Input aria-label={tx(lang, "Importe del cargo", "Charge amount")} inputMode="decimal" value={charge.amount} onChange={event => setCharge({ ...charge, amount: event.target.value })} /></div>
          <div><Label>{tx(lang, "Moneda", "Currency")}</Label><Input aria-label={tx(lang, "Moneda del cargo", "Charge currency")} readOnly value={charge.currency} /></div>
          <div className="sm:col-span-2"><Label>{tx(lang, "Concepto", "Concept")}</Label><Input aria-label={tx(lang, "Concepto del cargo", "Charge concept")} value={charge.concept} onChange={event => setCharge({ ...charge, concept: event.target.value })} /></div>
          <div><Label>{tx(lang, "Vencimiento", "Expiry")} · {financialZone}</Label><Input aria-label={tx(lang, "Vencimiento del cargo", "Charge expiry")} type="datetime-local" value={charge.expiresAt} onChange={event => setCharge({ ...charge, expiresAt: event.target.value })} />{clockError(charge.expiresAt) && <p role="alert" className="text-xs text-destructive">{clockError(charge.expiresAt)}</p>}</div>
          <div className="sm:col-span-2"><Label>{tx(lang, "Instrucciones de pago manual", "Manual payment instructions")}</Label><Textarea aria-label={tx(lang, "Instrucciones de pago manual", "Manual payment instructions")} value={charge.paymentInstructions} onChange={event => setCharge({ ...charge, paymentInstructions: event.target.value })} /></div>
        </div>
        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row">
          <Button variant="outline" onClick={() => setDialog(null)}>{tx(lang, "Cancelar", "Cancel")}</Button>
          <Button disabled={!finance?.canCreateCharge || !currentOffer || !/^\d+(\.\d{1,2})?$/.test(charge.amount) || Number(charge.amount) <= 0 || !/^[A-Z]{3}$/.test(charge.currency) || !charge.concept.trim() || !resolvedInput(charge.expiresAt) || (resolvedInput(charge.expiresAt)?.getTime() || 0) <= Date.now() || !charge.paymentInstructions.trim() || mutation.isPending}
            onClick={() => submit({ action: "create", offerRevisionId: currentOffer?.id, amount: charge.amount, currency: charge.currency, concept: charge.concept.trim(), expiresAt: dateToIso(charge.expiresAt), paymentInstructions: charge.paymentInstructions.trim() }, undefined, true)}>{tx(lang, "Guardar como preparado", "Save as prepared")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={dialog === "refund"} onOpenChange={open => !open && setDialog(null)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{tx(lang, "Reembolsar", "Refund")}</DialogTitle><DialogDescription>{tx(lang, "Ruta de cancelación, revisión de política y autorización basada en evidencia. No se ejecuta transferencia desde aquí.", "Cancellation path, policy review, and evidence-based authorization. No transfer is executed here.")}</DialogDescription></DialogHeader>
        {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e6b4ac] bg-[#fff3f0] p-3 text-sm text-[#8e352c]"><span><AlertCircle className="mr-2 inline h-4 w-4" />{error}</span><Button size="sm" variant="outline" disabled={mutation.isPending || !lastAttempt} onClick={retry}><RefreshCw className="mr-1 h-3.5 w-3.5" />{tx(lang, "Reintentar", "Retry")}</Button></div>}
        <div className="space-y-3 text-sm">
          {finance?.additionalFundsReviewRequired && <p role="alert" className="font-semibold text-amber-900">{tx(lang, "Revisión individual obligatoria: hay comprobantes de cobros adicionales, incluso si llegaron después de la solicitud o aprobación de cancelación. Estas autorizaciones están bloqueadas.", "Individual review required: additional-charge receipts exist, including receipts received after cancellation request or approval. These authorizations are blocked.")}</p>}
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950">{tx(lang, "Primero registra la solicitud de cancelación y revisa la política aplicable. Todo reembolso requiere aprobación de superadministrador y evidencia de ejecución externa.", "First record the cancellation request and review the applicable policy. Every refund requires super-admin approval and external execution evidence.")}</div>
          <p><b>{tx(lang, "Pago original verificado", "Original verified payment")}:</b> {money(finance?.verified, currentOffer?.currency, lang)} · {localDate(offerVerifiedAt, lang)}</p>
          <p><b>{tx(lang, "Ruta actual", "Current path")}:</b> {tx(lang, "Ejecución externa manual con evidencia bancaria", "External manual execution with bank evidence")}</p>
          <p><b>{tx(lang, "Cancelación", "Cancellation")}:</b> {finance?.cancellation?.status ? statusLabel(finance.cancellation.status, lang) : tx(lang, "Aún no solicitada", "Not requested yet")}</p>
          <p><b>{tx(lang, "Saldo reservado reembolsable restante", "Remaining reserved refundable balance")}:</b> {!showRemainingRefundable ? tx(lang, "Requiere revisión de política", "Requires policy review") : money(remainingRefundable, finance?.cancellation?.calculation?.currency || currentOffer?.currency || "MXN", lang)}</p>
          <p><b>{tx(lang, "Comisión real no reembolsable", "Actual non-refundable fee")}:</b> {calculation?.fee == null ? tx(lang, "Pendiente de evidencia", "Pending evidence") : money(calculation.fee, calculation.currency, lang)}</p>
          <p><b>{tx(lang, "Impuestos", "Taxes")}:</b> {calculation?.taxes == null ? tx(lang, "Requiere conciliación", "Requires reconciliation") : money(calculation.taxes, calculation.currency, lang)}</p>
          {!finance?.cancellation && calculation?.eligible != null && <p>{tx(lang, "Estimación según política en este momento · aún no autorizada", "Policy estimate at this time · not yet authorized")}: {money(calculation.eligible, calculation.currency, lang)}</p>}
          <details><summary className="cursor-pointer font-semibold">{tx(lang, "Política, comisiones y límites", "Policy, fees and limits")}</summary><p className="mt-2 text-xs">{(finance?.cancellation?.policy && typeof finance.cancellation.policy !== "string" ? finance.cancellation.policy.version : currentOffer?.snapshot?.paymentPolicy?.version) === "approved-commercial-v1" ? paymentPolicyText(lang) : tx(lang, "La política histórica requiere revisión financiera individual; no se aplican automáticamente las reglas vigentes.", "The historical policy needs individual finance review; current rules are not applied automatically.")}</p></details>
          <p><b>{tx(lang, "Reembolsos pendientes previos", "Prior pending refunds")}:</b> {!finance?.cancellation ? tx(lang, "Requiere revisión de política", "Requires policy review") : `${pendingRefunds.length} · ${money(String(pendingAmount), finance?.cancellation?.calculation?.currency || "MXN", lang)}`}</p>
          {!!finance?.refunds?.length && <ul className="space-y-1 text-xs">{finance.refunds.map(row => <li key={row.id}>{money(row.amount, currentOffer?.currency, lang)} · {statusLabel(row.status, lang)}</li>)}</ul>}
        </div>
        {finance?.refundProviderManaged && <div role="note" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950"><span>{tx(lang, "Este reembolso pertenece a un proveedor administrado. No registres manualmente sus estados ni simules éxito; usa el espacio autorizado del proveedor.", "This refund belongs to a managed provider. Do not manually record its status or simulate success; use the provider's authorized workspace.")}</span><Button asChild size="sm" variant="outline"><a href="/admin/dashboard/payments">{tx(lang, "Abrir espacio de pagos", "Open payments workspace")}</a></Button></div>}
        {!finance?.cancellation && finance?.canSupervise && <div className="space-y-3 rounded-lg border border-[#e5dfe8] p-3">
          <h3 className="font-semibold">{tx(lang, "1. Solicitar cancelación", "1. Request cancellation")}</h3>
          <div><Label>{tx(lang, "Motivo", "Reason")}</Label><PlatformSelect aria-label={tx(lang, "Motivo de cancelación", "Cancellation reason")} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={cancelDraft.reasonCode} onChange={event => setCancelDraft({ ...cancelDraft, reasonCode: event.target.value })}>{cancelCodes.map(code => <option key={code} value={code}>{tx(lang, ...cancelLabels[code])}</option>)}</PlatformSelect></div>
          <div><Label>{tx(lang, "Solicitante", "Initiator")}</Label><PlatformSelect className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={cancelDraft.initiator} onChange={event => setCancelDraft({ ...cancelDraft, initiator: event.target.value })}><option value="customer">{tx(lang, "Cliente", "Customer")}</option><option value="provider">{tx(lang, "Proveedor", "Provider")}</option><option value="admin">Admin</option></PlatformSelect></div>
          <div><Label>{tx(lang, "Detalle de la solicitud", "Request details")}</Label><Textarea aria-label={tx(lang, "Detalle de la solicitud", "Request details")} value={cancelDraft.reason} onChange={event => setCancelDraft({ ...cancelDraft, reason: event.target.value })} /></div>
          <div><Label>{tx(lang, "Evidencia de solicitud", "Request evidence")}</Label><Input aria-label={tx(lang, "Evidencia de solicitud", "Request evidence")} value={cancelDraft.evidenceReference} onChange={event => setCancelDraft({ ...cancelDraft, evidenceReference: event.target.value })} /></div>
          <Button variant="destructive" disabled={finance?.additionalFundsReviewRequired || !cancelDraft.reason.trim() || !cancelDraft.evidenceReference.trim() || mutation.isPending} onClick={() => submit({ action: "cancel", ...cancelDraft }, `/api/admin/quotes/${quoteId}/finance`)}>{tx(lang, "Registrar solicitud de cancelación", "Record cancellation request")}</Button>
        </div>}
        {finance?.cancellation?.status === "pending_approval" && finance.canApprove && <div className="space-y-2 rounded-lg border border-[#e5dfe8] p-3">
          <h3 className="font-semibold">{tx(lang, "2. Revisar y aprobar cancelación", "2. Review and approve cancellation")}</h3>
          <div><Label>{tx(lang, "Motivo de aprobación", "Approval reason")}</Label><Input aria-label={tx(lang, "Motivo de aprobación", "Approval reason")} value={approvalReason} onChange={event => setApprovalReason(event.target.value)} /></div>
          <Button disabled={finance?.additionalFundsReviewRequired || !approvalReason.trim() || mutation.isPending} onClick={() => submit({ action: "approve_cancel", cancellationId: finance.cancellation?.id, reason: approvalReason.trim() }, `/api/admin/quotes/${quoteId}/finance`)}>{tx(lang, "Aprobar cancelación", "Approve cancellation")}</Button>
        </div>}
        {finance?.canApprove && !finance?.additionalFundsReviewRequired && !finance?.refundProviderManaged && finance?.cancellation?.status === "cancelled" && remainingRefundable != null && Number(remainingRefundable) > 0 && <div className="grid gap-2 border-t pt-3 sm:grid-cols-[1fr_auto]">
          <Button variant="outline" className="whitespace-normal sm:col-span-2" disabled={mutation.isPending} onClick={() => setRefundAmount(remainingRefundable)}>{tx(lang, "Total autorizado restante (después de comisiones y reembolsos previos)", "Full remaining authorized amount (after fees and previous refunds)")}</Button>
          <div><Label>{tx(lang, "Importe del reembolso (hasta el saldo restante)", "Refund amount (up to remaining balance)")}</Label><Input aria-label={tx(lang, "Importe del reembolso", "Refund amount")} inputMode="decimal" value={refundAmount} onChange={event => setRefundAmount(event.target.value)} /></div>
          <Button className="self-end" disabled={!/^\d+(\.\d{1,2})?$/.test(refundAmount) || Number(refundAmount) <= 0 || Number(refundAmount) > Number(remainingRefundable) || mutation.isPending}
            onClick={() => submit({ action: "refund", cancellationId: finance.cancellation?.id, amount: refundAmount }, `/api/admin/quotes/${quoteId}/finance`, true)}>{tx(lang, "Registrar autorización", "Record authorization")}</Button>
          <p className="text-xs text-[#6d6075] sm:col-span-2">{tx(lang, "Esto no mueve fondos ni garantiza éxito. El estado solo cambia con referencia y evidencia externas.", "This does not move funds or guarantee success. Status changes require external reference and evidence.")}</p>
        </div>}
        <DialogFooter><Button variant="outline" onClick={() => setDialog(null)}>{tx(lang, "Cerrar", "Close")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}

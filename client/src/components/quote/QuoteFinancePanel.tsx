import { PlatformSelect } from "@/components/ui/platform-select";
import { formatAmount } from "@shared/numberPresentation";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock, Check, CircleDollarSign, Clock3, FileCheck2, RefreshCw, RotateCcw, ShieldCheck, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PaidAdjustmentPanel, type AdjustmentFinance } from "@/components/quote/PaidAdjustmentPanel";
import { OfferFinanceWorkspace } from "@/components/quote/OfferFinanceWorkspace";
import { CommercialActionGuidance, CommercialFieldError } from "./CommercialActionGuidance";

type Lang = "es" | "en";
type FinanceRow = { id: string; status?: string; exception?: string; amount?: string; currency?: string; reference?: string; evidenceReference?: string; providerManaged?: boolean };
type FinanceData = AdjustmentFinance & {
  adjustmentAvailability?: { status: string; errorClass?: string; supportReference?: string };
  canCancel?: boolean;
  commercialStage?: string | null;
  offer?: { id: string; amount: string; currency: string; deadline: string; snapshot?: any; paymentRequest?: { hostedUrl?: string }; deliveryState?: string; sentAt?: string; verifiedAt?: string } | null;
  state?: { deliveryState?: string; acceptedAt?: string; supersededAt?: string }; sentAt?: string; verifiedAt?: string;
  deadline: string | null; timezone: string; payable: boolean; received: string; verified: string; balance: string; paymentRequestStatus?: string;
  providerReversals?: boolean;
  historicalUnsent?: boolean; guidedVerificationReady?: boolean;
  additionalFundsReviewRequired?: boolean;
  exceptions: FinanceRow[]; receipts: FinanceRow[]; followups: Array<{ id: string; channel: string; outcome: string; evidenceReference?: string; createdAt: string }>;
  nextFollowUpAt?: string | null; cancellation?: any; refunds: Array<{ id: string; status: string; amount: string; reference?: string; evidenceReference?: string; providerManaged?: boolean }>;
  charges?: Array<{ id: string; offerRevisionId: string; amount: string; currency: string; concept: string; expiresAt?: string; paymentInstructions?: string; hostedUrl?: string; status: "prepared" | "ready" | "sent" | "partially_paid" | "paid" | "expired" | "closed"; sentAt?: string; verifiedAt?: string; verified?: boolean | string; balance?: string; receipts?: Array<{ id: string; amount: string; currency: string; status: string; reference?: string; evidenceReference?: string; effectiveAt?: string; verifiedAt?: string }>; providerManaged?: boolean }>;
  canVerify: boolean; canApprove: boolean; canOperate?: boolean; canRecordFollowup?: boolean; canSupervise?: boolean; canCreateCharge?: boolean; refundPath?: string; refundNotice?: string; remainingRefundable?: string; refundProviderManaged?: boolean;
};

const tx = (lang: Lang, es: string, en: string) => lang === "es" ? es : en;
const money = (value?: string | null, currency = "MXN") => value == null || value === "" ? "—" : `${formatAmount(value, langLocale)} ${currency}`;
const financeStateLabel = (lang: Lang, value?: string) => {
  const state = (value || "").toLowerCase().replaceAll("-", "_").replaceAll(" ", "_");
  if (["sent", "queued"].includes(state)) return tx(lang, "Enviado", "Sent");
  if (["prepared", "draft", "created"].includes(state)) return tx(lang, "Preparado", "Prepared");
  if (["failed", "error", "rejected"].includes(state)) return tx(lang, "Fallido", "Failed");
  return tx(lang, "Sin resolver", "Unresolved");
};
let langLocale = "en-US";
const request = async (url: string, body?: unknown) => {
  const response = await fetch(url, { method: body ? "POST" : "GET", credentials: "include", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error([problem?.message || problem?.error || `Request failed (${response.status})`,
      problem?.supportReference ? `Referencia de soporte: ${problem.supportReference}` : ""].filter(Boolean).join(" "));
  }
  return response.json();
};

const cancelCodes = ["customer_requested", "duplicate_request", "invalid_request", "provider_unable_to_fulfil", "force_majeure", "other"];
const outcomeReasonLabels: Record<string, [string, string]> = {
  price_declined: ["Precio no aceptado", "Price declined"],
  competitor_selected: ["Eligió otro proveedor", "Another provider selected"],
  date_unavailable: ["Fecha no disponible", "Date unavailable"],
  scope_unserviceable: ["Alcance no atendible", "Scope cannot be serviced"],
  customer_no_longer_needs: ["Desistimiento / ya no requiere servicio", "Withdrawal / service no longer needed"],
  customer_postponed: ["Cliente pospuso", "Customer postponed"],
  no_response_after_followup: ["Sin respuesta tras seguimiento", "No response after follow-up"],
  customer_requested: ["Solicitud del cliente", "Customer request"],
  duplicate_request: ["Solicitud duplicada", "Duplicate request"],
  invalid_request: ["Solicitud inválida", "Invalid request"],
  provider_unable_to_fulfil: ["Proveedor no puede realizar servicio", "Provider cannot perform service"],
  force_majeure: ["Fuerza mayor", "Force majeure"],
  other: ["Otro motivo", "Other reason"],
};
const isProviderManagedReceipt = (row: FinanceRow) => {
  const value = row as FinanceRow & Record<string, unknown>;
  return value.providerManaged === true
    || ["providerId", "providerReference", "providerEventId", "providerTransactionId", "tokuPaymentId", "tokuLinkId", "tokuEventId", "tokuReference"]
      .some(field => value[field] != null && String(value[field]).trim().length > 0)
    || ["toku", "toku_declaration"].includes(String(value.source || "").toLowerCase());
};

export function QuoteFinancePanel({ quoteId, lang, contextKey }: { quoteId: string; lang: Lang; contextKey?: string }) {
  const queryClient = useQueryClient();
  langLocale = lang === "es" ? "es-MX" : "en-US";
  const key = contextKey ? [`/api/admin/quotes/${quoteId}/finance`, contextKey] : [`/api/admin/quotes/${quoteId}/finance`];
  const finance = useQuery<FinanceData>({ queryKey: key, queryFn: () => request(key[0]), enabled: !!quoteId });
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState({ amount: "", currency: "MXN", reference: "", evidenceReference: "", effectiveAt: "", transactionFee: "0", feeEvidence: "" });
  const [verifyReason, setVerifyReason] = useState("");
  const [verifyEvidence, setVerifyEvidence] = useState("");
  const [termsEvidence, setTermsEvidence] = useState("");
  const [followup, setFollowup] = useState({ channel: "phone", outcome: "", evidenceReference: "" });
  const [cancel, setCancel] = useState({ reasonCode: "customer_requested", reason: "", initiator: "customer", evidenceReference: "" });
  const [approvalReason, setApprovalReason] = useState("");
  const [refundAmount, setRefundAmount] = useState("");
  const [refundOps, setRefundOps] = useState<Record<string, { status: "processing" | "succeeded" | "failed"; reference: string; evidenceReference: string; reason: string }>>({});
  const idempotencyKeys = useRef<Record<string, string>>({});
  const advancedControls = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    setError("");
    setReceipt({ amount: "", currency: "MXN", reference: "", evidenceReference: "", effectiveAt: "", transactionFee: "0", feeEvidence: "" });
    setVerifyReason(""); setVerifyEvidence(""); setTermsEvidence("");
    setFollowup({ channel: "phone", outcome: "", evidenceReference: "" });
    setCancel({ reasonCode: "customer_requested", reason: "", initiator: "customer", evidenceReference: "" });
    setApprovalReason(""); setRefundAmount(""); setRefundOps({});
    idempotencyKeys.current = {};
  }, [quoteId]);

  const refresh = async () => Promise.all([
    queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/finance`] }),
    queryClient.invalidateQueries({ queryKey: ["/api/admin/quotes"] }),
    queryClient.invalidateQueries({ queryKey: ["/api/admin/quotes/my-sales-results"] }),
    queryClient.invalidateQueries({ queryKey: ["/api/admin/analytics/quote-funnel"] }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/commercial`] }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/history`] }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/timeline`] }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/sent-followup`] }),
    queryClient.invalidateQueries({ queryKey: [`/api/admin/services?quoteId=${quoteId}`] }),
    queryClient.invalidateQueries({ queryKey: ["/api/admin/services"] }),
    queryClient.invalidateQueries({ predicate: query => typeof query.queryKey[0] === "string" && query.queryKey[0].startsWith("/api/admin/services/") }),
  ]);
  const action = useMutation({
    mutationFn: (payload: Record<string, unknown>) => request(key[0], payload),
    onSuccess: async () => { setError(""); await refresh(); },
    onError: e => setError((e as Error).message),
  });
  const data = finance.data;
  const submit = (payload: Record<string, unknown>) => { setError(""); action.mutate(payload); };
  const withIdempotencyKey = (payload: Record<string, unknown>) => {
    const signature = JSON.stringify(payload);
    const idempotencyKey = idempotencyKeys.current[signature] || crypto.randomUUID();
    idempotencyKeys.current[signature] = idempotencyKey;
    return { ...payload, key: idempotencyKey };
  };
  const localDate = (value?: string | null) => {
    if (!value) return "—";
    try { return new Intl.DateTimeFormat(langLocale, { dateStyle: "medium", timeStyle: "short", timeZone: data?.timezone || "UTC" }).format(new Date(value)); } catch { return value; }
  };
  const offerId = data?.offer?.id || "";
  const policyVersion = data?.offer?.snapshot?.paymentPolicy?.version || data?.offer?.snapshot?.policyVersion;
  const approvedPolicy = policyVersion === "approved-commercial-v1";

  if (finance.isLoading) return <Card className="overflow-hidden border-[#4e2069]/20 bg-[#fffdfa]"><CardContent className="space-y-4 p-5"><div className="h-5 w-44 animate-pulse rounded bg-[#eee6f0]" /><div className="grid gap-3 sm:grid-cols-4">{[1, 2, 3, 4].map(item => <div key={item} className="h-20 animate-pulse rounded-xl bg-[#f7f1f8]" />)}</div><div className="h-28 animate-pulse rounded-xl bg-[#f7f1f8]" /></CardContent></Card>;
  if (finance.isError) return <Card className="border-[#e6b4ac] bg-[#fff8f6]"><CardContent className="flex flex-wrap items-center justify-between gap-3 p-5"><p role="alert" className="text-sm text-[#8e352c]">{tx(lang, "No se pudo cargar la conciliación financiera.", "Could not load the finance record.")} {(finance.error as Error).message}</p><Button variant="outline" onClick={() => finance.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{tx(lang, "Reintentar", "Retry")}</Button></CardContent></Card>;

  return <Card className="overflow-hidden border-[#4e2069]/20 bg-[#fffdfa] shadow-sm">
    <CardHeader className="border-b border-[#4e2069]/10 bg-[#f7f1f8]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-[11px] font-bold uppercase tracking-[.18em] text-[#ff6c00]">{tx(lang, "Finanzas", "Finance")}</p><CardTitle className="mt-1 flex items-center gap-2 text-[#24152e]"><CircleDollarSign className="h-5 w-5 text-[#ff6c00]" />{tx(lang, "Ofertas, pagos y ajustes", "Offers, payments & adjustments")}</CardTitle><CardDescription className="mt-1">{tx(lang, "Los comprobantes recibidos no son pagos verificados. Cada excepción requiere conciliación explícita.", "Recorded receipts are not verified payments. Every exception requires explicit reconciliation.")}</CardDescription></div>
        <Badge variant="outline">{data?.timezone || "UTC"}</Badge>
      </div>
    </CardHeader>
    <CardContent className="space-y-5 p-4 sm:p-5">
      {data?.adjustmentAvailability?.status === "unavailable" && <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
        <p>{tx(lang, "No se puede verificar el historial de ajustes y reembolsos. Los importes visibles corresponden solo a la oferta original, no al saldo global. Los movimientos financieros están bloqueados hasta recuperar esta evidencia.", "Adjustment and refund history cannot be verified. Visible amounts refer only to the original offer, not the overall balance. Financial changes are blocked until this evidence is restored.")}</p>
        <p>{data.adjustmentAvailability.errorClass === "setup" ? tx(lang, "Soporte debe completar la configuración; reintentar no la instala.", "Support must complete setup; retrying does not install it.") : tx(lang, "Ocurrió un fallo temporal al consultar la evidencia.", "The evidence request encountered a technical failure.")}</p>
        <p>{tx(lang, "Referencia de soporte", "Support reference")}: {data.adjustmentAvailability.supportReference}</p>
        <Button variant="outline" size="sm" onClick={() => finance.refetch()}>{tx(lang, "Verificar disponibilidad", "Check availability")}</Button>
      </div>}
      {error && <div role="alert" className="flex items-start gap-2 rounded-lg border border-[#e6b4ac] bg-[#fff3f0] p-3 text-sm text-[#8e352c]"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}
      <OfferFinanceWorkspace quoteId={quoteId} lang={lang} finance={data} onRefresh={refresh} />
      {data && <PaidAdjustmentPanel key={quoteId} quoteId={quoteId} lang={lang} finance={data} onRefresh={refresh} />}
      {!!data?.receipts?.some(row => !["verified", "duplicate_replay"].includes(row.status || "")) && <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
        <p>{tx(lang, "Hay comprobantes pendientes o con excepciones. El dinero registrado necesita revisión financiera; no confirma por sí solo la venta.", "There are pending or exceptional receipts. Recorded funds need finance review; they do not confirm the sale.")}</p>
        <Button variant="link" className="h-auto p-0" onClick={() => { if (advancedControls.current) { advancedControls.current.open = true; advancedControls.current.querySelector("summary")?.focus(); } }}>{tx(lang, "Revisar comprobantes y conciliar", "Review receipts and reconcile")}</Button>
      </div>}
      <details ref={advancedControls} className="group rounded-xl border border-[#d9d0df] bg-[#fbf9f6]">
        <summary className="cursor-pointer list-none rounded-xl p-4 font-semibold text-[#351d3d] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6c00]">
          <span className="mr-2 inline-block text-[#ff6c00] transition-transform group-open:rotate-90">›</span>
          {tx(lang, "Libro operativo y controles avanzados", "Operational ledger & advanced controls")}
          <span className="mt-1 block text-xs font-normal text-[#6d6075]">{tx(lang, "Comprobantes, excepciones, seguimiento, cancelación y evidencia de reembolso.", "Receipts, exceptions, follow-up, cancellation, and refund evidence.")}</span>
        </summary>
        <div className="space-y-5 border-t border-[#e5dfe8] p-3 sm:p-4">
      {data?.offer ? <>
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: tx(lang, "Oferta vigente", "Current offer"), value: money(data.offer.amount, data.offer.currency), icon: CircleDollarSign },
            { label: tx(lang, "Recibido · total", "Received · total"), value: money(data.received, data.offer.currency), icon: Clock3 },
            { label: data.providerReversals ? tx(lang, "Bruto verificado · histórico", "Gross verified · historical") : tx(lang, "Verificado", "Verified"), value: money(data.verified, data.offer.currency), icon: ShieldCheck },
            { label: tx(lang, "Saldo pendiente", "Balance due"), value: money(data.balance, data.offer.currency), icon: FileCheck2 },
          ].map(item => <div key={item.label} className="rounded-xl border border-[#e5dfe8] bg-white p-3"><div className="flex items-center justify-between gap-2"><span className="text-[11px] font-semibold uppercase tracking-wide text-[#6d6075]">{item.label}</span><item.icon className="h-4 w-4 text-[#ff6c00]" /></div><p className="mt-2 text-lg font-bold text-[#351d3d]">{item.value}</p></div>)}
        </section>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[#e5dfe8] bg-white p-4"><p className="text-xs font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Vencimiento efectivo de oferta", "Effective offer deadline")}</p><p className="mt-1 flex items-center gap-2 font-semibold text-[#351d3d]"><CalendarClock className="h-4 w-4 text-[#ff6c00]" />{localDate(data.deadline)}</p><p className="mt-2 text-xs text-[#6d6075]">{tx(lang, "Zona horaria IANA", "IANA timezone")}: {data.timezone}</p></div>
          <div className="rounded-xl border border-[#e5dfe8] bg-white p-4"><p className="text-xs font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Próximo seguimiento", "Next follow-up")}</p><p className="mt-1 flex items-center gap-2 font-semibold text-[#351d3d]"><Clock3 className="h-4 w-4 text-[#ff6c00]" />{localDate(data.nextFollowUpAt)}</p><p className="mt-2 text-xs text-[#6d6075]">{data.payable ? tx(lang, "La oferta acepta registros de pago.", "The offer can accept payment receipts.") : tx(lang, "La oferta no está disponible para nuevos pagos.", "The offer is not available for new receipts.")}</p></div>
        </div>
        {!approvedPolicy && <div role="note" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><TriangleAlert className="mr-2 inline h-4 w-4" />{tx(lang, "Oferta heredada: concilia los términos y la política aprobada antes de operar reembolsos o cambios. No se puede extender esta fecha; reabre el proceso y prepara una nueva oferta revisada.", "Legacy offer: reconcile its terms and approved policy before refund or change operations. This deadline cannot be extended; reopen the process and prepare a newly reviewed offer.")}</div>}
         <p className="text-xs"><b>{tx(lang, "Estado de solicitud de pago", "Payment-request status")}:</b> {financeStateLabel(lang, data?.paymentRequestStatus)}</p>
        <p className="rounded-lg border border-[#e5dfe8] bg-[#fbf9f6] p-3 text-xs text-[#514657]">{tx(lang, "Extender el plazo no edita la oferta congelada. Requiere reapertura controlada y una nueva oferta revisada.", "An extension never edits the frozen offer. It requires a controlled reopen and a newly reviewed offer.")}</p>
      </> : <div className="rounded-xl border border-dashed border-[#c8bdce] bg-white p-5"><p className="font-semibold text-[#351d3d]">{tx(lang, "Aún no hay oferta financiera vigente", "No current finance offer")}</p><p className="mt-1 text-sm text-[#6d6075]">{tx(lang, "Prepara una oferta revisada antes de registrar pagos o vencimientos.", "Prepare a reviewed offer before recording payments or expiry.")}</p></div>}

       {(data?.commercialStage === "sent" || data?.historicalUnsent) && <p className="rounded-xl border border-[#e5dfe8] bg-white p-3 text-sm text-[#514657]">{tx(lang, "Registra pagos y contactos en Etapa actual. Aquí puedes revisar comprobantes y conciliar excepciones.", "Record payments and contacts in Current stage. Review receipts and reconcile exceptions here.")}</p>}
       {data?.offer && data.commercialStage !== "sent" && !data.historicalUnsent && <section className="space-y-3 rounded-xl border border-[#e5dfe8] bg-white p-4">
        <div><h3 className="font-semibold text-[#24152e]">{tx(lang, "Registrar comprobante", "Record payment receipt")}</h3><p className="text-xs text-[#6d6075]">{tx(lang, "Registrar un importe no lo verifica. Importes parciales, tardíos, duplicados, moneda incorrecta u oferta sustituida requieren conciliación.", "Recording an amount does not verify it. Partial, late, duplicate, wrong-currency, or superseded receipts require reconciliation.")}</p></div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <div><Label>{tx(lang, "Importe", "Amount")}</Label><Input inputMode="decimal" value={receipt.amount} onChange={e => setReceipt({ ...receipt, amount: e.target.value })} /></div>
          <div><Label>{tx(lang, "Moneda", "Currency")}</Label><Input maxLength={3} value={receipt.currency} onChange={e => setReceipt({ ...receipt, currency: e.target.value.toUpperCase() })} /></div>
          <div><Label>{tx(lang, "Fecha efectiva", "Effective at")}</Label><Input type="datetime-local" value={receipt.effectiveAt} onChange={e => setReceipt({ ...receipt, effectiveAt: e.target.value })} /></div>
          <div><Label>{tx(lang, "Referencia bancaria", "Bank reference")}</Label><Input value={receipt.reference} onChange={e => setReceipt({ ...receipt, reference: e.target.value })} /></div>
          <div><Label>{tx(lang, "Evidencia del pago", "Payment evidence")}</Label><Input value={receipt.evidenceReference} onChange={e => setReceipt({ ...receipt, evidenceReference: e.target.value })} /></div>
          <div><Label>{tx(lang, "Cargo de transacción", "Transaction fee")}</Label><Input inputMode="decimal" value={receipt.transactionFee} onChange={e => setReceipt({ ...receipt, transactionFee: e.target.value })} /></div>
          <div className="sm:col-span-2 lg:col-span-3"><Label>{tx(lang, "Evidencia del cargo", "Fee evidence")}</Label><Input value={receipt.feeEvidence} onChange={e => setReceipt({ ...receipt, feeEvidence: e.target.value })} /></div>
        </div>
      <CommercialActionGuidance lang={lang} blockers={[
        !data.canOperate && { message: tx(lang, "Tu acceso no permite registrar comprobantes.", "Your access does not permit recording receipts.") },
        !data.payable && { message: tx(lang, "La oferta vigente no permite registrar pagos. Revisa su estado.", "The current offer does not permit payment recording. Review its status.") },
        (!/^\d+(\.\d{1,2})?$/.test(receipt.amount) || Number(receipt.amount) <= 0) && { message: tx(lang, "Registra un importe mayor a cero con hasta dos decimales.", "Enter an amount greater than zero with up to two decimals.") },
        !/^[A-Z]{3}$/.test(receipt.currency) && { message: tx(lang, "La moneda debe tener tres letras.", "The currency must contain three letters.") },
        !receipt.effectiveAt && { message: tx(lang, "Falta la fecha efectiva del pago.", "The payment effective date is required.") },
        !receipt.reference.trim() && { message: tx(lang, "Falta la referencia bancaria.", "The bank reference is required.") },
        !receipt.evidenceReference.trim() && { message: tx(lang, "Falta la evidencia del pago.", "Payment evidence is required.") },
        !/^\d+(\.\d{1,2})?$/.test(receipt.transactionFee) && { message: tx(lang, "Registra el cargo con hasta dos decimales; usa cero si no existe.", "Enter the fee with up to two decimals; use zero if there is no fee.") },
        Number(receipt.transactionFee) > 0 && !receipt.feeEvidence.trim() && { message: tx(lang, "Falta la evidencia del cargo de transacción.", "Transaction-fee evidence is required.") },
        action.isPending && { message: tx(lang, "Operación pendiente. Espera el resultado.", "Operation pending. Wait for the result.") },
      ]} />
      {error && action.variables?.action === "receipt" && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button disabled={!data.canOperate || !data.payable || !/^\d+(\.\d{1,2})?$/.test(receipt.amount) || Number(receipt.amount) <= 0 || !/^[A-Z]{3}$/.test(receipt.currency) || !receipt.reference.trim() || !receipt.evidenceReference.trim() || !receipt.effectiveAt || !/^\d+(\.\d{1,2})?$/.test(receipt.transactionFee) || (Number(receipt.transactionFee) > 0 && !receipt.feeEvidence.trim()) || action.isPending} onClick={() => submit(withIdempotencyKey({ action: "receipt", offerRevisionId: offerId, amount: receipt.amount, currency: receipt.currency, reference: receipt.reference.trim(), evidenceReference: receipt.evidenceReference.trim(), effectiveAt: new Date(receipt.effectiveAt).toISOString(), transactionFee: receipt.transactionFee, feeEvidence: receipt.feeEvidence.trim() }))}>{tx(lang, "Registrar comprobante", "Record receipt")}</Button>
      </section>}

      {!!data?.receipts?.length && <section className="space-y-2"><h3 className="font-semibold text-[#24152e]">{tx(lang, "Comprobantes y excepciones", "Receipts & exceptions")}</h3>{data.receipts.map(row => {
        const isVerified = (row.status || "").toLowerCase() === "verified";
        return <div key={row.id} className="rounded-xl border border-[#e5dfe8] bg-white p-3">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold text-[#351d3d]">{money(row.amount, row.currency)} <span className="text-xs font-normal text-[#6d6075]">· {row.reference || "—"}</span></p><p className="mt-1 text-xs text-[#6d6075]">{row.exception || tx(lang, "Sin excepción registrada", "No exception recorded")} {row.evidenceReference ? `· ${row.evidenceReference}` : ""}</p></div><Badge className={isVerified ? "bg-[#edf7f1] text-[#28513b]" : "bg-amber-100 text-amber-900"}>{row.status || tx(lang, "pendiente", "pending")}</Badge></div>
          {!isVerified && <div className="mt-3 grid gap-2 sm:grid-cols-2"><div><Label htmlFor={`verify-reason-${row.id}`}>{tx(lang, "Motivo de validación / conciliación", "Verification / reconciliation reason")}</Label><Input id={`verify-reason-${row.id}`} aria-invalid={!verifyReason.trim()} aria-describedby={`verify-reason-error-${row.id}`} value={verifyReason} onChange={e => { setVerifyReason(e.target.value); if (["verify", "reconcile"].includes(String(action.variables?.action))) setError(""); }} /><CommercialFieldError id={`verify-reason-error-${row.id}`} message={!verifyReason.trim() ? tx(lang, "Escribe el motivo de la validación.", "Enter the verification reason.") : undefined} /></div><div><Label htmlFor={`verify-evidence-${row.id}`}>{tx(lang, "Evidencia adicional", "Additional evidence")}</Label><Input id={`verify-evidence-${row.id}`} aria-invalid={!verifyEvidence.trim()} aria-describedby={`verify-evidence-error-${row.id}`} value={verifyEvidence} onChange={e => { setVerifyEvidence(e.target.value); if (["verify", "reconcile"].includes(String(action.variables?.action))) setError(""); }} /><CommercialFieldError id={`verify-evidence-error-${row.id}`} message={!verifyEvidence.trim() ? tx(lang, "Registra la evidencia adicional.", "Record the additional evidence.") : undefined} /></div>
          <div className="sm:col-span-2"><CommercialActionGuidance lang={lang} blockers={[
            !data.canVerify && { message: tx(lang, "Tu acceso no permite verificar o conciliar pagos.", "Your access does not permit payment verification or reconciliation.") },
            !isProviderManagedReceipt(row) && !verifyReason.trim() && { message: tx(lang, "Falta el motivo de validación.", "The verification reason is required."), fieldId: `verify-reason-${row.id}` },
            !isProviderManagedReceipt(row) && !verifyEvidence.trim() && { message: tx(lang, "Falta evidencia adicional.", "Additional evidence is required."), fieldId: `verify-evidence-${row.id}` },
            action.isPending && { message: tx(lang, "Operación pendiente. Espera el resultado.", "Operation pending. Wait for the result.") },
          ]} />{error && action.variables?.receiptId === row.id && <p role="alert" className="text-sm text-destructive">{error}</p>}</div>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
             {data.historicalUnsent && data.canVerify && !isProviderManagedReceipt(row) && <div className="w-full">
               <Label htmlFor={`finance-historical-${row.id}`}>{tx(lang, "Evidencia del acuerdo histórico exacto", "Evidence of exact historical agreement")}</Label>
               <Input id={`finance-historical-${row.id}`} value={termsEvidence} maxLength={2000} onChange={e => setTermsEvidence(e.target.value)} />
             </div>}
             {data.canVerify && !isProviderManagedReceipt(row) && <Button size="sm" disabled={!verifyReason.trim() || !verifyEvidence.trim() || (data.historicalUnsent && !termsEvidence.trim()) || action.isPending} onClick={() => submit({ action: "verify", receiptId: row.id, reason: verifyReason.trim(), evidenceReference: verifyEvidence.trim(), ...(data.guidedVerificationReady ? { settlement: data.historicalUnsent ? { historicalTermsEvidence: termsEvidence.trim() } : {} } : {}) })}><Check className="mr-2 h-4 w-4" />{tx(lang, "Verificar pago", "Verify payment")}</Button>}
               <Button size="sm" variant="outline" disabled={!data.canVerify || isProviderManagedReceipt(row) || !verifyReason.trim() || !verifyEvidence.trim() || (data.historicalUnsent && !termsEvidence.trim()) || action.isPending} onClick={() => submit({ action: "reconcile", receiptId: row.id, reason: verifyReason.trim(), evidenceReference: verifyEvidence.trim(), ...(data.guidedVerificationReady ? { settlement: data.historicalUnsent ? { historicalTermsEvidence: termsEvidence.trim() } : {} } : {}) })}>{tx(lang, "Conciliar excepción", "Reconcile exception")}</Button>
              {isProviderManagedReceipt(row) && <p className="text-xs text-[#6d6075]">{tx(lang, "Este comprobante está gestionado por proveedor y no puede verificarse ni conciliarse manualmente aquí.", "This receipt is provider-managed and cannot be manually verified or reconciled here.")}</p>}
          </div></div>}
        </div>;
      })}</section>}
      {!!data?.exceptions?.length && <section className="rounded-xl border border-amber-200 bg-amber-50 p-4"><h3 className="font-semibold text-amber-950">{tx(lang, "Excepciones abiertas", "Open exceptions")}</h3><div className="mt-2 space-y-2">{data.exceptions.map(row => <div key={row.id} className="flex flex-wrap justify-between gap-2 border-t border-amber-200 pt-2 text-sm"><span>{row.exception || row.status || tx(lang, "Excepción", "Exception")} · {money(row.amount, row.currency)} · {row.reference || "—"}</span><span className="text-xs">{row.evidenceReference || "—"}</span></div>)}</div></section>}

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-[#e5dfe8] bg-white p-4"><div><h3 className="font-semibold text-[#24152e]">{tx(lang, "Seguimiento comercial", "Commercial follow-up")}</h3><p className="text-xs text-[#6d6075]">{tx(lang, "Registra canal, resultado y evidencia del contacto.", "Record the channel, outcome, and contact evidence.")}</p></div>
          {data?.commercialStage !== "sent" && <><div className="grid gap-2 sm:grid-cols-2"><div><Label>{tx(lang, "Canal", "Channel")}</Label><PlatformSelect className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={followup.channel} onChange={e => setFollowup({ ...followup, channel: e.target.value })}><option value="phone">{tx(lang, "Teléfono", "Phone")}</option><option value="email">{tx(lang, "Correo", "Email")}</option><option value="whatsapp">WhatsApp</option><option value="sms">SMS</option></PlatformSelect></div><div><Label>{tx(lang, "Resultado", "Outcome")}</Label><PlatformSelect className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={followup.outcome} onChange={e => setFollowup({ ...followup, outcome: e.target.value })}><option value="">{tx(lang, "Selecciona un resultado", "Select an outcome")}</option><option value="no_response">{tx(lang, "Sin respuesta", "No response")}</option><option value="contacted">{tx(lang, "Contactado", "Contacted")}</option><option value="declined">{tx(lang, "Rechazó", "Declined")}</option><option value="postponed">{tx(lang, "Pospuesto", "Postponed")}</option></PlatformSelect></div><div className="sm:col-span-2"><Label>{tx(lang, "Evidencia", "Evidence")}</Label><Input value={followup.evidenceReference} onChange={e => setFollowup({ ...followup, evidenceReference: e.target.value })} /></div></div>
           <Button variant="outline" disabled={!(data?.canRecordFollowup ?? data?.canOperate) || !offerId || !followup.outcome || !followup.evidenceReference.trim() || action.isPending} onClick={() => submit(withIdempotencyKey({ action: "followup", offerRevisionId: offerId, channel: followup.channel, outcome: followup.outcome, evidenceReference: followup.evidenceReference.trim() }))}>{tx(lang, "Registrar seguimiento", "Record follow-up")}</Button></>}
          {!!data?.followups?.length && <div className="space-y-2 border-t pt-2">{data.followups.map(item => <p key={item.id} className="text-xs text-[#514657]"><b>{item.channel}</b> · {item.outcome} · {localDate(item.createdAt)} · {item.evidenceReference || "—"}</p>)}</div>}
        </div>
        <div className="rounded-xl border border-[#e5dfe8] bg-[#fbf9fc] p-4 text-sm">
          <h3 className="font-semibold text-[#24152e]">{tx(lang, "Oportunidad no convertida", "Unconverted opportunity")}</h3>
          <p className="mt-1 text-xs text-[#6d6075]">{tx(lang, "El cierre manual de oportunidades se registra desde la etapa comercial para exigir categoría, explicación del caso y verificación de versión.", "Manual loss closure is recorded from the commercial stage so it includes a reason category, case-specific explanation, and version check.")}</p>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-[#e6b4ac] bg-[#fff8f6] p-4">
        <div><h3 className="font-semibold text-[#6f2631]">{tx(lang, "Cancelación y reembolso", "Cancellation & refund")}</h3><p className="text-xs text-[#7b5256]">{tx(lang, "La solicitud de cancelación no ejecuta reembolsos. Reembolsos y estados requieren evidencia externa; procesamiento/aprobación corresponde a personal autorizado.", "Cancellation requests never execute refunds. Refunds and status changes require external evidence; processing/approval is restricted to authorized staff.")}</p></div>
        {!data?.cancellation ? <div className="grid gap-2 sm:grid-cols-2">
          <div><Label htmlFor={`cancel-code-${quoteId}`}>{tx(lang, "Motivo de cancelación", "Cancellation reason")}</Label><PlatformSelect id={`cancel-code-${quoteId}`} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={cancel.reasonCode} onChange={e => setCancel({ ...cancel, reasonCode: e.target.value })}>{cancelCodes.map(code => <option key={code} value={code}>{outcomeReasonLabels[code][lang === "es" ? 0 : 1]}</option>)}</PlatformSelect></div>
          <div><Label htmlFor={`cancel-initiator-${quoteId}`}>{tx(lang, "Quién inicia la cancelación (no quién la registra)", "Cancellation initiator (not the staff requester)")}</Label><PlatformSelect id={`cancel-initiator-${quoteId}`} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={cancel.initiator} onChange={e => setCancel({ ...cancel, initiator: e.target.value })}><option value="customer">{tx(lang, "Cliente", "Customer")}</option><option value="provider">{tx(lang, "Proveedor", "Provider")}</option><option value="admin">{tx(lang, "U-Storage Go / empresa", "U-Storage Go / company")}</option></PlatformSelect></div>
          <div className="sm:col-span-2"><Label htmlFor={`cancel-reason-${quoteId}`}>{tx(lang, "Detalle de cancelación", "Cancellation details")}</Label><Textarea id={`cancel-reason-${quoteId}`} value={cancel.reason} onChange={e => setCancel({ ...cancel, reason: e.target.value })} /></div>
          <div className="sm:col-span-2"><Label htmlFor={`cancel-evidence-${quoteId}`}>{tx(lang, "Evidencia de solicitud", "Request evidence")}</Label><Input id={`cancel-evidence-${quoteId}`} value={cancel.evidenceReference} onChange={e => setCancel({ ...cancel, evidenceReference: e.target.value })} /></div>
           <p className="sm:col-span-2 text-xs">{tx(lang, "Solo servicios confirmados. Los desistimientos sin fondos usan Perdida; los pagos parciales, pendientes o reversados permanecen en revisión financiera. El iniciador no determina el reembolso.", "Confirmed services only. Withdrawals without funds use Lost; partial, pending or reversed payments remain in financial review. Initiator does not determine refund entitlement.")}</p>
           <Button variant="destructive" className="sm:col-span-2" disabled={!data?.canCancel || data?.additionalFundsReviewRequired || !data?.canSupervise || !cancel.reason.trim() || !cancel.evidenceReference.trim() || action.isPending} onClick={() => submit({ action: "cancel", reasonCode: cancel.reasonCode, reason: cancel.reason.trim(), initiator: cancel.initiator, evidenceReference: cancel.evidenceReference.trim() })}>{tx(lang, "Solicitar cancelación", "Request cancellation")}</Button>
        </div> : <div className="space-y-3 rounded-lg border border-[#e6b4ac] bg-white p-3">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold text-[#351d3d]">{data.cancellation.reason || data.cancellation.reasonCode || data.cancellation.status}</p><p className="text-xs text-[#6d6075]">{data.cancellation.initiator === "admin" ? tx(lang, "U-Storage Go / empresa", "U-Storage Go / company") : data.cancellation.initiator === "provider" ? tx(lang, "Proveedor", "Provider") : data.cancellation.initiator === "customer" ? tx(lang, "Cliente", "Customer") : tx(lang, "Iniciador no verificado", "Unverified initiator")} · {localDate(data.cancellation.requestedAt)} · {data.cancellation.evidenceReference || ""}</p></div><Badge className="bg-[#fff0f1] text-[#8e352c]">{data.cancellation.status}</Badge></div>
          <p className="text-xs">{tx(lang, "Registró la solicitud", "Staff requester")}: {data.cancellation.requestedBy || "—"} · {tx(lang, "Aprobó", "Approver")}: {data.cancellation.approvedBy || "—"} · {localDate(data.cancellation.approvedAt)}</p>
          {data.cancellation.calculation && <div className="grid gap-2 rounded-lg bg-[#fbf9f6] p-3 text-xs sm:grid-cols-3">{Object.entries({ paid: data.cancellation.calculation.paid, fee: data.cancellation.calculation.fee, taxes: data.cancellation.calculation.taxes, alreadyReturned: data.cancellation.calculation.alreadyReturned, eligible: data.cancellation.calculation.eligible, nonRefundable: data.cancellation.calculation.nonRefundable }).map(([label, value]) => <p key={label}><b>{label.replace(/([A-Z])/g, " $1")}:</b> {value == null ? tx(lang, "Pendiente de conciliación", "Pending finance review") : money(String(value), data.cancellation.calculation.currency)}</p>)}<p className="sm:col-span-3"><b>{tx(lang, "Política aplicada", "Applied policy")}:</b> {typeof data.cancellation.policy === "string" ? data.cancellation.policy : data.cancellation.policy?.version || data.cancellation.calculation.band || "—"}</p></div>}
          {data.canApprove && data.cancellation.status === "pending_approval" && <div className="flex flex-wrap gap-2"><Input className="min-w-[200px] flex-1" value={approvalReason} onChange={e => setApprovalReason(e.target.value)} placeholder={tx(lang, "Razón de aprobación", "Approval reason")} /><Button disabled={data.additionalFundsReviewRequired || !approvalReason.trim() || action.isPending} onClick={() => submit({ action: "approve_cancel", cancellationId: data.cancellation.id, reason: approvalReason.trim() })}>{tx(lang, "Aprobar cancelación", "Approve cancellation")}</Button></div>}
           {data.canApprove && !data.refundProviderManaged && data.cancellation.status === "cancelled" && data.remainingRefundable != null && Number(data.remainingRefundable) > 0 && <div className="flex flex-wrap gap-2"><Input inputMode="decimal" value={refundAmount} onChange={e => setRefundAmount(e.target.value)} placeholder={tx(lang, "Importe del reembolso", "Refund amount")} /><Button variant="outline" disabled={!/^\d+(\.\d{1,2})?$/.test(refundAmount) || Number(refundAmount) <= 0 || Number(refundAmount) > Number(data.remainingRefundable) || action.isPending} onClick={() => submit(withIdempotencyKey({ action: "refund", cancellationId: data.cancellation.id, amount: refundAmount }))}><RotateCcw className="mr-2 h-4 w-4" />{tx(lang, "Autorizar registro de reembolso (sin ejecutarlo)", "Authorize refund record (does not execute)")}</Button></div>}
        </div>}
        {!!data?.refunds?.length && <div className="space-y-2">{data.refunds.map(refund => {
          const state = refundOps[refund.id] || { status: "processing" as const, reference: "", evidenceReference: "", reason: "" };
          return <div key={refund.id} className="space-y-2 rounded-lg border border-[#e5dfe8] bg-white p-3"><div className="flex justify-between text-sm"><span>{money(refund.amount, data.cancellation?.calculation?.currency)} · {refund.reference || "—"}</span><Badge variant="outline">{refund.status}</Badge></div>{refund.providerManaged || data.refundProviderManaged ? <p className="rounded bg-amber-50 p-2 text-xs text-amber-950">{tx(lang, "Reembolso administrado por proveedor: actualiza el resultado únicamente en su espacio autorizado.", "Provider-managed refund: update its outcome only in the authorized provider workspace.")}</p> : <><div className="grid gap-2 sm:grid-cols-2"><PlatformSelect aria-label={tx(lang, "Nuevo estado del reembolso", "New refund status")} className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={state.status} onChange={e => setRefundOps({ ...refundOps, [refund.id]: { ...state, status: e.target.value as typeof state.status } })}><option value="processing">processing</option><option value="succeeded">succeeded</option><option value="failed">failed</option></PlatformSelect><Input aria-label={tx(lang, "Referencia externa del reembolso", "External refund reference")} value={state.reference} onChange={e => setRefundOps({ ...refundOps, [refund.id]: { ...state, reference: e.target.value } })} placeholder={tx(lang, "Referencia externa", "External reference")} /><Input aria-label={tx(lang, "Evidencia externa del reembolso", "External refund evidence")} value={state.evidenceReference} onChange={e => setRefundOps({ ...refundOps, [refund.id]: { ...state, evidenceReference: e.target.value } })} placeholder={tx(lang, "Evidencia externa obligatoria", "Required external evidence")} /><Input aria-label={tx(lang, "Razón del cambio", "Reason for change")} value={state.reason} onChange={e => setRefundOps({ ...refundOps, [refund.id]: { ...state, reason: e.target.value } })} placeholder={tx(lang, "Razón", "Reason")} /></div><Button size="sm" variant="outline" disabled={!data.canApprove || !state.reference.trim() || !state.evidenceReference.trim() || !state.reason.trim() || action.isPending} onClick={() => submit({ action: "refund_status", refundId: refund.id, status: state.status, reference: state.reference.trim(), evidenceReference: state.evidenceReference.trim(), reason: state.reason.trim() })}>{tx(lang, "Actualizar estado con evidencia", "Update status with evidence")}</Button></>}</div>;
        })}</div>}
      </section>
      {data?.cancellation?.calculation?.eligibility === "pending_finance_review" && <p role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{tx(lang, "Fondos preservados: elegibilidad pendiente de conciliación individual. No se ha aprobado ni procesado un reembolso; no se aplica una tasa supuesta.", "Funds preserved: refund eligibility requires individual finance review. No refund is approved or processed, and no unapproved rate applies.")}</p>}
      {action.isPending && <p className="text-xs text-[#6d6075]">{tx(lang, "Guardando cambio financiero…", "Saving finance action…")}</p>}
        </div>
      </details>
    </CardContent>
  </Card>;
}

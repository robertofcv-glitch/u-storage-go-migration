import { useRef, useState } from "react";
import { PlatformSelect } from "@/components/ui/platform-select";
import type { ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertCircle, ArrowDownRight, ArrowUpRight, Eye, FileText, RotateCcw, Send, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatAmount } from "@shared/numberPresentation";
import { resolveLocalTime, type Disambiguation } from "@shared/cityTime";
import type { AdjustmentTerms } from "@shared/quoteAdjustment";

type Lang = "es" | "en";
type Refund = { id: string; amount: string; currency: string; status: string; reference?: string | null; evidenceReference?: string | null; reason?: string };
type AdjustmentPreview = {
  originalTotal: string; agreedTotal: string; revisedTotal: string; verifiedPaid: string;
  executedRefunds: string; netPaid: string; difference: string; amountToCollect: string; amountToReturn: string;
};
type PreparedDocument = { reference: string; html: string; subject: string; recipient: string };
type Adjustment = {
  id: string; version: number; reviewVersion: number; status: string; kind: string; currency: string;
  reason: string; changes: string; originalTotal: string; agreedTotal: string; revisedTotal: string;
  difference: string; amountDue: string; sentAt?: string | null; terms: Partial<AdjustmentTerms>;
  remainingToCollect?: string; remainingToReturn?: string;
  preview: AdjustmentPreview; preparedDocument?: PreparedDocument | null; deliveryState: "not_sent" | "sending" | "review" | "accepted" | "failed";
  refunds: Refund[]; settlementStatus: string; charge?: { id: string; status: string; balance?: string } | null;
};
export type AdjustmentFinance = {
  adjustments?: { items: Adjustment[]; pending: Adjustment | null;
    ledger?: { currency: string; verifiedPaid: string; executedRefunds: string } | null; reconciliationRequired?: boolean } | null;
  canAmend?: boolean; quoteReviewVersion?: number; canOperate?: boolean; canApprove?: boolean;
  canManageAdjustments?: boolean; timezone?: string | null;
};

const tx = (l: Lang, es: string, en: string) => l === "es" ? es : en;
const m = (v: string, c: string) => `${formatAmount(v, "en-US")} ${c}`;
const signed = (v: string, c: string) => `${Number(v) > 0 ? "+" : ""}${m(v, c)}`;
const initialTerms = (): AdjustmentTerms => ({
  scope: "", inventory: "", allocation: "", requestedDate: null, hours: "", storage: "",
  subtotal: "", taxes: "", fees: "", calculationEvidence: "", operationsEvidence: "",
});
const initialForm = () => ({ reason: "", changes: "", revisedTotal: "", terms: initialTerms() });
const pendingStatuses = ["draft", "proposed", "awaiting_settlement"];
const moneyPattern = /^\d{1,8}(\.\d{1,2})?$/;
const sumBreakdown = (terms: AdjustmentTerms) => {
  const toCents = (value: string) => {
    if (!moneyPattern.test(value)) return null;
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  };
  const values = [terms.subtotal, terms.taxes, terms.fees].map(toCents);
  return values.some(value => value === null) ? null : (values as bigint[]).reduce((total, value) => total + value, 0n);
};
const post = async (quoteId: string, body: Record<string, unknown>) => {
  const response = await fetch(`/api/admin/quotes/${quoteId}/price-adjustments`, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || `Request failed (${response.status})`);
  return response.json();
};
const Field = ({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) =>
  <div className={`min-w-0 space-y-1 ${className}`}><Label className="text-xs text-[#56445f]">{label}</Label>{children}</div>;

/** Paid amendment workspace: the signed agreement and its receipts remain untouched. */
export function PaidAdjustmentPanel({ quoteId, lang, finance, onRefresh }: {
  quoteId: string; lang: Lang; finance: AdjustmentFinance; onRefresh: () => Promise<unknown> | void;
}) {
  const [form, setForm] = useState(initialForm);
  const [text, setText] = useState({ instructions: "", expiresAt: "", evidence: "", reference: "", why: "" });
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ html: string; subject: string; recipient: string; reference: string; version: number } | null>(null);
  const [confirmSend, setConfirmSend] = useState(false);
  const [disambiguation, setDisambiguation] = useState<"" | Disambiguation>("");
  const keys = useRef<Record<string, string>>({});
  const key = (sig: string) => keys.current[sig] || (keys.current[sig] = crypto.randomUUID());
  const run = useMutation({
    mutationFn: (body: Record<string, unknown>) => post(quoteId, body),
    onSuccess: async (result, variables) => {
      setError("");
      if (variables.action === "preview") setPreview(result);
      if (variables.action === "send" || variables.action === "reconcile_send") setConfirmSend(false);
      await onRefresh();
    },
    onError: reason => setError((reason as Error).message),
  });
  const items = finance.adjustments?.items || [];
  const open = finance.adjustments?.pending || null;
  const canManage = !!finance.canManageAdjustments;
  if (!finance.canAmend && !items.length) return null;
  const busy = run.isPending;
  const setTerm = (name: keyof AdjustmentTerms, value: string | null) =>
    setForm(current => ({ ...current, terms: { ...current.terms, [name]: value } }));
  const editDraft = (a: Adjustment) => {
    setForm({
      reason: a.reason || "", changes: a.changes || "", revisedTotal: a.revisedTotal,
      terms: { ...initialTerms(), ...a.terms },
    });
  };
  const isComplete = (terms: AdjustmentTerms) => {
    const fields: Array<keyof AdjustmentTerms> = ["scope", "inventory", "allocation", "hours", "storage", "calculationEvidence", "operationsEvidence"];
    return fields.every(field => String(terms[field] ?? "").trim()) && terms.requestedDate !== undefined &&
      [terms.subtotal, terms.taxes, terms.fees].every(value => moneyPattern.test(value)) &&
      sumBreakdown(terms) !== null && sumBreakdown(terms) === (moneyPattern.test(form.revisedTotal)
        ? (() => { const [whole, fraction = ""] = form.revisedTotal.split("."); return BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2)); })()
        : -1n);
  };
  const sendableExpiry = () => {
    if (!text.expiresAt || !finance.timezone) return "";
    try { return resolveLocalTime(text.expiresAt, finance.timezone, disambiguation || undefined).toISOString(); }
    catch { return ""; }
  };
  const amend = (a: Adjustment, action: "revise" | "draft") => {
    if (!isComplete(form.terms)) { setError(tx(lang, "Completa los términos y confirma que subtotal, impuestos y cargos sumen exactamente el nuevo total.", "Complete the terms and ensure subtotal, taxes, and fees equal the revised total exactly.")); return; }
    const common = { reason: form.reason.trim(), changes: form.changes.trim(), revisedTotal: form.revisedTotal, terms: form.terms };
    if (action === "draft") run.mutate({ action, key: key(JSON.stringify(common)), ...common, expectedReviewVersion: finance.quoteReviewVersion ?? 0 });
    else run.mutate({ action, adjustmentId: a.id, expectedAdjustmentVersion: a.version, expectedReviewVersion: finance.quoteReviewVersion ?? 0, ...common });
  };

  return <section className="space-y-4 rounded-xl border border-[#4e2069]/20 bg-white p-4 sm:p-5" data-testid="paid-adjustment">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold text-[#24152e]">{tx(lang, "Ajuste de precio tras el pago", "Post-payment price adjustment")}</h3>
      {open && <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-950" data-testid="adjustment-pending-badge">{tx(lang, "Ajuste pendiente", "Adjustment pending")}</Badge>}
    </div>
    <p className="text-xs leading-relaxed text-[#6d6075]">{tx(lang,
      "El acuerdo pagado y sus comprobantes permanecen intactos. Aquí se revisan términos propuestos y se concilia únicamente la diferencia; esto no cambia el servicio operativo ni activa penalizaciones.",
      "The paid agreement and its receipts stay intact. Proposed terms are reviewed here and only the difference is reconciled; this does not change the operational service or apply cancellation penalties.")}</p>
    {error && <p role="alert" className="rounded-lg border border-[#e6b4ac] bg-[#fff3f0] p-2 text-sm text-[#8e352c]">{error}</p>}
    {finance.adjustments?.ledger && <p className="text-sm" data-testid="adjustment-current-ledger">
      {tx(lang, "Pagos verificados actuales", "Current verified payments")}: {m(finance.adjustments.ledger.verifiedPaid, finance.adjustments.ledger.currency)}
      {" · "}{tx(lang, "Reembolsos ejecutados actuales", "Current executed refunds")}: {m(finance.adjustments.ledger.executedRefunds, finance.adjustments.ledger.currency)}
    </p>}
    {finance.adjustments?.reconciliationRequired && <p role="status" className="text-sm text-amber-950">{tx(lang, "Requiere conciliación: no se puede asumir cobertura vigente del acuerdo.", "Reconciliation required: current coverage cannot be assumed.")}</p>}

    {items.map(a => {
      const isPending = pendingStatuses.includes(a.status);
      const amountLabel = a.kind === "increase" ? tx(lang, "A cobrar", "To collect") : a.kind === "decrease" ? tx(lang, "A devolver", "To return") : tx(lang, "Diferencia por liquidar", "Difference to settle");
      return <article key={a.id} className="min-w-0 space-y-3 rounded-xl border border-[#e5dfe8] bg-[#fffefd] p-3 sm:p-4" data-testid="adjustment-item">
        <header className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {a.kind === "increase" ? <ArrowUpRight className="h-4 w-4 shrink-0 text-[#ff6c00]" /> : a.kind === "decrease" ? <ArrowDownRight className="h-4 w-4 shrink-0 text-[#4e2069]" /> : <ShieldCheck className="h-4 w-4 shrink-0 text-[#4e2069]" />}
            <span className="font-semibold text-[#351d3d]">{a.kind === "increase" ? tx(lang, "Aumento", "Increase") : a.kind === "decrease" ? tx(lang, "Disminución", "Decrease") : tx(lang, "Sin diferencia", "No difference")}</span>
          </div>
          <Badge variant="outline" className="max-w-full whitespace-normal">{a.status} · {a.settlementStatus}</Badge>
        </header>
        <dl className="grid gap-x-4 gap-y-2 text-xs sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="text-[#6d6075]">{tx(lang, "Total original del acuerdo", "Original agreement total")}</dt><dd className="font-semibold text-[#351d3d]">{m(a.preview?.originalTotal ?? a.originalTotal, a.currency)}</dd></div>
          <div><dt className="text-[#6d6075]">{tx(lang, "Total previamente acordado", "Previously agreed total")}</dt><dd className="font-semibold text-[#351d3d]">{m(a.preview?.agreedTotal ?? a.agreedTotal, a.currency)}</dd></div>
          <div><dt className="text-[#6d6075]">{tx(lang, "Nuevo total propuesto", "Proposed revised total")}</dt><dd className="font-semibold text-[#351d3d]">{m(a.preview?.revisedTotal ?? a.revisedTotal, a.currency)}</dd></div>
          <div><dt className="text-[#6d6075]">{tx(lang, "Pagos verificados al preparar", "Verified payments when prepared")}</dt><dd>{m(a.preview?.verifiedPaid ?? "0", a.currency)}</dd></div>
          <div><dt className="text-[#6d6075]">{tx(lang, "Reembolsos ejecutados al preparar", "Executed refunds when prepared")}</dt><dd>{m(a.preview?.executedRefunds ?? "0", a.currency)}</dd></div>
          <div><dt className="text-[#6d6075]">{tx(lang, "Neto retenido al preparar", "Net funds held when prepared")}</dt><dd>{m(a.preview?.netPaid ?? "0", a.currency)}</dd></div>
          <div><dt className="text-[#6d6075]">{tx(lang, "Diferencia", "Difference")}</dt><dd className="font-semibold">{signed(a.preview?.difference ?? a.difference, a.currency)}</dd></div>
          <div><dt className="text-[#6d6075]">{amountLabel}</dt><dd className="font-semibold text-[#4e2069]">{m(a.kind === "decrease" ? a.preview?.amountToReturn ?? a.amountDue : a.preview?.amountToCollect ?? a.amountDue, a.currency)}</dd></div>
        </dl>
        <p className="text-xs text-[#6d6075]">{a.changes} — {a.reason}</p>
        {a.status === "awaiting_settlement" && <p className="text-sm font-semibold text-[#4e2069]">
          {a.kind === "decrease" ? tx(lang, "Pendiente por devolver", "Remaining to return") : tx(lang, "Pendiente por cobrar", "Remaining to collect")}: {m(a.kind === "decrease" ? a.remainingToReturn || a.amountDue : a.remainingToCollect || a.amountDue, a.currency)}
        </p>}
        {a.terms && <div className="rounded-lg bg-[#f7f1f8] p-3 text-xs">
          <p className="font-semibold text-[#351d3d]">{tx(lang, "Términos propuestos · sin cambios operativos", "Proposed terms · no operational changes")}</p>
          <p className="mt-1">{a.terms.scope} · {a.terms.allocation} · {a.terms.requestedDate || tx(lang, "Fecha no definida", "Date not specified")}</p>
          <p>{tx(lang, "Inventario", "Inventory")}: {a.terms.inventory} · {tx(lang, "Horas", "Hours")}: {a.terms.hours} · {tx(lang, "Almacenamiento", "Storage")}: {a.terms.storage}</p>
          <p>{tx(lang, "Desglose", "Breakdown")}: {m(a.terms.subtotal || "0", a.currency)} + {m(a.terms.taxes || "0", a.currency)} + {m(a.terms.fees || "0", a.currency)}</p>
          <p>{tx(lang, "Evidencia de cálculo", "Calculation evidence")}: {a.terms.calculationEvidence} · {tx(lang, "Evidencia operativa", "Operations evidence")}: {a.terms.operationsEvidence}</p>
        </div>}
        {a.refunds.map(r => <div key={r.id} className="space-y-2 rounded-lg border border-[#eee8ef] bg-[#fbf9f6] p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{tx(lang, "Reembolso propuesto", "Proposed refund")} {m(r.amount, r.currency)} · <b>{r.status}</b>{r.reference ? ` · ${r.reference}` : ""}</span>
            {finance.canApprove && r.status === "pending_approval" && <span className="flex flex-wrap gap-2">
              <Button size="sm" disabled={busy || !text.why.trim()} onClick={() => run.mutate({ action: "approve_refund", refundId: r.id, reason: text.why.trim() })}>{tx(lang, "Aprobar con motivo", "Approve with reason")}</Button>
              <Button size="sm" variant="outline" disabled={busy || !text.why.trim()} onClick={() => run.mutate({ action: "deny_refund", refundId: r.id, reason: text.why.trim() })}>{tx(lang, "Rechazar", "Deny")}</Button>
            </span>}
          </div>
          {finance.canApprove && ["approved_pending_execution", "processing"].includes(r.status) && <div className="flex flex-wrap gap-2">
            {r.status === "approved_pending_execution" && <Button size="sm" variant="outline" disabled={busy || !text.reference.trim() || !text.evidence.trim() || !text.why.trim()} onClick={() => run.mutate({ action: "refund_status", refundId: r.id, status: "processing", reference: text.reference.trim(), evidenceReference: text.evidence.trim(), reason: text.why.trim() })}>{tx(lang, "Registrar en procesamiento", "Record processing")}</Button>}
            {r.status === "processing" && <Button size="sm" disabled={busy || !text.reference.trim() || !text.evidence.trim() || !text.why.trim()} onClick={() => run.mutate({ action: "refund_status", refundId: r.id, status: "succeeded", reference: text.reference.trim(), evidenceReference: text.evidence.trim(), reason: text.why.trim() })}>{tx(lang, "Registrar ejecución", "Record execution")}</Button>}
            <Button size="sm" variant="outline" disabled={busy || !text.reference.trim() || !text.evidence.trim() || !text.why.trim()} onClick={() => run.mutate({ action: "refund_status", refundId: r.id, status: "failed", reference: text.reference.trim(), evidenceReference: text.evidence.trim(), reason: text.why.trim() })}>{tx(lang, "Registrar fallo", "Record failure")}</Button>
          </div>}
          {r.status === "failed" && finance.canApprove && a.status === "awaiting_settlement" && <p className="text-[#6d6075]">{tx(lang, "El intento fallido no se puede marcar como éxito. Propón un nuevo reembolso para reintentar con una clave nueva.", "A failed attempt cannot be marked successful. Propose a new refund to retry with a new key.")}</p>}
        </div>)}
        {finance.canApprove && a.status === "awaiting_settlement" && a.kind === "decrease" && (!a.refunds.length || a.refunds.every(r => ["declined", "failed"].includes(r.status))) && <Button size="sm" disabled={busy} onClick={() => run.mutate({ action: "propose_refund", adjustmentId: a.id, key: key(`refund:${a.id}:${a.refunds.length}`) })}>{tx(lang, a.refunds.length ? "Proponer nuevo reembolso" : "Proponer reembolso", a.refunds.length ? "Propose new refund" : "Propose refund")}</Button>}
        {a.charge && <p className="text-xs text-[#6d6075]">{tx(lang, "Cobro adicional manual", "Manual additional charge")}: {a.charge.status}{a.charge.balance ? ` · ${tx(lang, "saldo", "balance")} ${m(a.charge.balance, a.currency)}` : ""}. {tx(lang, "Los comprobantes y su verificación se administran en Cargos adicionales.", "Capture and verify receipts in Additional charges.")}</p>}
        {isPending && canManage && a.status === "draft" && <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => { editDraft(a); document.getElementById("adjustment-draft")?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }}>{tx(lang, "Editar borrador", "Edit draft")}</Button>
          <Button size="sm" disabled={busy || !a.version} onClick={() => run.mutate({ action: "prepare", adjustmentId: a.id, expectedAdjustmentVersion: a.version, expectedReviewVersion: finance.quoteReviewVersion ?? 0 })}><FileText className="mr-1.5 h-4 w-4" />{tx(lang, "Preparar documento", "Prepare document")}</Button>
        </div>}
        {isPending && canManage && a.status === "proposed" && <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy || !a.preparedDocument} onClick={() => run.mutate({ action: "preview", adjustmentId: a.id })}><Eye className="mr-1.5 h-4 w-4" />{tx(lang, "Vista previa exacta", "Preview exact document")}</Button>
            {a.deliveryState === "not_sent" && <Button size="sm" disabled={busy || !a.preparedDocument} onClick={() => { setConfirmSend(true); setPreview(null); }}><Send className="mr-1.5 h-4 w-4" />{tx(lang, "Enviar por correo", "Send email")}</Button>}
            {["sending", "review"].includes(a.deliveryState) && <Button size="sm" variant="outline" disabled={busy} onClick={() => run.mutate({ action: "reconcile_send", adjustmentId: a.id })}><RotateCcw className="mr-1.5 h-4 w-4" />{tx(lang, "Conciliar envío", "Reconcile send")}</Button>}
            {a.deliveryState === "failed" && <p className="self-center text-xs text-[#8e352c]">{tx(lang, "El envío falló. No se reenvía desde este estado; revisa con soporte antes de continuar.", "Send failed. Do not resend from this state; consult support before proceeding.")}</p>}
          </div>
          {a.preparedDocument && <p className="break-words text-xs text-[#6d6075]">{tx(lang, "Documento congelado", "Frozen document")}: {a.preparedDocument.reference} · {a.preparedDocument.recipient} · {a.preparedDocument.subject} · {tx(lang, "versión", "version")} {a.version}</p>}
          {a.deliveryState === "accepted" && <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-900">{tx(lang, "Aceptado por el proveedor de correo", "Accepted by email provider")}</Badge>}
          <Button size="sm" variant="ghost" className="max-w-full whitespace-normal" disabled={busy || !text.why.trim() || ["sending", "review"].includes(a.deliveryState)} onClick={() => run.mutate({ action: "decline", adjustmentId: a.id, reason: text.why.trim() })}>{tx(lang, "Declinar y conservar el acuerdo original", "Decline and keep the original agreement")}</Button>
          {confirmSend && <div className="space-y-2 rounded-lg border border-[#ff6c00]/40 bg-[#fff8f1] p-3">
            <p className="text-sm font-semibold text-[#351d3d]">{tx(lang, "Confirma el envío del documento congelado", "Confirm sending the frozen document")}</p>
            <p className="break-words text-xs text-[#6d6075]">{tx(lang, "Se enviará a", "This will be sent to")} {a.preparedDocument?.recipient}: {a.preparedDocument?.subject}. {tx(lang, "El envío no cambia el servicio acordado ni ejecuta un cobro.", "Sending does not change the operational agreement or execute a charge.")}</p>
            <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={() => run.mutate({ action: "send", adjustmentId: a.id, expectedAdjustmentVersion: a.version })}>{tx(lang, "Confirmar envío", "Confirm send")}</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirmSend(false)}>{tx(lang, "Cancelar", "Cancel")}</Button></div>
          </div>}
        </div>}
        {isPending && canManage && a.status === "proposed" && a.deliveryState !== "sending" && a.deliveryState !== "review" && <div className="space-y-2 border-t border-[#eee8ef] pt-3">
          <p className="text-xs font-semibold text-[#351d3d]">{tx(lang, "Comunicación externa manual", "Manual external communication")}</p>
          <p className="text-xs text-[#6d6075]">{tx(lang, "Registrar evidencia no envía correo. No uses esto para resolver un envío conectado incierto.", "Recording evidence does not send email. Do not use this to resolve an uncertain connected-email send.")}</p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label={tx(lang, "Evidencia del contacto", "Communication evidence")} className="min-w-[220px] flex-1"><Input value={text.evidence} onChange={e => setText({ ...text, evidence: e.target.value })} /></Field>
            <Button size="sm" variant="outline" className="max-w-full whitespace-normal" disabled={busy || !text.evidence.trim() || ["sending", "review"].includes(a.deliveryState)} onClick={() => run.mutate({ action: "record_sent", adjustmentId: a.id, channel: "other", evidenceReference: text.evidence.trim() })}>{tx(lang, "Registrar comunicación manual", "Record manual communication")}</Button>
          </div>
        </div>}
        {canManage && a.status === "awaiting_settlement" && a.kind === "increase" && !a.charge && <div className="grid gap-2 rounded-lg bg-[#fbf9f6] p-3 sm:grid-cols-2">
          <p className="text-xs text-[#6d6075] sm:col-span-2">{tx(lang, "Solicitud de cobro manual; no se crea URL de proveedor ni se envía un mensaje.", "Manual collection request; no provider URL is created and no message is sent.")}</p>
          <Field label={tx(lang, "Instrucciones de pago", "Payment instructions")}><Input value={text.instructions} onChange={e => setText({ ...text, instructions: e.target.value })} /></Field>
          <Field label={`${tx(lang, "Vence · zona contractual", "Expires · contractual timezone")} (${finance.timezone || tx(lang, "zona no disponible", "timezone unavailable")})`}><Input type="datetime-local" value={text.expiresAt} onChange={e => setText({ ...text, expiresAt: e.target.value })} /></Field>
          <div className="sm:col-span-2">
            <label className="text-xs text-[#56445f]">{tx(lang, "Hora local ambigua", "Ambiguous local time")}</label>
            <PlatformSelect className="ml-2 rounded-md border border-[#d9d0df] bg-white p-2 text-xs" value={disambiguation} onChange={e => setDisambiguation(e.target.value as "" | Disambiguation)}>
              <option value="">{tx(lang, "Elegir automáticamente si no es ambigua", "Resolve automatically unless ambiguous")}</option><option value="earlier">{tx(lang, "Primera ocurrencia", "Earlier occurrence")}</option><option value="later">{tx(lang, "Segunda ocurrencia", "Later occurrence")}</option>
            </PlatformSelect>
          </div>
          <Button size="sm" className="max-w-full whitespace-normal sm:col-span-2 sm:justify-self-start" disabled={busy || !text.instructions.trim() || !sendableExpiry()} onClick={() => run.mutate({ action: "request_charge", adjustmentId: a.id, key: key(`charge:${a.id}`), paymentInstructions: text.instructions.trim(), expiresAt: sendableExpiry() })}>{tx(lang, "Crear solicitud manual de pago", "Create manual payment request")}</Button>
        </div>}
        {canManage && a.status === "awaiting_settlement" && <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => run.mutate({ action: "settle", adjustmentId: a.id })}>{tx(lang, "Liquidar tras conciliar fondos", "Settle after funds reconcile")}</Button>
          <Button size="sm" variant="ghost" className="max-w-full whitespace-normal" disabled={busy || !text.why.trim()} onClick={() => run.mutate({ action: "decline", adjustmentId: a.id, reason: text.why.trim() })}>{tx(lang, "Declinar · conservar acuerdo original", "Decline · keep original agreement")}</Button>
        </div>}
        {canManage && a.status === "draft" && <div className="flex flex-wrap gap-2">
          <Field label={tx(lang, "Motivo para declinar", "Decline reason")} className="min-w-[200px] flex-1"><Input value={text.why} onChange={e => setText({ ...text, why: e.target.value })} /></Field>
          <Button size="sm" variant="ghost" className="max-w-full whitespace-normal self-end" disabled={busy || !text.why.trim()} onClick={() => run.mutate({ action: "decline", adjustmentId: a.id, reason: text.why.trim() })}>{tx(lang, "Declinar borrador", "Decline draft")}</Button>
        </div>}
      </article>;
    })}

    {preview && <div className="space-y-2 rounded-xl border border-[#4e2069]/25 bg-[#f7f1f8] p-3" data-testid="adjustment-document-preview">
      <div className="flex flex-wrap justify-between gap-2"><div className="min-w-0"><p className="font-semibold text-[#351d3d]">{preview.subject}</p><p className="break-words text-xs text-[#6d6075]">{preview.recipient} · {preview.reference} · v{preview.version}</p></div><Button size="sm" variant="ghost" onClick={() => setPreview(null)}>{tx(lang, "Cerrar vista previa", "Close preview")}</Button></div>
      <iframe title={tx(lang, "Vista previa del documento exacto", "Exact document preview")} srcDoc={preview.html} sandbox="" referrerPolicy="no-referrer" className="h-[420px] w-full rounded-lg border border-[#d9d0df] bg-white" data-testid="adjustment-preview-frame" />
      <p className="text-xs text-[#6d6075]">{tx(lang, "Vista de solo lectura del documento preparado; no se envió nada.", "Read-only view of the prepared document; nothing has been sent.")}</p>
    </div>}

    {canManage && (!open ? finance.canAmend : open.status === "draft") && <div id="adjustment-draft" className="space-y-3 rounded-xl border border-dashed border-[#c8bdce] bg-[#fcfafc] p-3 sm:p-4" data-testid="adjustment-draft">
      <div><h4 className="font-semibold text-[#351d3d]">{tx(lang, "Proponer cambios al acuerdo pagado", "Propose changes to the paid agreement")}</h4><p className="mt-1 text-xs text-[#6d6075]">{tx(lang, "El original queda como referencia inmutable. El nuevo alcance requiere evidencia y revisión antes de compartir.", "The original remains an immutable reference. New scope requires evidence and review before sharing.")}</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tx(lang, "Cambios solicitados", "Requested changes")} className="sm:col-span-2"><Textarea rows={2} value={form.changes} onChange={e => setForm({ ...form, changes: e.target.value })} /></Field>
        <Field label={tx(lang, "Motivo (obligatorio)", "Reason (required)")} className="sm:col-span-2"><Textarea rows={2} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></Field>
        <Field label={tx(lang, "Alcance propuesto", "Proposed scope")}><Textarea rows={3} value={form.terms.scope} onChange={e => setTerm("scope", e.target.value)} /></Field>
        <Field label={tx(lang, "Inventario propuesto", "Proposed inventory")}><Textarea rows={3} value={form.terms.inventory} onChange={e => setTerm("inventory", e.target.value)} /></Field>
        <Field label={tx(lang, "Asignación / recursos propuestos", "Proposed allocation / resources")}><Textarea rows={2} value={form.terms.allocation} onChange={e => setTerm("allocation", e.target.value)} /></Field>
        <Field label={tx(lang, "Fecha solicitada · fecha local contractual", "Requested date · contractual local date")}><Input type="date" value={form.terms.requestedDate || ""} onChange={e => setTerm("requestedDate", e.target.value || null)} /></Field>
        <Field label={tx(lang, "Horario / horas propuestos", "Proposed hours / schedule")}><Input value={form.terms.hours} onChange={e => setTerm("hours", e.target.value)} /></Field>
        <Field label={tx(lang, "Almacenamiento propuesto", "Proposed storage")}><Input value={form.terms.storage} onChange={e => setTerm("storage", e.target.value)} /></Field>
        <Field label={tx(lang, "Subtotal", "Subtotal")}><Input inputMode="decimal" value={form.terms.subtotal} onChange={e => setTerm("subtotal", e.target.value)} /></Field>
        <Field label={tx(lang, "Impuestos", "Taxes")}><Input inputMode="decimal" value={form.terms.taxes} onChange={e => setTerm("taxes", e.target.value)} /></Field>
        <Field label={tx(lang, "Cargos", "Fees")}><Input inputMode="decimal" value={form.terms.fees} onChange={e => setTerm("fees", e.target.value)} /></Field>
        <Field label={tx(lang, "Nuevo total propuesto", "Proposed revised total")}><Input inputMode="decimal" value={form.revisedTotal} onChange={e => setForm({ ...form, revisedTotal: e.target.value })} /></Field>
        <Field label={tx(lang, "Evidencia del cálculo y desglose", "Calculation and breakdown evidence")}><Input value={form.terms.calculationEvidence} onChange={e => setTerm("calculationEvidence", e.target.value)} /></Field>
        <Field label={tx(lang, "Evidencia operativa de recursos / fecha / almacenamiento", "Operations evidence for resources / date / storage")}><Input value={form.terms.operationsEvidence} onChange={e => setTerm("operationsEvidence", e.target.value)} /></Field>
      </div>
      <p className="text-xs text-[#6d6075]">{tx(lang, "Los términos son una propuesta solamente: no asignan recursos ni cambian fecha u operación del servicio.", "These terms are proposal-only: they do not allocate resources or change the service date or operations.")}</p>
      <div className="flex flex-wrap gap-2">
        {open?.status === "draft"
          ? <Button className="max-w-full whitespace-normal" disabled={busy || !form.reason.trim() || !form.changes.trim() || !isComplete(form.terms)} onClick={() => amend(open, "revise")}>{tx(lang, "Guardar revisión del borrador", "Save draft revision")}</Button>
          : <Button className="max-w-full whitespace-normal" disabled={busy || !form.reason.trim() || !form.changes.trim() || !isComplete(form.terms)} onClick={() => amend({} as Adjustment, "draft")}>{tx(lang, "Crear borrador de ajuste", "Create adjustment draft")}</Button>}
      </div>
      {open?.status === "draft" && <p className="text-xs text-[#6d6075]">{tx(lang, `Edición ligada a la versión ${open.version} y revisión ${open.reviewVersion}; preparar el documento lo hará inmutable.`, `Edit is bound to version ${open.version} and review ${open.reviewVersion}; preparing the document makes it immutable.`)}</p>}
    </div>}

    {open && (canManage || finance.canApprove) && <div className="grid gap-2 border-t border-[#eee8ef] pt-3 sm:grid-cols-2">
      {(canManage || finance.canApprove) && <Field label={tx(lang, "Motivo financiero / de decisión", "Finance / decision reason")} className="sm:col-span-2"><Input value={text.why} onChange={e => setText({ ...text, why: e.target.value })} /></Field>}
      {finance.canApprove && open.refunds.some(r => ["approved_pending_execution", "processing"].includes(r.status)) && <>
        <Field label={tx(lang, "Referencia de ejecución", "Execution reference")}><Input value={text.reference} onChange={e => setText({ ...text, reference: e.target.value })} /></Field>
        <Field label={tx(lang, "Referencia de evidencia", "Evidence reference")}><Input value={text.evidence} onChange={e => setText({ ...text, evidence: e.target.value })} /></Field>
      </>}
      {finance.canApprove && open.status === "awaiting_settlement" && open.kind === "decrease" && open.refunds.some(r => r.status === "failed") && <p className="text-xs text-[#6d6075] sm:col-span-2"><AlertCircle className="mr-1 inline h-3.5 w-3.5 text-[#ff6c00]" />{tx(lang, "Un fallo requiere un nuevo registro de propuesta; no se puede editar un intento previo.", "A failure requires a new proposal record; the prior attempt cannot be edited.")}</p>}
    </div>}
  </section>;
}

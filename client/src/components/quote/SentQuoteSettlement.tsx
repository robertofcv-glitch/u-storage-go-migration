import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, FileText, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatAmount } from "@shared/numberPresentation";
import { CommercialActionGuidance } from "./CommercialActionGuidance";

type Lang = "es" | "en";
export type SettlementData = {
  quoteNumber?: string | null;
  paymentState?: "unknown" | "pending" | "receipt_to_verify" | "partial" | "confirmed" | "exception";
  customerDashboardPath?: string; artifactPath?: string | null;
  revisions?: Array<{ id: string; version: number; amount: string; currency: string; sentAt?: string | null; status: "current" | "superseded" | "not_current" }>;
  finance: { offer?: { id: string; amount: string; currency: string; version?: number | null } | null;
    verified?: string; balance?: string; canVerify?: boolean; canOperate?: boolean;
    confirmation?: { confirmed: boolean; eligible: boolean; blocker?: string | null } };
};
const tx = (lang: Lang, es: string, en: string) => lang === "es" ? es : en;
const money = (v?: string | null, c = "MXN") => v == null ? "—" : `${formatAmount(v, "en-US")} ${c}`;
const stateCopy = (lang: Lang) => ({
  pending: tx(lang, "Pendiente", "Pending"),
  unknown: tx(lang, "Estado desconocido", "Status unknown"),
  receipt_to_verify: tx(lang, "Comprobante por verificar", "Receipt to verify"),
  partial: tx(lang, "Parcial", "Partial"),
  confirmed: tx(lang, "Pago total verificado", "Full payment verified"),
  exception: tx(lang, "Excepción de conciliación", "Reconciliation exception"),
});
const tone: Record<string, string> = {
  pending: "border-[#d9d0df] bg-white text-[#514657]", receipt_to_verify: "border-amber-300 bg-amber-50 text-amber-950",
  partial: "border-amber-300 bg-amber-50 text-amber-950", confirmed: "border-[#b7d8c5] bg-[#edf7f1] text-[#28513b]",
  exception: "border-[#e6b4ac] bg-[#fff3f0] text-[#8e352c]",
};
const post = async (path: string, body: Record<string, unknown>) => {
  const r = await fetch(path, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.message || `Request failed (${r.status})`);
  return r.json();
};

/** Compact Enviada summary: current offer, distinct payment state, explicit confirmation and requote. */
export function SentQuoteSettlement({ quoteId, lang, data, refresh, sendVerified, historical }: {
  quoteId: string; lang: Lang; data: SettlementData; refresh: () => Promise<unknown>;
  /** Only current-revision send evidence may label the PDF as sent. */
  sendVerified: boolean; historical?: boolean;
}) {
  const [requote, setRequote] = useState(false);
  const [reason, setReason] = useState("");
  const [confirmReason, setConfirmReason] = useState("");
  const [error, setError] = useState("");
  const keys = useRef<Record<string, string>>({});
  const commercial = useQuery<{ version: number }>({
    queryKey: [`/api/admin/quotes/${quoteId}/commercial`], enabled: requote,
    queryFn: async () => { const r = await fetch(`/api/admin/quotes/${quoteId}/commercial`, { credentials: "include" }); if (!r.ok) throw new Error("commercial"); return r.json(); },
  });
  const confirm = useMutation({
    mutationFn: () => post(`/api/admin/quotes/${quoteId}/finance`, { action: "confirm_booking", offerRevisionId: data.finance.offer?.id, reason: confirmReason.trim() }),
    onSuccess: async () => { setError(""); setConfirmReason(""); await refresh(); }, onError: e => setError((e as Error).message),
  });
  const reopen = useMutation({
    mutationFn: () => {
      const signature = reason.trim() + ":" + commercial.data!.version;
      const key = keys.current[signature] || (keys.current[signature] = crypto.randomUUID());
      return post(`/api/admin/quotes/${quoteId}/commercial`, { command: "reopen", expectedVersion: commercial.data!.version, key, reason: reason.trim() });
    },
    onSuccess: async () => { setError(""); setRequote(false); setReason(""); await refresh(); }, onError: e => setError((e as Error).message),
  });
  const offer = data.finance.offer;
  const documentPath = data.artifactPath
    ? `${data.artifactPath}${data.artifactPath.includes("?") ? "&" : "?"}language=${lang}`
    : null;
  const state = data.paymentState || "unknown";
  const confirmation = data.finance.confirmation;
  const older = (data.revisions || []).filter(r => r.status !== "current");
  const copy = stateCopy(lang);
  return <section className="space-y-3 rounded-xl border border-[#4e2069]/20 bg-white p-4" data-testid="sent-settlement" aria-label={tx(lang, "Oferta vigente y pago", "Current offer and payment")}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Oferta vigente", "Current offer")}</p>
        <p className="mt-1 text-lg font-bold text-[#351d3d]" data-testid="sent-offer-reference">{data.quoteNumber || "—"}{offer?.version != null ? ` · v${offer.version}` : ""}</p>
        <p className="text-sm font-semibold text-[#351d3d]">{offer ? money(offer.amount, offer.currency) : "—"}</p>
      </div>
      <Badge variant="outline" className={tone[state]} data-testid="sent-payment-state">{copy[state]}</Badge>
    </div>
    <p className="text-xs text-[#6d6075]">
      {tx(lang, "Verificado", "Verified")}: {money(state !== "unknown" && offer ? data.finance.verified : null, offer?.currency)} · {tx(lang, "Saldo", "Balance")}: {money(state !== "unknown" && offer ? data.finance.balance : null, offer?.currency)}
    </p>
    <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">{tx(lang, "Documentos y revisiones", "Documents and revisions")}</summary>
    <div className="flex flex-wrap gap-2">
      {documentPath && <Button asChild size="sm" variant="outline"><a href={documentPath} target="_blank" rel="noopener noreferrer"><FileText className="mr-1.5 h-4 w-4" />{sendVerified ? tx(lang, "Documento enviado", "Sent document") : tx(lang, "Documento preparado", "Prepared document")}</a></Button>}
      {data.customerDashboardPath && <Button asChild size="sm" variant="outline"><a href={data.customerDashboardPath} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1.5 h-4 w-4" />{tx(lang, "Panel del cliente", "Customer dashboard")}</a></Button>}
    </div>
    {older.length > 0 && <details className="text-sm"><summary className="cursor-pointer font-semibold text-[#4e2069]">{tx(lang, "Revisiones anteriores", "Prior revisions")} ({older.length})</summary>
      <ul className="mt-2 space-y-1">{older.map(r => {
        const revisionPdf = `/api/admin/quotes/${quoteId}/final-offers/${encodeURIComponent(r.id)}/pdf?language=${lang}`;
        return <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#fbf9f6] px-3 py-2 text-xs">
          <span className="min-w-0 break-all">{data.quoteNumber || ""} · v{r.version} · {money(r.amount, r.currency)} <span className="font-mono text-[#6d6075]">· {r.id}</span></span>
          <div className="flex flex-wrap items-center gap-2"><Badge variant="outline">{r.status === "superseded" ? tx(lang, "Reemplazada · no pagable", "Superseded · not payable") : tx(lang, "No vigente", "Not current")}</Badge>
            <a className="inline-flex items-center gap-1 text-[#4e2069] underline underline-offset-2" href={revisionPdf} target="_blank" rel="noopener noreferrer"><FileText className="h-3.5 w-3.5" />{tx(lang, "PDF de esta revisión", "PDF for this revision")}</a>
          </div>
        </li>;
      })}</ul></details>}

    {error && <p role="alert" className="rounded-lg border border-[#e6b4ac] bg-[#fff3f0] p-2 text-sm text-[#8e352c]">{error}</p>}

    </details>
    {data.finance.canVerify && confirmation && !confirmation.confirmed && (confirmation.eligible || state === "confirmed") && <div className="space-y-2 rounded-lg border border-[#e5dfe8] p-3" data-testid="confirm-booking">
      <p className="text-sm font-semibold text-[#24152e]">{tx(lang, "Confirmar reserva pagada", "Confirm paid booking")}</p>
      {confirmation.eligible
        ? <p className="text-xs text-[#6d6075]">{tx(lang, "El pago está verificado al 100% y se cumplen las condiciones existentes. La verificación por sí sola no avanza la etapa; esta acción sí. No exige disponibilidad de flota.", "Payment is verified at 100% and the existing conditions hold. Verification alone does not advance the stage; this action does. No fleet availability gate is applied.")}</p>
        : <p className="text-xs text-[#6d6075]">{tx(lang, "No se puede confirmar la reserva. Revisa el envío, la vigencia y las obligaciones en Ofertas y pagos.", confirmation.blocker || "Booking is not eligible. Review Offers & payments.")}</p>}
      <Label htmlFor={`booking-reason-${quoteId}`} className="text-xs">{tx(lang, "Motivo de la confirmación", "Confirmation reason")}</Label>
      <Textarea id={`booking-reason-${quoteId}`} aria-invalid={!confirmReason.trim()} rows={2} value={confirmReason} onChange={e => { setConfirmReason(e.target.value); setError(""); }} />
      <CommercialActionGuidance lang={lang} blockers={[
        !confirmReason.trim() && { message: tx(lang, "Escribe el motivo de la confirmación.", "Enter the confirmation reason."), fieldId: `booking-reason-${quoteId}` },
        confirm.isPending && { message: tx(lang, "Confirmación pendiente. Espera el resultado.", "Confirmation pending. Wait for the result.") },
      ]} />
      <Button disabled={!confirmation.eligible || !confirmReason.trim() || confirm.isPending} onClick={() => confirm.mutate()}>
        <CheckCircle2 className="mr-2 h-4 w-4" />{tx(lang, "Confirmar reserva", "Confirm booking")}</Button>
      {confirm.isError && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>}

    {!historical && data.finance.canOperate && <details className="border-t pt-2"><summary className="cursor-pointer text-sm text-muted-foreground">{tx(lang, "Cambios de oferta", "Offer changes")}</summary><div className="mt-2 space-y-2">
      {!requote ? <Button variant="outline" size="sm" onClick={() => setRequote(true)}><RotateCcw className="mr-2 h-4 w-4" />{tx(lang, "Volver a revisión", "Return to review")}</Button>
        : <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3" data-testid="requote-form">
          <p className="text-xs text-amber-950">{tx(lang, "El cliente pidió cambios. Se conserva la oportunidad y el número; se creará una nueva revisión de la oferta (v+1). La oferta y los enlaces de pago anteriores quedan retirados y nada se envía hasta que revises y envíes la nueva versión.", "The customer asked for changes. The opportunity and quote number are kept; a new offer revision (v+1) is created. The old offer and payment links are retired and nothing is sent until you review and send the new version.")}</p>
          <Label htmlFor={`requote-reason-${quoteId}`} className="text-xs">{tx(lang, "Explicación del cambio solicitado (obligatoria)", "Explanation of the requested change (required)")}</Label>
          <Textarea id={`requote-reason-${quoteId}`} aria-invalid={!reason.trim()} rows={3} value={reason} onChange={e => { setReason(e.target.value); setError(""); }} />
          <CommercialActionGuidance lang={lang} blockers={[
            !reason.trim() && { message: tx(lang, "Explica el cambio solicitado.", "Explain the requested change."), fieldId: `requote-reason-${quoteId}` },
            !commercial.data && { message: tx(lang, "No se pudo verificar la versión comercial. Reintenta la verificación.", "The commercial version could not be verified. Retry verification.") },
            reopen.isPending && { message: tx(lang, "Reapertura pendiente. Espera el resultado.", "Reopening pending. Wait for the result.") },
          ]} />
          {commercial.isError && <Button variant="outline" onClick={() => commercial.refetch()}>{tx(lang, "Verificar etapa", "Check stage")}</Button>}
          {reopen.isError && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button disabled={!reason.trim() || !commercial.data || reopen.isPending} onClick={() => reopen.mutate()}>{tx(lang, "Confirmar regreso", "Confirm return")}</Button>
            <Button variant="ghost" onClick={() => { setRequote(false); setReason(""); }}>{tx(lang, "Cancelar", "Cancel")}</Button>
          </div>
        </div>}
    </div></details>}
  </section>;
}

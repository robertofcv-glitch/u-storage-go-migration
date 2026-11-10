import { Badge } from "@/components/ui/badge";
import { formatAmount } from "@shared/numberPresentation";

export type CustomerAdjustments = {
  pending: boolean;
  items: Array<{
    id: string; version: number; status: string; settlementStatus: string; kind: string; reference: string | null;
    originalTotal: string; agreedTotal: string; revisedTotal: string; difference: string; amountDue: string; currency: string;
    changes: string; documentPath: string | null; manualPaymentInstructions: string | null; remainingPayment: string | null;
    refunds: Array<{ amount: string; currency: string; status: string }>;
    terms: { scope?: string; inventory?: string; allocation?: string; requestedDate?: string | null; hours?: string; storage?: string };
  }>;
};
export function CustomerPriceAdjustments({ data, lang }: { data?: CustomerAdjustments; lang: "es" | "en" }) {
  if (!data || !data.pending && !data.items.length) return null;
  const t = (es: string, en: string) => lang === "es" ? es : en;
  const status = (s: string) => ({
    pending_approval: t("Pendiente de aprobación", "Pending approval"),
    approved_pending_execution: t("Aprobado · pendiente de ejecución", "Approved · execution pending"),
    processing: t("En proceso · no acredita devolución", "Processing · not proof of refund"),
    succeeded: t("Ejecutado", "Succeeded"), failed: t("Fallido", "Failed"), declined: t("Declinado", "Declined"),
    awaiting_settlement: t("Liquidación pendiente", "Settlement pending"), settled: t("Liquidado", "Settled"),
    reconciliation_required: t("Requiere conciliación", "Reconciliation required"),
  }[s] || s.replaceAll("_", " "));
  return <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4" data-testid="customer-price-adjustments">
    <div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{t("Ajustes del acuerdo", "Agreement adjustments")}</h3>
      {data.pending && <Badge variant="outline">{t("Ajuste pendiente", "Adjustment pending")}</Badge>}</div>
    <p className="text-sm">{t("La reserva y el acuerdo originales se conservan. Una propuesta o un comprobante no cambia por sí solo los recursos ni el horario confirmados.", "Your original booking and agreement remain intact. A proposal or receipt alone does not change confirmed resources or schedule.")}</p>
    {data.items.map(a => <article key={a.id} className="space-y-2 rounded-lg bg-white p-3 text-sm">
      <div className="flex flex-wrap justify-between gap-2"><b>{a.reference || `v${a.version}`}</b><Badge variant="outline">{status(a.status)}</Badge></div>
      <dl className="grid gap-2 sm:grid-cols-2">{[
        [t("Total original", "Original total"), a.originalTotal], [t("Acuerdo anterior al ajuste", "Agreement before adjustment"), a.agreedTotal],
        [t("Total revisado", "Revised total"), a.revisedTotal], [t("Diferencia", "Difference"), a.difference],
      ].map(([label, value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-medium">{formatAmount(value, lang)} {a.currency}</dd></div>)}</dl>
      <p className="whitespace-pre-wrap">{a.changes}</p>
      {a.status === "awaiting_settlement" && a.kind === "increase" && <p>{t("Pago adicional pendiente", "Additional payment pending")}: {formatAmount(a.remainingPayment || a.amountDue, lang)} {a.currency}</p>}
      {a.status === "awaiting_settlement" && a.kind === "decrease" && <p>{t("Reembolso propuesto, no ejecutado", "Proposed refund, not executed")}: {formatAmount(a.amountDue, lang)} {a.currency}</p>}
      {a.manualPaymentInstructions && <p className="whitespace-pre-wrap rounded border p-2">{t("Instrucciones para el pago adicional (no vuelvas a pagar el total original)", "Additional payment instructions (do not pay the original total again)")}: {a.manualPaymentInstructions}</p>}
      {a.refunds.map((r, i) => <p key={i}>{t("Reembolso", "Refund")}: {formatAmount(r.amount, lang)} {r.currency} · {status(r.status)}</p>)}
      {a.settlementStatus === "reconciliation_required" && <p role="status">{status(a.settlementStatus)}</p>}
      <details><summary className="cursor-pointer">{t("Términos propuestos", "Proposed terms")}</summary><div className="space-y-1 whitespace-pre-wrap pt-2">
        {Object.entries(a.terms).map(([k, v]) => <p key={k}>{({
          scope: t("Alcance", "Scope"), inventory: t("Inventario", "Inventory"), allocation: t("Asignación propuesta", "Proposed allocation"),
          requestedDate: t("Fecha solicitada (no es cita)", "Requested date (not an appointment)"), hours: t("Horario propuesto", "Proposed hours"), storage: t("Bodega", "Storage"),
        }[k])}: {v || t("Pendiente", "Pending")}</p>)}
      </div></details>
      {a.documentPath && <a href={a.documentPath} target="_blank" rel="noreferrer" className="inline-block underline">{t("Documento exacto del ajuste", "Exact adjustment document")}</a>}
    </article>)}
  </section>;
}

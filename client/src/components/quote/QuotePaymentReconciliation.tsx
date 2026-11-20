import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** Records the existing external-link safeguard, never enforces provider expiry. */
export function QuotePaymentReconciliation({ lang, evidence, onChange, onSave, pending, disabled = false, idSuffix = "" }: {
  lang: "es" | "en"; evidence: string; onChange: (value: string) => void;
  onSave: () => void; pending: boolean; disabled?: boolean; idSuffix?: string;
}) {
  const es = lang === "es";
  return <fieldset disabled={disabled || pending} className="space-y-2 rounded-lg border border-amber-300 p-3"
    data-testid="external-link-reconciliation">
    <legend className="px-1 text-sm font-semibold">{es ? "Enlace anterior" : "Previous link"}</legend>
    <p className="text-xs text-amber-950">{es
      ? "Antes de reemplazar el enlace, desactívalo con el proveedor o concílialo por la vía existente y registra la evidencia. La plataforma no lo desactiva automáticamente. No registra pago ni autoriza reutilizar un enlace vencido."
      : "Before replacing the link, deactivate it with the provider or reconcile it through the existing process and record the evidence. The platform does not deactivate it automatically. This records no payment and does not authorize reusing an expired link."}</p>
    <Label htmlFor={`external-link-reconciliation-evidence${idSuffix}`}>{es ? "Evidencia de conciliación" : "Reconciliation evidence"}</Label>
    <Textarea id={`external-link-reconciliation-evidence${idSuffix}`} value={evidence} rows={2} maxLength={4000} onChange={e => onChange(e.target.value)} />
    <Button type="button" variant="outline" size="sm" disabled={evidence.trim().length < 20 || pending}
      onClick={onSave}>{pending ? es ? "Guardando…" : "Saving…" : es ? "Registrar conciliación" : "Record reconciliation"}</Button>
  </fieldset>;
}

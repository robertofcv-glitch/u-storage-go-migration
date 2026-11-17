import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { historicalCatchup } from "@shared/historicalQuotation";

/** Revision-bound operations only; this is not provider setup or a charge form. */
export function FinalOfferPaymentOperations({ quoteId, offer, lang, canPrepare, refresh, onError, compact = false }: {
  quoteId: string; offer: any; lang: "es" | "en"; canPrepare: boolean;
  refresh: () => Promise<unknown>; onError: (message: string) => void;
  compact?: boolean;
}) {
  const es = lang === "es", ready = offer.paymentReadiness;
  const labels: Record<string, [string, string]> = {
    awaiting_request: ["Enlace pendiente de solicitar", "Link not requested"],
    approval_required: ["Requiere aprobación de Finanzas", "Finance approval required"],
    pending: ["Operación en cola", "Operation queued"],
    sending: ["Creación en curso · no repetir", "Creation in progress · do not repeat"],
    review: ["Resultado incierto · requiere conciliación", "Uncertain result · reconciliation required"],
    ready_to_bind: ["Enlace listo para vincular", "Link ready to bind"],
    simulation_blocked: ["Generación no disponible", "Generation unavailable"],
    failed: ["Proveedor rechazó la operación", "Provider rejected the operation"],
    unavailable: ["Enlace no disponible · revisa Finanzas", "Link unavailable · review Finance"],
  };
  const locked = !!offer.supersededAt || !!offer.deactivationEvidence ||
    new Date(offer.deadline) <= new Date() && !historicalCatchup.enabled;
  const action = useMutation({
    mutationFn: async (command: string) => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/final-offers/${offer.id}/payment/${command}`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedVersion: offer.version }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || (es ? "Operación no disponible" : "Operation unavailable"));
      return result;
    },
    onSuccess: async () => { onError(""); await refresh(); },
    onError: async (error: Error) => { onError(error.message); await refresh().catch(() => {}); },
  });
  if (offer.paymentRequest?.method !== "toku_pending" || ready?.ready || offer.acceptedAt ||
    /sending|review/.test(offer.deliveryState || "")) return null;
  return <div className="space-y-2" data-testid="payment-generation-operations">
    {compact && <p role="status" className="text-sm">{labels[ready?.state]?.[es ? 0 : 1] ||
      (es ? "Estado no verificado" : "Status unverified")}{ready?.safeError ? ` · ${ready.safeError}` : ""}</p>}
    <div className="flex flex-wrap gap-2">
      {(!compact || ready?.state === "awaiting_request") && <Button variant="outline" size="sm"
        disabled={!canPrepare || locked || action.isPending || ready?.state !== "awaiting_request"} onClick={() => action.mutate("request")}>
        {es ? "Solicitar enlace" : "Request link"}</Button>}
      {(!compact || ready?.state === "ready_to_bind") && <Button size="sm" disabled={!canPrepare || locked || action.isPending || ready?.state !== "ready_to_bind"}
        onClick={() => action.mutate("bind")}>{es ? "Vincular enlace" : "Bind link"}</Button>}
      <Button variant="ghost" size="sm" disabled={action.isPending} onClick={() => void refresh()}>
        {es ? "Actualizar estado" : "Refresh state"}</Button>
      {["review", "sending"].includes(ready?.state) && <Button variant="outline" size="sm"
        disabled={!canPrepare || locked || action.isPending} onClick={() => action.mutate("recover")}>
        {es ? "Recuperar evidencia" : "Recover evidence"}</Button>}
    </div>
    <p className="text-xs">{es
      ? "Solo para esta revisión preparada. Vincular genera su PDF; actualizar consulta el estado y recuperar conserva evidencia sin recrear operaciones ni deuda."
      : "Only for this prepared revision. Binding creates its PDF; refresh reads status and recovery retains evidence without recreating operations or debt."}</p>
    {ready?.operationId && <p className="break-all text-xs">{es ? "Operación para Finanzas" : "Finance operation"}: {ready.operationId}</p>}
  </div>;
}

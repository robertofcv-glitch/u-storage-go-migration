import { PlatformSelect } from "@/components/ui/platform-select";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";

export type PaymentReadiness = { state: string; ready: boolean; operationId?: string; safeError?: string };
export type DeliveryReadiness = { email: { ready: boolean; reason: string }; whatsapp: { ready: boolean; reason: string } };
const stateLabels: Record<string, [string, string]> = {
  awaiting_request: ["Pendiente de solicitar enlace", "Payment link not requested"],
  simulation_blocked: ["Simulación / proveedor bloqueado · sin enlace pagable", "Simulation / provider blocked · no payable link"],
  approval_required: ["Requiere aprobación de Finanzas", "Finance approval required"],
  pending: ["Operación aprobada · en cola", "Approved operation · queued"],
  sending: ["Creación en curso · no repetir", "Link creation in progress · do not repeat"],
  review: ["Resultado del proveedor incierto · requiere conciliación", "Provider result uncertain · reconciliation required"],
  failed: ["Proveedor rechazó la operación", "Provider rejected the operation"],
  ready_to_bind: ["Proveedor listo · pendiente de vincular", "Provider ready · binding required"],
  bound: ["Enlace vinculado a esta versión · listo", "Link bound to this revision · ready"],
  unavailable: ["Enlace no disponible · revisar con Finanzas", "Link unavailable · review with Finance"],
  existing: ["Instrucciones de pago autorizadas", "Authorized payment instructions"],
};
export function FinalOfferDelivery({ quoteId, offer, lang, canPrepare, delivery, refresh, onError }: {
  quoteId: string; offer: any; lang: "es" | "en"; canPrepare: boolean; delivery?: DeliveryReadiness;
  refresh: () => Promise<unknown>; onError: (message: string) => void;
}) {
  const es = lang === "es";
  const [channel, setChannel] = useState("email");
  const [handoff, setHandoff] = useState<{ message: string; waUrl: string | null } | null>(null);
  const [notice, setNotice] = useState("");
  const ready = offer.paymentReadiness as PaymentReadiness | undefined;
  const expired = new Date(offer.deadline) <= new Date();
  const locked = !!offer.supersededAt || !!offer.deactivationEvidence || expired;
  async function call(path: string, body?: any) {
    const r = await fetch(`/api/admin/quotes/${quoteId}/final-offers/${offer.id}/${path}`,
      { method: body ? "POST" : "GET", credentials: "include",
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
    const result = await r.json();
    if (!r.ok) throw new Error(result.message || "Operation unavailable");
    return result;
  }
  const action = useMutation({
    mutationFn: (command: string) => command === "send" ? call("send", { language: lang }) :
      call(`payment/${command}`, { expectedVersion: offer.version }),
    onSuccess: async () => { setNotice(""); await refresh(); },
    onError: async error => { onError((error as Error).message); await refresh(); },
  });
  const sharing = useMutation({
    mutationFn: () => call(`share?language=${lang}`),
    onSuccess: setHandoff,
    onError: error => onError((error as Error).message),
  });
  const unresolved = ["sending", "review"].includes(offer.deliveryState);
  return <div className="space-y-3 border-t pt-3">
    <h4 className="font-semibold">{es ? "Enviar cotización" : "Send quote"}</h4>
    <p className="text-xs">{es ? "1. Preparar versión → 2. Obtener aprobación y enlace → 3. Vincular y revisar PDF → 4. Elegir canal y enviar" :
      "1. Prepare revision → 2. Obtain approval and link → 3. Bind and preview PDF → 4. Choose channel and send"}</p>
    <p role="status" className="text-sm">{stateLabels[ready?.state || "existing"]?.[es ? 0 : 1] || ready?.state}
      {ready?.safeError ? ` · ${ready.safeError}` : ""}</p>
    {offer.paymentRequest?.method === "toku_pending" && !ready?.ready && <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" disabled={!canPrepare || locked || action.isPending || ready?.state !== "awaiting_request"}
        onClick={() => action.mutate("request")}>{es ? "Solicitar enlace de esta revisión" : "Request revision payment link"}</Button>
      <Button size="sm" disabled={!canPrepare || locked || action.isPending || ready?.state !== "ready_to_bind"}
        onClick={() => action.mutate("bind")}>{es ? "Vincular enlace y generar PDF de envío" : "Bind link and generate outgoing PDF"}</Button>
      <Button variant="ghost" size="sm" disabled={action.isPending} onClick={() => void refresh()}>{es ? "Actualizar estado (sin recrear)" : "Refresh state (no recreation)"}</Button>
      {["review", "sending"].includes(ready?.state || "") && <Button variant="outline" size="sm"
        disabled={!canPrepare || locked || action.isPending} onClick={() => action.mutate("recover")}>
        {es ? "Recuperar evidencia local (sin crear deuda)" : "Recover local evidence (no new debt)"}</Button>}
    </div>}
    {ready?.operationId && <p className="text-xs">{es ? "Operación para Finanzas" : "Finance operation"}: {ready.operationId}</p>}
    <p className="text-sm"><b>{es ? "Destinatario congelado" : "Frozen recipient"}:</b> {offer.snapshot?.quote?.contactEmail}</p>
    <label className="block text-sm">{es ? "Canal de entrega" : "Delivery channel"}
      <PlatformSelect className="ml-2 rounded border p-2" value={channel} onChange={e => { setChannel(e.target.value); setHandoff(null); }}>
        <option value="email">{es ? "Correo verificable (principal)" : "Verifiable email (primary)"}</option>
        <option value="whatsapp">{es ? "WhatsApp manual (no acredita envío)" : "Manual WhatsApp (not send evidence)"}</option>
      </PlatformSelect>
    </label>
    {channel === "email" ? <>
      {!delivery?.email.ready && <p className="text-xs text-amber-900">{es ? "Correo no habilitado" : "Email not enabled"} · {delivery?.email.reason || "readiness_unknown"}</p>}
      <Button size="sm" disabled={!canPrepare || locked || !ready?.ready || !delivery?.email.ready || action.isPending || unresolved || !!offer.acceptedAt}
        onClick={() => action.mutate("send")}>{action.isPending ? (es ? "Procesando…" : "Processing…") : es ? "Enviar correo con PDF exacto" : "Send email with exact PDF"}</Button>
    </> : <>
      <p className="text-xs text-amber-900">{es ? "El proveedor WhatsApp no tiene aprobación verificable de remitente/plantilla. Copiar o abrir no envía desde la aplicación ni cambia a Enviada." :
        "WhatsApp sender/template approval is unverified. Copying or opening does not send through the application or mark the offer Sent."}</p>
      <Button size="sm" disabled>{es ? "Envío integrado no habilitado" : "Integrated send not enabled"}</Button>
      <Button variant="outline" size="sm" disabled={locked || !ready?.ready || sharing.isPending} onClick={() => sharing.mutate()}>{es ? "Preparar mensaje manual" : "Prepare manual message"}</Button>
      {handoff && <div className="space-y-2"><pre className="whitespace-pre-wrap rounded border p-3 text-xs">{handoff.message}</pre>
        <Button variant="outline" size="sm" onClick={async () => {
          try { await navigator.clipboard.writeText(handoff.message); setNotice(es ? "Mensaje copiado · no enviado" : "Message copied · not sent"); }
          catch { onError(es ? "No se pudo copiar. Selecciona el mensaje para copiar manualmente." : "Copy failed. Select the message to copy manually."); }
        }}>{es ? "Copiar mensaje" : "Copy message"}</Button>
        {handoff.waUrl ? <a href={handoff.waUrl} target="_blank" rel="noopener noreferrer" className="ml-3 underline">{es ? "Abrir WhatsApp (no enviado)" : "Open WhatsApp (not sent)"}</a> :
          <p className="text-xs text-amber-900">{es ? "Número inválido: corrige el contacto mediante una nueva revisión." : "Invalid phone: correct contact in a new review."}</p>}
      </div>}
    </>}
    {notice && <p role="status" className="text-xs">{notice}</p>}
    {offer.acceptedAt && <p className="text-xs">{es ? "Proveedor aceptó el correo. Entrega y lectura no confirmadas." : "Provider accepted the email. Delivery and reading are not confirmed."}</p>}
  </div>;
}

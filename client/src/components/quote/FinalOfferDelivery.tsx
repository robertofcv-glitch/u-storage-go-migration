import { PlatformSelect } from "@/components/ui/platform-select";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCommercialActionSlot } from "@/components/quote/CommercialActionSlot";
import { Eye, RefreshCw } from "lucide-react";

export type PaymentReadiness = { state: string; ready: boolean; dispatchReady?: boolean; operationId?: string; safeError?: string };
export type DeliveryReadiness = { email: { ready: boolean; reason: string }; whatsapp: { ready: boolean; reason: string } };
const stateLabels: Record<string, [string, string]> = {
  no_link: ["Sin enlace · se proporcionará por separado", "No link · will be provided separately"],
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
  const [sendConfirmationOpen, setSendConfirmationOpen] = useState(false);
   const [emailPreview, setEmailPreview] = useState<{ html: string; subject: string; recipient: string; version: number; language: "es"; paymentLinkPending: boolean; attachment?: { filename: string; url: string; sha256: string } } | null>(null);
  const sendLock = useRef(false);
  const sendTriggerRef = useRef<HTMLButtonElement>(null);
  const actionSlot = useCommercialActionSlot();
  const ready = offer.paymentReadiness as PaymentReadiness | undefined;
  const dispatchReady = ready?.dispatchReady ?? ready?.ready;
  useEffect(() => {
    setHandoff(null);
    setEmailPreview(null);
  }, [offer.id, offer.paymentRequest?.hostedUrl, ready?.ready, ready?.dispatchReady]);
  const expired = new Date(offer.deadline) <= new Date();
  const locked = !!offer.supersededAt || !!offer.deactivationEvidence || expired;
  const safeActionError = (value: unknown) => {
    const error = value as Error & { code?: string; supportReference?: string };
    const generic = error?.code === "SERVICE_OPERATION_FAILED" || error?.message === "Service operation failed";
    const message = generic
      ? (es ? "No se pudo completar la operación. Reintenta; si continúa, contacta soporte." : "The operation could not be completed. Retry; if it continues, contact support.")
      : (error?.message || (es ? "No se pudo completar la operación." : "The operation could not be completed."));
    const reference = error?.supportReference;
    return reference ? `${message} · ${es ? "Referencia de soporte" : "Support reference"}: ${reference}` : message;
  };
  async function call(path: string, body?: any) {
    const r = await fetch(`/api/admin/quotes/${quoteId}/final-offers/${offer.id}/${path}`,
      { method: body ? "POST" : "GET", credentials: "include",
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
    const result = await r.json();
     if (!r.ok) {
       const error = new Error(result.message || "Operation unavailable");
       Object.assign(error, { code: result.code, supportReference: result.supportReference });
       throw error;
     }
    return result;
  }
  const action = useMutation({
    mutationFn: (command: string) => command === "send" ? call("send", { language: lang }) :
      call(`payment/${command}`, { expectedVersion: offer.version }),
    onSuccess: async (_, command) => { setNotice(""); if (command === "send") setSendConfirmationOpen(false); await refresh(); },
    onError: async error => { onError(safeActionError(error)); await refresh(); },
  });
  const sharing = useMutation({
    mutationFn: () => call(`share?language=${lang}`),
    onSuccess: setHandoff,
    onError: error => onError(safeActionError(error)),
  });
  const previewEmail = useMutation({
    mutationFn: () => call("email-preview"),
    onSuccess: result => setEmailPreview(result),
  });
  const unresolved = ["sending", "review"].includes(offer.deliveryState);
  const sendButton = <Button ref={sendTriggerRef} size="sm" className="w-full sm:w-auto"
    disabled={!canPrepare || locked || !dispatchReady || !delivery?.email.ready || action.isPending || unresolved || !!offer.acceptedAt}
    onClick={() => { setSendConfirmationOpen(true); }}>{action.isPending ? (es ? "Procesando…" : "Processing…") : es ? "Enviar correo" : "Send email"}</Button>;
  return <div className="space-y-3 border-t pt-3">
    {actionSlot && createPortal(sendButton, actionSlot)}
    <h4 className="font-semibold">{es ? "Enviar cotización" : "Send quote"}</h4>
    <p className="text-xs">{es ? "Prepara y revisa el PDF; después elige el canal y envía expresamente. El enlace es opcional: si no está vinculado y aprobado, se proporcionará por separado. Solicitar o vincular un enlace es una acción independiente." :
      "Prepare and review the PDF, then choose the channel and explicitly send. A payment link is optional and will otherwise be provided separately. Requesting or binding a link is a separate action."}</p>
    <p role="status" className="text-sm">{stateLabels[ready?.state || "existing"]?.[es ? 0 : 1] || ready?.state}
      {ready?.safeError ? ` · ${ready.safeError}` : ""}</p>
    {!offer.paymentRequest?.hostedUrl && dispatchReady && <p className="text-sm">{es
      ? "El enlace de pago se proporcionará por separado. Enviar esta cotización no acredita pago ni confirma el servicio."
      : "The payment link will be provided separately. Sending this quotation is not proof of payment or service confirmation."}</p>}
    <Button size="sm" variant="outline" disabled={previewEmail.isPending} onClick={() => previewEmail.mutate()}>
      {previewEmail.isPending ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <Eye className="mr-2 h-4 w-4" />}
      {es ? "Revisar correo" : "Review email"}
    </Button>
    {previewEmail.error && <p role="alert" className="text-sm text-[#8e352c]">{safeActionError(previewEmail.error)}</p>}
    {offer.paymentRequest?.method === "toku_pending" && !ready?.ready && !offer.acceptedAt && !offer.deliveryState?.match(/sending|review/) && <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" disabled={!canPrepare || locked || action.isPending || ready?.state !== "awaiting_request"}
        onClick={() => action.mutate("request")}>{es ? "Solicitar enlace" : "Request link"}</Button>
      <Button size="sm" disabled={!canPrepare || locked || action.isPending || ready?.state !== "ready_to_bind"}
        onClick={() => action.mutate("bind")}>{es ? "Vincular enlace" : "Bind link"}</Button>
      <Button variant="ghost" size="sm" disabled={action.isPending} onClick={() => void refresh()}>{es ? "Actualizar estado" : "Refresh state"}</Button>
      {["review", "sending"].includes(ready?.state || "") && <Button variant="outline" size="sm"
        disabled={!canPrepare || locked || action.isPending} onClick={() => action.mutate("recover")}>
        {es ? "Recuperar evidencia" : "Recover evidence"}</Button>}
      <p className="w-full text-xs">{es ? "El enlace se solicita para esta revisión. Vincularlo genera el PDF de envío; actualizar consulta el estado y recuperar solo conserva evidencia local, sin recrear operaciones ni crear deuda." : "The link is requested for this revision. Binding generates the outgoing PDF; refreshing reads the state and recovery only retains local evidence, without recreating operations or creating debt."}</p>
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
      {!actionSlot && sendButton}
    </> : <>
      <p className="text-xs text-amber-900">{es ? "El proveedor WhatsApp no tiene aprobación verificable de remitente/plantilla. Copiar o abrir no envía desde la aplicación ni cambia a Enviada." :
        "WhatsApp sender/template approval is unverified. Copying or opening does not send through the application or mark the offer Sent."}</p>
      <Button size="sm" disabled>{es ? "Envío no habilitado" : "Send unavailable"}</Button>
      <Button variant="outline" size="sm" disabled={locked || !dispatchReady || sharing.isPending} onClick={() => sharing.mutate()}>{es ? "Preparar mensaje manual" : "Prepare manual message"}</Button>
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
    {action.error && <p role="alert" className="text-sm text-red-800">{(action.error as Error & { code?: string }).code === "SERVICE_OPERATION_FAILED" || action.error.message === "Service operation failed"
      ? (es ? "No se pudo completar el envío. Revisa el estado antes de reintentar." : "The send could not be completed. Review its status before retrying.")
      : (action.error as Error).message}
      {(action.error as Error & { supportReference?: string }).supportReference && <span className="block text-xs">{es ? "Referencia de soporte" : "Support reference"}: {(action.error as Error & { supportReference?: string }).supportReference}</span>}
    </p>}
    {offer.acceptedAt && <p className="text-xs">{es ? "Proveedor aceptó el correo. Entrega y lectura no confirmadas." : "Provider accepted the email. Delivery and reading are not confirmed."}</p>}
    <Dialog open={!!emailPreview} onOpenChange={open => { if (!open) setEmailPreview(null); }}>
      <DialogContent className="max-h-[92dvh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{es ? "Vista previa exacta · correo en español" : "Exact preview · Spanish email"}</DialogTitle>
          <DialogDescription>{es
            ? "Contenido devuelto por el mismo renderizador de la revisión congelada. La vista previa no envía el correo."
            : "Content returned by the renderer for this frozen revision. Previewing does not send the email."}</DialogDescription>
        </DialogHeader>
        {emailPreview && <div className="space-y-3">
          <div className="grid gap-2 rounded-lg border border-[#d9d0df] bg-[#fbf9fb] p-3 text-sm sm:grid-cols-3">
            <p className="min-w-0 break-all"><strong>{es ? "Destinatario congelado" : "Frozen recipient"}:</strong> {emailPreview.recipient}</p>
            <p className="min-w-0 break-words sm:col-span-2"><strong>{es ? "Asunto" : "Subject"}:</strong> {emailPreview.subject}</p>
            <p><strong>{es ? "Revisión" : "Revision"}:</strong> v{emailPreview.version} · {emailPreview.language.toUpperCase()}</p>
          </div>
          {emailPreview.paymentLinkPending && <p role="status" className="rounded-lg border border-[#ead8bf] bg-[#fffaf1] p-3 text-sm text-[#745321]">{es
            ? "El enlace de pago aún no está listo para esta revisión y se omite del correo. No es necesario un pago para salir de En revisión."
            : "The payment link is not ready for this revision and is omitted from the email. Payment is not required to leave Under review."}</p>}
          <a className="inline-flex min-h-11 items-center rounded-md border border-[#d9d0df] px-4 py-2 text-sm font-semibold text-[#4e2069] underline"
            href={emailPreview.attachment?.url || `/api/admin/quotes/${quoteId}/final-offers/${offer.id}/pdf?language=es`}
            target="_blank" rel="noopener noreferrer">{es ? "Revisar PDF adjunto" : "Review attached PDF"} · {emailPreview.attachment?.filename || `Cotizacion_final_v${emailPreview.version}.pdf`}</a>
          <iframe title={es ? "Vista previa del correo de cotización" : "Quote email preview"} srcDoc={emailPreview.html} sandbox="" referrerPolicy="no-referrer"
            className="h-[58dvh] min-h-[360px] w-full rounded-lg border border-[#d9d0df] bg-white" />
        </div>}
        <DialogFooter><Button variant="outline" onClick={() => setEmailPreview(null)}>{es ? "Cerrar vista previa" : "Close preview"}</Button>
          <Button disabled={!canPrepare || locked || !dispatchReady || !delivery?.email.ready || unresolved || !!offer.acceptedAt || action.isPending}
            onClick={() => { setEmailPreview(null); setSendConfirmationOpen(true); }}>{es ? "Enviar cotización" : "Send quotation"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={sendConfirmationOpen} onOpenChange={open => { if (!action.isPending) setSendConfirmationOpen(open); }}>
      <DialogContent data-testid="offer-send-confirmation" onCloseAutoFocus={event => {
        event.preventDefault();
        if (sendTriggerRef.current?.isConnected) sendTriggerRef.current.focus();
        else (document.querySelector('[data-testid="quote-lifecycle-status"]') as HTMLElement | null)?.focus();
      }}>
        <DialogHeader><DialogTitle>{es ? "Confirmar envío de oferta" : "Confirm offer delivery"}</DialogTitle>
          <DialogDescription>{es
            ? `Se enviará por correo la revisión v${offer.version} en PDF al destinatario congelado de esta oferta. Esta acción contacta al cliente y solo aporta evidencia de envío cuando el proveedor la acepta.`
            : `Revision v${offer.version} will be emailed as a PDF to this offer's frozen recipient. This contacts the customer and counts as delivery evidence only when accepted by the provider.`}</DialogDescription>
        </DialogHeader>
        <p className="break-all rounded-md bg-muted/50 p-3 text-sm"><b>{es ? "Destinatario" : "Recipient"}:</b> {offer.snapshot?.quote?.contactEmail || "—"}</p>
        {action.error && <p role="alert" className="text-sm text-destructive">{(action.error as Error & { code?: string }).code === "SERVICE_OPERATION_FAILED" || action.error.message === "Service operation failed"
          ? (es ? "Resultado técnico no confirmado. Revisa la evidencia antes de reintentar esta revisión." : "Technical outcome is unconfirmed. Review evidence before retrying this revision.")
          : (action.error as Error).message}
          {(action.error as Error & { supportReference?: string }).supportReference && <span className="block text-xs">{es ? "Referencia de soporte" : "Support reference"}: {(action.error as Error & { supportReference?: string }).supportReference}</span>}
        </p>}
        <DialogFooter><Button variant="outline" disabled={action.isPending} onClick={() => setSendConfirmationOpen(false)}>{es ? "Cancelar" : "Cancel"}</Button>
          <Button data-testid="confirm-offer-send" disabled={!canPrepare || locked || !dispatchReady || !delivery?.email.ready || action.isPending || unresolved || !!offer.acceptedAt}
            onClick={() => { if (sendLock.current || action.isPending) return; sendLock.current = true; action.mutate("send", { onSettled: () => { sendLock.current = false; } }); }}>
            {action.isPending ? (es ? "Enviando…" : "Sending…") : (es ? "Confirmar y enviar" : "Confirm and send")}
          </Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

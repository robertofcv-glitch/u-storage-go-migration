import { PlatformSelect } from "@/components/ui/platform-select";
import { historicalQuotationWarning, historicalCatchup, historicalCatchupWarning, pastServiceDate } from "@shared/historicalQuotation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCommercialActionSlot } from "@/components/quote/CommercialActionSlot";
import { Eye, RefreshCw, FlaskConical } from "lucide-react";
import { formatAmount } from "@shared/numberPresentation";
import { whatsappRecipient } from "@shared/finalOfferDelivery";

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
   const [handoff, setHandoff] = useState<{ message: string; waUrl: string | null; recipient?: string; recipientName?: string; displayPhone?: string; payloadHash?: string; state?: string; sentByApplication?: boolean } | null>(null);
  const [notice, setNotice] = useState("");
  const [sendUncertain, setSendUncertain] = useState(false);
  const [sendAccepted, setSendAccepted] = useState(false);
  const [sendConfirmationOpen, setSendConfirmationOpen] = useState(false);
    const [emailPreview, setEmailPreview] = useState<{ html: string; subject: string; recipient: string; recipientName?: string; version: number; language: "es"; paymentLinkPending: boolean; testPayloadHash?: string; attachment?: { filename: string; url: string; sha256: string } } | null>(null);
   type TestReadiness = { ready: boolean; recipient: string; recipientName?: string; reason: string; intent: string; payloadHash: string; outcome: { state: "accepted" | "blocked" | "failed" | "review" | "pending" } | null };
  const [testReadiness, setTestReadiness] = useState<TestReadiness | null>(null);
  const [testBusy, setTestBusy] = useState(false);
  const [testUncertain, setTestUncertain] = useState(false);
  const [testMessage, setTestMessage] = useState("");
  const [repeatPrepared, setRepeatPrepared] = useState(false);
  const testLock = useRef(false);
  const testGeneration = useRef(0);
  const revisionKey = `${quoteId}:${offer.id}:${offer.version}:${offer.snapshot?.communicationVersion ?? ""}:${offer.paymentRequest?.hostedUrl ?? ""}`;
  const sendLock = useRef(false);
  const sendTriggerRef = useRef<HTMLButtonElement>(null);
  const actionSlot = useCommercialActionSlot();
  const ready = offer.paymentReadiness as PaymentReadiness | undefined;
  const dispatchReady = ready?.dispatchReady ?? ready?.ready;
  useEffect(() => {
    setSendUncertain(false); setSendAccepted(false); setSendConfirmationOpen(false);
  }, [revisionKey]);
  useEffect(() => {
    setHandoff(null);
    setEmailPreview(null);
  }, [offer.id, offer.paymentRequest?.hostedUrl, ready?.ready, ready?.dispatchReady]);
  useEffect(() => {
    const generation = ++testGeneration.current;
    setTestReadiness(null);
    setTestBusy(false);
    setTestUncertain(false);
    setTestMessage("");
    setRepeatPrepared(false);
    testLock.current = false;
    void call("test-readiness").then(result => {
      if (testGeneration.current !== generation) return;
      setTestReadiness(result);
      setTestUncertain(["review", "pending"].includes(result?.outcome?.state));
    }).catch(error => {
      if (testGeneration.current !== generation) return;
      setTestMessage(safeActionError(error));
    });
    return () => { if (testGeneration.current === generation) testGeneration.current++; };
  }, [revisionKey]);
  const expired = new Date(offer.deadline) <= new Date();
  const locked = !!offer.supersededAt || !!offer.deactivationEvidence || expired && !historicalCatchup.enabled;
  const testHistorical = pastServiceDate(offer.snapshot?.agreedServiceStart);
  const testUnavailable = !!offer.supersededAt || !testHistorical && (!canPrepare || locked);
  const safeActionError = (value: unknown) => {
    const error = value as Error & { code?: string; supportReference?: string; status?: number };
    const generic = error?.code === "SERVICE_OPERATION_FAILED" || error?.message === "Service operation failed";
    const message = error.status === 401 || error.status === 403
      ? (es ? "Tu sesión no tiene autorización para esta acción. Verifica tu acceso; no reintentes el envío como otra cotización." : "Your session is not authorized for this action. Check your access; do not retry as another quote.")
      : generic
      ? (es ? "No se pudo completar la operación. Reintenta; si continúa, contacta soporte." : "The operation could not be completed. Retry; if it continues, contact support.")
      : (error?.message || (es ? "No se pudo completar la operación." : "The operation could not be completed."));
    const reference = error?.supportReference;
    return reference ? `${message} · ${es ? "Referencia de soporte" : "Support reference"}: ${reference}` : message;
  };
  async function call(path: string, body?: any) {
    const r = await fetch(`/api/admin/quotes/${quoteId}/final-offers/${offer.id}/${path}`,
      { method: body ? "POST" : "GET", credentials: "include",
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
     const result = await r.json().catch(() => {
       throw Object.assign(new Error(es ? "La respuesta del servicio no pudo verificarse. Consulta el estado antes de reintentar." :
         "The service response could not be verified. Check its status before retrying."), { status: r.status >= 400 ? r.status : undefined });
     });
     if (!r.ok) {
       const error = new Error(result.message || "Operation unavailable");
       Object.assign(error, { code: result.code, supportReference: result.supportReference, status: r.status });
       throw error;
     }
    return result;
  }
   const frozenContact = offer.snapshot?.quote || {};
   const frozenName = String(frozenContact.contactName || "");
   const frozenEmail = String(frozenContact.contactEmail || "");
   const frozenPhone = String(frozenContact.contactPhone || "");
    const normalizedPhone = whatsappRecipient(frozenPhone);
    const internationalPhoneProvided = !!normalizedPhone;
   const sharingBusy = useRef(false);
   const shareIsEligible = ["prepared", "accepted"].includes(offer.deliveryState) && !locked;
   const openWhatsApp = async () => {
     if (!shareIsEligible || sharingBusy.current) return;
     sharingBusy.current = true;
     setNotice("");
     try {
       const preview = await call(`share?language=${lang}`);
       if (preview.state !== "manual_handoff" || preview.sentByApplication !== false ||
           !preview.payloadHash || !preview.recipient || !preview.recipientName ||
           !preview.displayPhone || !preview.message || !preview.waUrl) {
         throw new Error(es ? "La vista previa de WhatsApp no está disponible para esta oferta." : "WhatsApp preview is unavailable for this offer.");
       }
       setHandoff(preview);
     } catch (error) { onError(safeActionError(error)); }
     finally { sharingBusy.current = false; }
   };
   const confirmWhatsAppOpen = async () => {
     if (!handoff?.payloadHash) return;
     const popup = window.open("about:blank", "_blank");
     try {
       const confirmed = await call("share-check", { payloadHash: handoff.payloadHash });
       if (confirmed.payloadHash !== handoff.payloadHash || confirmed.recipient !== handoff.recipient ||
           confirmed.recipientName !== handoff.recipientName || confirmed.displayPhone !== handoff.displayPhone ||
           confirmed.message !== handoff.message || confirmed.waUrl !== handoff.waUrl ||
           confirmed.state !== "manual_handoff" || confirmed.sentByApplication !== false) {
         popup?.close();
         throw new Error(es ? "El contacto o mensaje cambió. Genera una vista previa nueva." : "The contact or message changed. Prepare a new preview.");
       }
       if (popup) popup.location.href = confirmed.waUrl;
       else window.location.assign(confirmed.waUrl);
     } catch (error) { popup?.close(); onError(safeActionError(error)); }
   };
   const action = useMutation({
    onMutate: () => ({ generation: testGeneration.current }),
     mutationFn: (command: string) => command === "send" ? call("send", { language: lang,
       recipientBinding: { name: frozenName, email: frozenEmail, phone: frozenPhone } }) :
      call(`payment/${command}`, { expectedVersion: offer.version }),
    onSuccess: async (result, command, context) => {
      if (context?.generation !== testGeneration.current) return;
      setNotice("");
      if (command === "send") {
        if (result?.state !== "accepted") {
          setSendUncertain(true);
          onError(es ? "El proveedor no confirmó el envío. Verifica el estado; no se iniciará otro correo." :
            "The provider did not confirm sending. Check the status; no new email will be started.");
        } else { setSendAccepted(true); setSendUncertain(false); setSendConfirmationOpen(false); onError(""); }
      }
      await refresh().catch(() => setNotice(es ? "No se pudo actualizar la vista. Consulta el estado antes de continuar." : "The view could not refresh. Check the status before continuing."));
    },
    onError: async (error, command, context) => {
      if (context?.generation !== testGeneration.current) return;
      const status = (error as Error & { status?: number }).status;
      const uncertain = command === "send" && (!status || status >= 500 || status === 408);
      if (uncertain) setSendUncertain(true);
      onError(uncertain
        ? (es ? "No se pudo confirmar el resultado. Verifica el envío; no se iniciará otro correo." :
          "The outcome could not be confirmed. Check send status; no new email will be started.")
        : safeActionError(error));
      await refresh().catch(() => {});
    },
  });
  const reconcile = useMutation({
    onMutate: () => ({ generation: testGeneration.current }),
    mutationFn: () => call("reconcile", {}),
    onSuccess: async (result, _command, context) => {
      if (context?.generation !== testGeneration.current) return;
      if (result?.state === "accepted") {
        setSendAccepted(true); setSendUncertain(false); setSendConfirmationOpen(false);
        action.reset(); onError("");
      }
      await refresh().catch(() => {});
    },
    onError: (error, _command, context) => {
      if (context?.generation === testGeneration.current) onError(safeActionError(error));
    },
  });
  useEffect(() => {
    if (offer.acceptedAt) {
      setSendAccepted(true); setSendUncertain(false); setSendConfirmationOpen(false);
      action.reset(); onError("");
    }
  }, [offer.id, offer.acceptedAt]);
  const previewEmail = useMutation({
    mutationFn: async () => {
      const generation = testGeneration.current;
      return { result: await call("email-preview"), generation };
    },
    onSuccess: ({ result, generation }) => { if (generation === testGeneration.current) setEmailPreview(result); },
  });
  const resolvedTest = ["accepted", "blocked", "failed"].includes(testReadiness?.outcome?.state || "");
  const previewTestChanged = !!emailPreview?.testPayloadHash && emailPreview.testPayloadHash !== testReadiness?.payloadHash;
  const refreshTestStatus = async () => {
    const generation = testGeneration.current;
    setTestBusy(true);
    try {
      const result = await call("test-readiness");
      if (testGeneration.current !== generation) return;
      setTestReadiness(result);
      setTestUncertain(["review", "pending"].includes(result?.outcome?.state));
      setTestMessage("");
      setRepeatPrepared(false);
    } catch (error) {
      if (testGeneration.current === generation) setTestMessage(safeActionError(error));
    } finally {
      if (testGeneration.current === generation) setTestBusy(false);
    }
  };
  const prepareTestRepeat = async () => {
    const generation = testGeneration.current;
    setTestBusy(true);
    try {
      const result = await call("test-readiness");
      if (testGeneration.current !== generation) return;
      setTestReadiness(result);
      const stillResolved = ["accepted", "blocked", "failed"].includes(result?.outcome?.state);
      setRepeatPrepared(stillResolved && !!result.intent && !!result.payloadHash);
      setTestUncertain(["review", "pending"].includes(result?.outcome?.state));
      setTestMessage(stillResolved
        ? (es ? "Listo. Confirma por separado para enviar otra prueba." : "Ready. Confirm separately to send another test.")
        : (es ? "El resultado cambió. Actualiza el estado antes de continuar." : "The outcome changed. Refresh status before continuing."));
    } catch (error) {
      if (testGeneration.current === generation) setTestMessage(safeActionError(error));
    } finally {
      if (testGeneration.current === generation) setTestBusy(false);
    }
  };
  const sendTest = async () => {
    if (testUnavailable || previewTestChanged || testLock.current || testBusy || !testReadiness?.ready || !testReadiness.intent || !testReadiness.payloadHash || testUncertain) return;
    if (testReadiness.outcome && !repeatPrepared) return;
    const generation = testGeneration.current;
    const intent = testReadiness.intent, payloadHash = testReadiness.payloadHash;
    testLock.current = true;
    setTestBusy(true);
    setTestMessage("");
    try {
      const result = await call("test-send", { intent, payloadHash });
      if (testGeneration.current !== generation) return;
      setTestReadiness(previous => previous ? { ...previous, outcome: { state: result.state } } : previous);
      setTestUncertain(["review", "pending"].includes(result.state));
      setRepeatPrepared(false);
      setTestMessage(testStateText(result.state, es));
    } catch (error) {
      if (testGeneration.current !== generation) return;
      const status = (error as Error & { status?: number }).status;
      if (status && status >= 400 && status < 500 && status !== 408) {
        setTestReadiness(previous => previous ? { ...previous, ready: false, outcome: { state: "blocked" } } : previous);
        setTestUncertain(false);
        setTestMessage(safeActionError(error));
        return;
      }
      // Preserve the exact intent and hash; only a status read may resolve uncertainty.
      setTestUncertain(true);
      setTestMessage(es ? "No se pudo confirmar el resultado. Actualiza el estado; no se iniciará otra prueba." :
        "The outcome could not be confirmed. Refresh status; no new test will be started.");
    } finally {
      if (testGeneration.current === generation) {
        setTestBusy(false);
        testLock.current = false;
      }
    }
  };
  function testStateText(state: string, spanish: boolean) {
    const labels: Record<string, [string, string]> = {
      accepted: ["Prueba aceptada por el proveedor. No confirma recepción ni lectura.", "Test accepted by provider. Receipt and reading are not confirmed."],
      blocked: ["Prueba bloqueada", "Test blocked"],
      failed: ["Prueba fallida", "Test failed"],
      review: ["Resultado incierto · actualiza el estado o revisa la evidencia en el buzón. No repitas el envío.", "Uncertain result · refresh status or review mailbox evidence. Do not resend."],
      pending: ["Prueba pendiente · consulta el estado", "Test pending · check status"],
    };
    return labels[state]?.[spanish ? 0 : 1] || state;
  }
  const testControls = (inPreview = false) => <div className={inPreview ? "space-y-2" : "mt-3 space-y-2"}>
     <p className="break-words text-sm [overflow-wrap:anywhere]"><b>{es ? "Enviar prueba a" : "Send test to"}:</b> {testReadiness?.recipientName || (es ? "Administrador verificado" : "Verified administrator")} · {testReadiness?.recipient || (testReadiness ? "—" : (es ? "Consultando…" : "Loading…"))}</p>
    <p className="text-xs">{es
       ? "La prueba solo se envía al administrador indicado. No contacta al cliente ni cambia el estado de entrega de la oferta."
      : "This test is sent only to the internal destination shown. It does not contact the customer or change the offer delivery status."}</p>
    {testReadiness?.reason && <p className="text-xs text-amber-900">{testReadiness.reason}</p>}
    {previewTestChanged && <p role="alert" className="text-xs">{es ? "El correo cambió. Cierra y vuelve a revisar la vista previa antes de probar." : "The email changed. Close and review the preview again before testing."}</p>}
    {testReadiness?.outcome && <p role="status" className="text-xs">{testStateText(testReadiness.outcome.state, es)}</p>}
    {testMessage && <p role={testUncertain ? "alert" : "status"} className="text-xs">{testMessage}</p>}
    <div className="flex flex-wrap gap-2">
      {testUncertain || (!testReadiness && !!testMessage) ? <Button size="sm" variant="outline" disabled={testBusy} onClick={() => void refreshTestStatus()}>
        {testBusy ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : null}{es ? "Actualizar estado de prueba" : "Refresh test status"}
      </Button> : resolvedTest && !repeatPrepared ? <Button size="sm" variant="outline" disabled={testBusy} onClick={() => void prepareTestRepeat()}>
        {es ? "Preparar otra prueba" : "Prepare another test"}
      </Button> : <Button size="sm" variant="outline" disabled={testUnavailable || previewTestChanged || testBusy || !testReadiness?.ready || !testReadiness?.intent || !testReadiness?.payloadHash || (!repeatPrepared && !!testReadiness?.outcome)}
        onClick={() => void sendTest()}>
        {testBusy ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <FlaskConical className="mr-2 h-4 w-4" />}
         {testBusy ? (es ? "Enviando prueba…" : "Sending test…") : es ? "Enviarme prueba" : "Send me test"}
      </Button>}
    </div>
  </div>;
  const unresolved = sendUncertain || reconcile.isPending || ["sending", "review"].includes(offer.deliveryState);
  const accepted = sendAccepted || !!offer.acceptedAt;
  const actionFailure = sendUncertain
    ? (es ? "No se pudo confirmar el resultado. Verifica el envío; no se iniciará otro correo." :
      "The outcome could not be confirmed. Check send status; no new email will be started.")
    : action.error ? safeActionError(action.error) : "";
  const sendButton = <Button ref={sendTriggerRef} size="sm" className="w-full sm:w-auto"
     disabled={!canPrepare || locked || !dispatchReady || !delivery?.email.ready || !frozenName.trim() || !frozenEmail.trim() || action.isPending || unresolved || accepted}
     onClick={() => { void openSendConfirmation(); }}>{action.isPending ? (es ? "Procesando…" : "Processing…") : es ? "Enviar correo" : "Send email"}</Button>;
   const openSendConfirmation = async () => {
     try {
       const fresh = await call("email-preview");
       if (String(fresh.recipient || "") !== frozenEmail ||
           String(fresh.recipientName || "") !== frozenName || !frozenEmail.trim() || !frozenName.trim()) {
         setEmailPreview(fresh);
         onError(es ? "El contacto de la revisión no coincide con la vista previa actual. Verifica el contacto mediante el flujo autorizado antes de enviar." :
           "The revision contact does not match the current preview. Verify the contact through the approved flow before sending.");
         return;
       }
       setSendConfirmationOpen(true);
       onError("");
     } catch (error) { onError(safeActionError(error)); }
   };
  return <div className="space-y-3 border-t pt-3">
    {actionSlot && createPortal(sendButton, actionSlot)}
    <h4 className="font-semibold">{es ? "Enviar cotización" : "Send quote"}</h4>
    {historicalCatchup.enabled && <p role="status" data-testid="historical-catchup-warning" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      {historicalCatchupWarning[lang]}
    </p>}
    {pastServiceDate(offer.snapshot?.agreedServiceStart) &&
      <p role="status" data-testid="historical-quotation-warning" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        {historicalQuotationWarning[lang]}
      </p>}
    {expired && <p role="status" className="text-sm text-amber-950">{historicalCatchup.enabled
      ? (es ? "La vigencia original terminó. Puedes continuar durante la actualización histórica; esto no renueva ni reactiva un enlace de pago." : "The original validity ended. You can continue during historical catch-up; this does not renew or reactivate a payment link.")
      : (es ? "La vigencia de esta revisión terminó. Prepara una nueva revisión para enviar; puedes conservar la fecha histórica del servicio." : "This revision's validity has ended. Prepare a new revision to send; you can retain the historical service date.")}</p>}
    {unresolved && !accepted && <div role="status" className="space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm">
      <p>{es ? "El resultado del envío requiere verificación. Consultar conserva la misma revisión y no envía otro correo." :
        "The send outcome needs verification. Checking preserves the same revision and does not send another email."}</p>
      <Button size="sm" variant="outline" disabled={!canPrepare || action.isPending || reconcile.isPending}
        onClick={() => reconcile.mutate()}>{es ? "Verificar envío" : "Check send status"}</Button>
      {reconcile.error && <p role="alert">{safeActionError(reconcile.error)}</p>}
    </div>}
    <p className="text-xs">{es ? "Prepara y revisa el PDF; después elige el canal y envía expresamente. El enlace es opcional: si no está vinculado y aprobado, se proporcionará por separado. Solicitar o vincular un enlace es una acción independiente." :
      "Prepare and review the PDF, then choose the channel and explicitly send. A payment link is optional and will otherwise be provided separately. Requesting or binding a link is a separate action."}</p>
    <section className="space-y-2 rounded border p-3" data-testid="quote-payment-record">
    <h5 className="text-sm font-semibold">{es ? "Pago del cliente" : "Customer payment"} · {formatAmount(offer.amount, lang)} {offer.currency}</h5>
    <p role="status" className="text-sm">{stateLabels[ready?.state || "existing"]?.[es ? 0 : 1] || ready?.state}
      {ready?.safeError ? ` · ${ready.safeError}` : ""}</p>
    {!offer.paymentRequest?.hostedUrl && dispatchReady && <p className="text-sm">{es
      ? "El enlace de pago se proporcionará por separado. Enviar esta cotización no acredita pago ni confirma el servicio."
       : "The payment link will be provided separately. Sending this quotation is not proof of payment or service confirmation."}</p>}
    {offer.paymentRequest?.instructions && <p className="whitespace-pre-wrap text-sm">{offer.paymentRequest.instructions}</p>}
    </section>
    <Button size="sm" variant="outline" disabled={previewEmail.isPending} onClick={() => previewEmail.mutate()}>
      {previewEmail.isPending ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <Eye className="mr-2 h-4 w-4" />}
      {es ? "Revisar correo" : "Review email"}
    </Button>
    {testControls()}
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
     <div className="rounded-md border border-[#ead9cf] bg-[#fffaf6] p-3">
       <p className="text-sm font-semibold">{es ? "Contacto de esta revisión" : "Contact on this revision"}</p>
        <p className="mt-1 break-words text-sm [overflow-wrap:anywhere]">{frozenName.trim() ? frozenName : "—"}</p>
        <p className="break-words text-sm [overflow-wrap:anywhere]">{frozenEmail.trim() ? frozenEmail : "—"}</p>
       <p className="break-words text-sm [overflow-wrap:anywhere]">{frozenPhone || (es ? "Teléfono no indicado" : "Phone not provided")}</p>
     </div>
     <p className="break-words text-sm font-semibold [overflow-wrap:anywhere]">{es ? "Enviar cotización a" : "Send quote to"}: {frozenName.trim() ? frozenName : "—"} · {frozenEmail.trim() ? frozenEmail : "—"}</p>
    <label className="block text-sm">{es ? "Canal de entrega" : "Delivery channel"}
      <PlatformSelect className="ml-2 rounded border p-2" value={channel} onChange={e => { setChannel(e.target.value); setHandoff(null); }}>
        <option value="email">{es ? "Correo verificable (principal)" : "Verifiable email (primary)"}</option>
        <option value="whatsapp">{es ? "WhatsApp manual (no acredita envío)" : "Manual WhatsApp (not send evidence)"}</option>
      </PlatformSelect>
    </label>
    {!actionSlot && sendButton}
    {channel === "email" ? <>
      {!delivery?.email.ready && <p className="text-xs text-amber-900">{es ? "Correo no habilitado" : "Email not enabled"} · {delivery?.email.reason || "readiness_unknown"}</p>}
    </> : <>
       {!shareIsEligible && <p className="text-sm text-amber-900">{es
         ? "Prepara la revisión final o resuelve el envío incierto para compartir por WhatsApp."
         : "Prepare the final revision or resolve the uncertain delivery before sharing on WhatsApp."}</p>}
       <p className="text-xs">{es
         ? "Se asume +52 (México) para teléfonos locales de 10 dígitos. Otros códigos internacionales se conservan. Descarga y adjunta el PDF al enviar por WhatsApp; abrirlo no envía automáticamente ni cambia la etapa."
         : "Local 10-digit numbers default to +52 (Mexico). Other international codes stay unchanged. Download and attach the PDF when sending on WhatsApp; opening it does not automatically send or change the stage."}</p>
         <p className="break-words text-sm font-semibold [overflow-wrap:anywhere]">{`${es ? "Abrir WhatsApp para" : "Open WhatsApp for"}: ${frozenName.trim() ? frozenName : "—"} · ${handoff?.displayPhone || (normalizedPhone ? `+${normalizedPhone}` : frozenPhone) || "—"}`}</p>
       {!internationalPhoneProvided && <p className="text-xs text-amber-900">{es
         ? "Revisa el teléfono: usa 10 dígitos para México o + y el código de otro país."
         : "Check the number: use 10 digits for Mexico, or + and another country's code."}</p>}
       <Button variant="outline" size="sm" disabled={!shareIsEligible || !internationalPhoneProvided} onClick={() => void openWhatsApp()}>{es ? "Compartir WhatsApp" : "Share WhatsApp"}</Button>
       {handoff && <div className="space-y-2">
         <p className="break-words text-sm font-semibold [overflow-wrap:anywhere]">{`${es ? "Abrir WhatsApp para" : "Open WhatsApp for"}: ${handoff.recipientName || (frozenName.trim() ? frozenName : "—")} · ${handoff.displayPhone || "—"}`}</p>
         <pre className="whitespace-pre-wrap break-words rounded border p-3 text-xs [overflow-wrap:anywhere]">{handoff.message}</pre>
         <Button variant="outline" size="sm" onClick={() => void confirmWhatsAppOpen()}>{es ? "Abrir WhatsApp" : "Open WhatsApp"}</Button>
        <Button variant="outline" size="sm" onClick={async () => {
           try {
             const checked = await call("share-check", { payloadHash: handoff.payloadHash });
             if (checked.payloadHash !== handoff.payloadHash || checked.message !== handoff.message ||
                 checked.recipient !== handoff.recipient || checked.recipientName !== handoff.recipientName ||
                 checked.displayPhone !== handoff.displayPhone || checked.waUrl !== handoff.waUrl) {
               throw new Error(es ? "El contacto o mensaje cambió. Genera una vista previa nueva." : "The contact or message changed. Prepare a new preview.");
             }
             await navigator.clipboard.writeText(checked.message);
             setNotice(es ? "Mensaje copiado · no enviado" : "Message copied · not sent");
           }
           catch (error) {
             const message = error instanceof Error ? error.message : "";
             onError(message.includes("cambió") || message.includes("changed")
               ? message
               : es ? "No se pudo copiar. Selecciona el mensaje para copiar manualmente." : "Copy failed. Select the message to copy manually.");
           }
        }}>{es ? "Copiar mensaje" : "Copy message"}</Button>
         <p className="text-xs">{es ? "Abrir o copiar no significa enviado. El destinatario se verifica de nuevo antes de compartir." : "Opening or copying does not mean sent. The recipient is checked again before sharing."}</p>
      </div>}
    </>}
    {notice && <p role="status" className="text-xs">{notice}</p>}
    {action.error && <p role="alert" className="text-sm text-red-800">{actionFailure}</p>}
    {accepted && <p className="text-xs">{es ? "Proveedor aceptó el correo. Entrega y lectura no confirmadas." : "Provider accepted the email. Delivery and reading are not confirmed."}</p>}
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
             <p className="min-w-0 break-words [overflow-wrap:anywhere]"><strong>{es ? "Enviar cotización a" : "Send quote to"}:</strong> {emailPreview.recipientName || frozenName || "—"} · {emailPreview.recipient}</p>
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
        <DialogFooter className="flex-col items-stretch sm:flex-row sm:items-center">
          <div className="w-full sm:mr-auto sm:max-w-md">{testControls(true)}</div>
          <Button variant="outline" onClick={() => setEmailPreview(null)}>{es ? "Cerrar vista previa" : "Close preview"}</Button>
         <Button disabled={!canPrepare || locked || !dispatchReady || !delivery?.email.ready || !frozenName.trim() || !frozenEmail.trim() || unresolved || accepted || action.isPending}
             onClick={() => { setEmailPreview(null); void openSendConfirmation(); }}>{es ? "Enviar cotización" : "Send quotation"}</Button>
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
         <p className="break-words rounded-md bg-muted/50 p-3 text-sm [overflow-wrap:anywhere]"><b>{es ? "Enviar cotización a" : "Send quote to"}: {frozenName.trim() ? frozenName : "—"} · {frozenEmail.trim() ? frozenEmail : "—"}</b></p>
        {action.error && <p role="alert" className="text-sm text-destructive">{actionFailure}</p>}
        <DialogFooter><Button variant="outline" disabled={action.isPending} onClick={() => setSendConfirmationOpen(false)}>{es ? "Cancelar" : "Cancel"}</Button>
           <Button data-testid="confirm-offer-send" disabled={!canPrepare || locked || !dispatchReady || !delivery?.email.ready || !frozenName.trim() || !frozenEmail.trim() || action.isPending || unresolved || accepted}
             onClick={async () => {
               if (sendLock.current || action.isPending) return;
               sendLock.current = true;
               let submitted = false;
               try {
                 const fresh = await call("email-preview");
                 if (String(fresh.recipient || "") !== frozenEmail ||
                     String(fresh.recipientName || "") !== frozenName || !frozenEmail.trim() || !frozenName.trim()) {
                   setEmailPreview(fresh);
                   setSendConfirmationOpen(false);
                   onError(es ? "El contacto cambió o no coincide. Revisa la oferta y actualiza el contacto antes de enviar." :
                     "The contact changed or does not match. Review the offer and update the contact before sending.");
                   return;
                 }
                 submitted = true;
                 action.mutate("send", { onSettled: () => { sendLock.current = false; } });
               } catch (error) {
                 onError(safeActionError(error));
               } finally {
                 if (!submitted) sendLock.current = false;
               }
             }}>
            {action.isPending ? (es ? "Enviando…" : "Sending…") : (es ? "Confirmar y enviar" : "Confirm and send")}
          </Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

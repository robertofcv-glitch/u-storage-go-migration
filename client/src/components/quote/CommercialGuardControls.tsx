import { PlatformSelect } from "@/components/ui/platform-select";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { COMMERCIAL_LABELS, type CommercialStage, type CommercialState } from "@shared/quoteLifecycle";
import { LOSS_REASON_LABELS } from "@shared/quoteFinance";
import { LossClosureControl } from "@/components/quote/LossClosureControl";
import { useAuth } from "@/hooks/useAuth";
import { hasPlatformManagement, PLATFORM_MANAGEMENT_PERMISSIONS } from "@shared/platformAdmin";
import { CommercialActionGuidance, CommercialFieldError } from "./CommercialActionGuidance";

type State = {
  offerRevisionId?: string | null;
  service?: { id: string; serviceNumber: string | null } | null;
  completion?: { serviceId: string; completedAt: string; actorId: string; evidenceReference: string } | null;
  stage: CommercialState; version: number; ambiguous: boolean;
  /** Team work-queue placement shared with Sales; display only. */
  workQueueStage?: CommercialState; advancedWithoutSending?: boolean;
  fallback?: boolean;
  creatorId: string | null; ownerId: string | null; ownerAtSendId: string | null; ownerAtConfirmationId: string | null;
  transitions: Array<{ toStage: CommercialStage; blockedReason: string | null }>;
  safeguards?: { currentSend: boolean; fullyPaid: boolean; hasFundsOrUncertainty: boolean };
  reopenBlockedReason?: string | null;
  lossClosure?: { reasonCode: string; explanation: string; previousState: string; offerRevisionId: string | null; actorId: string; createdAt: string } | null;
  audit: Array<{ id: string; eventType: string; actorType: string; actorId: string | null; ownerId: string | null; revision: number; createdAt: string }>;
};

export function CommercialGuardControls(props: { quoteId: string; lang: "es" | "en"; mode?: "stage" | "details"; reference?: string }) {
  return <GuardControls key={props.quoteId} {...props} />;
}
function GuardControls({ quoteId, lang, mode = "stage", reference }: { quoteId: string; lang: "es" | "en"; mode?: "stage" | "details"; reference?: string }) {
  const { user, sessionData } = useAuth();
  const principal = sessionData?.isImpersonated ? sessionData.operatorAccess : user;
  const canManageQuotes = hasPlatformManagement(principal?.effectivePermissions || [], PLATFORM_MANAGEMENT_PERMISSIONS.canManageQuotes);
  const cache = useQueryClient();
  const [reason, setReason] = useState("");
  const [selected, setSelected] = useState("");
  const [attempt, setAttempt] = useState<{ signature: string; key: string } | null>(null);
  const [pendingTransition, setPendingTransition] = useState<CommercialStage | null>(null);
  const [transitionOpenedVersion, setTransitionOpenedVersion] = useState<number | null>(null);
  const [transitionOfferId, setTransitionOfferId] = useState<string | null>(null);
  const [createdService, setCreatedService] = useState<State["service"]>(null);
  const [transitionReason, setTransitionReason] = useState("");
  const transitionTriggerRef = useRef<HTMLButtonElement>(null);
  const commandLock = useRef(false);
  const path = `/api/admin/quotes/${quoteId}/commercial`;
  const state = useQuery<State>({ queryKey: [path], queryFn: async () => {
    const r = await fetch(path, { credentials: "include" });
    if (!r.ok) throw new Error("Commercial state unavailable");
    return r.json();
  } });
  const owners = useQuery<{ teamMembers: Array<{ id: string; fullName: string | null }> }>({
    queryKey: ["/api/admin/quotes/eligible-owners"],
    enabled: mode === "details",
  });
  const command = useMutation({
    mutationFn: async (action: { command: string; toStage?: string; offerRevisionId?: string; acknowledgeWarnings?: boolean; ownerId?: string | null; channel?: string; evidenceReference?: string; reason?: string }) => {
      const body = { ...action, expectedVersion: state.data!.version, reason: action.reason ?? reason.trim() };
      const signature = JSON.stringify(body);
      const key = attempt?.signature === signature ? attempt.key : crypto.randomUUID();
      setAttempt({ signature, key });
      const r = await fetch(path, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, key }) });
      if (!r.ok) {
        const problem = await r.json().catch(() => ({}));
        const error = new Error(problem.message || "Action failed");
        Object.assign(error, { code: problem.code, supportReference: problem.supportReference });
        throw error;
      }
      return r.json();
    },
    onSuccess: async (_result, variables) => {
      if (_result.service) setCreatedService(_result.service);
      setAttempt(null); setReason("");
      if (variables.command === "transition") setTransitionReason("");
      await Promise.all([
        cache.invalidateQueries({ queryKey: [path] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/history`] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
        cache.invalidateQueries({ queryKey: ['/api/admin/quotes'] }),
        cache.invalidateQueries({ queryKey: ['/api/admin/quotes/sales-attribution'] }),
        cache.invalidateQueries({ queryKey: ['admin-quotes'] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/review-workspace`] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/final-review`] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/finance`] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/sent-followup`] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/paid-handoff`] }),
        cache.invalidateQueries({ predicate: query => String(query.queryKey[0]).startsWith("/api/admin/services") }),
      ]);
    },
    onError: async () => {
      // Conflict responses must refresh the version without replaying a command.
      await cache.invalidateQueries({ queryKey: [path] });
      await cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
    },
  });
  const submitCommand = (
    action: { command: string; toStage?: string; offerRevisionId?: string; acknowledgeWarnings?: boolean; ownerId?: string | null; channel?: string; evidenceReference?: string; reason?: string },
    onSuccess?: () => void,
  ) => {
    if (commandLock.current || command.isPending) return;
    commandLock.current = true;
    command.mutate(action, { onSuccess, onSettled: () => { commandLock.current = false; } });
  };
  if (state.isLoading) return <p>{lang === "es" ? "Verificando etapa comercial…" : "Checking commercial stage…"}</p>;
  if (state.isError || !state.data) return <div role="alert"><p>{lang === "es" ? "No se pudo verificar la etapa. Los cambios están bloqueados." : "Stage could not be verified. Changes are blocked."}</p><Button variant="outline" onClick={() => state.refetch()}>{lang === "es" ? "Reintentar" : "Retry"}</Button></div>;
  const data = state.data;
  const name = (id: string | null) => owners.data?.teamMembers.find(u => u.id === id)?.fullName || id || "—";
  const navigate = (tab: "offers" | "details" | "activity") => window.dispatchEvent(new CustomEvent("quote-workspace-navigate", { detail: { tab } }));
  const blockedCopy = (reason: string) => lang !== "es" ? reason
    : reason.includes("Separate finance") ? "La verificación financiera se realiza por separado."
    : reason.includes("Only a sent") ? "Sin evidencia de envío: el avance será administrativo."
    : reason.includes("Payment window") ? "Falta la vigencia de pago o existe una cancelación pendiente."
    : reason.includes("expired") ? "La oferta venció; el pago tardío requiere conciliación financiera."
    : reason.includes("Historical") ? "Concilia la evidencia histórica antes de cambiar la etapa."
    : reason.includes("delivery evidence") ? "Falta evidencia de entrega exitosa de la oferta vigente."
    : reason.includes("100%") ? "Pago o aceptación pendientes. Avanzar no los acredita; los fondos se conservan para revisión."
    : reason.includes("Submit the draft") ? "Envía el borrador antes de entrar al embudo comercial."
    : reason.includes("reopening") || reason.includes("reopen") ? "Usa la reapertura controlada para invalidar la oferta anterior y conservar las obligaciones."
    : reason.includes("structured") ? "Registra un motivo estructurado de cierre."
    : reason.includes("finance") || reason.includes("Paid") ? "Los fondos y obligaciones requieren revisión financiera."
    : reason;
  // Headers show the same placement as Sales; `data.stage` still drives every guard.
  const displayStage = data.workQueueStage || data.stage;
  const notSent = displayStage === "sent" && data.advancedWithoutSending === true;
  const serviceSetupPending = displayStage === "confirmed" && data.stage !== "confirmed" && !data.service;
  const manualTransitions = displayStage === "sent" ? [] : data.transitions.filter(t => t.toStage !== data.stage && (t.toStage !== displayStage || serviceSetupPending && t.toStage === "confirmed") && t.toStage !== "submitted_new"
    && !(data.stage === "submitted_new" && t.toStage === "under_review")
    && !(t.toStage === "completed" && data.stage !== "confirmed")
    && !["closed_won", "lost", "closed_lost", "cancelled", "canceled"].includes(t.toStage));
  const transitionBlocker = data.transitions.find(item => item.toStage === pendingTransition)?.blockedReason;
  const advisoryBooking = pendingTransition === "confirmed" && (displayStage === "sent" || serviceSetupPending);
  const linkedService = createdService || data.service;
  const transitionAction = canManageQuotes && manualTransitions.length > 0 ? <section aria-label={lang === "es" ? "Acciones manuales de etapa" : "Manual stage actions"} data-testid="manual-stage-action">
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-[#4e2069]/15 bg-[#fffdfa] p-3 sm:flex-row sm:items-end">
      <div className="flex min-w-0 flex-wrap gap-2">{manualTransitions.map(item => <div key={item.toStage} className="flex min-w-0 flex-col items-start gap-1">
        <Button variant="outline" disabled={state.isFetching || state.isError || (!!item.blockedReason && item.toStage !== "confirmed") || command.isPending}
          onClick={event => { transitionTriggerRef.current = event.currentTarget; setTransitionReason(""); command.reset(); setPendingTransition(item.toStage); setTransitionOpenedVersion(data.version); setTransitionOfferId(data.offerRevisionId || null); }}>
          {item.toStage === "confirmed" && serviceSetupPending ? (lang === "es" ? "Preparar servicio" : "Prepare service") : COMMERCIAL_LABELS[item.toStage][lang]}
        </Button>
        {item.blockedReason && <span className="max-w-64 text-xs text-muted-foreground">{blockedCopy(item.blockedReason)} {item.toStage !== "confirmed" && <Button variant="link" className="h-auto whitespace-normal p-0 text-xs" onClick={() => navigate(item.toStage === "under_review" ? "details" : "offers")}>{lang === "es" ? "Ver acción requerida" : "View required action"}</Button>}</span>}
      </div>)}</div>
    </div>
  </section> : null;
  if (mode === "details") return <Card data-testid="commercial-owner-administration" className="min-w-0 [&_button]:max-w-full [&_button]:whitespace-normal">
    <CardHeader className="pb-3"><CardTitle>{lang === "es" ? "Responsable y referencia" : "Owner & reference"}</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <div><span className="text-muted-foreground">{lang === "es" ? "Referencia de cotización" : "Quote reference"}</span><p className="font-medium">{reference || quoteId}</p></div>
        <div><span className="text-muted-foreground">{lang === "es" ? "Responsable actual" : "Current owner"}</span><p className="font-medium">{name(data.ownerId)}</p></div>
        <div><span className="text-muted-foreground">{lang === "es" ? "Creador original" : "Original creator"}</span><p>{name(data.creatorId)}</p></div>
        <div><span className="text-muted-foreground">{lang === "es" ? "Responsable al enviar" : "Owner at send"}</span><p>{name(data.ownerAtSendId)}</p></div>
        <div><span className="text-muted-foreground">{lang === "es" ? "Responsable al confirmar" : "Owner at confirmation"}</span><p>{name(data.ownerAtConfirmationId)}</p></div>
      </div>
      {canManageQuotes && <><label className="block text-sm">{lang === "es" ? "Motivo de asignación (obligatorio)" : "Assignment reason (required)"}
        <Textarea id={`commercial-reason-${quoteId}`} value={reason} onChange={e => { setReason(e.target.value); command.reset(); }} maxLength={2000} />
      </label>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">{lang === "es" ? "Responsable" : "Owner"} <PlatformSelect className="rounded border p-2" value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">{lang === "es" ? "Sin asignar" : "Unassigned"}</option>
          {owners.data?.teamMembers.map(u => <option key={u.id} value={u.id}>{u.fullName || u.id}</option>)}
        </PlatformSelect></label>
        <Button variant="outline" disabled={!owners.data || !reason.trim() || command.isPending}
          onClick={() => submitCommand({ command: "assign", ownerId: selected || null })}>{lang === "es" ? "Asignar / quitar" : "Assign / unassign"}</Button>
      </div>
      <CommercialActionGuidance lang={lang} blockers={[
        !reason.trim() && { message: lang === "es" ? "Escribe el motivo para asignar o quitar al responsable." : "Enter a reason to assign or unassign the owner.", fieldId: `commercial-reason-${quoteId}` },
        owners.isError && { message: lang === "es" ? "No se pudo verificar la lista de responsables." : "The owner list could not be verified." },
        command.isPending && { message: lang === "es" ? "Operación pendiente. Espera el resultado." : "Operation pending. Wait for the result." },
      ]} /></>}
      {command.error && <p role="alert" className="text-sm text-destructive">{(command.error as Error & { code?: string }).code === "SERVICE_OPERATION_FAILED" || command.error.message === "Service operation failed"
        ? (lang === "es" ? "No se pudo completar la operación. Reintenta; si continúa, contacta soporte." : "The operation could not be completed. Retry; if it continues, contact support.")
        : command.error.message}</p>}
      <details className="rounded-md border p-3">
        <summary className="cursor-pointer font-semibold">{lang === "es" ? "Auditoría interna (últimos 100 eventos)" : "Internal audit (latest 100 events)"}</summary>
        <ol className="mt-3 space-y-2 text-xs">{data.audit.map(e => <li key={e.id}>
          {new Date(e.createdAt).toLocaleString()} · {e.eventType} · {e.actorId ? name(e.actorId) : e.actorType} · {lang === "es" ? "Responsable" : "Owner"}: {name(e.ownerId)} · v{e.revision}
        </li>)}</ol>
      </details>
    </CardContent>
  </Card>;
  return <Card data-testid="commercial-guard-controls" className="min-w-0 [&_button]:max-w-full [&_button]:whitespace-normal">
    <CardHeader><CardTitle data-testid="commercial-guard-stage">{COMMERCIAL_LABELS[displayStage][lang]}{notSent ? (lang === "es" ? " · sin enviar" : " · not sent") : ""}</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      {serviceSetupPending && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
        {lang === "es" ? "La cotización está en Programada. El servicio aún requiere preparación; puedes reintentar sin duplicarlo." : "The quote is Scheduled. Service setup is still pending; retrying will not create a duplicate."}
      </p>}
      {linkedService && displayStage === "confirmed" && <section role="status" data-testid="stage-linked-service" className="rounded-lg border p-3 text-sm">
        <p>{data.stage !== "confirmed"
          ? (lang === "es" ? "Programada por avance administrativo. Revisa los requisitos pendientes; este avance no acredita pago, aceptación ni envío." : "Scheduled administratively. Review outstanding requirements; this move is not evidence of payment, acceptance or delivery.")
          : (lang === "es" ? "Reserva confirmada. La asignación y la cita se gestionan por separado." : "Booking confirmed. Assignment and appointment are managed separately.")}</p>
        <a className="underline" href={`/admin/dashboard/services/${linkedService.id}`}>{lang === "es" ? "Abrir servicio" : "Open service"} · {linkedService.serviceNumber || "—"}</a>
      </section>}
      {canManageQuotes && displayStage !== "sent" && ["draft", "submitted_new", "under_review", "sent"].includes(displayStage) && <section className="rounded-xl border border-[#9a4c49]/20 bg-[#fff8f6] p-3">
        <p className="mb-2 text-sm text-[#6f3838]">{lang === "es"
          ? "Si esta oportunidad no continuará, registra una categoría y una explicación. El cierre verifica pagos, compromisos y la versión vigente."
          : "If this opportunity will not proceed, record a category and explanation. Closure checks funds, obligations, and the current version."}</p>
        <LossClosureControl quoteId={quoteId} lang={lang} />
      </section>}
      {data.lossClosure && <section className="rounded-lg border border-[#9a4c49]/25 bg-[#fff8f6] p-3 text-sm" data-testid="loss-closure-history">
        <p className="font-semibold">{lang === "es" ? "Pérdida registrada" : "Recorded loss"}</p>
        <p className="mt-1">{lang === "es" ? "Categoría" : "Category"}: {(LOSS_REASON_LABELS as Record<string, { es: string; en: string }>)[data.lossClosure.reasonCode]?.[lang] || data.lossClosure.reasonCode || (lang === "es" ? "Sin categoría histórica" : "Historical reason uncategorized")}</p>
        <p className="mt-1 whitespace-pre-wrap">{data.lossClosure.explanation || (lang === "es" ? "Sin explicación registrada." : "No explanation recorded.")}</p>
        <p className="mt-1 text-xs text-muted-foreground">{new Date(data.lossClosure.createdAt).toLocaleString(lang === "es" ? "es-MX" : "en-US")} · {data.lossClosure.actorId}</p>
      </section>}
      <p className="text-sm text-muted-foreground">{lang === "es"
        ? "Confirmada requiere pago verificado del 100% en la moneda cotizada. Anticipos, recibos, aceptación y saldos condonados o diferidos no confirman."
        : "Confirmation requires verified payment of 100% in the quoted currency. Deposits, receipts, acceptance and waived or deferred balances do not confirm."}</p>
      {data.ambiguous && <p role="status">{data.fallback
        ? (lang === "es" ? "Nueva corresponde a una clasificación histórica sin resolver, no a una nueva solicitud. El historial y las obligaciones se conservan; la revisión normal depende de sus salvaguardas." : "New represents unresolved historical classification, not a new submission. History and obligations are retained; normal review remains subject to safeguards.")
        : (lang === "es" ? "Se requiere conciliación de evidencia histórica; no se cambiarán los datos originales." : "Historical evidence requires reconciliation; original records will not be rewritten.")}</p>}
      <div className="space-y-2">
        {transitionAction}
        <h3 className="font-semibold">{lang === "es" ? "Salvaguardas" : "Safeguards"}</h3>
        {data.completion && <section className="rounded border p-3 text-sm">
          <h4 className="font-semibold">{lang === "es" ? "Evidencia de servicio realizado" : "Successful service completion evidence"}</h4>
          <p>{new Date(data.completion.completedAt).toLocaleString(lang === "es" ? "es-MX" : "en-US")} · {data.completion.actorId}</p>
          <p>{data.completion.evidenceReference}</p>
          <a className="underline" href={`/admin/dashboard/services/${data.completion.serviceId}`}>{lang === "es" ? "Ver servicio vinculado" : "View linked service"}</a>
        </section>}
        {data.safeguards && !["draft", "lost", "cancelled", "confirmed", "completed"].includes(data.stage) && <ul className="space-y-2 rounded-md border p-3 text-sm">
          {!data.safeguards.currentSend && <li>{lang === "es" ? "Falta envío exitoso de la oferta vigente; preparar o generar un PDF no equivale a enviar." : "Current-offer delivery is missing; preparing or generating a PDF is not sending."} <Button variant="link" className="h-auto whitespace-normal p-0" onClick={() => navigate("offers")}>{lang === "es" ? "Revisar oferta" : "Review offer"}</Button></li>}
          {!data.safeguards.fullyPaid && <li>{lang === "es" ? "Falta pago verificado del 100% y conciliación de excepciones en la moneda cotizada." : "100% verified payment and exception reconciliation in the quoted currency are required."} <Button variant="link" className="h-auto whitespace-normal p-0" onClick={() => navigate("offers")}>{lang === "es" ? "Revisar pagos" : "Review payments"}</Button></li>}
          {data.safeguards.hasFundsOrUncertainty && <li>{lang === "es" ? "Hay fondos o evidencia pendiente; no se permite marcar Perdida." : "Funds or unresolved evidence prevent marking Lost."}</li>}
          {data.ambiguous && <li><Button variant="link" className="h-auto p-0" onClick={() => navigate("activity")}>{lang === "es" ? "Revisar historial" : "Review history"}</Button></li>}
        </ul>}
        <p className="text-xs text-muted-foreground">{lang === "es"
          ? "Programada confirma la reserva y crea su servicio con las salvaguardas financieras existentes. La cancelación conserva su flujo de conciliación."
          : "Booked confirms the booking and creates its service under existing financial safeguards. Cancellation retains its reconciliation workflow."}</p>
        {data.stage === "lost" && <label className="block text-sm">{data.lossClosure?.previousState === "draft"
          ? (lang === "es" ? "Motivo para reabrir Iniciada (obligatorio)" : "Reason to reopen Started (required)")
          : (lang === "es" ? "Motivo para volver a revisión (obligatorio)" : "Reason to return to review (required)")}
          <Textarea id={`commercial-reason-${quoteId}`} value={reason} onChange={e => { setReason(e.target.value); command.reset(); }} maxLength={2000} />
          <span className="mt-1 block text-xs text-muted-foreground">{data.lossClosure?.previousState === "draft"
            ? (lang === "es" ? "Regresa a Iniciada para completar la captura; no se envía la solicitud." : "Returns to Started to complete capture; the request is not submitted.")
            : (lang === "es" ? "La reapertura invalida la oferta anterior." : "Reopening invalidates the previous offer.")}</span>
        </label>}
        {data.stage === "lost" && <Button variant="outline"
          disabled={!!data.reopenBlockedReason || !reason.trim() || command.isPending} onClick={() => submitCommand({ command: "reopen" })}>
          {data.lossClosure?.previousState === "draft"
            ? (lang === "es" ? "Reabrir Iniciada" : "Reopen Started")
            : (lang === "es" ? "Volver a revisión" : "Return to review")}
        </Button>}
        {data.reopenBlockedReason && ["lost", "cancelled"].includes(data.stage) && <p className="text-xs text-muted-foreground">{blockedCopy(data.reopenBlockedReason)}</p>}
      </div>
      {command.error && <p role="alert" className="text-sm text-destructive">{(command.error as Error & { code?: string }).code === "SERVICE_OPERATION_FAILED" || command.error.message === "Service operation failed"
        ? (lang === "es" ? "No se pudo completar la operación. Reintenta; si continúa, contacta soporte." : "The operation could not be completed. Retry; if it continues, contact support.")
        : command.error.message}
        {(command.error as Error & { supportReference?: string }).supportReference && <span className="block text-xs">{lang === "es" ? "Referencia de soporte" : "Support reference"}: {(command.error as Error & { supportReference?: string }).supportReference}</span>}
      </p>}
      <Dialog open={!!pendingTransition} onOpenChange={open => { if (!open && !command.isPending) { setPendingTransition(null); setTransitionOpenedVersion(null); } }}>
        <DialogContent data-testid="commercial-transition-dialog" onCloseAutoFocus={event => {
          event.preventDefault();
          if (transitionTriggerRef.current?.isConnected) transitionTriggerRef.current.focus();
          else {
            const fallback = (document.querySelector('[data-testid="quote-lifecycle-status"]') ||
              document.querySelector('[data-testid="commercial-guard-controls"]')) as HTMLElement | null;
            if (fallback) { fallback.tabIndex = -1; fallback.focus(); }
          }
        }}>
          <DialogHeader><DialogTitle>{lang === "es" ? "Confirmar cambio de etapa" : "Confirm stage change"}</DialogTitle>
            <DialogDescription>{pendingTransition && `${COMMERCIAL_LABELS[displayStage][lang]} → ${COMMERCIAL_LABELS[pendingTransition][lang]}. ${lang === "es" ? "Se aplicará la acción existente con la versión comercial verificada." : "The existing action will run against the verified commercial version."}`}</DialogDescription>
          </DialogHeader>
          {pendingTransition === "confirmed" && <div className="space-y-2 text-sm" data-testid="booking-stage-eligibility">
            <p>{lang === "es" ? "La cotización avanzará a Programada. Los requisitos pendientes se conservan como advertencias. No registra pagos, aceptación ni nuevos envíos; no reserva recursos." : "The quote moves to Scheduled. Outstanding requirements remain warnings. It does not record payment, acceptance or delivery, or reserve resources."}</p>
            <p role="status">{transitionBlocker ? blockedCopy(transitionBlocker) : (lang === "es" ? "Se cumplen las condiciones financieras y de aceptación vigentes." : "Current financial and acceptance requirements are met.")}</p>
          </div>}
          <label className="block text-sm font-medium">{lang === "es" ? "Nota de avance (opcional)" : "Transition note (optional)"}
            <Textarea id={`commercial-transition-reason-${quoteId}`} className="mt-2" value={transitionReason} onChange={event => { setTransitionReason(event.target.value); command.reset(); }} maxLength={2000} disabled={command.isPending} />
          </label>
          <CommercialActionGuidance lang={lang} blockers={[
            (command.isPending || state.isFetching) && { message: lang === "es" ? "Operación pendiente." : "Operation pending." },
          ]} />
          {transitionOpenedVersion !== null && (data.version !== transitionOpenedVersion || pendingTransition === "confirmed" && transitionOfferId !== data.offerRevisionId) && <p role="alert" className="text-sm text-amber-900">{lang === "es" ? "La etapa o versión cambió desde que abriste esta confirmación. Cierra y verifica de nuevo antes de continuar." : "The stage or version changed after this confirmation opened. Close and verify again before continuing."}</p>}
          {command.error && <p role="alert" className="text-sm text-destructive">{(command.error as Error & { code?: string }).code === "SERVICE_OPERATION_FAILED" || command.error.message === "Service operation failed"
            ? (lang === "es" ? "No se pudo completar la operación. Reintenta; si continúa, contacta soporte." : "The operation could not be completed. Retry; if it continues, contact support.")
            : command.error.message}
            {(command.error as Error & { supportReference?: string }).supportReference && <span className="block text-xs">{lang === "es" ? "Referencia de soporte" : "Support reference"}: {(command.error as Error & { supportReference?: string }).supportReference}</span>}
          </p>}
          <DialogFooter><Button variant="outline" disabled={command.isPending} onClick={() => { setPendingTransition(null); setTransitionOpenedVersion(null); }}>{lang === "es" ? "Cancelar" : "Cancel"}</Button>
            <Button data-testid="confirm-commercial-transition" disabled={!pendingTransition || command.isPending || state.isFetching || state.isError || transitionOpenedVersion !== data.version || pendingTransition === "confirmed" && transitionOfferId !== (data.offerRevisionId || null) || !advisoryBooking && !data.transitions.some(item => item.toStage === pendingTransition && !item.blockedReason)} onClick={() => pendingTransition && submitCommand({ command: "transition", toStage: pendingTransition,
              ...(pendingTransition === "confirmed" ? { ...(transitionOfferId ? { offerRevisionId: transitionOfferId } : {}), acknowledgeWarnings: advisoryBooking } : {}),
              reason: transitionReason.trim() || "Administrator explicitly advanced the quote from the stage confirmation." }, () => { setPendingTransition(null); setTransitionOpenedVersion(null); })}>
              {command.isPending ? (lang === "es" ? "Guardando…" : "Saving…") : (lang === "es" ? "Confirmar cambio" : "Confirm change")}
            </Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </CardContent>
  </Card>;
}

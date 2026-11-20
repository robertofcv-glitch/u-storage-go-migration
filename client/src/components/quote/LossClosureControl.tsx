import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { AlertTriangle } from "lucide-react";
import { MANUAL_LOSS_REASONS, LOSS_REASON_LABELS } from "@shared/quoteFinance";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PlatformSelect } from "@/components/ui/platform-select";
import { Textarea } from "@/components/ui/textarea";
import { CommercialActionGuidance, CommercialFieldError } from "./CommercialActionGuidance";

type CommercialRead = {
  stage: string;
  version: number;
  safeguards?: { hasFundsOrUncertainty?: boolean; linkedService?: boolean; evidenceUnavailable?: boolean };
  lossClosure?: { reasonCode: string; explanation: string; previousState: string; offerRevisionId: string | null; actorId: string; createdAt: string } | null;
};
type LossCommandAttempt = {
  body: { command: "close_lost"; reasonCode: string; reason: string; expectedVersion: number; acknowledgeWarnings?: boolean };
  key: string;
};

const eligibleStages = ["submitted_new", "under_review", "sent"];
function localizedLossError(message: string, lang: "es" | "en") {
  if (lang !== "es") return message;
  const translations: Array<[string, string]> = [
    ["Paid, linked-service or uncertain funds cannot be Lost", "Los pagos, servicios vinculados o fondos inciertos impiden marcar la oportunidad como perdida."],
    ["Only open submitted opportunities can be marked Lost", "Solo las solicitudes registradas y abiertas pueden marcarse como perdidas."],
    ["A preset loss category and case-specific explanation are required", "Selecciona una categoría de pérdida y agrega una explicación específica del caso."],
    ["Loss closure setup is incomplete", "La configuración del cierre por pérdida está incompleta. No se guardaron cambios."],
    ["Loss closure guards require repair", "Las protecciones del cierre por pérdida requieren reparación. No se guardaron cambios."],
    ["Quote changed; reload before retrying", "La cotización cambió. Verifica la etapa vigente antes de intentarlo de nuevo."],
    ["No-response closure requires recorded follow-up evidence for this revision", "Para indicar que no hubo respuesta, debe existir seguimiento registrado para esta versión."],
    ["Accepted sourcing or live assignments require Operations reconciliation before Lost", "Los acuerdos de abastecimiento aceptados o asignaciones activas requieren conciliación con Operaciones antes de marcar como perdida."],
    ["Sent or paid obligations require controlled Commercial / Operations resolution", "Los compromisos enviados o pagados requieren resolución controlada de Comercial u Operaciones."],
    ["Existing operational work requires Operations resolution", "El trabajo operativo existente requiere resolución de Operaciones."],
    ["Existing completion or cancellation evidence requires Finance / Operations reconciliation", "La evidencia de realización o cancelación requiere conciliación con Finanzas u Operaciones."],
    ["Financial or service obligations require reconciliation before reissue", "Las obligaciones financieras o de servicio requieren conciliación antes de retirar o sustituir ofertas."],
    ["Unresolved send requires provider reconciliation before revision", "El envío pendiente requiere conciliación con el proveedor antes de retirar la oferta."],
    ["Finance must expire/reconcile the managed payment operation before revision", "Finanzas debe vencer o conciliar la operación de pago antes de retirar la oferta."],
    ["Verify external link deactivation or record explicit manual reconciliation before revision", "Verifica la desactivación del enlace de pago externo o registra su conciliación en Finanzas antes de cerrar."],
    ["Frozen offer retirement evidence is missing", "Falta evidencia para retirar la oferta conservada. Concíliala en Finanzas antes de cerrar."],
    ["Active quote-management capability is required", "Se requiere permiso vigente para gestionar cotizaciones."],
    ["Could not close this opportunity.", "No se pudo cerrar esta oportunidad."],
    ["Failed to fetch", "No hubo respuesta del servidor. Reintenta para reproducir la misma solicitud."],
  ];
  return translations.find(([source]) => message.includes(source))?.[1] || message;
}

/** Explicit, versioned manual closure. The endpoint remains authoritative for
 * role, funds, sourcing and offer-retirement safeguards. */
export function LossClosureControl({ quoteId, lang, customer, reference, compact = false, showFundsBlocker = false, advisory = false }: {
  quoteId: string; lang: "es" | "en"; customer?: string; reference?: string; compact?: boolean; showFundsBlocker?: boolean; advisory?: boolean;
}) {
  const cache = useQueryClient();
  const [currentLocation, setLocation] = useLocation();
  const [open, setOpen] = useState(false);
  const [reasonCode, setReasonCode] = useState("");
  const [explanation, setExplanation] = useState("");
  const [attempt, setAttempt] = useState<LossCommandAttempt | null>(null);
  const keyRef = useRef<HTMLButtonElement>(null);
  const endpoint = `/api/admin/quotes/${encodeURIComponent(quoteId)}/commercial`;
  const state = useQuery<CommercialRead>({
    queryKey: [endpoint],
    enabled: false,
    queryFn: async () => {
      const response = await fetch(endpoint, { credentials: "include", cache: "no-store" });
      if (!response.ok) throw new Error(lang === "es" ? "No se pudo verificar la etapa comercial." : "Could not verify the commercial stage.");
      return response.json();
    },
  });
  const mutation = useMutation({
    mutationFn: async () => {
      if (!state.data && !attempt) throw new Error(lang === "es" ? "Verifica la etapa antes de continuar." : "Verify the stage before continuing.");
      // An ambiguous failure must replay the exact original payload and key.
      // Never replace its expectedVersion after observing the new Lost state.
      const submitted = attempt || {
        body: { command: "close_lost" as const, reasonCode: reasonCode || (advisory ? "other" : ""),
          reason: explanation.trim() || (advisory ? "Administrator closed the Enviada work queue as lost; no specific reason supplied." : ""),
          expectedVersion: state.data!.version, ...(advisory ? { acknowledgeWarnings: true } : {}) },
        key: crypto.randomUUID(),
      };
      if (!attempt) setAttempt(submitted);
      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...submitted.body, key: submitted.key }),
        });
      } catch (cause) {
        throw new Error(localizedLossError(cause instanceof Error ? cause.message : "Failed to fetch", lang));
      }
      if (!response.ok) {
        const problem = await response.json().catch(() => ({}));
        const error = new Error(localizedLossError(problem.message || "Could not close this opportunity.", lang));
        Object.assign(error, { code: problem.code });
        throw error;
      }
      return response.json();
    },
    onSuccess: async () => {
      setOpen(false); setReasonCode(""); setExplanation(""); setAttempt(null);
      await Promise.all([
        cache.invalidateQueries({ queryKey: [endpoint] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
        cache.invalidateQueries({ queryKey: ["/api/admin/quotes"] }),
        cache.invalidateQueries({ queryKey: ["/api/admin/quotes/my-sales-results"] }),
        cache.invalidateQueries({ queryKey: ["/api/admin/quotes/sales-attribution"] }),
      ]);
    },
    // Keep the exact body, expectedVersion, and key after every error. Retry
    // below is always an idempotent replay; editing is an explicit new attempt.
  });
  const tr = (es: string, en: string) => lang === "es" ? es : en;
  const allowed = state.isSuccess && !state.isError && !!state.data && eligibleStages.includes(state.data.stage);
  const safeguards = state.data?.safeguards;
  const fundsBlocker = !advisory && showFundsBlocker && (safeguards?.hasFundsOrUncertainty || safeguards?.linkedService || safeguards?.evidenceUnavailable);
  const categoryLabel = (code: string) => {
    const entry = (LOSS_REASON_LABELS as Record<string, { es: string; en: string }>)[code];
    return entry?.[lang] || code;
  };
  const openDialog = async () => {
    setOpen(true);
    mutation.reset();
    if (!attempt) await state.refetch();
  };
  const editAfterFailure = async () => {
    setAttempt(null);
    mutation.reset();
    await state.refetch();
  };
  const openRelatedWorkspace = (tab: "finance" | "details") => {
    setOpen(false);
    const dispatch = () => window.dispatchEvent(new CustomEvent("quote-workspace-navigate", { detail: { tab } }));
    if (currentLocation.includes(`/quotes/${encodeURIComponent(quoteId)}`)) dispatch();
    else {
      setLocation(`/admin/dashboard/quotes/${encodeURIComponent(quoteId)}`);
      window.setTimeout(dispatch, 250);
    }
  };

  return <>
    <Button ref={keyRef} type="button" variant="outline" size={compact ? "sm" : "default"}
      className="border-[#9a4c49]/35 text-[#8c3838] hover:bg-[#fff3f0]"
      onClick={openDialog} aria-haspopup="dialog" data-testid={`close-lost-${quoteId}`}>
      <AlertTriangle className="mr-1.5 h-4 w-4" />{tr("Marcar como perdida", "Mark as lost")}
    </Button>
    <Dialog open={open} onOpenChange={value => { if (!mutation.isPending) setOpen(value); }}>
      <DialogContent onCloseAutoFocus={event => { event.preventDefault(); if (keyRef.current?.isConnected) keyRef.current.focus(); }}>
        <DialogHeader>
          <DialogTitle>{tr("Cerrar oportunidad como perdida", "Close opportunity as lost")}</DialogTitle>
          <DialogDescription>{tr("El cierre conserva la cotización y su historial. No es una cancelación de un servicio pagado ni elimina obligaciones financieras u operativas.", "This preserves the quote and its history. It is not cancellation of a paid service and does not remove financial or operational obligations.")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="rounded-lg border bg-muted/30 p-3 text-sm">
            <p><strong>{tr("Cotización", "Quote")}:</strong> {reference || quoteId}</p>
            <p><strong>{tr("Cliente", "Customer")}:</strong> {customer || tr("No disponible", "Unavailable")}</p>
          </div>
          {state.isFetching && <div role="status" className="space-y-2"><div className="workspace-skeleton h-4 w-2/3" /><div className="workspace-skeleton h-4 w-1/2" /></div>}
          {state.isError && <div role="alert" className="rounded-lg border border-destructive/30 p-3 text-sm">{localizedLossError((state.error as Error).message, lang)}
            <Button type="button" variant="link" onClick={() => void state.refetch()}>{tr("Reintentar", "Retry")}</Button></div>}
          {state.data && !allowed && <p role="alert" className="text-sm text-destructive">{tr("Esta etapa ya no admite cierre manual. Actualiza la cotización antes de continuar.", "This stage is no longer eligible for manual loss closure. Refresh the quote before continuing.")}</p>}
          {fundsBlocker && <p role="alert" className="text-sm text-destructive">{safeguards.evidenceUnavailable
            ? tr("No se pudieron verificar las obligaciones. Revisa Ofertas y pagos antes de cerrar.", "Obligations could not be verified. Review Offers & payments before closing.")
            : tr("Hay fondos, evidencia pendiente o un servicio vinculado. No se puede marcar como perdida.", "Funds, unresolved evidence, or a linked service prevent marking this quote as lost.")}</p>}
          {advisory && <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">{tr("El cierre es administrativo. No cancela servicios, desactiva enlaces ni elimina pagos u obligaciones pendientes.", "This is an administrative closure. It does not cancel services, deactivate links or remove payments or pending obligations.")}</p>}
          <label className="block text-sm font-medium">{advisory ? tr("Motivo (opcional)", "Reason (optional)") : tr("Categoría del motivo (obligatoria)", "Reason category (required)")}
            <PlatformSelect id={`loss-category-${quoteId}`} aria-invalid={!advisory && !attempt && !reasonCode} aria-describedby={`loss-category-error-${quoteId}`} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={reasonCode}
              onChange={event => setReasonCode(event.target.value)} disabled={mutation.isPending || !!attempt}>
              <option value="">{tr("Selecciona una categoría", "Select a category")}</option>
              {MANUAL_LOSS_REASONS.map(code => <option value={code} key={code}>{categoryLabel(code)}</option>)}
            </PlatformSelect>
            <CommercialFieldError id={`loss-category-error-${quoteId}`} message={!advisory && !reasonCode ? tr("Selecciona la categoría del motivo.", "Select the reason category.") : undefined} />
          </label>
          <label className="block text-sm font-medium">{advisory ? tr("Nota (opcional)", "Note (optional)") : tr("Explicación específica (obligatoria)", "Case-specific explanation (required)")}
            <Textarea id={`loss-explanation-${quoteId}`} aria-invalid={!advisory && !attempt && !explanation.trim()} aria-describedby={`loss-explanation-error-${quoteId}`} className="mt-1 min-h-24" maxLength={2000} value={explanation}
              onChange={event => setExplanation(event.target.value)} disabled={mutation.isPending || !!attempt}
              placeholder={tr("Describe qué ocurrió con este cliente y esta solicitud.", "Describe what happened with this customer and request.")} />
            <CommercialFieldError id={`loss-explanation-error-${quoteId}`} message={!advisory && !explanation.trim() ? tr("Escribe la explicación específica del caso.", "Enter the case-specific explanation.") : undefined} />
          </label>
          {!advisory && <p className="text-xs text-muted-foreground">{tr("La solicitud se valida con la versión comercial vigente. Pagos, fondos inciertos o compromisos de abastecimiento pueden impedir el cierre.", "The request is checked against the current commercial version. Payments, uncertain funds, or sourcing commitments may block closure.")}</p>}
          {mutation.isError && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            <p>{(mutation.error as Error).message}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {attempt && <Button type="button" size="sm" variant="outline" onClick={() => void editAfterFailure()}>{tr("Editar y verificar etapa", "Edit and recheck stage")}</Button>}
              <Button type="button" size="sm" variant="outline" onClick={() => openRelatedWorkspace("finance")}>{tr("Revisar Finanzas", "Review Finance")}</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => openRelatedWorkspace("details")}>{tr("Revisar abastecimiento", "Review sourcing")}</Button>
            </div>
          </div>}
        </div>
        <CommercialActionGuidance lang={lang} blockers={[
          !advisory && !attempt && !reasonCode && { message: tr("Falta la categoría del motivo.", "The reason category is required."), fieldId: `loss-category-${quoteId}` },
          !advisory && !attempt && !explanation.trim() && { message: tr("Falta explicar la pérdida.", "The loss explanation is required."), fieldId: `loss-explanation-${quoteId}` },
          state.isFetching && { message: tr("Verificación de etapa pendiente.", "Stage verification pending.") },
          mutation.isPending && { message: tr("Guardado pendiente. Espera el resultado.", "Save pending. Wait for the result.") },
        ]} />
        <DialogFooter>
          <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => setOpen(false)}>{tr("Volver", "Back")}</Button>
          <Button type="button" variant="destructive" disabled={(!attempt && (!allowed || fundsBlocker || !advisory && (!reasonCode || !explanation.trim()))) || state.isFetching || mutation.isPending}
            onClick={() => mutation.mutate()}>{mutation.isPending ? tr("Guardando…", "Saving…") : attempt ? tr("Reintentar misma solicitud", "Retry same request") : tr("Confirmar pérdida", "Confirm loss")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

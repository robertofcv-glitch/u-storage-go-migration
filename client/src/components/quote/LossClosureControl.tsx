import { useRef, useState } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { MANUAL_LOSS_REASONS, LOSS_REASON_LABELS } from "@shared/quoteFinance";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PlatformSelect } from "@/components/ui/platform-select";
import { Textarea } from "@/components/ui/textarea";
import { CommercialFieldError } from "./CommercialActionGuidance";
import { useToast } from "@/hooks/use-toast";

type CommercialRead = {
  stage: string;
  version: number;
  lossSetup?: { ready: boolean; code?: string };
  safeguards?: { hasFundsOrUncertainty?: boolean; linkedService?: boolean; evidenceUnavailable?: boolean };
  lossClosure?: { reasonCode: string; explanation: string; previousState: string; offerRevisionId: string | null; actorId: string; createdAt: string } | null;
};
type LossCommandAttempt = {
  body: { command: "close_lost"; reasonCode: string; reason: string; expectedVersion: number; acknowledgeWarnings?: boolean };
  key: string;
};
type SavedClosure = {
  reasonCode: string;
  explanation: string;
  attempt: LossCommandAttempt | null;
  error: string;
  errorCode: string;
  outcome: "editing" | "ambiguous" | "rejected" | "setup";
};
// Retry state is scoped to the active authenticated query session. It survives
// list/board unmounts without persisting customer reasons in browser storage.
const closureJournals = new WeakMap<QueryClient, Map<string, SavedClosure>>();
function journalFor(client: QueryClient) {
  let journal = closureJournals.get(client);
  if (!journal) {
    journal = new Map<string, SavedClosure>();
    closureJournals.set(client, journal);
  }
  return journal;
}
const blankClosure = (): SavedClosure => ({ reasonCode: "", explanation: "", attempt: null, error: "", errorCode: "", outcome: "editing" });

const eligibleStages = ["draft", "submitted_new", "under_review", "sent"];
function localizedLossError(message: string, lang: "es" | "en") {
  if (lang !== "es") return message;
  const translations: Array<[string, string]> = [
    ["Paid, linked-service or uncertain funds cannot be Lost", "Los pagos, servicios vinculados o fondos inciertos impiden marcar la oportunidad como perdida."],
    ["Only open submitted opportunities can be marked Lost", "Solo las solicitudes registradas y abiertas pueden marcarse como perdidas."],
    ["Only open opportunities can be marked Lost", "Solo las oportunidades abiertas pueden marcarse como perdidas."],
    ["Started loss closure setup is incomplete", "La configuración del cierre por pérdida de Iniciadas está incompleta. No se guardaron cambios."],
    ["A preset loss category and case-specific explanation are required", "Selecciona una categoría de pérdida y agrega una explicación específica del caso."],
    ["Loss closure setup is incomplete", "La configuración del cierre por pérdida está incompleta. No se guardaron cambios."],
    ["Loss closure guards require repair", "Las protecciones del cierre por pérdida requieren reparación. No se guardaron cambios."],
    ["Commercial review setup is incomplete", "La configuración de revisión comercial está incompleta. No se guardaron cambios."],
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
  const closureJournal = journalFor(cache);
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState(() => ({ id: quoteId, value: closureJournal.get(quoteId) || blankClosure() }));
  const saved = snapshot.id === quoteId ? snapshot.value : closureJournal.get(quoteId) || blankClosure();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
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
  const tr = (es: string, en: string) => lang === "es" ? es : en;
  const allowed = state.isSuccess && !state.isError && !!state.data && eligibleStages.includes(state.data.stage);
  const safeguards = state.data?.safeguards;
  const fundsBlocker = !advisory && showFundsBlocker && (safeguards?.hasFundsOrUncertainty || safeguards?.linkedService || safeguards?.evidenceUnavailable);
  const setupReady = advisory || state.data?.lossSetup?.ready === true;
  const updateSaved = (update: Partial<SavedClosure>) => {
    const base = closureJournal.get(quoteId) || (snapshot.id === quoteId ? snapshot.value : blankClosure());
    const next = { ...base, ...update };
    closureJournal.set(quoteId, next);
    setSnapshot({ id: quoteId, value: next });
  };
  const categoryLabel = (code: string) => {
    const entry = (LOSS_REASON_LABELS as Record<string, { es: string; en: string }>)[code];
    return entry?.[lang] || code;
  };
  const openDialog = async () => {
    setSnapshot({ id: quoteId, value: closureJournal.get(quoteId) || blankClosure() });
    setOpen(true);
    if (!closureJournal.get(quoteId)?.attempt) await state.refetch();
  };
  const verifyStage = async () => {
    const result = await state.refetch();
    if (!result.isSuccess || result.isError || !result.data || result.data.lossSetup?.ready !== true) {
      const code = result.data?.lossSetup?.code || "LOSS_SETUP_REQUIRED";
      updateSaved({
        outcome: "setup",
        error: !result.isSuccess || result.isError
          ? tr("No se pudo verificar la configuración. El reintento sigue bloqueado.", "Setup could not be verified. Retry remains blocked.")
          : tr("La capacidad de cierre no está lista. Verifica la etapa después de corregir la configuración.", "Loss closure is unavailable. Verify the stage again after setup is repaired."),
        errorCode: code,
      });
      return;
    }
    updateSaved({
      outcome: saved.attempt ? "ambiguous" : "editing",
      error: saved.attempt ? tr("Configuración verificada. Reintenta exactamente la misma solicitud.", "Setup verified. Retry the exact same request.") : "",
      errorCode: "",
    });
  };
  const editAfterFailure = async () => {
    updateSaved({ attempt: null, outcome: "editing", error: "", errorCode: "" });
    await state.refetch();
  };
  const submit = async () => {
    if (pendingRef.current || saved.outcome === "setup" || (saved.attempt && saved.outcome !== "ambiguous")) return;
    if (!saved.attempt && (!state.data || !setupReady)) return;
    const submitted = saved.attempt || {
      body: { command: "close_lost" as const, reasonCode: saved.reasonCode || (advisory ? "other" : ""),
        reason: saved.explanation.trim() || (advisory ? "Administrator closed the Enviada work queue as lost; no specific reason supplied." : ""),
        expectedVersion: state.data!.version, ...(advisory ? { acknowledgeWarnings: true } : {}) },
      key: crypto.randomUUID(),
    };
    if (!saved.attempt) updateSaved({ attempt: submitted, outcome: "ambiguous", error: tr("Guardando. Si no hay respuesta, reintenta la misma solicitud.", "Saving. If no response arrives, retry the same request."), errorCode: "" });
    pendingRef.current = true;
    setPending(true);
    try {
      const response = await fetch(endpoint, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...submitted.body, key: submitted.key }),
      });
      if (!response.ok) {
        const problem = await response.json().catch(() => ({}));
        const code = String(problem.code || "");
        const message = localizedLossError(problem.message || "Could not close this opportunity.", lang);
        const setupFailure = ["LOSS_SETUP_REQUIRED", "LOSS_GUARD_REPAIR_REQUIRED", "COMMERCIAL_REVIEW_SETUP_REQUIRED"].includes(code);
        // Timeouts and throttling can come from an intermediary after the
        // request was forwarded. Never turn them into a fresh request/key.
        const definitive = response.status >= 400 && response.status < 500 &&
          ![408, 425, 429].includes(response.status) && !setupFailure;
        updateSaved({ outcome: setupFailure ? "setup" : definitive ? "rejected" : "ambiguous", error: message, errorCode: code });
        return;
      }
      await response.json().catch(() => ({}));
      closureJournal.delete(quoteId);
      setSnapshot({ id: quoteId, value: blankClosure() });
      setOpen(false);
      toast({ title: tr("Oportunidad marcada como perdida", "Opportunity marked as lost"), description: tr("Se conservó el historial de la cotización.", "Quote history was preserved.") });
      await Promise.all([
        cache.invalidateQueries({ queryKey: [endpoint] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
        cache.invalidateQueries({ queryKey: ["/api/admin/quotes"] }),
        cache.invalidateQueries({ queryKey: ["/api/admin/quotes/my-sales-results"] }),
        cache.invalidateQueries({ queryKey: ["/api/admin/quotes/sales-attribution"] }),
      ]);
      window.requestAnimationFrame(() => {
        if (keyRef.current?.isConnected) keyRef.current.focus();
        else {
          const fallback = document.querySelector<HTMLElement>('[data-testid="input-search-quotes"], .sales-workspace h1, main h1');
          if (fallback) {
            if (!fallback.hasAttribute("tabindex")) fallback.setAttribute("tabindex", "-1");
            fallback.focus();
          }
        }
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Failed to fetch";
      updateSaved({ outcome: "ambiguous", error: localizedLossError(message, lang), errorCode: "TRANSPORT_UNKNOWN" });
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };
  return <>
    <Button ref={keyRef} type="button" variant="outline" size={compact ? "sm" : "default"}
      className="h-auto min-h-9 min-w-0 max-w-full whitespace-normal border-[#9a4c49]/35 py-2 text-left text-[#8c3838] hover:bg-[#fff3f0]"
      onClick={event => { event.stopPropagation(); void openDialog(); }} onPointerDown={event => event.stopPropagation()} aria-haspopup="dialog" data-testid={`close-lost-${quoteId}`}>
      <AlertTriangle className="mr-1.5 h-4 w-4 shrink-0" />{tr("Marcar como perdida", "Mark as lost")}
    </Button>
    <Dialog open={open} onOpenChange={value => { if (!pendingRef.current) setOpen(value); }}>
      <DialogContent className="flex max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-lg flex-col gap-0 overflow-hidden p-0 sm:max-h-[calc(100dvh-2rem)]"
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (keyRef.current?.isConnected) keyRef.current.focus();
          else {
            const fallback = document.querySelector<HTMLElement>('[data-testid="input-search-quotes"], .sales-workspace h1, main h1');
            if (fallback) { if (!fallback.hasAttribute("tabindex")) fallback.setAttribute("tabindex", "-1"); fallback.focus(); }
          }
        }}>
        <div className="shrink-0 border-b px-4 pb-3 pt-4 sm:px-6 sm:pt-5">
        <DialogHeader>
          <DialogTitle>{tr("Cerrar oportunidad como perdida", "Close opportunity as lost")}</DialogTitle>
          <DialogDescription>{advisory
            ? tr("Cierre administrativo. Conserva la cotización y no cancela servicios pagados.", "Administrative closure. Preserves the quote and does not cancel paid services.")
            : tr("Conserva la cotización y su historial. No cancela servicios pagados.", "Preserves the quote and its history. Does not cancel paid services.")}</DialogDescription>
        </DialogHeader>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3 sm:px-6">
          <div className="rounded-lg border bg-muted/30 p-2.5 text-sm">
            <p><strong>{tr("Cotización", "Quote")}:</strong> {reference || quoteId}</p>
            <p><strong>{tr("Cliente", "Customer")}:</strong> {customer || tr("No disponible", "Unavailable")}</p>
          </div>
          {state.isFetching && <div role="status" className="space-y-2"><div className="workspace-skeleton h-4 w-2/3" /><div className="workspace-skeleton h-4 w-1/2" /></div>}
          {state.isError && <div role="alert" className="rounded-lg border border-destructive/30 p-3 text-sm">{localizedLossError((state.error as Error).message, lang)}
            {saved.outcome !== "setup" && <Button type="button" variant="link" onClick={() => void verifyStage()}>{tr("Verificar etapa", "Verify stage")}</Button>}</div>}
          {state.data && !allowed && <p role="alert" className="text-sm text-destructive">{tr("Esta etapa ya no admite cierre manual. Actualiza la cotización antes de continuar.", "This stage is no longer eligible for manual loss closure. Refresh the quote before continuing.")}</p>}
          {state.data && !setupReady && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            {tr("La configuración de cierre no está disponible. No se guardaron cambios.", "Loss closure setup is unavailable. No changes were saved.")}
            {state.data.lossSetup?.code && <span className="ml-1 font-mono text-xs">{state.data.lossSetup.code}</span>}
            {saved.outcome !== "setup" && <Button type="button" size="sm" variant="outline" className="ml-2" onClick={() => void verifyStage()}>{tr("Verificar etapa", "Verify stage")}</Button>}
          </div>}
          {fundsBlocker && <p role="alert" className="text-sm text-destructive">{safeguards.evidenceUnavailable
            ? tr("No se pudieron verificar las obligaciones. Revisa Ofertas y pagos antes de cerrar.", "Obligations could not be verified. Review Offers & payments before closing.")
            : tr("Hay fondos, evidencia pendiente o un servicio vinculado. No se puede marcar como perdida.", "Funds, unresolved evidence, or a linked service prevent marking this quote as lost.")}</p>}
          {advisory && <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">{tr("El cierre es administrativo. No cancela servicios, desactiva enlaces ni elimina pagos u obligaciones pendientes.", "This is an administrative closure. It does not cancel services, deactivate links or remove payments or pending obligations.")}</p>}
          <label className="block text-sm font-medium">{advisory ? tr("Motivo (opcional)", "Reason (optional)") : tr("Categoría del motivo (obligatoria)", "Reason category (required)")}
            <PlatformSelect id={`loss-category-${quoteId}`} aria-invalid={!advisory && !saved.attempt && !saved.reasonCode} aria-describedby={`loss-category-error-${quoteId}`} className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={saved.reasonCode}
              onChange={event => updateSaved({ reasonCode: event.target.value })} disabled={pending || !!saved.attempt}>
              <option value="">{tr("Selecciona una categoría", "Select a category")}</option>
              {MANUAL_LOSS_REASONS.map(code => <option value={code} key={code}>{categoryLabel(code)}</option>)}
            </PlatformSelect>
            <CommercialFieldError id={`loss-category-error-${quoteId}`} message={!advisory && !saved.reasonCode ? tr("Selecciona la categoría del motivo.", "Select the reason category.") : undefined} />
          </label>
          <label className="block text-sm font-medium">{advisory ? tr("Nota (opcional)", "Note (optional)") : tr("Explicación específica (obligatoria)", "Case-specific explanation (required)")}
            <Textarea id={`loss-explanation-${quoteId}`} aria-invalid={!advisory && !saved.attempt && !saved.explanation.trim()} aria-describedby={`loss-explanation-error-${quoteId}`} className="mt-1 min-h-24" maxLength={2000} value={saved.explanation}
              onChange={event => updateSaved({ explanation: event.target.value })} disabled={pending || !!saved.attempt}
              placeholder={tr("Describe qué ocurrió con este cliente y esta solicitud.", "Describe what happened with this customer and request.")} />
            <CommercialFieldError id={`loss-explanation-error-${quoteId}`} message={!advisory && !saved.explanation.trim() ? tr("Escribe la explicación específica del caso.", "Enter the case-specific explanation.") : undefined} />
          </label>
          {saved.error && <div role="alert" aria-live="polite" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            <p className="font-medium">{saved.outcome === "ambiguous" ? tr("Resultado sin confirmar", "Outcome not confirmed") : saved.outcome === "setup" ? tr("Configuración pendiente", "Setup required") : tr("No se guardaron cambios", "No changes were saved")}</p>
            <p className="mt-1">{saved.error}</p>
            {saved.errorCode && <p className="mt-1 font-mono text-[11px]">{saved.errorCode}</p>}
            <div className="mt-2 flex flex-wrap gap-2">
              {saved.outcome === "setup" && <Button type="button" size="sm" variant="outline" onClick={() => void verifyStage()}>{tr("Verificar etapa", "Verify stage")}</Button>}
              {saved.outcome === "rejected" && <Button type="button" size="sm" variant="outline" onClick={() => void editAfterFailure()}>{tr("Editar motivo", "Edit reason")}</Button>}
            </div>
          </div>}
          {!advisory && <p className="text-xs text-muted-foreground">{tr("Los pagos, servicios vinculados o compromisos pueden impedir el cierre.", "Payments, linked services or commitments may prevent closure.")}</p>}
        </div>
        <DialogFooter data-testid="loss-dialog-footer" className="sticky bottom-0 z-10 shrink-0 border-t bg-background px-4 py-3 sm:px-6">
          <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>{tr("Volver", "Back")}</Button>
          <Button type="button" variant="destructive" disabled={(!saved.attempt && (!allowed || !setupReady || fundsBlocker || !advisory && (!saved.reasonCode || !saved.explanation.trim()))) || state.isFetching || pending || saved.outcome === "setup" || (saved.attempt !== null && saved.outcome !== "ambiguous")}
            onClick={() => void submit()}>{pending ? tr("Guardando…", "Saving…") : saved.attempt ? tr("Reintentar", "Retry") : tr("Confirmar pérdida", "Confirm loss")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

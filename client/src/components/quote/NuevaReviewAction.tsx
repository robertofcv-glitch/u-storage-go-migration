import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CommercialActionGuidance, CommercialFieldError } from "./CommercialActionGuidance";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Owner = { id?: string; fullName?: string | null; email?: string | null } | null;
const copy = (lang: "es" | "en", es: string, en: string) => lang === "es" ? es : en;

export function NuevaReviewAction(props: { quoteId: string; lang: "es" | "en" }) {
  return <ReviewEntry key={props.quoteId} {...props} />;
}
function ReviewEntry({ quoteId, lang }: { quoteId: string; lang: "es" | "en" }) {
  const cache = useQueryClient();
  const path = `/api/admin/quotes/${quoteId}/commercial`;
  const requestLock = useRef(false);
  const keyForVersion = useRef<{ version: number; ownerId: string | null; reason: string; key: string } | null>(null);
  const observedState = useRef<{ version: number; ownerId: string | null } | null>(null);
  const [openedContext, setOpenedContext] = useState<{ version: number; ownerId: string | null } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [conflictOwner, setConflictOwner] = useState<Owner | undefined>();
  const state = useQuery<{ stage: string; version: number; ownerId?: string | null; owner?: Owner }>({
    queryKey: [path],
    queryFn: async () => {
      const response = await fetch(path, { credentials: "include" });
      if (!response.ok) throw new Error(copy(lang, "No se pudo verificar la etapa comercial.", "Could not verify commercial stage."));
      return response.json();
    },
  });
  const currentOwnerId = state.data?.ownerId ?? null;
  useEffect(() => {
    if (!state.data) return;
    const next = { version: state.data.version, ownerId: currentOwnerId };
    const previous = observedState.current;
    if (previous && (previous.version !== next.version || previous.ownerId !== next.ownerId)) {
      keyForVersion.current = null;
    }
    observedState.current = next;
  }, [state.data?.version, currentOwnerId, open]);
  const claim = useMutation({
    mutationFn: async () => {
      if (!state.data || !openedContext || state.isFetching || state.isError ||
        state.data.stage !== "submitted_new" || state.data.version !== openedContext.version ||
        currentOwnerId !== openedContext.ownerId) {
        throw new Error(copy(lang, "La cotización cambió. Verifica la etapa y abre una nueva confirmación.", "The quote changed. Verify its stage and open a new confirmation."));
      }
      const version = openedContext.version;
      const submittedReason = reason.trim();
      if (!submittedReason) throw new Error(copy(lang, "Escribe el motivo del cambio.", "Enter the reason for this change."));
      if (!keyForVersion.current || keyForVersion.current.version !== version || keyForVersion.current.ownerId !== openedContext.ownerId || keyForVersion.current.reason !== submittedReason) {
        keyForVersion.current = { version, ownerId: openedContext.ownerId, reason: submittedReason, key: crypto.randomUUID() };
      }
      const response = await fetch(path, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: "claim_review", expectedVersion: version, key: keyForVersion.current.key, reason: submittedReason }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409 || body.currentOwner !== undefined) setConflictOwner(body.currentOwner ?? null);
        const error = new Error(body.message || copy(lang, "No se pudo reclamar la solicitud.", "Could not claim this request."));
        Object.assign(error, { code: body.code, supportReference: body.supportReference });
        throw error;
      }
      return body as { id: string; commercialStage: string; commercialVersion: number; followUpOwnerId: string; owner: Owner };
    },
    onSuccess: async result => {
      const current = cache.getQueryData<any>([`/api/admin/quotes/${quoteId}`]);
      const savedQuote = current?.quote || current;
      if (savedQuote) {
        const patched = { ...savedQuote, commercialStage: result.commercialStage, commercialState: result.commercialStage,
          commercialClassificationFallback: false, commercialVersion: result.commercialVersion, followUpOwnerId: result.followUpOwnerId, followUpOwner: result.owner };
        cache.setQueryData([`/api/admin/quotes/${quoteId}`], current?.quote ? { ...current, quote: patched } : patched);
      }
      cache.setQueryData([path], (old: any) => old ? { ...old, stage: result.commercialStage, version: result.commercialVersion, owner: result.owner, ownerId: result.followUpOwnerId } : old);
      await Promise.all([
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/review-workspace`] }),
        cache.invalidateQueries({ queryKey: [path] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/history`] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
        cache.invalidateQueries({ queryKey: ["/api/admin/quotes"] }),
        cache.invalidateQueries({ queryKey: ["admin-quotes"] }),
      ]);
      setOpen(false); setReason(""); setConflictOwner(undefined); setOpenedContext(null);
    },
    onError: async () => {
      await Promise.all([
        state.refetch(),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
      ]);
    },
    onSettled: () => { requestLock.current = false; },
  });
  if (state.data?.stage !== "submitted_new" && !state.isError && !open && !claim.error) return null;
  const owner = conflictOwner !== undefined ? conflictOwner : state.data?.owner;
  const ownerName = owner?.fullName || owner?.email || state.data?.ownerId || copy(lang, "Sin asignar", "Unassigned");
  const failure = claim.error as (Error & { code?: string; supportReference?: string }) | null;
  const serviceFailure = failure?.code === "SERVICE_OPERATION_FAILED" || failure?.message === "Service operation failed";
  const explanation = failure?.code === "COMMERCIAL_REVIEW_SETUP_REQUIRED"
    ? copy(lang, "Falta completar la configuración para guardar cambios de etapa. No se modificó la cotización.", "Stage-change setup is incomplete. The quote was not changed.")
    : serviceFailure
    ? copy(lang, "No se pudo completar la operación. Inténtalo de nuevo; si continúa, comparte la referencia de soporte.", "The operation could not be completed. Retry; if it continues, share the support reference.")
    : failure?.message;
  const begin = () => {
    if (!state.data || state.isFetching || state.isError || state.data.stage !== "submitted_new") return;
    setReason(""); setConflictOwner(undefined); claim.reset();
    setOpenedContext({ version: state.data.version, ownerId: currentOwnerId });
    setOpen(true);
  };
  const confirmationStale = !openedContext || state.isFetching || state.isError ||
    state.data?.stage !== "submitted_new" || state.data?.version !== openedContext.version ||
    currentOwnerId !== openedContext.ownerId;
  const submit = () => {
    if (requestLock.current || claim.isPending || !reason.trim() || confirmationStale) return;
    requestLock.current = true;
    claim.mutate();
  };
  return <>
    <section data-testid="commercial-stage-action" aria-label={copy(lang, "Acción de etapa comercial", "Commercial stage action")} className="rounded-xl border border-[#ff6c00]/35 bg-[#fff8f1] p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0"><p className="text-[11px] font-bold uppercase tracking-[.14em] text-[#8d3f3a]">{copy(lang, "Acción disponible", "Available action")}</p><h2 className="mt-1 font-semibold text-[#24152e]">{copy(lang, "Nueva → En revisión", "New → In review")}</h2>
          <p className="mt-1 text-sm text-[#6d6075]">{copy(lang, "Te asigna la revisión y cambia la etapa. Ofertas, pagos, servicios y compromisos existentes permanecen intactos.", "Assigns the review to you and changes the stage. Existing offers, payments, services, and commitments remain intact.")}</p>
        </div>
        <Button ref={triggerRef} className="w-full shrink-0 sm:w-auto" disabled={state.isLoading || state.isFetching || state.isError || state.data?.stage !== "submitted_new" || claim.isPending} onClick={begin}>
          <Check className="mr-2 h-4 w-4" />{claim.isPending ? copy(lang, "Asignando…", "Claiming…") : copy(lang, "Pasar a Revisión", "Move to review")}
        </Button>
      </div>
      {(state.isLoading || state.isFetching || claim.isPending) && <p role="status" className="mt-2 text-sm">{copy(lang, "Verificación pendiente. Espera el resultado.", "Verification pending. Wait for the result.")}</p>}
      {state.isError && <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm text-destructive">{copy(lang, "No se pudo verificar la etapa. La acción está bloqueada.", "Stage could not be verified. The action is blocked.")}<Button variant="outline" size="sm" onClick={() => state.refetch()}>{copy(lang, "Reintentar", "Retry")}</Button></div>}
      {failure && <p role="alert" className="mt-3 text-sm text-destructive">{explanation}{serviceFailure && failure.supportReference && <span className="mt-1 block text-xs">{copy(lang, "Referencia de soporte", "Support reference")}: {failure.supportReference}</span>}</p>}
    </section>
    <Dialog open={open} onOpenChange={next => { if (!claim.isPending) { setOpen(next); if (!next) { setReason(""); setOpenedContext(null); } } }}>
      <DialogContent data-testid="nueva-claim-dialog" onCloseAutoFocus={event => {
        event.preventDefault();
        if (triggerRef.current?.isConnected) triggerRef.current.focus();
        else {
          const fallback = (document.querySelector('[data-testid="quote-lifecycle-status"]') ||
            document.querySelector('[data-testid="commercial-stage-actions"]')) as HTMLElement | null;
          if (fallback) { fallback.tabIndex = -1; fallback.focus(); }
        }
      }}>
        <DialogHeader><DialogTitle>{copy(lang, "Confirmar cambio de etapa", "Confirm stage change")}</DialogTitle>
          <DialogDescription>{copy(lang, "La etapa cambiará de Nueva a En revisión y la solicitud se asignará a tu usuario. El responsable anterior puede cambiar.", "The stage will change from New to In review and the request will be assigned to you. The current owner may change.")}</DialogDescription></DialogHeader>
        <div className="rounded-lg border bg-muted/40 p-3 text-sm"><p className="font-medium">{copy(lang, "Responsable registrado", "Current owner")}</p><p>{ownerName}</p>{owner?.email && owner?.fullName && <p className="text-muted-foreground">{owner.email}</p>}</div>
        {confirmationStale && <p role="alert" className="text-sm text-amber-900">{copy(lang, "Cambió el responsable, la versión o la etapa desde que abriste esta confirmación. Cancela y verifica de nuevo.", "The owner, version, or stage changed after this confirmation opened. Cancel and verify again.")}</p>}
        <label className="block text-sm font-medium">{copy(lang, "Motivo de avance (obligatorio)", "Transition reason (required)")}
          <Textarea id={`review-entry-reason-${quoteId}`} aria-invalid={!reason.trim()} aria-describedby={`review-entry-reason-error-${quoteId}`} className="mt-2" value={reason} onChange={event => { setReason(event.target.value); claim.reset(); }} maxLength={2000} disabled={claim.isPending} />
        </label>
        <CommercialFieldError id={`review-entry-reason-error-${quoteId}`} message={!reason.trim() ? copy(lang, "Escribe el motivo para confirmar el cambio de etapa.", "Enter a reason to confirm the stage change.") : undefined} />
        {failure && <p role="alert" className="text-sm text-destructive">{explanation}{serviceFailure && failure.supportReference && <span className="mt-1 block text-xs">{copy(lang, "Referencia de soporte", "Support reference")}: {failure.supportReference}</span>}</p>}
        <CommercialActionGuidance lang={lang} blockers={[!reason.trim() && { message: copy(lang, "Falta el motivo del cambio.", "The transition reason is required."), fieldId: `review-entry-reason-${quoteId}` }, claim.isPending && { message: copy(lang, "Guardado pendiente.", "Save pending.") }]} />
        <DialogFooter><Button variant="outline" disabled={claim.isPending} onClick={() => { setOpen(false); setOpenedContext(null); setReason(""); }}>{copy(lang, "Cancelar", "Cancel")}</Button><Button data-testid="confirm-nueva-claim" disabled={!reason.trim() || claim.isPending || confirmationStale} onClick={submit}>{claim.isPending ? copy(lang, "Guardando…", "Saving…") : copy(lang, "Confirmar cambio", "Confirm change")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

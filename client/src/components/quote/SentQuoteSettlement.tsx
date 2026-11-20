import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatAmount } from "@shared/numberPresentation";

type Lang = "es" | "en";
export type SettlementData = {
  canOperate?: boolean;
  sections?: { finance?: { status: string } };
  quoteNumber?: string | null;
  paymentState?: "unknown" | "pending" | "receipt_to_verify" | "partial" | "confirmed" | "exception";
  customerDashboardPath?: string; artifactPath?: string | null;
  revisions?: Array<{ id: string; version: number; amount: string; currency: string; sentAt?: string | null; status: "current" | "superseded" | "not_current" }>;
  finance: {
    offer?: { id: string; amount: string; currency: string; version?: number | null } | null;
    verified?: string; balance?: string; canVerify?: boolean; canOperate?: boolean;
    confirmation?: { confirmed: boolean; eligible: boolean; blocker?: string | null };
  };
};
type CommercialRead = {
  version: number;
  offerRevisionId?: string | null;
  workQueueStage?: string | null;
  stage?: string;
  transitions?: Array<{ toStage: string; blockedReason?: string | null }>;
};
const tx = (lang: Lang, es: string, en: string) => lang === "es" ? es : en;
const money = (value?: string | null, currency = "MXN") => value == null ? "—" : `${formatAmount(value, "en-US")} ${currency}`;
const paymentLabels: Record<string, [string, string]> = {
  pending: ["Pendiente", "Pending"], unknown: ["Sin verificar", "Unverified"],
  receipt_to_verify: ["Comprobante por verificar", "Receipt awaiting validation"],
  partial: ["Pago parcial", "Partial payment"], confirmed: ["Pago total verificado", "Fully paid"],
  exception: ["Requiere revisión", "Needs review"],
};
const tones: Record<string, string> = {
  pending: "border-[#d9d0df] bg-white text-[#514657]",
  unknown: "border-amber-300 bg-amber-50 text-amber-950",
  receipt_to_verify: "border-amber-300 bg-amber-50 text-amber-950",
  partial: "border-amber-300 bg-amber-50 text-amber-950",
  confirmed: "border-[#b7d8c5] bg-[#edf7f1] text-[#28513b]",
  exception: "border-[#e6b4ac] bg-[#fff3f0] text-[#8e352c]",
};
const post = async (path: string, body: Record<string, unknown>) => {
  const response = await fetch(path, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw Object.assign(new Error(problem?.message || `Request failed (${response.status})`), {
      status: response.status, code: problem?.code,
    });
  }
  return response.json();
};

/** A compact payment status and the two explicit outcomes available from Enviada. */
export function SentQuoteSettlement({ quoteId, lang, data, refresh }: {
  quoteId: string; lang: Lang; data: SettlementData; refresh: () => Promise<unknown>;
  sendVerified?: boolean; historical?: boolean;
}) {
  const [reopenOpen, setReopenOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const keys = useRef<Record<string, string>>({});
  const commandLock = useRef(false);
  const [scheduleIdentity, setScheduleIdentity] = useState<{ version: number; offerId: string | null } | null>(null);
  const [scheduleStale, setScheduleStale] = useState(false);
  const commercialPath = `/api/admin/quotes/${quoteId}/commercial`;
  const commercial = useQuery<CommercialRead>({
    queryKey: [commercialPath], enabled: reopenOpen || scheduleOpen,
    queryFn: async () => {
      const response = await fetch(commercialPath, { credentials: "include", cache: "no-store" });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || "Could not verify the commercial stage.");
      return response.json();
    },
  });
  const offer = data.finance.offer;
  const paymentState = data.paymentState || "unknown";
  const confirmation = data.finance.confirmation;
  const canAdminAdvance = (data.canOperate ?? data.finance.canOperate) === true
    && confirmation?.confirmed !== true;
  useEffect(() => {
    if (scheduleOpen && !scheduleIdentity && commercial.data) {
      setScheduleIdentity({ version: commercial.data.version, offerId: commercial.data.offerRevisionId || offer?.id || null });
    }
  }, [scheduleOpen, scheduleIdentity, commercial.data, offer?.id]);
  const scheduleChanged = scheduleStale || (!!scheduleIdentity && !!commercial.data &&
    (scheduleIdentity.version !== commercial.data.version ||
      scheduleIdentity.offerId !== (commercial.data.offerRevisionId || offer?.id || null)));
  const actionError = (cause: unknown) => {
    const problem = cause as Error & { code?: string };
    return problem.code === "SERVICE_OPERATION_FAILED" || problem.message === "Service operation failed"
      ? tx(lang, "No se pudo completar la operación. Reintenta; si continúa, contacta soporte.", "The operation could not be completed. Retry; if it continues, contact support.")
      : problem.message;
  };
  const schedule = useMutation({
    mutationFn: () => {
      if (!commercial.data || !scheduleIdentity || scheduleChanged) throw new Error(tx(lang, "La cotización cambió. Cierra y revisa de nuevo.", "The quote changed. Close and review it again."));
      const signature = `transition-confirmed:${scheduleIdentity.version}:${scheduleIdentity.offerId}`;
      const key = keys.current[signature] || (keys.current[signature] = crypto.randomUUID());
      return post(commercialPath, {
        command: "transition",
        toStage: "confirmed",
        expectedVersion: scheduleIdentity.version,
        key,
        ...(scheduleIdentity.offerId ? { offerRevisionId: scheduleIdentity.offerId } : {}),
        acknowledgeWarnings: true,
        reason: "Administrator explicitly advanced the quote from Enviada.",
      });
    },
    onSuccess: async () => {
      setError("");
      setScheduleOpen(false);
      keys.current = {};
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [commercialPath] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
        queryClient.invalidateQueries({ queryKey: ["/api/admin/quotes"] }),
         queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/history`] }),
         queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
         queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/paid-handoff`] }),
         queryClient.invalidateQueries({ predicate: query => String(query.queryKey[0]).startsWith("/api/admin/services") }),
        refresh(),
      ]);
    },
    onError: async cause => {
      setError(actionError(cause));
      if ((cause as Error & { status?: number }).status === 409) {
        setScheduleStale(true);
        await queryClient.invalidateQueries({ queryKey: [commercialPath] });
      }
    },
  });
  const reopen = useMutation({
    mutationFn: () => {
      if (!commercial.data) throw new Error(tx(lang, "No se pudo verificar la cotización.", "Could not verify the quote."));
      const signature = `reopen:${commercial.data.version}`;
      const key = keys.current[signature] || (keys.current[signature] = crypto.randomUUID());
      return post(commercialPath, {
        command: "reopen", expectedVersion: commercial.data.version, key,
        reason: "Commercial follow-up: price or payment-link revision requested.",
      });
    },
    onSuccess: async () => {
      setError("");
      setReopenOpen(false);
      keys.current = {};
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [commercialPath] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
        queryClient.invalidateQueries({ queryKey: ["/api/admin/quotes"] }),
        refresh(),
      ]);
    },
    onError: cause => setError((cause as Error).message),
  });
  const statusCopy = paymentLabels[paymentState] || paymentLabels.unknown;
  const currentAmount = offer ? money(offer.amount, offer.currency) : "—";
  return <section className="space-y-3 rounded-xl border border-[#4e2069]/20 bg-white p-4" data-testid="sent-settlement" aria-label={tx(lang, "Estado de pago", "Payment status")}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-[11px] font-bold uppercase tracking-wide text-[#6d6075]">{tx(lang, "Cotización", "Quote")}</p>
        <p className="mt-1 text-lg font-bold text-[#351d3d]" data-testid="sent-offer-reference">{data.quoteNumber || "—"}{offer?.version != null ? ` · v${offer.version}` : ""}</p>
        <p className="text-sm font-semibold text-[#351d3d]">{currentAmount}</p>
      </div>
      <Badge variant="outline" className={tones[paymentState] || tones.unknown} data-testid="sent-payment-state">{tx(lang, ...statusCopy)}</Badge>
    </div>
    <p className="text-xs text-[#6d6075]">{tx(lang, "Verificado", "Verified")}: {money(paymentState !== "unknown" ? data.finance.verified : null, offer?.currency)} · {tx(lang, "Saldo", "Balance")}: {money(paymentState !== "unknown" ? data.finance.balance : null, offer?.currency)}</p>
    {confirmation?.confirmed && <p role="status" className="text-sm font-medium text-[#28513b]">{tx(lang, "Cerrada–Programada", "Closed–Scheduled")}</p>}
    {data.finance.canOperate !== false && <Button data-testid="reopen-quote" variant="outline" onClick={() => { setError(""); setReopenOpen(true); }}>
      <RotateCcw className="mr-2 h-4 w-4" />{tx(lang, "Volver a revisión", "Return to review")}
    </Button>}
    {canAdminAdvance && <Button data-testid="program-service" onClick={() => {
      setError(""); setScheduleIdentity(null); setScheduleStale(false); setScheduleOpen(true);
    }}>
      <CheckCircle2 className="mr-2 h-4 w-4" />{tx(lang, "Programar servicio", "Schedule service")}
    </Button>}
    {error && (schedule.isError || reopen.isError) && <p role="alert" className="rounded-md border border-[#e6b4ac] bg-[#fff3f0] p-2 text-sm text-[#8e352c]">{error}</p>}
    <Dialog open={scheduleOpen} onOpenChange={open => { if (!schedule.isPending) setScheduleOpen(open); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{tx(lang, "Programar servicio", "Schedule service")}</DialogTitle>
          <DialogDescription>{tx(lang, "Esta acción administrativa avanza la etapa a Cerrada–Programada. Avanzar no acredita pago, aceptación ni envío.", "This administrative action advances the stage to Closed–Scheduled. Advancing does not establish payment, acceptance, or delivery.")}</DialogDescription></DialogHeader>
        <div className="space-y-3">
          {commercial.isFetching && <div role="status" className="h-8 animate-pulse rounded bg-[#f7f1f8]" />}
          {commercial.isError && <div className="space-y-2 text-sm"><p role="alert">{(commercial.error as Error).message}</p><Button variant="outline" onClick={() => commercial.refetch()}>{tx(lang, "Reintentar", "Retry")}</Button></div>}
          {commercial.data && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{tx(lang, "La cotización avanzará aunque falten evidencias de pago, aceptación o envío. Esas evidencias conservarán su estado actual.", "The quote can advance even if payment, acceptance, or send evidence is missing. Those records will retain their current status.")}</p>}
           {scheduleChanged && <p role="alert" className="text-sm text-amber-950">{tx(lang, "La etapa o la oferta cambió. Cierra y vuelve a abrir esta confirmación para revisar la versión actual.", "The stage or offer changed. Close and reopen this confirmation to review the current version.")}</p>}
          {!!commercial.data?.transitions?.find(transition => transition.toStage === "confirmed")?.blockedReason && <p className="text-sm text-amber-950">{tx(lang,
            "Hay requisitos pendientes de envío, pago o preparación. Puedes avanzar; quedarán registrados como advertencias.",
            "Sending, payment or preparation requirements remain outstanding. You can advance; the warnings will be recorded.")}</p>}
          {error && schedule.isError && <p role="alert" className="text-sm text-[#8e352c]">{error}</p>}
        </div>
        <DialogFooter><Button variant="outline" disabled={schedule.isPending} onClick={() => setScheduleOpen(false)}>{tx(lang, "Cancelar", "Cancel")}</Button>
           <Button disabled={!canAdminAdvance || !commercial.data || !scheduleIdentity || scheduleChanged || commercial.isFetching || schedule.isPending} onClick={() => {
             if (commandLock.current || scheduleChanged) return;
             commandLock.current = true; setError("");
             schedule.mutate(undefined, { onSettled: () => { commandLock.current = false; } });
           }}>{schedule.isPending ? tx(lang, "Programando…", "Scheduling…") : tx(lang, "Confirmar Programada", "Confirm Scheduled")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={reopenOpen} onOpenChange={open => { if (!reopen.isPending) setReopenOpen(open); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{tx(lang, "Volver a revisión", "Return to review")}</DialogTitle>
          <DialogDescription>{tx(lang, "La misma cotización volverá a revisión para cambiar el precio o el enlace de pago. Se conserva su historial y nada se reenvía hasta que prepares y emitas la nueva versión.", "This quote returns to review so you can change its price or payment link. Its history is preserved; nothing is resent until you prepare and issue the new version.")}</DialogDescription></DialogHeader>
        {commercial.isFetching && <div role="status" className="h-8 animate-pulse rounded bg-[#f7f1f8]" />}
        {commercial.isError && <div className="space-y-2 text-sm"><p role="alert">{(commercial.error as Error).message}</p><Button variant="outline" onClick={() => commercial.refetch()}>{tx(lang, "Reintentar", "Retry")}</Button></div>}
        {error && reopen.isError && <p role="alert" className="text-sm text-[#8e352c]">{error}</p>}
        <DialogFooter><Button variant="outline" disabled={reopen.isPending} onClick={() => setReopenOpen(false)}>{tx(lang, "Cancelar", "Cancel")}</Button>
          <Button disabled={!commercial.data || commercial.isFetching || reopen.isPending} onClick={() => { setError(""); reopen.mutate(); }}>{reopen.isPending ? tx(lang, "Guardando…", "Saving…") : tx(lang, "Confirmar regreso", "Confirm return")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}

import { PlatformSelect } from "@/components/ui/platform-select";
import { formatAmount } from "@shared/numberPresentation";
import { formatAppointment, resolveLocalTime } from "@shared/cityTime";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileText, Mail, MessageCircle, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SentQuoteSettlement, type SettlementData } from "@/components/quote/SentQuoteSettlement";
import { LossClosureControl } from "@/components/quote/LossClosureControl";
import { projectSentFollowup, type SentFollowupRead, type SentFollowupSection } from "@shared/sentFollowupRead";

type Lang = "es" | "en";
type Reminder = { id: string; offerRevisionId: string; channel: "email" | "manual_whatsapp"; status: string; createdAt: string; safeError?: string | null; manualUrl?: string };
type Preview = { blocked: string | boolean | null; channel: "email" | "manual_whatsapp"; offerVersion: number | string | null; subject: string; body: string; recipient: string; expiresAt: string | null; notice: string | null; previewToken?: string };
type FollowupData = SettlementData & SentFollowupRead & {
  sections?: SentFollowupRead["sections"];
  revisionId?: string | null; revisionVersion?: number | null;
  finance: SettlementData["finance"] & {
    offer?: { id: string; amount: string; currency: string; deadline?: string | null; version?: number | null; snapshot?: Record<string, unknown> | null } | null;
    timezone?: string; verified?: string; balance?: string; canVerify?: boolean; guidedVerificationReady?: boolean;
    historicalPaymentEligible?: boolean; historicalUnsent?: boolean;
    paymentState?: SettlementData["paymentState"]; receipts?: Array<{ id: string; offerRevisionId?: string; source?: string; status?: string; amount?: string; currency?: string; reference?: string; evidenceReference?: string; effectiveAt?: string; createdAt?: string; providerManaged?: boolean }>;
  };
  canOperate: boolean; emailReady: boolean; reminders?: Reminder[];
  sendEvidence?: { currentSend: boolean } | null;
};
type Purpose = "payment" | "move";
const tx = (lang: Lang, es: string, en: string) => lang === "es" ? es : en;
const money = (value?: string | null, currency = "MXN") => value == null || value === "" || !Number.isFinite(Number(value)) ? "—" : `${formatAmount(value, "en-US")} ${currency}`;
const request = async (path: string, body?: Record<string, unknown>) => {
  const response = await fetch(path, { method: body ? "POST" : "GET", credentials: "include", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw Object.assign(new Error([problem?.message || `Request failed (${response.status})`,
      problem?.supportReference ? `Referencia de soporte: ${problem.supportReference}` : ""].filter(Boolean).join(" ")),
      { code: problem?.code });
  }
  return response.json();
};
const humanStatus = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase());

export function SentQuoteFollowup({ quoteId, lang, onOpenFinance, advancedWithoutSending = false, moveContext }: {
  quoteId: string; lang: Lang; onOpenFinance?: () => void; moveContext?: string; advancedWithoutSending?: boolean;
}) {
  const cache = useQueryClient();
  const path = `/api/admin/quotes/${quoteId}/sent-followup`;
  const financePath = `/api/admin/quotes/${quoteId}/finance`;
  const queryKey = [path];
  const [dialog, setDialog] = useState<"payment" | "reminder" | null>(null);
  const [channel, setChannel] = useState<"email" | "manual_whatsapp">("email");
  const [purpose, setPurpose] = useState<Purpose>("payment");
  const [dateInput, setDateInput] = useState("");
  const [evidence, setEvidence] = useState("");
  const [selectedReceiptId, setSelectedReceiptId] = useState("");
  const [openedOfferId, setOpenedOfferId] = useState("");
  const [preview, setPreview] = useState<{ payload: Preview; offerId: string; version: number | null; channel: "email" | "manual_whatsapp"; purpose: Purpose } | null>(null);
  const [error, setError] = useState("");
  const [paymentSetupRequired, setPaymentSetupRequired] = useState(false);
  const [outcome, setOutcome] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const attemptKeys = useRef<Record<string, string>>({});
  const identityRef = useRef("");
  const finance = useQuery<FollowupData>({
    queryKey, queryFn: () => request(path), enabled: !!quoteId, retry: false, refetchOnWindowFocus: false,
    refetchInterval: query => Object.values(query.state.data?.sections || {}).some(section => section?.status === "unavailable") ? false : 15000,
  });
  const data = finance.isError ? undefined : finance.data;
  const offer = data?.finance?.offer;
  const identity = `${quoteId}:${offer?.id || ""}:${offer?.version ?? ""}`;
  identityRef.current = identity;
  const sectionReady = (section: SentFollowupSection) => !!data && (!data.sections || data.sections[section]?.status === "available");
  const financeReady = sectionReady("finance");
  const deliveryReady = sectionReady("delivery");
  const remindersReady = sectionReady("reminders");
  const canVerify = financeReady && data?.finance.canVerify === true;
  const canOperate = data?.canOperate === true;
  const historical = advancedWithoutSending || data?.finance.historicalUnsent === true;
  const contactOnlyReminder = historical || ["confirmed", "partial", "receipt_to_verify", "exception"].includes(data?.paymentState || "");
  const cityTimezone = data?.finance.timezone || undefined;
  const date = (value?: string | null) => formatAppointment(value, { timezone: cityTimezone || "" }, lang);
  const waitingReceipts = (data?.finance.receipts || []).filter(receipt =>
    receipt.offerRevisionId === offer?.id && !receipt.providerManaged &&
    ["bank_transfer", "external_other"].includes(receipt.source || "") && receipt.status === "awaiting_validation");
  // Readiness is advisory. The command checks the actual historical agreement
  // and ledger atomically; an unavailable optional readiness read is not a veto.
  const canMarkPaid = financeReady && canOperate && !!offer && canVerify;
  const refresh = async () => Promise.all([
    cache.invalidateQueries({ queryKey }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/finance`] }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/commercial`] }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/history`] }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
    cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/timeline`] }),
  ]);
  const operation = useMutation({
    mutationFn: (payload: Record<string, unknown>) => request(financePath, payload),
    onSuccess: async result => {
      setError("");
      setDialog(null);
      setDateInput("");
      setEvidence("");
      setOutcome(result.status === "verified"
        ? tx(lang, "Pago total verificado. La reserva sigue pendiente de confirmación.", "Full payment verified. Booking remains a separate action.")
        : tx(lang, "El estado de pago se actualizó.", "Payment status updated."));
      await refresh();
    },
    onError: cause => {
      setError((cause as Error).message);
      setPaymentSetupRequired(["QUOTE_PAYMENT_SETUP_REQUIRED", "QUOTE_ADJUSTMENTS_SETUP_REQUIRED"]
        .includes(String((cause as Error & { code?: string }).code)));
    },
  });
  const ensureKey = (signature: string) => attemptKeys.current[signature] || (attemptKeys.current[signature] = crypto.randomUUID());
  const previewCurrent = !!preview && preview.offerId === offer?.id && preview.version === (offer?.version ?? null)
    && preview.channel === channel && preview.purpose === purpose && !finance.isFetching && !finance.isError;
  useEffect(() => {
    setPreview(null);
    setError("");
    setPaymentSetupRequired(false);
    setOutcome("");
    setDialog(null);
  }, [quoteId]);
  const markPaid = (receiptId?: string) => {
    if (!offer || offer.id !== openedOfferId || !canMarkPaid || finance.isFetching) return;
    let effectiveAt: string | undefined;
    if (dateInput) {
      try { effectiveAt = resolveLocalTime(dateInput, cityTimezone || "", undefined).toISOString(); }
      catch { setError(tx(lang, "La fecha no es válida para la zona horaria de la ciudad.", "Enter a valid date and time for the city timezone.")); return; }
    }
    const fields = { action: "mark_paid", offerRevisionId: offer.id, ...(effectiveAt ? { effectiveAt } : {}), ...(evidence.trim() ? { evidenceReference: evidence.trim() } : {}), ...(receiptId ? { receiptId } : {}) };
    const signature = JSON.stringify(fields);
    operation.mutate({ ...fields, key: ensureKey(signature) });
  };
  const makePreview = async () => {
    if (!offer || !canOperate || !financeReady || !deliveryReady || finance.isFetching) return;
    setPreviewLoading(true);
    setError("");
    const captured = identity;
    try {
      const payload = await request(path, { action: "preview", offerRevisionId: offer.id, channel, purpose }) as Preview;
      if (identityRef.current !== captured) return;
      if (payload.channel !== channel || (!payload.blocked && String(payload.offerVersion ?? "") !== String(offer.version ?? ""))) {
        setError(tx(lang, "La oferta cambió. Actualiza la vista previa.", "The offer changed. Refresh the preview."));
        setPreview(null);
      } else setPreview({ payload, offerId: offer.id, version: offer.version ?? null, channel, purpose });
    } catch (cause) { if (identityRef.current === captured) setError((cause as Error).message); }
    finally { if (identityRef.current === captured) setPreviewLoading(false); }
  };
  const sendReminder = async () => {
    if (!offer || !previewCurrent || !preview?.payload.previewToken || preview.payload.blocked || !canOperate || !remindersReady) return;
    const fields = { action: "reminder", offerRevisionId: offer.id, channel, purpose, previewToken: preview.payload.previewToken };
    const signature = JSON.stringify(fields);
    const whatsappTab = channel === "manual_whatsapp" ? window.open("about:blank", "_blank") : null;
    if (channel === "manual_whatsapp" && !whatsappTab) {
      setError(tx(lang, "Permite ventanas emergentes para abrir WhatsApp.", "Allow pop-ups to open WhatsApp."));
      return;
    }
    if (whatsappTab) whatsappTab.opener = null;
    setDispatching(true); setError("");
    try {
      const queued = await request(path, { ...fields, key: ensureKey(signature) }) as Reminder;
      await refresh();
      if (queued?.id) {
        const dispatched = await request(path, { action: "dispatch", reminderId: queued.id }) as Reminder;
        if (channel === "manual_whatsapp" && whatsappTab) {
          if (dispatched?.manualUrl?.startsWith("https://wa.me/")) whatsappTab.location.replace(dispatched.manualUrl);
          else whatsappTab.close();
        } else if (channel === "email" && dispatched?.status) {
          setOutcome(`${tx(lang, "Estado del correo", "Email status")}: ${humanStatus(dispatched.status)}`);
        }
      } else whatsappTab?.close();
      delete attemptKeys.current[signature];
      setPreview(null); setDialog(null); await refresh();
    } catch (cause) { whatsappTab?.close(); setError((cause as Error).message); await refresh(); }
    finally { setDispatching(false); }
  };
  const resumeReminder = async (reminder: Reminder) => {
    const tab = reminder.channel === "manual_whatsapp" ? window.open("about:blank", "_blank") : null;
    if (reminder.channel === "manual_whatsapp" && !tab) {
      setError(tx(lang, "Permite ventanas emergentes para abrir WhatsApp.", "Allow pop-ups to open WhatsApp."));
      return;
    }
    if (tab) tab.opener = null;
    setDispatching(true); setError("");
    try {
      const result = await request(path, { action: "dispatch", reminderId: reminder.id }) as Reminder;
      if (reminder.channel === "manual_whatsapp") {
        if (tab && result.manualUrl?.startsWith("https://wa.me/")) tab.location.replace(result.manualUrl);
        else tab?.close();
      } else if (result.status) setOutcome(`${tx(lang, "Estado del correo", "Email status")}: ${humanStatus(result.status)}`);
      await refresh();
    } catch (cause) { tab?.close(); setError((cause as Error).message); await refresh(); }
    finally { setDispatching(false); }
  };
  if (finance.isLoading) return <Card className="border-[#4e2069]/20 bg-[#fffdfa]"><CardContent className="space-y-3 p-5" aria-label={tx(lang, "Cargando seguimiento", "Loading follow-up")}><div className="h-5 w-40 animate-pulse rounded bg-[#eee6f0]" /><div className="h-20 animate-pulse rounded-xl bg-[#f7f1f8]" /></CardContent></Card>;
  if (finance.isError || !data) return <Card className="border-amber-200 bg-amber-50"><CardContent className="flex flex-wrap items-center justify-between gap-3 p-5"><p role="alert" className="text-sm">{tx(lang, "No se pudo cargar el estado de pago.", "Payment status could not be loaded.")}</p><Button variant="outline" onClick={() => finance.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{tx(lang, "Reintentar", "Retry")}</Button></CardContent></Card>;
  const move = [((offer?.snapshot?.quote as { fromAddress?: string; toAddress?: string } | undefined)?.fromAddress), ((offer?.snapshot?.quote as { fromAddress?: string; toAddress?: string } | undefined)?.toAddress)].filter(Boolean).join(" → ") || moveContext;
  const reminderAllowed = canOperate && !!offer && financeReady && deliveryReady;
  return <Card id="sent-quote-followup" data-testid="sent-quote-followup" className="overflow-hidden border-[#4e2069]/20 bg-[#fffdfa] shadow-sm">
    <CardHeader className="border-b border-[#4e2069]/10 bg-[#f7f1f8]"><div className="flex flex-wrap items-start justify-between gap-3">
      <div><CardTitle role="heading" aria-level={2} data-testid={historical ? "sent-followup-not-sent" : undefined} className="text-[#24152e]">{historical ? tx(lang, "Avanzada sin enviar", "Advanced without sending") : tx(lang, "Pago y seguimiento", "Payment & follow-up")}</CardTitle>{move && <CardDescription className="mt-1">{move}</CardDescription>}</div>
      {onOpenFinance && <Button variant="outline" size="sm" onClick={onOpenFinance}>{tx(lang, "Ofertas y pagos", "Offers & payments")}</Button>}
    </div></CardHeader>
    <CardContent className="space-y-4 p-4 sm:p-5">
      {!financeReady && <div role="note" className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm"><span>{tx(lang, "El estado de pago no está disponible.", "Payment status is unavailable.")}</span><Button size="sm" variant="outline" onClick={() => finance.refetch()}>{tx(lang, "Reintentar", "Retry")}</Button></div>}
      {data.finance.canVerify === false && (data.finance as { obligationsAvailable?: boolean }).obligationsAvailable === false && <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">{tx(lang, "El historial de ajustes no se puede verificar. Consulta Ofertas y pagos para ver la referencia de soporte; completar la configuración requiere soporte.", "Adjustment history cannot be verified. Open Offers & payments for the support reference; support must complete setup.")}</p>}
      <SentQuoteSettlement quoteId={quoteId} lang={lang} data={data} refresh={refresh} onOpenFinance={onOpenFinance} sendVerified={!historical && data.sendEvidence?.currentSend === true} historical={historical} />
      <div className="flex flex-wrap gap-2">
        <Button data-testid="mark-paid-open" disabled={!canMarkPaid || finance.isFetching || data.paymentState === "confirmed"} onClick={() => { setError(""); setEvidence(""); setDateInput(""); setOpenedOfferId(offer?.id || ""); setSelectedReceiptId(waitingReceipts[0]?.id || ""); setDialog("payment"); }}>
          <CheckCircle2 className="mr-2 h-4 w-4" />{waitingReceipts.length ? tx(lang, "Verificar pago", "Verify payment") : tx(lang, "Marcar como pagada", "Mark as paid")}
        </Button>
        <Button variant="outline" disabled={!reminderAllowed || finance.isFetching} onClick={() => { setPurpose(contactOnlyReminder ? "move" : "payment"); setPreview(null); setError(""); setDialog("reminder"); }}>{tx(lang, "Enviar recordatorio", "Send reminder")}</Button>
        {canOperate && <LossClosureControl quoteId={quoteId} lang={lang} reference={data.quoteNumber || undefined} compact advisory />}
      </div>
      {!canOperate && <p className="text-sm text-muted-foreground">{tx(lang, "No tienes permiso para cambiar pagos o enviar recordatorios.", "You do not have permission to change payment status or send reminders.")}</p>}
      {outcome && <p role="status" className="text-sm text-[#28513b]">{outcome}</p>}
      {!!data.reminders?.length && <details className="rounded-lg border border-[#e5dfe8] p-3">
        <summary className="cursor-pointer text-sm font-medium">{tx(lang, "Recordatorios anteriores", "Previous reminders")} · {humanStatus(data.reminders[0].status)}</summary>
        <ul className="mt-2 space-y-2">{data.reminders.map(reminder => <li key={reminder.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm"><span>{reminder.channel === "email" ? "Email" : "WhatsApp"} · {date(reminder.createdAt)}</span><div className="flex items-center gap-2"><Badge variant="outline">{humanStatus(reminder.status)}</Badge>{canOperate && reminder.offerRevisionId === offer?.id && ["queued", "manual_share_only"].includes(reminder.status) && <Button size="sm" variant="outline" disabled={dispatching || !remindersReady} onClick={() => void resumeReminder(reminder)}>{reminder.channel === "manual_whatsapp" ? tx(lang, "Abrir WhatsApp", "Open WhatsApp") : tx(lang, "Continuar envío", "Continue send")}</Button>}</div></li>)}</ul>
      </details>}
    </CardContent>
    <Dialog open={dialog === "payment"} onOpenChange={open => { if (!open && !operation.isPending) { setDialog(null); setError(""); } }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{tx(lang, "Confirmar pago recibido", "Confirm payment received")}</DialogTitle><DialogDescription>{tx(lang, "Se registrará el pago total de la oferta vigente. La reserva se confirma por separado.", "This records full payment for the current offer. Booking is confirmed separately.")}</DialogDescription></DialogHeader>
        {offer && <div className="space-y-4">
          <div className="rounded-lg bg-[#f7f1f8] p-3"><p className="text-xs text-[#6d6075]">{tx(lang, "Importe y moneda de la oferta vigente", "Current offer amount and currency")}</p><p className="mt-1 text-lg font-semibold text-[#351d3d]">{money(offer.amount, offer.currency)}</p></div>
          {waitingReceipts.length > 0 && <div className="space-y-2"><Label htmlFor={`existing-receipt-${quoteId}`}>{tx(lang, "Comprobante pendiente", "Receipt awaiting validation")}</Label><PlatformSelect id={`existing-receipt-${quoteId}`} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={selectedReceiptId} onChange={event => setSelectedReceiptId(event.target.value)}>
            <option value="">{tx(lang, "Pago externo nuevo", "New external payment")}</option>{waitingReceipts.map(row => <option key={row.id} value={row.id}>{money(row.amount, row.currency)} · {date(row.effectiveAt || row.createdAt)}</option>)}
          </PlatformSelect></div>}
          <div className="space-y-2"><Label htmlFor={`payment-date-${quoteId}`}>{tx(lang, "Fecha del pago (opcional)", "Payment date (optional)")} · {data.finance.timezone || tx(lang, "zona de la ciudad", "city timezone")}</Label><Input id={`payment-date-${quoteId}`} type="datetime-local" value={dateInput} onChange={event => setDateInput(event.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor={`payment-evidence-${quoteId}`}>{tx(lang, "Comprobante o referencia (opcional)", "Evidence or reference (optional)")}</Label><Input id={`payment-evidence-${quoteId}`} value={evidence} maxLength={500} onChange={event => setEvidence(event.target.value)} placeholder={tx(lang, "Referencia de transferencia o nota", "Transfer reference or note")} /></div>
          {error && <p role="alert" className="rounded-md border border-[#e6b4ac] bg-[#fff3f0] p-2 text-sm text-[#8e352c]">{error}</p>}
          {paymentSetupRequired && <Button variant="outline" disabled={finance.isFetching} onClick={async () => {
            const result = await finance.refetch();
            if (result.isSuccess) { setPaymentSetupRequired(false); setError(""); }
          }}>{tx(lang, "Verificar configuración", "Check setup")}</Button>}
          <Button data-testid="mark-paid-submit" disabled={paymentSetupRequired || !canMarkPaid || offer.id !== openedOfferId || operation.isPending || finance.isFetching} onClick={() => {
            markPaid(selectedReceiptId || undefined);
          }}>{operation.isPending ? tx(lang, "Guardando…", "Saving…") : tx(lang, "Confirmar pago recibido", "Confirm payment received")}</Button>
        </div>}
      </DialogContent>
    </Dialog>
    <Dialog open={dialog === "reminder"} onOpenChange={open => { if (!open && !dispatching) { setDialog(null); setPreview(null); setError(""); } }}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader><DialogTitle>{tx(lang, "Enviar recordatorio", "Send reminder")}</DialogTitle><DialogDescription>{tx(lang, "Revisa el mensaje y el destinatario antes de continuar.", "Review the message and recipient before continuing.")}</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <Label>{tx(lang, "Motivo", "Purpose")}</Label>
          <PlatformSelect aria-label={tx(lang, "Motivo del recordatorio", "Reminder purpose")} value={purpose} disabled={contactOnlyReminder || dispatching} onChange={event => { setPurpose(event.target.value as Purpose); setPreview(null); }}>
            <option value="payment" disabled={contactOnlyReminder}>{tx(lang, "Pago", "Payment")}</option><option value="move">{tx(lang, "Mudanza", "Move")}</option>
          </PlatformSelect>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex-1"><Label htmlFor={`sent-reminder-channel-${quoteId}`}>{tx(lang, "Canal", "Channel")}</Label><PlatformSelect id={`sent-reminder-channel-${quoteId}`} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={channel} onChange={event => { setChannel(event.target.value as "email" | "manual_whatsapp"); setPreview(null); }}><option value="email">Email</option><option value="manual_whatsapp">WhatsApp</option></PlatformSelect></div>
            <Button variant="outline" disabled={!reminderAllowed || previewLoading || finance.isFetching} onClick={makePreview}>{previewLoading ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}{tx(lang, "Vista previa", "Preview")}</Button>
          </div>
          {preview && previewCurrent && <div className="space-y-3 rounded-lg border border-[#d9d0df] bg-[#fbf9fc] p-3" data-testid="sent-followup-preview">
            {preview.payload.blocked ? <p role="alert" className="text-sm text-destructive">{typeof preview.payload.blocked === "string" ? preview.payload.blocked : preview.payload.notice}</p> : <>
              <p className="text-xs text-[#6d6075]">{tx(lang, "Destinatario", "Recipient")}</p><p className="break-all text-sm">{preview.payload.recipient || "—"}</p>
              {preview.payload.subject && <p className="text-sm font-medium">{preview.payload.subject}</p>}
              <div className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-white p-3 text-sm">{preview.payload.body}</div>
              {preview.payload.expiresAt && <p className="text-xs text-[#6d6075]">{tx(lang, "Vigente hasta", "Expires")}: {date(preview.payload.expiresAt)}</p>}
              {channel === "manual_whatsapp" && <p className="text-xs text-[#6d6075]">{tx(lang, "Al abrir WhatsApp, el envío todavía no queda confirmado.", "Opening WhatsApp does not confirm that the message was sent.")}</p>}
              <Button disabled={!preview.payload.previewToken || dispatching || !remindersReady || !!preview.payload.blocked || channel === "email" && !data.emailReady} onClick={sendReminder}>{channel === "email" ? <Mail className="mr-2 h-4 w-4" /> : <MessageCircle className="mr-2 h-4 w-4" />}{channel === "email" ? tx(lang, "Enviar correo", "Send email") : tx(lang, "Abrir WhatsApp", "Open WhatsApp")}</Button>
            </>}
          </div>}
          {error && <p role="alert" className="rounded-md border border-[#e6b4ac] bg-[#fff3f0] p-2 text-sm text-[#8e352c]">{error}</p>}
          {!deliveryReady && <p className="text-xs text-muted-foreground">{tx(lang, "La información de envío aún no está disponible.", "Send details are currently unavailable.")}</p>}
        </div>
      </DialogContent>
    </Dialog>
  </Card>;
}

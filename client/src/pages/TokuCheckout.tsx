import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { presentationNumberFormatter } from "@shared/numberPresentation";
import { AlertCircle, ArrowRight, CheckCircle2, CreditCard, ExternalLink, Loader2, ShieldCheck } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTranslation } from "react-i18next";
import { useParams } from "wouter";

type PublicCheckout = {
  concept: string;
  amount: string;
  currency: string;
  status: string;
  dryRun: boolean;
  canPay: boolean;
  hostedPath?: string;
  card?: { organizationId: string; checkoutSessionId: string };
};
type CheckoutSessionInput = { organizationId: string; checkoutSessionId: string; expirationDate: string; customerName: string };
type TokuCheckoutFormInstance = {
  processCheckoutSession: (data: CheckoutSessionInput) => unknown;
  unmount?: () => void;
  destroy?: () => void;
};
type TokuCheckoutFormOptions = {
  environment: "PROD";
  panDivId: string;
  cvvDivId: string;
  organizationId: string;
  onSuccess: () => void;
  onError: () => void;
};
type TokuCheckoutFormConstructor = new (options: TokuCheckoutFormOptions) => TokuCheckoutFormInstance;
declare global {
  interface Window { TokuCheckoutForm?: TokuCheckoutFormConstructor; }
}
const SCRIPT_URL = "https://storage.googleapis.com/toku-embedded-portal/checkout-form.min.js";
function publicStatusLabel(status: string, lang: "en" | "es") {
  const labels = {
    en: { paid: "Paid", completed: "Payment received; awaiting secure confirmation", successful: "Payment received; awaiting secure confirmation", succeeded: "Payment received; awaiting secure confirmation", pending: "Pending verification", processing: "Processing", requested: "Requested", open: "Awaiting payment", expired: "Expired", voided: "Unavailable", failed: "Not completed", declined: "Not completed", superseded: "Unavailable" },
    es: { paid: "Pagado", completed: "Pago recibido; espera la confirmación segura", successful: "Pago recibido; espera la confirmación segura", succeeded: "Pago recibido; espera la confirmación segura", pending: "Pendiente de verificación", processing: "En proceso", requested: "Solicitado", open: "Pendiente de pago", expired: "Vencido", voided: "No disponible", failed: "No completado", declined: "No completado", superseded: "No disponible" },
  } as const;
  const normalized = status.toLowerCase();
  return labels[lang][normalized as keyof typeof labels.en] || (lang === "es" ? "Estado del pago pendiente de verificación" : "Payment status pending verification");
}

export default function TokuCheckout() {
  const { token } = useParams<{ token: string }>();
  const { i18n } = useTranslation();
  const lang = i18n.language === "es" ? "es" : "en";
  const copy = lang === "es" ? {
    brand: "Ruku Move", label: "PAGO SEGURO", title: "Completa tu pago", loading: "Preparando el pago…",
    retry: "Intentar de nuevo", expired: "Este enlace ya no está disponible", expiredCopy: "Solicita un nuevo enlace al equipo de Ruku Move.",
    blocked: "El pago no está disponible en este momento", blockedCopy: "Este enlace está en modo de simulación o la sesión no está habilitada para cobrar.",
    amount: "Total a pagar", concept: "Concepto", pending: "Pago en verificación", pendingCopy: "Tu pago aún no se ha confirmado. Esta página se actualizará al recibir la confirmación segura.",
    paid: "Pago confirmado", failed: "No se pudo completar el pago", status: "Estado", hosted: "Continuar al pago seguro", cardTitle: "Pago con tarjeta",
    cardInfo: "Los datos de tarjeta se capturan directamente en campos seguros de Toku. Ruku Move no recibe ni almacena el número de tarjeta ni el código de seguridad.",
    name: "Nombre del titular", expiration: "Vencimiento (MM/AA)", cardNumber: "Número de tarjeta", cvv: "Código de seguridad",
    process: "Procesar pago", processing: "Procesando…", cardUnavailable: "El formulario seguro no está disponible. Usa el pago alojado seguro o intenta más tarde.",
    safeAlternative: "Abrir pago alojado", failedLoad: "No pudimos encontrar este enlace de pago.", reload: "Volver a cargar",
    dryRun: "Enlace de simulación", noMethods: "No es posible iniciar el pago con este enlace.", badHosted: "La alternativa de pago seguro no está disponible.",
    backBrand: "Ruku Move · Pagos seguros", noRedirect: "No cierres esta página mientras verificamos el estado.",
  } : {
    brand: "Ruku Move", label: "SECURE PAYMENT", title: "Complete your payment", loading: "Preparing your payment…",
    retry: "Try again", expired: "This link is no longer available", expiredCopy: "Request a new payment link from the Ruku Move team.",
    blocked: "Payment is unavailable right now", blockedCopy: "This link is in simulation mode or its checkout session is not authorized to accept payment.",
    amount: "Total due", concept: "For", pending: "Payment verification in progress", pendingCopy: "Your payment has not been confirmed yet. This page will update after secure confirmation.",
    paid: "Payment confirmed", failed: "Payment could not be completed", status: "Status", hosted: "Continue to secure payment", cardTitle: "Pay by card",
    cardInfo: "Card details are entered directly into secure Toku fields. Ruku Move never receives or stores your card number or security code.",
    name: "Cardholder name", expiration: "Expiry (MM/YY)", cardNumber: "Card number", cvv: "Security code",
    process: "Process payment", processing: "Processing…", cardUnavailable: "The secure form is unavailable. Use hosted checkout or try again later.",
    safeAlternative: "Open secure hosted checkout", failedLoad: "We could not find this payment link.", reload: "Reload",
    dryRun: "Simulation link", noMethods: "Payment cannot be started from this link.", badHosted: "The secure payment alternative is unavailable.",
    backBrand: "Ruku Move · Secure payments", noRedirect: "Keep this page open while we verify the payment status.",
  };
  const [data, setData] = useState<PublicCheckout | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [scriptReady, setScriptReady] = useState(false);
  const [scriptFailed, setScriptFailed] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [formError, setFormError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [expirationDate, setExpirationDate] = useState("");
  const checkoutFormRef = useRef<TokuCheckoutFormInstance | null>(null);
  const checkoutInFlightRef = useRef(false);

  const fetchStatus = useCallback(async (silent = false) => {
    if (!token) return;
    if (!silent) { setLoading(true); setError(""); }
    try {
      const response = await fetch(`/api/public/toku/${encodeURIComponent(token)}`, {
        credentials: "include", cache: "no-store", headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
      });
      if (!response.ok) throw new Error("not-found");
      const payload = await response.json() as PublicCheckout;
      setData(payload);
      setError("");
    } catch {
      if (!silent) setError(copy.failedLoad);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [copy.failedLoad, token]);

  const normalizedStatus = (data?.status || "").toLowerCase();
  const isPaid = normalizedStatus === "paid";
  const expired = /expired|void|cancel|superseded/i.test(normalizedStatus);
  const sessionCompleteAwaitingWebhook = /^(completed|successful|succeeded|success|pending|processing|requested)$/i.test(normalizedStatus);
  const canStart = !!data?.canPay && !data.dryRun && !expired && !isPaid && !sessionCompleteAwaitingWebhook;

  useEffect(() => { void fetchStatus(); }, [fetchStatus]);
  useEffect(() => {
    if (!data?.card || !data.canPay || data.dryRun || isPaid || expired || sessionCompleteAwaitingWebhook) {
      setScriptReady(false);
      setScriptFailed(false);
      return;
    }
    let script = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_URL}"]`);
    const loaded = () => setScriptReady(!!window.TokuCheckoutForm);
    const failed = () => setScriptFailed(true);
    if (window.TokuCheckoutForm) { setScriptReady(true); return; }
    if (!script) {
      script = document.createElement("script");
      script.src = SCRIPT_URL;
      script.async = true;
      script.crossOrigin = "anonymous";
      script.dataset.tokuCheckout = "true";
      document.head.appendChild(script);
    }
    script.addEventListener("load", loaded);
    script.addEventListener("error", failed);
    return () => {
      script?.removeEventListener("load", loaded);
      script?.removeEventListener("error", failed);
    };
  }, [data?.card, data?.canPay, data?.dryRun, scriptReady, isPaid, expired, sessionCompleteAwaitingWebhook]);

  useEffect(() => {
    if (!canStart || !data?.card || !scriptReady || !window.TokuCheckoutForm) return;
    try {
      const form = new window.TokuCheckoutForm({
        environment: "PROD",
        panDivId: "toku-pan",
        cvvDivId: "toku-cvv",
        organizationId: data.card.organizationId,
        onSuccess: () => {
          setSubmitted(true);
          void fetchStatus(true);
        },
        onError: () => setFormError(copy.cardUnavailable),
      });
      checkoutFormRef.current = form;
      setScriptFailed(false);
    } catch {
      checkoutFormRef.current = null;
      setScriptFailed(true);
    }
    return () => {
      const mountedForm = checkoutFormRef.current;
      checkoutFormRef.current = null;
      try { mountedForm?.unmount?.(); } catch { /* Provider fields are isolated from application state. */ }
      try { mountedForm?.destroy?.(); } catch { /* Best-effort provider iframe teardown. */ }
    };
  }, [canStart, data?.card?.organizationId, scriptReady, fetchStatus, copy.cardUnavailable]);

  useEffect(() => {
    if (!data || normalizedStatus === "paid" || /expired|void|cancel|superseded/i.test(normalizedStatus)) return;
    const timer = window.setInterval(() => { void fetchStatus(true); }, 5000);
    return () => window.clearInterval(timer);
  }, [data, fetchStatus, normalizedStatus]);

  const safeHostedPath = useMemo(() => {
    const path = data?.hostedPath;
    if (!data?.canPay || !path || !path.startsWith(`/api/public/toku/${encodeURIComponent(token || "")}/hosted`) || path.startsWith("//")) return "";
    return path;
  }, [data?.canPay, data?.hostedPath, token]);
  const processCard = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (checkoutInFlightRef.current || submitted) return;
    setFormError("");
    const checkoutForm = checkoutFormRef.current;
    if (!data?.card || !checkoutForm || !canStart) {
      setFormError(copy.cardUnavailable);
      return;
    }
    if (!customerName.trim() || !/^(0[1-9]|1[0-2])\/\d{2}$/.test(expirationDate)) {
      setFormError(lang === "es" ? "Ingresa el nombre y vencimiento en formato MM/AA." : "Enter the cardholder name and expiry in MM/YY format.");
      return;
    }
    checkoutInFlightRef.current = true;
    setProcessing(true);
    try {
      await checkoutForm.processCheckoutSession({
        organizationId: data.card.organizationId,
        checkoutSessionId: data.card.checkoutSessionId,
        expirationDate,
        customerName: customerName.trim(),
      });
      setSubmitted(true);
      await fetchStatus(true);
    } catch {
      setFormError(copy.cardUnavailable);
    } finally {
      checkoutInFlightRef.current = false;
      setProcessing(false);
    }
  };
  const openHosted = () => {
    if (!safeHostedPath) { setFormError(copy.badHosted); return; }
    window.location.assign(safeHostedPath);
  };

  return <main className="min-h-[100dvh] bg-[#f4eff7] px-4 py-6 text-[#24152e] sm:px-6 sm:py-10">
    <div className="mx-auto w-full max-w-2xl">
      <header className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#4e2069] text-sm font-bold text-[#fbf9f6]">R</span><span className="font-semibold tracking-tight">{copy.brand}</span></div>
        <Badge variant="outline" className="border-[#cfc2d8] bg-[#fbf9f6] text-[#4e2069]"><ShieldCheck className="mr-1.5 h-3.5 w-3.5"/>{copy.label}</Badge>
      </header>
      <section className="overflow-hidden rounded-2xl border border-[#d9d0df] bg-[#fbf9f6] shadow-[0_22px_70px_rgba(53,30,64,.09)]">
        <div className="h-1.5 bg-[#ff6c00]"/>
        <div className="p-5 sm:p-8">
          {loading ? <div aria-label={copy.loading} className="space-y-5"><div className="workspace-skeleton h-7 w-52"/><div className="workspace-skeleton h-5 w-full"/><div className="workspace-skeleton h-24 w-full"/><div className="workspace-skeleton h-12 w-full"/></div>
          : error ? <div className="py-8 text-center"><AlertCircle className="mx-auto h-9 w-9 text-[#a52b3b]"/><h1 className="mt-4 text-xl font-semibold">{copy.failedLoad}</h1><Button onClick={() => void fetchStatus()} className="mt-5">{copy.reload}</Button></div>
          : data && <div className="space-y-6">
            <div>
              <div className="text-xs font-bold uppercase tracking-[.18em] text-[#6d6075]">{copy.label}</div>
              <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">{copy.title}</h1>
            </div>
            {data.dryRun && <Alert className="border-amber-300 bg-amber-50 text-amber-950"><AlertCircle className="h-4 w-4"/><AlertDescription>{copy.blockedCopy} {copy.dryRun}.</AlertDescription></Alert>}
            {expired ? <Alert className="border-stone-300 bg-stone-100 text-stone-800"><AlertCircle className="h-4 w-4"/><AlertDescription><strong>{copy.expired}.</strong> {copy.expiredCopy}</AlertDescription></Alert>
            : isPaid ? <Alert className="border-emerald-300 bg-emerald-50 text-emerald-900"><CheckCircle2 className="h-4 w-4"/><AlertDescription><strong>{copy.paid}.</strong> {copy.status}: {publicStatusLabel(data.status, lang)}</AlertDescription></Alert>
            : submitted || sessionCompleteAwaitingWebhook ? <Alert className="border-amber-300 bg-amber-50 text-amber-950"><AlertCircle className="h-4 w-4"/><AlertDescription><strong>{copy.pending}.</strong> {copy.pendingCopy} {copy.noRedirect}</AlertDescription></Alert>
            : null}
            <div className="rounded-xl border border-[#d9d0df] bg-white/70 p-4 sm:p-5">
              <div className="text-xs font-semibold uppercase tracking-wide text-[#6d6075]">{copy.concept}</div>
              <div className="mt-1 text-lg font-semibold leading-6">{data.concept}</div>
              <div className="mt-4 flex items-end justify-between gap-3 border-t border-[#e8e0eb] pt-4"><span className="text-sm text-[#6d6075]">{copy.amount}</span><span className="font-mono text-3xl font-bold tracking-tight">{presentationNumberFormatter(lang, { style: "currency", currency: data.currency, minimumFractionDigits: 2 }).format(data.amount)}</span></div>
            </div>
            {!expired && !isPaid && !sessionCompleteAwaitingWebhook && !data.dryRun && !data.canPay && <Alert className="border-amber-300 bg-amber-50 text-amber-950"><AlertCircle className="h-4 w-4"/><AlertDescription><strong>{copy.blocked}.</strong> {copy.blockedCopy} {copy.status}: {publicStatusLabel(data.status, lang)}</AlertDescription></Alert>}
            {canStart && <div className="space-y-5">
              {data.card && <div className="rounded-xl border border-[#d9d0df] p-4 sm:p-5">
                <div className="mb-4 flex items-center gap-2"><CreditCard className="h-4 w-4 text-[#4e2069]"/><h2 className="font-semibold">{copy.cardTitle}</h2></div>
                <p className="mb-4 text-xs leading-5 text-[#6d6075]">{copy.cardInfo}</p>
                {scriptFailed && <Alert variant="destructive" className="mb-4"><AlertCircle className="h-4 w-4"/><AlertDescription>{copy.cardUnavailable}</AlertDescription></Alert>}
                <form onSubmit={processCard} className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1"><label htmlFor="toku-cardholder" className="text-sm font-medium">{copy.name}</label><Input id="toku-cardholder" autoComplete="cc-name" value={customerName} onChange={(event) => setCustomerName(event.target.value)} disabled={!scriptReady || processing || submitted}/></div>
                    <div className="space-y-1"><label htmlFor="toku-expiration" className="text-sm font-medium">{copy.expiration}</label><Input id="toku-expiration" autoComplete="cc-exp" inputMode="numeric" placeholder="MM/AA" value={expirationDate} onChange={(event) => setExpirationDate(event.target.value.replace(/[^\d/]/g, "").slice(0, 5))} disabled={!scriptReady || processing || submitted}/></div>
                  </div>
                    <div className="space-y-1"><div className="text-sm font-medium">{copy.cardNumber}</div><div id="toku-pan" className="min-h-11 rounded-md border border-input bg-white px-3 py-2" aria-label={copy.cardNumber}/></div>
                  <div className="max-w-[220px] space-y-1"><div className="text-sm font-medium">{copy.cvv}</div><div id="toku-cvv" className="min-h-11 rounded-md border border-input bg-white px-3 py-2" aria-label={copy.cvv}/></div>
                  {formError && <Alert variant="destructive"><AlertCircle className="h-4 w-4"/><AlertDescription>{formError}</AlertDescription></Alert>}
                  <Button type="submit" disabled={!scriptReady || processing || submitted} className="w-full bg-[#ff6c00] text-[#24152e] hover:bg-[#eb6400]">{processing ? <Loader2 className="mr-2 h-4 w-4 animate-spin"/> : <CreditCard className="mr-2 h-4 w-4"/>}{processing ? copy.processing : copy.process}</Button>
                  {!scriptReady && !scriptFailed && <p className="text-center text-xs text-muted-foreground">{copy.loading}</p>}
                </form>
              </div>}
              {safeHostedPath && <div className="space-y-2"><Button onClick={openHosted} variant={data.card ? "outline" : "default"} className={`w-full ${data.card ? "" : "bg-[#ff6c00] text-[#24152e] hover:bg-[#eb6400]"}`}>{data.card ? <ExternalLink className="mr-2 h-4 w-4"/> : <ArrowRight className="mr-2 h-4 w-4"/>}{data.card ? copy.safeAlternative : copy.hosted}</Button>{!data.card && <p className="text-center text-xs text-[#6d6075]">{copy.cardInfo}</p>}</div>}
              {data.card && !safeHostedPath && scriptFailed && <p className="text-sm text-[#a52b3b]">{copy.cardUnavailable}</p>}
            </div>}
            {!isPaid && !expired && <div className="flex items-center justify-center gap-2 border-t border-[#e8e0eb] pt-4 text-xs text-[#6d6075]"><ShieldCheck className="h-4 w-4"/>{copy.pendingCopy}</div>}
          </div>}
        </div>
      </section>
      <footer className="mt-5 text-center text-xs text-[#6d6075]">{copy.backBrand}</footer>
    </div>
  </main>;
}

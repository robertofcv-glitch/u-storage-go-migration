import { useCallback, useEffect, useState } from "react";
import { presentationNumberFormatter } from "@shared/numberPresentation";
import { AlertCircle, ArrowRight, CheckCircle2, ExternalLink, ShieldCheck } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useTranslation } from "react-i18next";
import { useParams } from "wouter";

type PublicCheckout = {
  concept: string;
  amount: string;
  currency: string;
  status: string;
  dryRun: boolean;
  canPay: boolean;
};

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
    expired: "Este enlace ya no está disponible", expiredCopy: "Solicita un nuevo enlace al equipo de Ruku Move.",
    blocked: "El pago no está disponible en este momento", blockedCopy: "Este enlace está en modo de simulación o la sesión no está habilitada para cobrar.",
    amount: "Total a pagar", concept: "Concepto", status: "Estado", pending: "Pago en verificación", pendingCopy: "Tu pago aún no se ha confirmado. Esta página mostrará el estado cuando llegue la confirmación segura.",
    paid: "Pago confirmado", failed: "No se pudo encontrar este enlace de pago.", reload: "Volver a cargar",
    dryRun: "Enlace de simulación", hosted: "Continuar al pago seguro", backBrand: "Ruku Move · Pagos seguros",
    returned: "Regresaste del pago alojado. Estamos consultando el estado seguro del enlace.",
  } : {
    brand: "Ruku Move", label: "PAGO SEGURO", title: "Completa tu pago", loading: "Preparing your payment…",
    expired: "This link is no longer available", expiredCopy: "Request a new payment link from the Ruku Move team.",
    blocked: "Payment is unavailable right now", blockedCopy: "This link is in simulation mode or its checkout session is not authorized to accept payment.",
    amount: "Total due", concept: "For", status: "Status", pending: "Payment verification in progress", pendingCopy: "Your payment has not been confirmed yet. This page will show the status after secure confirmation.",
    paid: "Payment confirmed", failed: "We could not find this payment link.", reload: "Reload",
    dryRun: "Simulation link", hosted: "Continue to secure payment", backBrand: "Ruku Move · Secure payments",
    returned: "You returned from hosted checkout. We are checking the link’s verified status.",
  };
  const [data, setData] = useState<PublicCheckout | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [redirecting, setRedirecting] = useState(false);
  const returnedFromHosted = new URLSearchParams(window.location.search).has("result");

  const fetchStatus = useCallback(async (silent = false) => {
    if (!token) return;
    if (!silent) { setLoading(true); setError(""); }
    try {
      const response = await fetch(`/api/public/toku/${encodeURIComponent(token)}`, {
        credentials: "include", cache: "no-store", headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
      });
      if (!response.ok) throw new Error("not-found");
      setData(await response.json() as PublicCheckout);
      setError("");
    } catch {
      if (!silent) setError(copy.failed);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [copy.failed, token]);

  useEffect(() => { void fetchStatus(); }, [fetchStatus]);
  const normalizedStatus = (data?.status || "").toLowerCase();
  const isPaid = normalizedStatus === "paid";
  const expired = /expired|void|cancel|superseded/i.test(normalizedStatus);
  const sessionCompleteAwaitingWebhook = /^(completed|successful|succeeded|success|pending|processing|requested)$/i.test(normalizedStatus);
  const canStart = !!data?.canPay && !data.dryRun && !expired && !isPaid && !sessionCompleteAwaitingWebhook;

  useEffect(() => {
    if (!data || isPaid || expired) return;
    const timer = window.setInterval(() => { void fetchStatus(true); }, 5000);
    return () => window.clearInterval(timer);
  }, [data, fetchStatus, isPaid, expired]);

  const openHosted = () => {
    if (!canStart || !token || redirecting) return;
    setRedirecting(true);
    window.location.assign(`/api/public/toku/${encodeURIComponent(token)}/hosted`);
  };
  useEffect(() => {
    if (!canStart || !token || returnedFromHosted || redirecting) return;
    setRedirecting(true);
    // The server rechecks payable state and the exact provider URL allowlist.
    // On a checkout return, remain here instead of sending the customer in a loop.
    window.location.replace(`/api/public/toku/${encodeURIComponent(token)}/hosted`);
  }, [canStart, token, returnedFromHosted, redirecting]);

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
          : error ? <div className="py-8 text-center"><AlertCircle className="mx-auto h-9 w-9 text-[#a52b3b]"/><h1 className="mt-4 text-xl font-semibold">{copy.failed}</h1><Button onClick={() => void fetchStatus()} className="mt-5">{copy.reload}</Button></div>
          : data && <div className="space-y-6">
            <div><div className="text-xs font-bold uppercase tracking-[.18em] text-[#6d6075]">{copy.label}</div><h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">{copy.title}</h1></div>
            {data.dryRun && <Alert className="border-amber-300 bg-amber-50 text-amber-950"><AlertCircle className="h-4 w-4"/><AlertDescription>{copy.blockedCopy} {copy.dryRun}.</AlertDescription></Alert>}
            {returnedFromHosted && !isPaid && !expired && <Alert className="border-amber-300 bg-amber-50 text-amber-950"><AlertCircle className="h-4 w-4"/><AlertDescription>{copy.returned}</AlertDescription></Alert>}
            {expired ? <Alert className="border-stone-300 bg-stone-100 text-stone-800"><AlertCircle className="h-4 w-4"/><AlertDescription><strong>{copy.expired}.</strong> {copy.expiredCopy}</AlertDescription></Alert>
            : isPaid ? <Alert className="border-emerald-300 bg-emerald-50 text-emerald-900"><CheckCircle2 className="h-4 w-4"/><AlertDescription><strong>{copy.paid}.</strong> {publicStatusLabel(data.status, lang)}</AlertDescription></Alert>
            : sessionCompleteAwaitingWebhook ? <Alert className="border-amber-300 bg-amber-50 text-amber-950"><AlertCircle className="h-4 w-4"/><AlertDescription><strong>{copy.pending}.</strong> {copy.pendingCopy}</AlertDescription></Alert>
            : null}
            <div className="rounded-xl border border-[#d9d0df] bg-white/70 p-4 sm:p-5">
              <div className="text-xs font-semibold uppercase tracking-wide text-[#6d6075]">{copy.concept}</div>
              <div className="mt-1 text-lg font-semibold leading-6">{data.concept}</div>
              <div className="mt-4 flex items-end justify-between gap-3 border-t border-[#e8e0eb] pt-4"><span className="text-sm text-[#6d6075]">{copy.amount}</span><span className="font-mono text-3xl font-bold tracking-tight">{presentationNumberFormatter(lang, { style: "currency", currency: data.currency, minimumFractionDigits: 2 }).format(data.amount)}</span></div>
            </div>
            {!expired && !isPaid && !sessionCompleteAwaitingWebhook && !data.dryRun && !data.canPay && <Alert className="border-amber-300 bg-amber-50 text-amber-950"><AlertCircle className="h-4 w-4"/><AlertDescription><strong>{copy.blocked}.</strong> {copy.blockedCopy} {copy.status}: {publicStatusLabel(data.status, lang)}</AlertDescription></Alert>}
            {canStart && <Button onClick={openHosted} disabled={redirecting} className="w-full bg-[#ff6c00] text-[#24152e] hover:bg-[#eb6400]">
              {redirecting ? <ExternalLink className="mr-2 h-4 w-4"/> : <ArrowRight className="mr-2 h-4 w-4"/>}{copy.hosted}
            </Button>}
            {!isPaid && !expired && <div className="flex items-center justify-center gap-2 border-t border-[#e8e0eb] pt-4 text-xs text-[#6d6075]"><ShieldCheck className="h-4 w-4"/>{copy.pendingCopy}</div>}
          </div>}
        </div>
      </section>
      <footer className="mt-5 text-center text-xs text-[#6d6075]">{copy.backBrand}</footer>
    </div>
  </main>;
}

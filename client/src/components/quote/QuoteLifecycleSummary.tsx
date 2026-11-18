import { useEffect, useRef, useState } from "react";
import { COMMERCIAL_GROUP_LABELS, COMMERCIAL_LABELS, commercialGroup, type CommercialState } from "@shared/quoteLifecycle";

type QuoteLifecycleSummaryProps = {
  lang: "es" | "en";
  stage: CommercialState;
  /** Placed in Enviada administratively: no email, delivery, payment or acceptance evidence. */
  advancedWithoutSending?: boolean;
  verification: "verified" | "loading" | "error";
  reference: string;
  customer: string;
  owner: string;
  amount: string;
  amountLabel?: string;
  sourcing?: string;
  deadline: string;
  deadlineOverdue: boolean;
  nextAction: string;
};

const linearStages = ["submitted_new", "under_review", "sent", "closed"] as const;

export function QuoteLifecycleSummary({
  lang,
  stage,
  advancedWithoutSending = false,
  verification,
  reference,
  customer,
  owner,
  amount,
  amountLabel,
  sourcing,
  deadline,
  deadlineOverdue,
  nextAction,
}: QuoteLifecycleSummaryProps) {
  const summaryRef = useRef<HTMLElement>(null);
  const [canStick, setCanStick] = useState(false);
  useEffect(() => {
    const element = summaryRef.current;
    if (!element) return;
    // Keep the full summary available without trapping long identities or
    // taking over short/mobile viewports. ResizeObserver also handles wrapping.
    const measure = () => setCanStick(window.innerWidth >= 1024
      && element.getBoundingClientRect().height <= Math.min(250, window.innerHeight * 0.3));
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("resize", measure);
    measure();
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, []);
  const isSpanish = lang === "es";
  const group = commercialGroup(stage);
  const currentIndex = verification === "verified"
    ? linearStages.indexOf(group as (typeof linearStages)[number]) : -1;
  const canShowProgress = currentIndex >= 0;
  const showNotSent = advancedWithoutSending && verification === "verified" && stage === "sent";
  const visibleStatus = verification === "verified"
    ? COMMERCIAL_LABELS[stage][lang]
    : verification === "loading"
      ? (isSpanish ? "Verificando etapa comercial" : "Verifying commercial stage")
      : (isSpanish ? "No se pudo verificar la etapa comercial" : "Commercial stage could not be verified");

  return (
    <section
      ref={summaryRef}
      aria-label={isSpanish ? "Resumen permanente de cotización" : "Persistent quote summary"}
      className={`${canStick ? "sticky top-0 z-20" : ""} rounded-xl border border-[#4e2069]/20 bg-[#fffdfa] px-3 py-3 shadow-sm sm:px-4`}
    >
      {sourcing && <p className="mb-2 text-xs font-medium text-[#6d6075]" data-testid="quote-commercial-summary">{sourcing}</p>}
      <div className="grid gap-x-6 gap-y-3 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[.15em] text-[#6d6075]">{isSpanish ? "Referencia · cliente" : "Reference · customer"}</p>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-sm">
            <p className="min-w-0 break-words font-bold text-[#24152e]">{reference}</p>
            <p className="min-w-0 break-words text-[#51445a]">{customer}</p>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm md:grid-cols-3">
          <div className="min-w-0">
            <dt className="text-[10px] font-bold uppercase tracking-[.12em] text-[#6d6075]">{isSpanish ? "Responsable" : "Owner"}</dt>
            <dd className="break-words font-medium text-[#24152e]">{owner}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[10px] font-bold uppercase tracking-[.12em] text-[#6d6075]">{amountLabel || (isSpanish ? "Importe" : "Amount")}</dt>
            <dd className="break-words font-semibold text-[#4e2069]">{amount}</dd>
          </div>
          <div className="min-w-0 col-span-2 md:col-span-1">
            <dt className="text-[10px] font-bold uppercase tracking-[.12em] text-[#6d6075]">{isSpanish ? "Fecha límite" : "Deadline"}</dt>
            <dd className={`break-words font-medium ${deadlineOverdue ? "text-[#a52b3b]" : "text-[#24152e]"}`}>
              {deadline}{deadlineOverdue ? ` · ${isSpanish ? "Vencida" : "Overdue"}` : ""}
            </dd>
          </div>
        </dl>
      </div>

      <div className="mt-3 rounded-lg border border-[#4e2069]/10 bg-[#f7f1f8]/70 px-3 py-2.5" data-testid="quote-lifecycle-tracker">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="text-sm font-bold text-[#24152e]">{isSpanish ? "Ciclo de la cotización" : "Quote lifecycle"}</h2>
          <p
            className={`text-xs font-semibold ${verification === "error" ? "text-[#a52b3b]" : "text-[#4e2069]"}`}
            data-testid="quote-lifecycle-status"
            aria-live="polite"
          >
            {visibleStatus}
            {showNotSent && <span className="ml-2 inline-flex rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-950" data-testid="quote-lifecycle-not-sent">
              {isSpanish ? "Avanzada sin enviar" : "Advanced without sending"}
            </span>}
          </p>
        </div>
        {stage === "draft" && verification === "verified" && <p className="sr-only">{isSpanish ? "Iniciada está separada del embudo comercial." : "Started is separate from the commercial funnel."}</p>}
        <ol className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label={isSpanish ? "Progresión comercial" : "Commercial progression"}>
          {linearStages.map((item, index) => {
            const state = canShowProgress
               ? index === currentIndex ? "current" : index < currentIndex && !["lost", "cancelled"].includes(stage) ? "complete" : "pending"
              : "pending";
            return (
              <li key={item} data-state={state} aria-current={state === "current" ? "step" : undefined} className="min-w-0">
                <div className={`flex min-h-9 items-center gap-2 rounded-md border px-2 py-1.5 text-xs font-semibold leading-snug ${
                  state === "current"
                    ? "border-[#ff6c00] bg-[#fff1e6] text-[#783b16]"
                    : state === "complete"
                      ? "border-[#4e2069]/30 bg-[#eee5f1] text-[#4e2069]"
                      : "border-[#d9d0df] bg-[#fffdfa] text-[#6d6075]"
                }`}>
                  <span aria-hidden="true" className={`hidden h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] sm:flex ${
                    state === "current" ? "border-[#ff6c00] bg-[#ff6c00] text-white" :
                      state === "complete" ? "border-[#4e2069] bg-[#4e2069] text-white" : "border-[#cfc5d3] text-[#6d6075]"
                  }`}>{index + 1}</span>
                  <span className="break-words">{item === "closed" ? COMMERCIAL_GROUP_LABELS.closed[lang] : COMMERCIAL_LABELS[item][lang]}
                    {item === "sent" && state === "current" && showNotSent && <span className="font-normal"> · {isSpanish ? "sin enviar" : "not sent"}</span>}</span>
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      <p className="mt-2 break-words border-l-2 border-[#ff6c00] pl-2.5 text-sm font-medium leading-snug text-[#51445a]">
        {isSpanish ? "Siguiente acción" : "Next action"}: {nextAction}
      </p>
    </section>
  );
}

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

// A shared listener covers fetch callers without discarding their component state.
export function QuoteLimitRecovery() {
  const { i18n } = useTranslation();
  const [limit, setLimit] = useState<{ retryAt?: string; code: string } | null>(null);
  useEffect(() => {
    const listener = (event: Event) => setLimit((event as CustomEvent).detail);
    window.addEventListener("quote-limit", listener);
    return () => window.removeEventListener("quote-limit", listener);
  }, []);
  if (!limit) return null;
  const es = i18n.language.startsWith("es");
  return <section role="alert" className="fixed bottom-4 left-4 right-4 z-[100] mx-auto max-h-[70dvh] max-w-4xl overflow-auto rounded-xl border border-amber-300 bg-amber-50 p-5 text-amber-950 shadow-xl">
    <h2 className="font-bold">{es ? "Podemos ayudarte a continuar" : "We can help you continue"}</h2>
    <p>{es ? "Alcanzaste un límite temporal. Conservamos tus datos; puedes continuar con el inventario manual. No se generó un estimado con IA para esta solicitud."
      : "A temporary limit was reached. Your input is preserved; you can continue with manual inventory. No AI estimate was produced for this request."}</p>
    {limit.retryAt && <p>{es ? "Intenta después de: " : "Try again after: "}<time dateTime={limit.retryAt}>{new Date(limit.retryAt).toLocaleString(es ? "es-MX" : "en-US")}</time></p>}
    <div className="mt-3 flex flex-wrap gap-5">
      <a className="underline" href="tel:8009660000">{es ? "Llamar al 800 966 0000" : "Call 800 966 0000"}</a>
      <a className="underline" href="/quote-access">{es ? "Consultar una cotización con verificación" : "Access a previous quote with verification"}</a>
      <a className="underline" href="mailto:hola@u-storage.com.mx">{es ? "Contactar al equipo" : "Contact our team"}</a>
      <button type="button" className="underline" onClick={() => setLimit(null)}>{es ? "Continuar manualmente" : "Continue manually"}</button>
    </div>
  </section>;
}

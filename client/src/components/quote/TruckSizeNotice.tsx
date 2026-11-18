import { AlertTriangle, Ruler } from "lucide-react";
import { oversizedLines, savedSizeConstraint, sizeDriverLines } from "@shared/truckSizeConstraint";

/** Public-safe disclosure: no internal fit details or promise of a suitable vehicle. */
export function PreliminaryEstimateNotice({ evidence, lang }: { evidence: unknown; lang: "es" | "en" }) {
  if (!savedSizeConstraint(evidence)?.preliminary) return null;
  return <p role="status" data-testid="preliminary-size-estimate"
    className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
    {lang === "es"
      ? "Estimado preliminar. Incluye un artículo que requiere revisión; el precio puede cambiar. El transporte de ese artículo aún no está confirmado."
      : "Preliminary estimate. An item requires review; the price may change. Transport for that item is not yet confirmed."}
  </p>;
}

/**
 * Staff-only explanation of the size rule saved with a calculation: which items
 * required a larger truck, and items no active truck fits ("Artículo
 * sobredimensionado: revisar"). Renders nothing for older evidence.
 */
export function TruckSizeNotice({ evidence, lang, testId = "truck-size-notice" }: {
  evidence: unknown; lang: "es" | "en"; testId?: string;
}) {
  const size = savedSizeConstraint(evidence);
  if (!size) return null;
  const drivers = sizeDriverLines(size, lang);
  const oversized = oversizedLines(size, lang);
  return <div data-testid={testId} className="space-y-1.5 text-xs">
    {drivers.map(line => <p key={line} data-testid={`${testId}-driver`} className="flex items-start gap-1.5 text-[#4e2069]">
      <Ruler className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>{line}</span>
    </p>)}
    {oversized.length > 0 && <div role="status" data-testid={`${testId}-oversized`}
      className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-amber-900">
      <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        {lang === "es" ? "Artículo sobredimensionado: revisar" : "Oversized item: review"}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">{oversized.map(line => <li key={line}>{line}</li>)}</ul>
      {size.preliminary && <div className="mt-2 space-y-1">
        <PreliminaryEstimateNotice evidence={size} lang={lang} />
        <p>{lang === "es"
          ? "El camión indicado es una base de precio, no una confirmación de que el artículo cabe. Revisa y documenta la solución de transporte al validar inventario y requisitos especiales, antes de preparar una oferta firme."
          : "The listed truck is a pricing baseline, not confirmation that the item fits. Review and document the transport solution when validating inventory and special requirements, before preparing a firm offer."}</p>
      </div>}
    </div>}
  </div>;
}

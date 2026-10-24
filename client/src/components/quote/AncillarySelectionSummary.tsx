import { ancillarySummarySelections } from "@shared/ancillaryServices";
import { Badge } from "@/components/ui/badge";

/** This is scope guidance, never a charge calculation or an offer rewrite. */
export function AncillarySelectionSummary({ quote, isSpanish }: { quote: any; isSpanish: boolean }) {
  const selected = ancillarySummarySelections(quote);
  return <div data-testid="ancillary-selection-summary" className="flex flex-wrap gap-2">
    {selected.map(item => <div key={item.id} className="rounded-md border px-2 py-1">
      <Badge variant="secondary">{isSpanish ? item.nameEs || item.name : item.name}</Badge>
      <p className="mt-1 text-xs text-muted-foreground">{item.pricingMode === "fixed" && item.fixedAmount != null
        ? `${item.currency} ${Number(item.fixedAmount).toLocaleString(isSpanish ? "es-MX" : "en-US", { minimumFractionDigits: 2 })} · ${isSpanish ? "cargo propuesto, sujeto a revisión" : "proposed charge, subject to review"}`
        : isSpanish ? "A solicitud · precio por confirmar, no gratuito" : "By request · price to confirm, not free"}</p>
    </div>)}
    {!selected.length && <span className="text-sm text-muted-foreground">{isSpanish ? "Ninguno" : "None"}</span>}
  </div>;
}

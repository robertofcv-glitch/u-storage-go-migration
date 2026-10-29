import { ancillarySummarySelections } from "@shared/ancillaryServices";
import { Badge } from "@/components/ui/badge";
import { formatQuantity, formatAmount } from "@shared/numberPresentation";

/** This is scope guidance, never a charge calculation or an offer rewrite. */
export function AncillarySelectionSummary({ quote, isSpanish, includeUnavailable = false }: { quote: any; isSpanish: boolean; includeUnavailable?: boolean }) {
  const selected = ancillarySummarySelections(quote);
  return <div data-testid="ancillary-selection-summary" className="flex flex-wrap gap-2">
    {selected.map(item => <div key={item.id} className="rounded-md border px-2 py-1">
      <Badge variant="secondary">{isSpanish ? item.nameEs || item.name : item.name}</Badge>
      <p className="mt-1 text-xs text-muted-foreground">{item.pricingMode === "fixed" && item.fixedAmount != null
        ? `${item.currency} ${formatAmount(item.fixedAmount, isSpanish ? "es" : "en")} · ${isSpanish ? "precio fijo propuesto" : "proposed fixed price"}`
        : item.pricingMode === "percentage" ? `${formatQuantity(item.percentageRate, isSpanish ? "es" : "en")}% · ${isSpanish ? "del subtotal base" : "of base subtotal"}`
          : item.pricingMode === "catalog" ? (isSpanish ? "Catálogo por artículo" : "Item catalog")
            : isSpanish ? "Precio pendiente de configurar" : "Price pending configuration"}</p>
      {item.pricingMode === "catalog" && <div className="mt-1 space-y-0.5">{(item.items || []).filter((row: any) => row.active || (includeUnavailable && Number(item.itemQuantities?.[row.id]) > 0)).map((row: any) => <p key={row.id} className="text-xs text-muted-foreground">
        {isSpanish ? row.nameEs || row.name : row.name} × {item.itemQuantities?.[row.id] || 0} · {row.unitPrice == null ? (isSpanish ? "Precio pendiente de configurar" : "Price pending configuration") : `${item.currency} ${formatAmount(row.unitPrice, isSpanish ? "es" : "en")}`}
        {!row.active && includeUnavailable && ` · ${isSpanish ? "No disponible en catálogo actual" : "Unavailable in current catalog"}`}
      </p>)}</div>}
    </div>)}
    {!selected.length && <span className="text-sm text-muted-foreground">{isSpanish ? "Ninguno" : "None"}</span>}
  </div>;
}

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { TruckSizeNotice } from "@/components/quote/TruckSizeNotice";

type Lang = "es" | "en";
type PriceRange = {
  version: number;
  estimate: { low: number; high: number; currency: string };
  metrics: {
    recommendedTruck: string;
    truckCount: number;
    totalItemCount: number;
    totalWeightKg: number | null;
    totalVolumeM3: number | null;
    sizeConstraint?: unknown;
  };
  city: string;
  calculatedAt: string;
};

export function ServicePriceRangePreview({
  serviceId, version, inputKey, lang, canCalculate,
}: {
  serviceId: string;
  version: number;
  inputKey: string;
  lang: Lang;
  canCalculate: boolean;
}) {
  const es = lang === "es";
  const [result, setResult] = useState<PriceRange | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const requestGeneration = useRef(0);

  useEffect(() => {
    requestGeneration.current += 1;
    setResult(null);
    setError("");
    setPending(false);
  }, [version, inputKey, serviceId]);

  const recalculate = async () => {
    if (!canCalculate || pending) return;
    const generation = ++requestGeneration.current;
    setPending(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch(`/api/admin/services/${encodeURIComponent(serviceId)}/inventory/estimate`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedPreparationVersion: version }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.message || `${es ? "No se pudo calcular el rango" : "Could not calculate range"} (${response.status}).`);
      if (body?.version !== version || !body?.estimate || !body?.metrics) {
        throw new Error(es ? "La respuesta del cálculo no es válida. Guarda los cambios y vuelve a intentarlo." : "The estimate response is invalid. Save changes and try again.");
      }
      if (generation === requestGeneration.current) setResult(body as PriceRange);
    } catch (cause) {
      if (generation === requestGeneration.current)
        setError(cause instanceof Error ? cause.message : es ? "No se pudo calcular el rango." : "Could not calculate the range.");
    } finally {
      if (generation === requestGeneration.current) setPending(false);
    }
  };

  const money = (value: number, currency: string) => {
    try { return new Intl.NumberFormat(es ? "es" : "en", { style: "currency", currency }).format(value); }
    catch { return `${currency} ${value}`; }
  };

  return <section className="space-y-3 rounded-lg border border-[#4e2069]/15 bg-[#f7f1f8]/60 p-4" data-testid="service-price-range-preview">
    <div>
      <h3 className="font-semibold">{es ? "Rango orientativo de precio" : "Indicative price range"}</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        {es ? "Calcula una vista previa con la fórmula comercial. No modifica el precio propuesto ni el acuerdo aceptado." : "Preview an estimate using the Commercial formula. This does not change the proposed price or accepted agreement."}
      </p>
    </div>
    <Button type="button" variant="outline" onClick={recalculate} disabled={!canCalculate || pending}
      data-testid="service-inventory-recalculate-range">
      {pending ? es ? "Calculando…" : "Calculating…" : "Recalcular rango"}
    </Button>
    {!canCalculate && <p className="text-xs text-muted-foreground" data-testid="service-price-range-save-required">
      {es ? "Guarda primero la ruta, el inventario y el precio para calcular sobre la preparación vigente." : "Save route, inventory, and price first to calculate from the current preparation."}
    </p>}
    {error && <p role="alert" data-testid="service-price-range-error" className="text-sm text-destructive">{error}</p>}
    {result && <div className="space-y-2 rounded-md bg-background p-3" data-testid="service-price-range-result">
      <p className="text-lg font-semibold">{money(result.estimate.low, result.estimate.currency)} – {money(result.estimate.high, result.estimate.currency)}</p>
      <p className="text-sm text-muted-foreground">{result.city} · {result.metrics.truckCount} × {result.metrics.recommendedTruck} · {result.metrics.totalItemCount} {es ? "artículos" : "items"}</p>
      <p className="text-xs text-muted-foreground">
        {es ? "Calculado" : "Calculated"}: {Number.isFinite(Date.parse(result.calculatedAt))
          ? new Intl.DateTimeFormat(es ? "es" : "en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(result.calculatedAt))
          : result.calculatedAt}
      </p>
      <TruckSizeNotice evidence={result.metrics.sizeConstraint} lang={lang} testId="service-price-range-size-notice" />
      <p className="text-xs text-muted-foreground">{es ? "Vista previa solamente; no se aplica automáticamente al precio propuesto." : "Preview only; it is not automatically applied to the proposed price."}</p>
    </div>}
  </section>;
}

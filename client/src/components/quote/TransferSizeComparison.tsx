import React from "react";
import { compareStorageUnits } from "@shared/storageUnitComparison";

type Props = {
  isSpanish: boolean;
  originArea: number | null;
  originHeight: number | null;
  destinationArea: number | null;
  destinationHeight: number | null;
};

export function TransferSizeComparison({
  isSpanish: es,
  originArea,
  originHeight,
  destinationArea,
  destinationHeight,
}: Props) {
  // Preserve reported/manual precision: a nonzero difference must not look like
  // zero while the adjacent relationship says larger or smaller.
  const formatter = new Intl.NumberFormat(es ? "es-MX" : "en-US", { maximumSignificantDigits: 12 });
  const unknown = es ? "Desconocido" : "Unknown";
  const comparison = compareStorageUnits({ area: originArea, height: originHeight },
    { area: destinationArea, height: destinationHeight });
  const { originVolume, destinationVolume } = comparison;
  const difference = comparison.area.difference;
  const relationship = (relation: string, volumes = false) => relation === "unknown" ? unknown
    : relation === "equal" ? (volumes ? (es ? "Volúmenes iguales" : "Equal volumes") : (es ? "Áreas iguales" : "Equal floor areas"))
    : relation === "larger" ? (es ? "Destino más grande" : "Destination is larger")
    : (es ? "Destino más pequeño" : "Destination is smaller");
  const relation = relationship(comparison.area.relation);

  return (
    <section aria-live="polite" aria-atomic="true" className="space-y-3 rounded-xl border border-[#4E2069]/20 bg-[#F7F1FA] p-4" data-testid="transfer-size-comparison">
      <div>
        <h3 className="font-semibold text-[#35213F]">{es ? "Comparación de bodegas" : "Storage unit comparison"}</h3>
        <p className="mt-1 text-sm text-[#514659]">{es
          ? "Comparación orientativa; no confirma disponibilidad ni garantiza que el inventario quepa."
          : "A directional comparison; it does not confirm availability or guarantee the inventory will fit."}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-[#d9c4bd] bg-white/70 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#644f59]">{es ? "Bodega de origen" : "Origin unit"}</p>
          <p className="mt-2 font-medium tabular-nums">{originArea === null ? unknown : `${formatter.format(originArea)} m²`}</p>
          <p className="mt-1 text-sm text-muted-foreground">{es ? "Altura" : "Height"}: {originHeight === null ? unknown : `${formatter.format(originHeight)} m`}</p>
          <p className="mt-1 text-sm text-muted-foreground">{es ? "Volumen estimado" : "Estimated volume"}: {originVolume === null ? unknown : `${formatter.format(originVolume)} m³`}</p>
        </div>
        <div className="rounded-lg border border-[#d9c4bd] bg-white/70 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#644f59]">{es ? "Bodega de destino" : "Destination unit"}</p>
          <p className="mt-2 font-medium tabular-nums">{destinationArea === null ? unknown : `${formatter.format(destinationArea)} m²`}</p>
          <p className="mt-1 text-sm text-muted-foreground">{es ? "Altura" : "Height"}: {destinationHeight === null ? unknown : `${formatter.format(destinationHeight)} m`}</p>
          <p className="mt-1 text-sm text-muted-foreground">{es ? "Volumen estimado" : "Estimated volume"}: {destinationVolume === null ? unknown : `${formatter.format(destinationVolume)} m³`}</p>
        </div>
      </div>
      <dl className="grid gap-2 border-t border-[#d9c4bd] pt-3 text-sm sm:grid-cols-2">
        <div><dt className="text-muted-foreground">{es ? "Diferencia de área" : "Floor-area difference"}</dt>
          <dd className="font-semibold tabular-nums">{difference === null ? unknown : `${formatter.format(difference)} m²`}</dd></div>
        <div><dt className="text-muted-foreground">{es ? "Relación" : "Relative size"}</dt>
          <dd className="font-semibold">{relation}</dd></div>
        <div><dt className="text-muted-foreground">{es ? "Diferencia de volumen" : "Volume difference"}</dt>
          <dd className="font-semibold tabular-nums">{comparison.volume.difference === null ? unknown : `${formatter.format(comparison.volume.difference)} m³`}</dd></div>
        <div><dt className="text-muted-foreground">{es ? "Relación de volúmenes" : "Relative volume"}</dt>
          <dd className="font-semibold">{relationship(comparison.volume.relation, true)}</dd></div>
      </dl>
      <p className="text-xs leading-relaxed text-[#514659]">{es
        ? "El volumen solo se compara cuando se conocen ambas alturas. La bodega de origen puede estar parcialmente vacía o solo trasladarse parte de su contenido; esta comparación no cambia el tamaño del camión ni bloquea la mudanza."
        : "Volume is compared only when both heights are known. The origin unit may be partly empty or only some contents may be moving; this comparison does not change truck sizing or block the move."}</p>
    </section>
  );
}

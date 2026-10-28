type StorageOption = {
  usableSizeM2: number;
  heightM: number | null;
  capacityM3: number | null;
};

type Props = {
  isSpanish: boolean;
  options: StorageOption[];
  area: number | null;
  height: number | null;
  testIdPrefix: string;
  selectedVariant: string | null;
  onSelect: (area: string, height: string, variantKey: string) => void;
};

export function StorageReferenceSizeGrid({
  isSpanish: es,
  options,
  area,
  height,
  testIdPrefix,
  selectedVariant,
  onSelect,
}: Props) {
  const formatter = new Intl.NumberFormat(es ? "es-MX" : "en-US", { maximumFractionDigits: 8 });
  const heightUnavailable = es ? "No disponible" : "Unavailable";
  const heading = es ? "Tamaños de referencia" : "Reference sizes";
  const note = es
    ? "Referencias de medidas únicamente; no representan inventario ni disponibilidad para reservar."
    : "Measurement references only; these do not represent inventory or availability to book.";
  const details = {
    height: es ? "Altura útil" : "Usable height",
    volume: es ? "Volumen total" : "Total volume",
  };
  const matchingCount = options.filter(option => option.usableSizeM2 === area && option.heightM === height).length;

  return (
    <section className="space-y-2.5" aria-label={heading}>
      <div>
        <h4 className="text-sm font-semibold text-[#35213F]">{heading}</h4>
        <p className="mt-1 text-xs leading-relaxed text-[#62536A]">{note}</p>
      </div>
      <div
        className="grid auto-rows-fr gap-2.5"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 13rem), 1fr))" }}
        role="group"
        aria-label={heading}
      >
        {options.map((option, index) => {
          // Include all normalized measurements: variants with the same footprint and
          // height but different listed capacities remain independently selectable.
          const key = JSON.stringify(option);
          const matches = area === option.usableSizeM2 && height === option.heightM;
          const selected = matches && (
            selectedVariant === key || (selectedVariant === null && matchingCount === 1)
          );
          const areaText = `${formatter.format(option.usableSizeM2)} m²`;
          const heightText = option.heightM === null ? heightUnavailable : `${formatter.format(option.heightM)} m`;
          const volumeText = option.capacityM3 === null ? heightUnavailable : `${formatter.format(option.capacityM3)} m³`;
          // Keep the established measurement-based button names; missing details
          // remain explicit in the visible card as well.
          const accessibleLabel = option.heightM !== null && option.capacityM3 !== null
            ? `${areaText} · ${heightText} · ${volumeText}`
            : `${areaText} · ${es ? "altura no indicada, sin altura reportada" : "height not listed, no height reported"} · ${details.height}: ${heightText} · ${details.volume}: ${volumeText}`;

          return (
            <button
              key={key}
              type="button"
              aria-pressed={selected}
              aria-label={accessibleLabel}
              data-testid={`${testIdPrefix}-${index}`}
              onClick={() => {
                onSelect(String(option.usableSizeM2), option.heightM === null ? "" : String(option.heightM), key);
              }}
              className={[
                "group relative flex h-full min-w-0 flex-col rounded-xl border-2 p-3 text-left",
                "shadow-[0_2px_8px_rgba(53,33,63,0.06)] transition-[border-color,background-color,box-shadow,transform]",
                "duration-150 ease-out hover:-translate-y-0.5 hover:border-[#4E2069]/55 hover:shadow-[0_5px_14px_rgba(78,32,105,0.11)]",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4E2069] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F7F1FA]",
                "motion-reduce:transform-none motion-reduce:transition-none",
                selected
                  ? "border-[#4E2069] bg-[#FBF8FC] shadow-[0_3px_12px_rgba(78,32,105,0.12)]"
                  : "border-[#4E2069]/20 bg-white",
              ].join(" ")}
            >
              <span className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                <span className="max-w-full min-w-0 [overflow-wrap:anywhere] text-2xl font-bold leading-tight tracking-tight text-[#4E2069] tabular-nums">
                  {formatter.format(option.usableSizeM2)}
                  <span className="ml-1 text-sm font-semibold tracking-normal">m²</span>
                </span>
                {selected && (
                  <span
                    aria-hidden="true"
                    className="ml-auto mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#4E2069] text-white"
                  >
                    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.4">
                      <path d="m4 10 4 4 8-8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                )}
              </span>
              <span className="mt-3 grid min-w-0 gap-2 border-t border-[#4E2069]/10 pt-2.5 text-xs leading-snug">
                <span className="min-w-0">
                  <span className="block font-medium text-[#62536A]">{details.height}</span>
                  <span className="mt-0.5 block [overflow-wrap:anywhere] font-semibold text-[#35213F] tabular-nums">{heightText}</span>
                </span>
                <span className="min-w-0">
                  <span className="block font-medium text-[#62536A]">{details.volume}</span>
                  <span className="mt-0.5 block [overflow-wrap:anywhere] font-semibold text-[#35213F] tabular-nums">{volumeText}</span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

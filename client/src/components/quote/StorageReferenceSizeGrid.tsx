import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { presentationNumberFormatter } from "@shared/numberPresentation";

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
  const [expanded, setExpanded] = useState(false);
  const pointerPress = useRef(false);
  useEffect(() => {
    const release = () => { pointerPress.current = false; };
    document.addEventListener("pointerup", release);
    document.addEventListener("pointercancel", release);
    return () => {
      document.removeEventListener("pointerup", release);
      document.removeEventListener("pointercancel", release);
    };
  }, []);
  const [canScrollPrev, setCanScrollPrev] = useState(false);
  const [canScrollNext, setCanScrollNext] = useState(false);
  const [visibleRange, setVisibleRange] = useState({ first: 0, last: 0 });
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const optionsSignature = JSON.stringify(options);
  const viewportRef = useRef<HTMLDivElement>(null);
  const browsingAnchor = useRef<number | null>(null);

  const formatter = presentationNumberFormatter(es ? "es-MX" : "en-US");
  const heightUnavailable = es ? "No disponible" : "Unavailable";
  const heading = es ? "Tamaños de referencia" : "Reference sizes";
  const note = es
    ? "Referencias de medidas únicamente; no representan inventario ni disponibilidad para reservar."
    : "Measurement references only; these do not represent inventory or availability to book.";
  const details = {
    height: es ? "Altura útil" : "Usable height",
    volume: es ? "Volumen total" : "Total volume",
  };
  const matchingOptions = options
    .map((option, index) => ({ option, index, key: JSON.stringify(option) }))
    .filter(({ option }) => option.usableSizeM2 === area && option.heightM === height);
  const selectedIndex = selectedVariant
    ? matchingOptions.find(({ key }) => key === selectedVariant)?.index ?? -1
    : matchingOptions.length === 1
      ? matchingOptions[0].index
      : -1;
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : null;
  const selectedKey = selectedOption ? JSON.stringify(selectedOption) : null;

  const updateCarouselState = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport || expanded) return;
    setCanScrollPrev(viewport.scrollLeft > 1);
    setCanScrollNext(viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - 1);
    const bounds = viewport.getBoundingClientRect();
    const cards = Array.from(viewport.querySelectorAll<HTMLButtonElement>("[data-reference-index]"));
    const full = cards.flatMap((card, index) => {
      const box = card.getBoundingClientRect();
      return box.left >= bounds.left - 1 && box.right <= bounds.right + 1 ? [index] : [];
    });
    if (full.length) setVisibleRange({ first: full[0], last: full[full.length - 1] });
    else {
      const partial = cards.findIndex(card => card.getBoundingClientRect().right > bounds.left + 1);
      setVisibleRange({ first: Math.max(0, partial), last: Math.max(0, partial) });
    }
  }, [expanded]);

  const revealCard = useCallback((index: number, smooth = false) => {
    const viewport = viewportRef.current;
    const card = viewport?.querySelector<HTMLButtonElement>(`[data-reference-index="${index}"]`);
    if (!viewport || !card || expanded) return;
    const bounds = viewport.getBoundingClientRect(), box = card.getBoundingClientRect();
    // Keep the padded slide's focus ring inside the scroll viewport.
    const left = viewport.scrollLeft + box.left - bounds.left - 4;
    viewport.scrollTo({ left, behavior: smooth && !reducedMotion ? "smooth" : "instant" });
    updateCarouselState();
  }, [expanded, reducedMotion, updateCarouselState]);

  useLayoutEffect(() => {
    if (expanded) return;
    const index = selectedIndex >= 0 ? selectedIndex : 0;
    browsingAnchor.current = index;
    revealCard(index);
    const frame = requestAnimationFrame(() => revealCard(index));
    return () => cancelAnimationFrame(frame);
  }, [expanded, optionsSignature, selectedIndex, revealCard]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(() => {
      const focused = document.activeElement;
      if (!expanded && focused instanceof HTMLElement && viewport.contains(focused) && focused.dataset.referenceIndex) {
        revealCard(Number(focused.dataset.referenceIndex));
      } else if (!expanded && browsingAnchor.current !== null) {
        revealCard(browsingAnchor.current);
      }
      updateCarouselState();
    });
    observer.observe(viewport);
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild);
    updateCarouselState();
    return () => observer.disconnect();
  }, [expanded, optionsSignature, revealCard, updateCarouselState]);

  const browse = (direction: number) => {
    const viewport = viewportRef.current;
    const slide = viewport?.firstElementChild?.firstElementChild;
    if (!viewport || !slide) return;
    browsingAnchor.current = null;
    const gap = parseFloat(getComputedStyle(viewport.firstElementChild!).columnGap) || 0;
    viewport.scrollBy({ left: direction * (slide.getBoundingClientRect().width + gap), behavior: reducedMotion ? "instant" : "smooth" });
    updateCarouselState();
  };
  const scrollPrevious = () => browse(-1);
  const scrollNext = () => browse(1);
  const selectOption = (index: number) => {
    const option = options[index];
    onSelect(String(option.usableSizeM2), option.heightM === null ? "" : String(option.heightM), JSON.stringify(option));
  };

  const handleCardKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    pointerPress.current = false;
    let targetIndex: number | null = null;
    if (event.key === "ArrowLeft") targetIndex = Math.max(0, index - 1);
    if (event.key === "ArrowRight") targetIndex = Math.min(options.length - 1, index + 1);
    if (event.key === "Home") targetIndex = 0;
    if (event.key === "End") targetIndex = options.length - 1;
    if (targetIndex === null) return;

    event.preventDefault();
    const target = event.currentTarget.parentElement?.parentElement
      ?.querySelector<HTMLButtonElement>(`[data-reference-index="${targetIndex}"]`);
    target?.focus();
    revealCard(targetIndex);
  };

  const toggleLabel = expanded
    ? (es ? "Mostrar menos" : "Show less")
    : (es ? "Ver todos" : "View all");
  const previousLabel = es ? "Anterior" : "Previous";
  const nextLabel = es ? "Siguiente" : "Next";
  const hasOverflow = canScrollPrev || canScrollNext;

  return (
    <section className="min-w-0 max-w-full space-y-2.5" role="region" aria-label={heading}>
      <div>
        <h4 className="text-sm font-semibold text-[#35213F]">{heading}</h4>
        <p className="mt-1 text-xs leading-relaxed text-[#62536A]">{note}</p>
      </div>
      {selectedOption && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-[#4E2069]/15 bg-[#FBF8FC] px-3 py-2 text-xs text-[#62536A] [overflow-wrap:anywhere]"
          aria-label={es ? "Medida seleccionada" : "Selected measurement"}
          data-testid={`storage-reference-summary-${testIdPrefix}`}
        >
          <span>{es ? "Seleccionado:" : "Selected:"}</span>
          <span className="font-semibold text-[#4E2069]">
            {formatter.format(selectedOption.usableSizeM2)} m²
          </span>
          <span>{details.height}: <strong className="text-[#35213F]">
            {selectedOption.heightM === null ? heightUnavailable : `${formatter.format(selectedOption.heightM)} m`}
          </strong></span>
          <span>{details.volume}: <strong className="text-[#35213F]">
            {selectedOption.capacityM3 === null ? heightUnavailable : `${formatter.format(selectedOption.capacityM3)} m³`}
          </strong></span>
        </div>
      )}
      {options.length > 0 && (
        <>
          <div
            className={expanded
              ? "grid auto-rows-fr gap-2.5"
              : "relative overflow-x-auto overflow-y-hidden overscroll-x-contain [overflow-anchor:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"}
            data-testid={`storage-reference-viewport-${testIdPrefix}`}
            style={expanded
              ? { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 13rem), 1fr))" }
              : { display: "block" }}
            ref={viewportRef}
            onScroll={updateCarouselState}
            onPointerDownCapture={() => { browsingAnchor.current = null; }}
            role="group"
            aria-label={heading}
            aria-roledescription={expanded ? undefined : (es ? "carrusel" : "carousel")}
          >
            <div
              className={expanded ? "contents" : "flex items-stretch gap-2.5"}
              style={{ display: expanded ? "contents" : "flex" }}
            >
              {options.map((option, index) => {
          // Include all normalized measurements: variants with the same footprint and
          // height but different listed capacities remain independently selectable.
          const key = JSON.stringify(option);
          const selected = selectedIndex === index && selectedKey === key;
          const areaText = `${formatter.format(option.usableSizeM2)} m²`;
          const heightText = option.heightM === null ? heightUnavailable : `${formatter.format(option.heightM)} m`;
          const volumeText = option.capacityM3 === null ? heightUnavailable : `${formatter.format(option.capacityM3)} m³`;
          // Keep the established measurement-based button names; missing details
          // remain explicit in the visible card as well.
          const accessibleLabel = option.heightM !== null && option.capacityM3 !== null
            ? `${areaText} · ${heightText} · ${volumeText}`
            : `${areaText} · ${es ? "altura no indicada, sin altura reportada" : "height not listed, no height reported"} · ${details.height}: ${heightText} · ${details.volume}: ${volumeText}`;

          return (
            <div
              key={`${key}-${index}`}
              className={expanded ? "contents" : "min-w-0 shrink-0 basis-[85%] p-1 sm:basis-[calc((100%_-_0.625rem)/2)] lg:basis-[calc((100%_-_1.25rem)/3)]"}
              style={{ display: expanded ? "contents" : "block" }}
            >
            <button
              type="button"
              aria-pressed={selected}
              aria-label={accessibleLabel}
              data-testid={`${testIdPrefix}-${index}`}
              data-reference-index={index}
              onClick={() => selectOption(index)}
              onFocus={(event) => {
                // A pointer press on the next-card cue must finish before the
                // card moves. Keyboard focus, including Tab, reveals it at once.
                if (!pointerPress.current) {
                  const button = event.currentTarget;
                  revealCard(index);
                  // Reconcile after Tab's native focus scrolling has completed.
                  requestAnimationFrame(() => {
                    if (document.activeElement === button) revealCard(index);
                  });
                }
              }}
              onPointerDown={() => { pointerPress.current = true; }}
              onPointerUp={() => { pointerPress.current = false; }}
              onPointerCancel={() => { pointerPress.current = false; }}
              onKeyDown={(event) => handleCardKeyDown(event, index)}
              className={[
                "group relative flex h-full w-full min-w-0 flex-col rounded-xl border-2 p-3 text-left",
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
            </div>
          );
              })}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
               {hasOverflow && !expanded && (
                <>
                  <button
                    type="button"
                    onClick={scrollPrevious}
                    disabled={!canScrollPrev}
                    aria-label={previousLabel}
                    data-testid={`storage-reference-previous-${testIdPrefix}`}
                    className="rounded-md border border-[#4E2069]/20 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#4E2069] transition-colors hover:bg-[#FBF8FC] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4E2069] focus-visible:ring-offset-2"
                  >
                    {previousLabel}
                  </button>
                  <button
                    type="button"
                    onClick={scrollNext}
                    disabled={!canScrollNext}
                    aria-label={nextLabel}
                    data-testid={`storage-reference-next-${testIdPrefix}`}
                    className="rounded-md border border-[#4E2069]/20 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#4E2069] transition-colors hover:bg-[#FBF8FC] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4E2069] focus-visible:ring-offset-2"
                  >
                    {nextLabel}
                  </button>
                </>
              )}
               {(
                <span
                  className="text-xs tabular-nums text-[#62536A]"
                  aria-live="polite"
                  data-testid={`storage-reference-range-${testIdPrefix}`}
                >
                   {formatter.format(expanded || !hasOverflow ? 1 : visibleRange.first + 1)}–{formatter.format(expanded || !hasOverflow ? options.length : visibleRange.last + 1)} {es ? "de" : "of"} {formatter.format(options.length)}
                </span>
              )}
            </div>
             {(expanded || hasOverflow) && (
              <button
                type="button"
                onClick={() => setExpanded((value) => !value)}
                aria-expanded={expanded}
                data-testid={`storage-reference-toggle-${testIdPrefix}`}
                className="ml-auto rounded-md px-2 py-1.5 text-xs font-semibold text-[#4E2069] underline decoration-[#4E2069]/35 underline-offset-2 transition-colors hover:bg-[#FBF8FC] hover:decoration-[#4E2069] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4E2069] focus-visible:ring-offset-2"
              >
                {toggleLabel}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

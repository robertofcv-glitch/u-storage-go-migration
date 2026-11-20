import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { formatQuantity } from "@shared/numberPresentation";
import { CalendarDays, ChevronLeft, ChevronRight, MapPin, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { COMMERCIAL_LABELS, type CommercialStage } from "@shared/quoteLifecycle";
import { SALES_CLOSED_GROUP_LABELS, SALES_STAGE_COLORS, salesClosedGroup, salesStage, salesAdministrativeOutcome, type SalesClosedGroup, type SalesStage } from "@shared/quoteSalesWorkspace";
import { QuoteTable, type QuoteTableState } from "./QuoteTable";

export type SalesQuoteRow = {
  id: string;
  advancedWithoutSending?: boolean;
  quoteNumber?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  fromAddress?: string | null;
  toAddress?: string | null;
  moveDate?: string | null;
  createdAt?: string | null;
  commercialStage?: string | null;
  commercialState?: string | null;
  finalReview?: any;
  quoteOrigin?: string | null;
  commercialEvidenceUnavailable?: boolean;
  commercialClassificationFallback?: boolean;
  isPartial?: boolean | null;
  finalPrice?: string | null;
  priceProposalAmount?: string | null;
  priceProposalCurrency?: string | null;
  suggestedPrice?: string | null;
  estimatedCost?: string | null;
  estimatedCurrency?: string | null;
  followUpOwner?: { id?: string; fullName?: string | null; email?: string | null } | null;
  followUpOwnerId?: string | null;
  creator?: { id?: string; fullName?: string | null; email?: string | null } | null;
  createdByAdminId?: string | null;
  continuation?: { allowed: boolean };
  requiredVehicleVolumeM3?: string | number | null;
  acquisitionAvailable?: boolean;
  user?: { fullName?: string | null; email?: string | null; phone?: string | null } | null;
};

type Props<T extends SalesQuoteRow> = {
  quotes: T[];
  spanish: boolean;
  view: "list" | "board";
  onOpen: (id: string, quote?: T) => void;
  onDelete?: (quote: T) => ReactNode;
  onLossClose?: (quote: T) => ReactNode;
  tableState?: QuoteTableState;
};

function stageLabel(stage: SalesStage, spanish: boolean) {
  return COMMERCIAL_LABELS[stage as CommercialStage | "needs_review" | "draft"][spanish ? "es" : "en"];
}

function QuoteCard<T extends SalesQuoteRow>({
  quote,
  spanish,
  onOpen,
  onDelete,
  onLossClose,
}: {
  quote: T;
  spanish: boolean;
  onOpen: (id: string, quote?: T) => void;
  onDelete?: (quote: T) => React.ReactNode;
  onLossClose?: (quote: T) => React.ReactNode;
}) {
  const stage = salesStage(quote);
  const phone = quote.contactPhone?.trim() || quote.user?.phone?.trim();
  const customer = quote.contactName || quote.user?.fullName || quote.contactEmail || quote.user?.email ||
    (spanish ? "Cliente sin nombre" : "Unnamed customer");
  const owner = quote.followUpOwner?.fullName || quote.followUpOwner?.email ||
    (quote.followUpOwnerId ? (spanish ? "Responsable no disponible" : "Owner unavailable") : (spanish ? "Sin responsable" : "Unassigned"));
  // Keep the existing amount and currency precedence: proposal, final, suggested, estimate.
  const amount = quote.priceProposalAmount || quote.finalPrice || quote.suggestedPrice || quote.estimatedCost;
  const currency = quote.priceProposalAmount ? quote.priceProposalCurrency || quote.estimatedCurrency : quote.estimatedCurrency;
  const date = quote.moveDate || quote.createdAt;
  const dateLabel = date && Number.isFinite(Date.parse(date))
    ? new Intl.DateTimeFormat(spanish ? "es-MX" : "en-US", { dateStyle: "medium" }).format(new Date(date))
    : "—";
  const amountLabel = amount
    ? `${formatQuantity(amount, spanish ? "es" : "en")}${currency ? ` ${currency}` : ""}`
    : "—";
  const identifier = quote.quoteNumber || quote.id;
  const origin = (quote.quoteOrigin || "").toLowerCase();
  const isContinuableDraft = stage === "draft" && (origin === "public" || origin === "assisted");
  const sourceLabel = origin === "public"
    ? (spanish ? "Pública" : "Public")
    : origin === "assisted"
      ? (spanish ? "Asistida" : "Assisted")
      : null;

  return (
    <article
      data-testid={`quote-row-${quote.id}`}
      className="sales-quote-card group min-w-0 rounded-xl border border-[#4e2069]/15 bg-card p-3.5 shadow-[0_2px_8px_rgba(36,21,46,0.035)] transition-[transform,opacity] duration-200 hover:-translate-y-0.5 hover:border-[#4e2069]/35 hover:shadow-[0_8px_20px_rgba(36,21,46,0.08)] focus-within:border-[#4e2069]/45 motion-reduce:transform-none motion-reduce:transition-none"
    >
      {quote.advancedWithoutSending && <Badge variant="outline" className="mb-2 border-amber-300 bg-amber-50 text-amber-900">
        {spanish ? "Avanzada sin enviar" : "Advanced without sending"}
      </Badge>}
      {salesAdministrativeOutcome(quote) && <Badge variant="outline" className="mb-2 max-w-full whitespace-normal border-amber-300 bg-amber-50 text-amber-900">
        {spanish ? "Ubicación administrativa" : "Administrative placement"}
      </Badge>}
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-2 gap-y-2">
        <span className="min-w-0 max-w-full break-all font-mono text-[11px] font-semibold leading-5 text-[#4e2069]" title={identifier}>
          {identifier}
        </span>
        <Badge
          variant="outline"
          className="max-w-full shrink-0 border-0 px-2 py-1 text-[10px] font-semibold leading-tight"
          style={{ color: SALES_STAGE_COLORS[stage], backgroundColor: `${SALES_STAGE_COLORS[stage]}18` }}
        >
          {stageLabel(stage, spanish)}
        </Badge>
      </div>

      <div className="mt-2 min-w-0">
        <p className="break-words text-[15px] font-semibold leading-snug text-[#24152e]" title={customer}>{customer}</p>
        {(quote.contactEmail || quote.user?.email) && <p className="mt-0.5 break-all text-xs leading-5 text-muted-foreground">{quote.contactEmail || quote.user?.email}</p>}
        {phone && <p data-testid="quote-contact-phone" className="mt-0.5 break-all text-xs leading-5 text-muted-foreground">{phone}</p>}
        {sourceLabel && <Badge variant="outline" className="mt-1 border-[#4e2069]/20 text-[10px] font-medium text-[#6d6075]">{spanish ? `Origen · ${sourceLabel}` : `Source · ${sourceLabel}`}</Badge>}
      </div>

      <div className="mt-3 grid min-w-0 gap-1.5 rounded-lg bg-[#f8f5f9] px-2.5 py-2 text-xs">
        <div className="flex min-w-0 items-start gap-2">
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4e2069]" />
          <span className="w-10 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            {spanish ? "Desde" : "From"}
          </span>
          <span className="min-w-0 break-words leading-4 text-foreground" title={quote.fromAddress || undefined}>{quote.fromAddress || "—"}</span>
        </div>
        <div className="flex min-w-0 items-start gap-2">
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#ff6c00]" />
          <span className="w-10 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            {spanish ? "Hacia" : "To"}
          </span>
          <span className="min-w-0 break-words leading-4 text-foreground" title={quote.toAddress || undefined}>{quote.toAddress || "—"}</span>
        </div>
      </div>

      <div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border/70 pt-2.5 text-xs">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground" title={owner}>
          <UserRound className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 break-words">{owner}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-muted-foreground">
          <CalendarDays className="h-3.5 w-3.5 shrink-0" />
          <span>{dateLabel}</span>
          <span className="sr-only">{quote.moveDate ? (spanish ? "Fecha de mudanza" : "Move date") : (spanish ? "Fecha de creación" : "Created date")}</span>
        </span>
      </div>

      <div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 break-words text-sm font-bold tabular-nums text-[#24152e]" title={amountLabel}>
          {amountLabel}
        </span>
        <div className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1.5">
          {onDelete?.(quote)}
          {["submitted_new", "under_review", "sent"].includes(stage) && onLossClose?.(quote)}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 border-[#4e2069]/25 px-2.5 text-xs font-semibold text-[#4e2069] hover:bg-[#f4eff7] focus-visible:ring-2 focus-visible:ring-[#4e2069] focus-visible:ring-offset-2"
            onClick={() => onOpen(quote.id, quote)}
          >
            {isContinuableDraft ? (spanish ? "Continuar" : "Continue") : (spanish ? "Abrir" : "Open")}<ChevronRight className="ml-1 h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      {quote.commercialClassificationFallback && <p className="mt-2 text-[11px] leading-4 text-[#6d6075]">
        {spanish ? "Nueva · clasificación histórica; no es una nueva solicitud." : "New · historical classification, not a new submission."}
      </p>}
      {stage === "confirmed" && !quote.moveDate && <p className="mt-2 text-[11px] leading-4 text-[#355b43]">
        {spanish ? "Fecha/hora pendiente · no promete recursos reservados." : "Date/time pending · does not promise reserved resources."}
      </p>}
      {quote.commercialEvidenceUnavailable && (
        <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-[11px] leading-4 text-amber-950">
          {stage === "submitted_new"
            ? (spanish ? "Nueva · verificación de evidencia pendiente. No confirma pagos ni ausencia de obligaciones." : "New · evidence verification pending. This does not confirm payment or absence of obligations.")
            : (spanish ? "Verificación de evidencia pendiente · se conservan las obligaciones existentes." : "Evidence verification pending · existing obligations are preserved.")}
        </p>
      )}
    </article>
  );
}

export function QuoteViews<T extends SalesQuoteRow>({ quotes, spanish, view, onOpen, onDelete, onLossClose, tableState }: Props<T>) {
  const board = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ previous: false, next: false });
  const updateEdges = useCallback(() => {
    const element = board.current;
    if (!element) return;
    const previous = element.scrollLeft > 2;
    const next = element.scrollLeft + element.clientWidth < element.scrollWidth - 2;
    setEdges(current => current.previous === previous && current.next === next ? current : { previous, next });
  }, []);
  useEffect(() => {
    const element = board.current;
    if (!element) return;
    updateEdges();
    const observer = new ResizeObserver(updateEdges);
    observer.observe(element);
    element.addEventListener("scroll", updateEdges, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", updateEdges);
    };
  }, [view, updateEdges]);
  const scrollStages = (direction: number) => {
    const element = board.current;
    if (!element) return;
    element.scrollBy({
      left: direction * Math.max(160, element.clientWidth - 32),
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  };
  const columns = useMemo(() => {
    const stages = ["draft", "submitted_new", "under_review", "sent", "closed_success", "closed_loss", "needs_review"] as const;
    return stages.map(stage => ({
      stage,
      quotes: quotes.filter(quote => stage === "closed_success" || stage === "closed_loss"
        ? salesClosedGroup(salesStage(quote)) === stage
        : salesStage(quote) === stage),
    }));
  }, [quotes]);
  const emptyLabel = spanish ? "Sin cotizaciones en esta etapa" : "No quotes in this stage";
  if (view === "list") {
    return <QuoteTable quotes={quotes} spanish={spanish} onOpen={onOpen} onDelete={onDelete} onLossClose={onLossClose} tableState={tableState} />;
  }

  return (
    <section
      className="sales-kanban-workspace flex min-h-0 min-w-0 max-w-full flex-1 flex-col"
      aria-label={spanish ? "Tablero Kanban de solo lectura" : "Read-only quote board"}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-0.5">
        <p className="text-xs text-muted-foreground">
          {spanish ? "Iniciada primero, seguida de las etapas comerciales · abre una tarjeta para continuar o ver el detalle" : "Started first, followed by commercial stages · open a card to continue or view details"}
        </p>
        <div className="flex items-center gap-1.5">
          <span className="mr-1 text-[11px] text-muted-foreground">{spanish ? "Recorrer etapas" : "Browse stages"}</span>
          <Button type="button" variant="outline" size="icon" className="h-8 w-8" disabled={!edges.previous}
            aria-label={spanish ? "Etapas anteriores" : "Previous stages"} onClick={() => scrollStages(-1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button type="button" variant="outline" size="icon" className="h-8 w-8" disabled={!edges.next}
            aria-label={spanish ? "Etapas siguientes" : "Next stages"} onClick={() => scrollStages(1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <div
        ref={board}
        className="sales-kanban-scroll min-h-0 min-w-0 max-w-full flex-1 snap-x snap-proximity overflow-x-auto overflow-y-hidden overscroll-x-contain rounded-xl pb-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069] focus-visible:ring-offset-2"
        tabIndex={0}
        role="region"
        aria-label={spanish ? "Etapas comerciales, desplazamiento horizontal" : "Commercial stages, horizontal scrolling"}
      >
        <div className="sales-kanban-columns flex w-max min-w-full items-stretch gap-3 px-0.5 pb-1">
          {columns.map(({ stage, quotes: rows }) => (
            (() => {
              const closed = stage === "closed_success" || stage === "closed_loss";
              const color = closed ? (stage === "closed_success" ? "#157347" : "#63576e") : SALES_STAGE_COLORS[stage as SalesStage];
              return (
            <section
              key={stage}
              aria-labelledby={`sales-column-${stage}`}
              className="sales-kanban-column flex w-[min(84vw,312px)] shrink-0 snap-start flex-col overflow-hidden rounded-xl border border-[#4e2069]/15 bg-[#f7f4f8] shadow-[0_2px_10px_rgba(36,21,46,0.035)] sm:w-[304px]"
            >
              <header className="flex min-h-[62px] shrink-0 items-center justify-between gap-3 border-b border-[#4e2069]/10 border-t-[3px] bg-card px-3.5 py-2.5" style={{ borderTopColor: color }}>
                <h3 id={`sales-column-${stage}`} className="min-w-0 break-words text-sm font-bold leading-snug text-[#24152e]">
                  {closed ? SALES_CLOSED_GROUP_LABELS[stage as SalesClosedGroup][spanish ? "es" : "en"] : stageLabel(stage as SalesStage, spanish)}
                </h3>
                <span
                  className="shrink-0 rounded-full px-2 py-1 font-mono text-[11px] font-semibold tabular-nums"
                  style={{ color, backgroundColor: `${color}18` }}
                  aria-label={`${rows.length} ${spanish ? "cotizaciones" : "quotes"}`}
                >
                  {rows.length}
                </span>
              </header>
              {/* Keep absolutely positioned accessibility labels inside this
                  scroller; otherwise they can extend the document below the board. */}
              <div
                className="sales-kanban-cards relative flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-y-contain p-2.5 [&>*]:shrink-0"
                tabIndex={0}
                role="region"
                aria-labelledby={`sales-column-${stage}`}
              >
                {rows.length
                  ? rows.map(quote => <QuoteCard key={quote.id} quote={quote} spanish={spanish} onOpen={onOpen} onDelete={onDelete} onLossClose={onLossClose} />)
                  : <div className="flex min-h-[164px] flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-[#4e2069]/20 bg-card/60 px-4 py-5 text-center">
                    <span className="mb-2 h-1 w-8 rounded-full" style={{ backgroundColor: `${color}70` }} />
                    <p className="text-xs font-medium text-foreground">{emptyLabel}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">{spanish ? "Las nuevas oportunidades aparecerán aquí." : "New opportunities will appear here."}</p>
                  </div>}
              </div>
            </section>
              );
            })()
          ))}
        </div>
      </div>
    </section>
  );
}

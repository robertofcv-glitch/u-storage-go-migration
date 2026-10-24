import { useMemo, type ReactNode } from "react";
import { CalendarDays, ChevronRight, MapPin, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { COMMERCIAL_LABELS, type CommercialStage } from "@shared/quoteLifecycle";
import { SALES_STAGES, SALES_STAGE_COLORS, salesStage, type SalesStage } from "@shared/quoteSalesWorkspace";

export type SalesQuoteRow = {
  id: string;
  quoteNumber?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  fromAddress?: string | null;
  toAddress?: string | null;
  moveDate?: string | null;
  createdAt?: string | null;
  commercialStage?: string | null;
  commercialState?: string | null;
  commercialEvidenceUnavailable?: boolean;
  isPartial?: boolean | null;
  finalPrice?: string | null;
  priceProposalAmount?: string | null;
  priceProposalCurrency?: string | null;
  suggestedPrice?: string | null;
  estimatedCost?: string | null;
  estimatedCurrency?: string | null;
  followUpOwner?: { id?: string; fullName?: string | null; email?: string | null } | null;
  followUpOwnerId?: string | null;
  user?: { fullName?: string | null; email?: string | null } | null;
};

type Props<T extends SalesQuoteRow> = {
  quotes: T[];
  spanish: boolean;
  view: "list" | "board";
  onOpen: (id: string) => void;
  onDelete?: (quote: T) => ReactNode;
};

function stageLabel(stage: SalesStage, spanish: boolean) {
  return COMMERCIAL_LABELS[stage as CommercialStage | "needs_review"][spanish ? "es" : "en"];
}

function QuoteCard<T extends SalesQuoteRow>({ quote, spanish, onOpen, onDelete }: { quote: T; spanish: boolean; onOpen: (id: string) => void; onDelete?: (quote: T) => React.ReactNode }) {
  const stage = salesStage(quote);
  const customer = quote.contactName || quote.user?.fullName || quote.contactEmail || quote.user?.email || (spanish ? "Cliente sin nombre" : "Unnamed customer");
  const owner = quote.followUpOwner?.fullName || quote.followUpOwner?.email ||
    (quote.followUpOwnerId ? (spanish ? "Responsable no disponible" : "Owner unavailable") : (spanish ? "Sin responsable" : "Unassigned"));
  const amount = quote.priceProposalAmount || quote.finalPrice || quote.suggestedPrice || quote.estimatedCost;
  const currency = quote.priceProposalAmount ? quote.priceProposalCurrency || quote.estimatedCurrency : quote.estimatedCurrency;
  const date = quote.moveDate || quote.createdAt;
  const dateLabel = date && Number.isFinite(Date.parse(date)) ? new Intl.DateTimeFormat(spanish ? "es-MX" : "en-US", { dateStyle: "medium" }).format(new Date(date)) : "—";
  return (
    <article data-testid={`quote-row-${quote.id}`} className="group min-w-0 rounded-lg border border-border/80 bg-card px-3 py-3 transition-colors hover:border-[#4e2069]/35 hover:bg-[#fbf9fc]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-semibold text-[#4e2069]">{quote.quoteNumber || quote.id.slice(0, 8)}</span>
            <Badge variant="outline" className="max-w-full border-0 px-2 py-0.5 text-[11px] font-semibold" style={{ color: SALES_STAGE_COLORS[stage], backgroundColor: `${SALES_STAGE_COLORS[stage]}18` }}>{stageLabel(stage, spanish)}</Badge>
            {quote.commercialEvidenceUnavailable && <Badge variant="outline" className="border-amber-500/50 text-amber-800">{spanish ? "Evidencia no disponible" : "Evidence unavailable"}</Badge>}
          </div>
          <p className="mt-1 truncate text-sm font-semibold" title={customer}>{customer}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex min-w-0 items-center gap-1"><MapPin className="h-3 w-3 shrink-0" /><span className="max-w-[180px] truncate" title={quote.fromAddress || ""}>{quote.fromAddress || "—"}</span></span>
            <span aria-hidden="true" className="text-[#ff6c00]">→</span>
            <span className="inline-flex min-w-0 items-center gap-1"><MapPin className="h-3 w-3 shrink-0" /><span className="max-w-[180px] truncate" title={quote.toAddress || ""}>{quote.toAddress || "—"}</span></span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1"><CalendarDays className="h-3 w-3" />{dateLabel}<span className="sr-only">{quote.moveDate ? (spanish ? "Fecha de mudanza" : "Move date") : (spanish ? "Fecha de creación" : "Created date")}</span></span>
            <span className="inline-flex min-w-0 items-center gap-1"><UserRound className="h-3 w-3" /><span className="max-w-[170px] truncate">{owner}</span></span>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <span className="text-sm font-semibold tabular-nums">{amount ? `${Number(amount).toLocaleString(spanish ? "es-MX" : "en-US")}${currency ? ` ${currency}` : ""}` : "—"}</span>
          <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => onOpen(quote.id)}>
            {spanish ? "Abrir" : "Open"}<ChevronRight className="ml-1 h-3.5 w-3.5" />
          </Button>
          {onDelete?.(quote)}
        </div>
      </div>
    </article>
  );
}

export function QuoteViews<T extends SalesQuoteRow>({ quotes, spanish, view, onOpen, onDelete }: Props<T>) {
  const columns = useMemo(() => [...SALES_STAGES].map(stage => ({ stage, quotes: quotes.filter(quote => salesStage(quote) === stage) })), [quotes]);
  const emptyLabel = spanish ? "No hay cotizaciones en esta etapa." : "No quotes in this stage.";
  if (view === "list") {
    return <div className="space-y-2" aria-label={spanish ? "Lista de cotizaciones" : "Quote list"}>
      {quotes.map(quote => <QuoteCard key={quote.id} quote={quote} spanish={spanish} onOpen={onOpen} onDelete={onDelete} />)}
    </div>;
  }
  return (
    <div className="-mx-1 overflow-x-auto pb-3" aria-label={spanish ? "Tablero Kanban de solo lectura" : "Read-only quote board"}>
      <div className="flex min-w-max items-start gap-3 px-1">
        {columns.map(({ stage, quotes: rows }) => (
          <section key={stage} aria-labelledby={`sales-column-${stage}`} className="w-[276px] rounded-xl border bg-[#f8f6f9] p-2.5">
            <header className="mb-2 flex items-center justify-between gap-2 px-1">
              <h3 id={`sales-column-${stage}`} className="text-sm font-semibold">{stageLabel(stage, spanish)}</h3>
              <span className="rounded-full bg-card px-2 py-0.5 font-mono text-xs tabular-nums" aria-label={`${rows.length} ${spanish ? "cotizaciones" : "quotes"}`}>{rows.length}</span>
            </header>
            <div className="space-y-2">
              {rows.length ? rows.map(quote => <QuoteCard key={quote.id} quote={quote} spanish={spanish} onOpen={onOpen} onDelete={onDelete} />) : <p className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">{emptyLabel}</p>}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

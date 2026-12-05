import { useState, type ReactNode } from "react";
import { formatQuantity } from "@shared/numberPresentation";
import { COMMERCIAL_LABELS } from "@shared/quoteLifecycle";
import { COMMERCIAL_GROUP_LABELS, commercialGroup } from "@shared/quoteLifecycle";
import { SALES_STAGE_COLORS, salesStage, salesAdministrativeOutcome, type SalesStage } from "@shared/quoteSalesWorkspace";
import { captureOrigin, identityLabel, numericValue, quoteAmount, quoteMarketingTag, LIST_PAGE_SIZE } from "@shared/quoteList";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronLeft, ChevronRight, Columns3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { SalesQuoteRow } from "./QuoteViews";

import { WorkspaceTableShell, WorkspaceTableViewport } from "@/components/services/WorkspacePresentation";

export type QuoteTableSortKey = "amount" | "volume" | "createdAt" | "moveDate";

export type QuoteTableState = {
  sort: QuoteTableSortKey;
  direction: "asc" | "desc";
  onSort: (key: QuoteTableSortKey) => void;
  page: number;
  pageCount: number;
  total: number;
  onPage: (page: number) => void;
  totalVerified?: boolean;
};

type QuoteTableProps<T extends SalesQuoteRow> = {
  quotes: T[];
  spanish: boolean;
  onOpen: (id: string, quote?: T) => void;
  onDelete?: (quote: T) => ReactNode;
  onLossClose?: (quote: T) => ReactNode;
  tableState?: QuoteTableState;
};

type ColumnKey = "origin" | "creator" | "owner" | "campaign" | "content" | "amount" | "volume" | "createdAt" | "moveDate";

const INITIAL_COLUMNS: Record<ColumnKey, boolean> = {
  origin: true,
  creator: true,
  owner: true,
  campaign: true,
  content: true,
  amount: true,
  volume: true,
  createdAt: true,
  moveDate: true,
};

function stageLabel(stage: SalesStage, spanish: boolean) {
  return COMMERCIAL_LABELS[stage][spanish ? "es" : "en"];
}

function formatDate(value: string | null | undefined, spanish: boolean) {
  if (!value || !Number.isFinite(Date.parse(value))) return "—";
  return new Intl.DateTimeFormat(spanish ? "es-MX" : "en-US", { dateStyle: "medium" }).format(new Date(value));
}

function amountLabel(quote: SalesQuoteRow, spanish: boolean) {
  const amount = quoteAmount(quote);
  if (amount.value === null) return { text: "—", source: null as string | null };
  const text = formatQuantity(String(amount.value), spanish ? "es" : "en");
  return { text: `${text} ${amount.currency || (spanish ? "(moneda no registrada)" : "(currency not recorded)")}`, source: amount.source };
}

function personLabel(person: { fullName?: string | null; email?: string | null } | null | undefined, fallback: string) {
  const identity = identityLabel(person, "");
  return {
    name: person?.fullName?.trim() || identity || fallback,
    email: person?.fullName?.trim() ? person?.email?.trim() || null : null,
  };
}

function SortButton({
  label,
  sortKey,
  tableState,
  spanish,
}: {
  label: string;
  sortKey: QuoteTableSortKey;
  tableState?: QuoteTableState;
  spanish: boolean;
}) {
  const active = tableState?.sort === sortKey;
  const Icon = !active ? ArrowUpDown : tableState?.direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      onClick={() => tableState?.onSort(sortKey)}
      disabled={!tableState}
      className="inline-flex min-h-8 items-center gap-1.5 rounded px-1.5 text-left font-semibold text-[#51465a] outline-none transition-colors hover:bg-[#f1edf4] focus-visible:ring-2 focus-visible:ring-[#4e2069] disabled:cursor-default disabled:hover:bg-transparent"
      aria-label={tableState
        ? `${label}. ${active ? (tableState.direction === "asc" ? (spanish ? "Ascendente" : "Ascending") : (spanish ? "Descendente" : "Descending")) : (spanish ? "Sin ordenar" : "Not sorted")}. ${spanish ? "Activar para ordenar" : "Activate to sort"}.`
        : label}
      aria-disabled={!tableState}
    >
      {label}<Icon className="h-3.5 w-3.5 shrink-0 text-[#806f89]" aria-hidden="true" />
    </button>
  );
}

export function QuoteTable<T extends SalesQuoteRow>({
  quotes,
  spanish,
  onOpen,
  onDelete,
  onLossClose,
  tableState,
}: QuoteTableProps<T>) {
  const [visible, setVisible] = useState(INITIAL_COLUMNS);
  const label = (en: string, es: string) => spanish ? es : en;
  const originLabels = {
    public: label("Public", "Pública"),
    assisted: label("Assisted", "Asistida"),
    self_service: label("Self-service", "Autoservicio"),
    unknown: label("Unavailable", "No disponible"),
  };
  const sourceLabels: Record<string, string> = {
    proposal: label("Proposal", "Propuesta"),
    final: label("Final", "Final"),
    suggested: label("Suggested", "Sugerida"),
    estimate: label("Estimate", "Estimación"),
  };
  const visibleColumnCount = 3 + Object.values(visible).filter(Boolean).length;
  const page = tableState?.page ?? 1;
  const pageCount = tableState?.pageCount ?? 1;
  const total = tableState?.total ?? quotes.length;
  const pageSize = tableState ? LIST_PAGE_SIZE : quotes.length;
  const firstResult = total === 0 ? 0 : tableState ? (page - 1) * pageSize + 1 : 1;
  const lastResult = tableState ? Math.min((page - 1) * pageSize + quotes.length, total) : quotes.length;

  return (
      <WorkspaceTableShell className="sales-quote-table-workspace flex min-h-0 min-w-0 w-full flex-1 flex-col" ariaLabel={label("Quote requests", "Solicitudes de cotización")}>
      <div className="mb-2 flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#756a7c]">
          {tableState?.totalVerified === false
            ? label(`${total.toLocaleString()} loaded matches · total unverified`, `${total.toLocaleString()} coincidencias cargadas · total sin verificar`)
            : label(`${total.toLocaleString()} requests`, `${total.toLocaleString()} solicitudes`)}
          {tableState && <span className="ml-1.5 text-[#958a9c]">· {label(`page ${page} of ${pageCount}`, `página ${page} de ${pageCount}`)}</span>}
        </p>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 border-[#4e2069]/20 bg-card px-2.5 text-xs font-medium text-[#51465a] hover:bg-[#f4eff7] focus-visible:ring-2 focus-visible:ring-[#4e2069]"
            >
              <Columns3 className="h-3.5 w-3.5" />
              {label("Columns", "Columnas")}
              <ChevronDown className="h-3 w-3 opacity-60" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel className="text-xs text-muted-foreground">{label("Show columns", "Mostrar columnas")}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {([
              ["origin", label("Capture origin", "Origen de captura")],
              ["creator", label("Entered by", "Registrada por")],
              ["owner", label("Current owner", "Responsable actual")],
              ["campaign", label("UTM campaign", "Campaña UTM")],
              ["content", label("UTM content", "Contenido UTM")],
              ["amount", label("Quote amount", "Importe")],
              ["volume", label("Vehicle volume", "Volumen del vehículo")],
              ["createdAt", label("Created", "Creada")],
              ["moveDate", label("Move date", "Fecha de mudanza")],
            ] as [ColumnKey, string][]).map(([key, title]) => (
              <DropdownMenuCheckboxItem
                key={key}
                checked={visible[key]}
                onCheckedChange={(checked) => setVisible(current => ({ ...current, [key]: checked === true }))}
                onSelect={event => event.preventDefault()}
                className="text-xs"
              >
                {title}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <p className="mb-2 text-xs text-muted-foreground">{label("Customer quote amount, not internal cost. Amount sorting groups currencies alphabetically (unknown last), then sorts within each currency; no currency conversion.", "Importe cotizado al cliente, no costo interno. El orden por importe agrupa monedas alfabéticamente (sin moneda al final), luego ordena dentro de cada moneda; sin conversión.")}</p>

      <WorkspaceTableViewport
        className="sales-quote-table-scroll"
        ariaLabel={label("Quote table, scroll horizontally for all columns and vertically to browse requests", "Tabla de cotizaciones, desplácese horizontalmente para ver todas las columnas y verticalmente para recorrer solicitudes")}
        tableClassName="w-full min-w-[1120px] border-separate border-spacing-0 text-left text-xs"
      >
          <thead className="border-b border-[#4e2069]/15 bg-[#f7f4f8]">
            <tr>
              <th scope="col" className="sticky left-0 top-0 z-30 min-w-[210px] border-r border-[#4e2069]/10 bg-[#f7f4f8] px-3 py-2.5 text-[10px] font-bold uppercase tracking-[0.09em] text-[#756a7c]">{label("Customer", "Cliente")}</th>
              <th scope="col" className="sticky top-0 z-20 min-w-[126px] bg-[#f7f4f8] px-3 py-2.5 text-[10px] font-bold uppercase tracking-[0.09em] text-[#756a7c]">{label("Stage", "Etapa")}</th>
              {visible.origin && <th scope="col" className="sticky top-0 z-20 min-w-[116px] bg-[#f7f4f8] px-3 py-2.5 text-[10px] font-bold uppercase tracking-[0.09em] text-[#756a7c]">{label("Capture origin", "Origen")}</th>}
              {visible.creator && <th scope="col" className="sticky top-0 z-20 min-w-[180px] bg-[#f7f4f8] px-3 py-2.5 text-[10px] font-bold uppercase tracking-[0.09em] text-[#756a7c]">{label("Entered by", "Registrada por")}</th>}
              {visible.owner && <th scope="col" className="sticky top-0 z-20 min-w-[180px] bg-[#f7f4f8] px-3 py-2.5 text-[10px] font-bold uppercase tracking-[0.09em] text-[#756a7c]">{label("Current owner", "Responsable actual")}</th>}
              {visible.campaign && <th scope="col" className="sticky top-0 z-20 min-w-[150px] bg-[#f7f4f8] px-3 py-2.5 text-[10px] font-bold uppercase tracking-[0.09em] text-[#756a7c]">{label("UTM campaign", "Campaña UTM")}</th>}
              {visible.content && <th scope="col" className="sticky top-0 z-20 min-w-[150px] bg-[#f7f4f8] px-3 py-2.5 text-[10px] font-bold uppercase tracking-[0.09em] text-[#756a7c]">{label("UTM content", "Contenido UTM")}</th>}
              {visible.amount && <th scope="col" aria-sort={tableState?.sort === "amount" ? (tableState.direction === "asc" ? "ascending" : "descending") : "none"} className="sticky top-0 z-20 min-w-[145px] bg-[#f7f4f8] px-2 py-1.5"><SortButton spanish={spanish} label={label("Quote amount", "Importe cotizado")} sortKey="amount" tableState={tableState} /></th>}
              {visible.volume && <th scope="col" aria-sort={tableState?.sort === "volume" ? (tableState.direction === "asc" ? "ascending" : "descending") : "none"} className="sticky top-0 z-20 min-w-[130px] bg-[#f7f4f8] px-2 py-1.5"><SortButton spanish={spanish} label={label("Volume (m³)", "Volumen (m³)")} sortKey="volume" tableState={tableState} /></th>}
              {visible.createdAt && <th scope="col" aria-sort={tableState?.sort === "createdAt" ? (tableState.direction === "asc" ? "ascending" : "descending") : "none"} className="sticky top-0 z-20 min-w-[130px] bg-[#f7f4f8] px-2 py-1.5"><SortButton spanish={spanish} label={label("Created", "Creada")} sortKey="createdAt" tableState={tableState} /></th>}
              {visible.moveDate && <th scope="col" aria-sort={tableState?.sort === "moveDate" ? (tableState.direction === "asc" ? "ascending" : "descending") : "none"} className="sticky top-0 z-20 min-w-[130px] bg-[#f7f4f8] px-2 py-1.5"><SortButton spanish={spanish} label={label("Move date", "Mudanza")} sortKey="moveDate" tableState={tableState} /></th>}
              <th scope="col" className="sticky right-0 top-0 z-30 min-w-[128px] border-l border-[#4e2069]/10 bg-[#f7f4f8] px-3 py-2.5 text-right text-[10px] font-bold uppercase tracking-[0.09em] text-[#756a7c]">{label("Actions", "Acciones")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#4e2069]/10">
            {quotes.map((quote) => {
              const stage = salesStage(quote);
              const customer = quote.contactName?.trim() || quote.user?.fullName?.trim() || label("Unnamed customer", "Cliente sin nombre");
              const email = quote.contactEmail?.trim() || quote.user?.email?.trim();
              const phone = quote.contactPhone?.trim() || quote.user?.phone?.trim();
              const creator = personLabel(quote.creator, label("Creator unavailable", "Creador no disponible"));
              const owner = personLabel(
                quote.followUpOwner,
                quote.followUpOwnerId ? label("Owner unavailable", "Responsable no disponible") : label("Unassigned", "Sin responsable"),
              );
              const amount = amountLabel(quote, spanish);
              const volume = numericValue(quote.requiredVehicleVolumeM3);
              const origin = captureOrigin(quote);
              const campaign = quoteMarketingTag(quote, "campaign");
              const content = quoteMarketingTag(quote, "content");
              const isContinuableDraft = stage === "draft" && quote.continuation?.allowed === true &&
                (origin === "public" || origin === "assisted");
              const identifier = quote.quoteNumber || quote.id;
              return (
                  <tr key={quote.id} data-testid={`quote-row-${quote.id}`} className="group bg-card transition-colors hover:bg-[#faf8fb]">
                    <th scope="row" className="sticky left-0 z-10 border-r border-[#4e2069]/10 bg-card px-3 py-2.5 text-left group-hover:bg-[#faf8fb]">
                      <div className="max-w-[260px]">
                        <p className="truncate text-[13px] font-semibold text-[#24152e]" title={customer}>{customer}</p>
                        {email && <p className="truncate text-[11px] leading-4 text-[#786d7f]" title={email}>{email}</p>}
                        {phone && <p data-testid="quote-contact-phone" className="truncate text-[11px] leading-4 text-[#958a9c]" title={phone}>{phone}</p>}
                        <span className="mt-0.5 block truncate font-mono text-[10px] text-[#8c7d93]" title={identifier}>{identifier}</span>
                      </div>
                    </th>
                    <td className="px-3 py-2.5">
                      <Badge variant="outline" className="max-w-full border-0 px-2 py-1 text-[10px] font-semibold leading-tight" style={{ color: SALES_STAGE_COLORS[stage], backgroundColor: `${SALES_STAGE_COLORS[stage]}18` }}>
                        {stageLabel(stage, spanish)}
                      </Badge>
                      {quote.advancedWithoutSending && <p className="mt-1 text-[11px] text-amber-900">{spanish ? "Avanzada sin enviar" : "Advanced without sending"}</p>}
                      {salesAdministrativeOutcome(quote) && <p className="mt-1 text-[11px] text-amber-900">{spanish ? "Ubicación administrativa" : "Administrative placement"}</p>}
                      {commercialGroup(stage) === "closed" && <p className="mt-1 text-[10px] font-medium text-muted-foreground">{COMMERCIAL_GROUP_LABELS.closed[spanish ? "es" : "en"]}</p>}
                      {quote.commercialClassificationFallback && <p className="mt-1 max-w-52 text-[11px] text-muted-foreground">{label("New · historical classification, not a new submission.", "Nueva · clasificación histórica; no es una nueva solicitud.")}</p>}
                      {(quote.commercialEvidenceConflict || quote.commercialState === "needs_review") && <p className="mt-1 max-w-52 text-[11px] text-amber-900">{label("Evidence pending or contradictory; obligations and safeguards remain.", "Evidencia pendiente o contradictoria; se conservan las obligaciones y validaciones.")}</p>}
                      {quote.commercialEvidenceUnavailable && <p className="mt-1 max-w-52 text-[11px] text-amber-900">{label("Evidence verification pending; existing obligations remain. Does not confirm payment.", "Verificación de evidencia pendiente; se conservan las obligaciones. No confirma pagos.")}</p>}
                      {quote.acquisitionAvailable === false && <p className="mt-1 max-w-52 text-[11px] text-muted-foreground">{label("Acquisition history unavailable; saved capture origin is separate.", "Historial de adquisición no disponible; el origen de captura guardado es independiente.")}</p>}
                    </td>
                    {visible.origin && <td className="px-3 py-2.5">
                      <span className={`inline-flex items-center gap-1.5 text-[11px] ${origin === "unknown" ? "text-[#8c7d93]" : "text-[#55475f]"}`}>
                        <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${origin === "unknown" ? "bg-[#b9afbe]" : "bg-[#80618e]"}`} />
                        {originLabels[origin]}
                      </span>
                    </td>}
                    {visible.creator && <td className="px-3 py-2.5">
                      <p className="max-w-[180px] truncate text-[11px] font-semibold text-[#55475f]" title={creator.name}>{creator.name}</p>
                      {creator.email
                        ? <p className="max-w-[180px] truncate text-[10px] text-[#8c7d93]" title={creator.email}>{creator.email}</p>
                        : quote.createdByAdminId
                          ? <p className="text-[10px] text-[#8c7d93]">{label("Email unavailable", "Correo no disponible")}</p>
                          : <p className="text-[10px] text-[#8c7d93]">{label("Not recorded", "No registrada")}</p>}
                    </td>}
                    {visible.owner && <td className="px-3 py-2.5">
                      <p className="max-w-[180px] truncate text-[11px] font-medium text-[#55475f]" title={owner.name}>{owner.name}</p>
                      {owner.email
                        ? <p className="max-w-[180px] truncate text-[10px] text-[#8c7d93]" title={owner.email}>{owner.email}</p>
                        : quote.followUpOwnerId
                          ? <p className="text-[10px] text-[#8c7d93]">{label("Email unavailable", "Correo no disponible")}</p>
                          : <p className="text-[10px] text-[#8c7d93]">{label("No current owner", "Sin responsable actual")}</p>}
                    </td>}
                    {visible.campaign && <td className="max-w-48 px-3 py-2.5 text-[11px] text-[#55475f]"><span className="block truncate" title={campaign || undefined}>{campaign || "—"}</span></td>}
                    {visible.content && <td className="max-w-48 px-3 py-2.5 text-[11px] text-[#55475f]"><span className="block truncate" title={content || undefined}>{content || "—"}</span></td>}
                    {visible.amount && <td className="px-3 py-2.5">
                      <p className="whitespace-nowrap text-[12px] font-semibold tabular-nums text-[#34263c]">{amount.text}</p>
                      {amount.source && <p className="text-[10px] text-[#8c7d93]">{sourceLabels[amount.source]}</p>}
                    </td>}
                    {visible.volume && <td className="whitespace-nowrap px-3 py-2.5 text-[11px] tabular-nums text-[#55475f]">
                      {volume === null ? "—" : `${formatQuantity(String(volume), spanish ? "es" : "en")} m³`}
                    </td>}
                    {visible.createdAt && <td className="whitespace-nowrap px-3 py-2.5 text-[11px] tabular-nums text-[#55475f]">{formatDate(quote.createdAt, spanish)}</td>}
                    {visible.moveDate && <td className="whitespace-nowrap px-3 py-2.5 text-[11px] tabular-nums text-[#55475f]">{stage === "confirmed" && !quote.moveDate ? label("Date/time pending", "Fecha/hora pendiente") : formatDate(quote.moveDate, spanish)}</td>}
                    <td className="sticky right-0 z-10 border-l border-[#4e2069]/10 bg-card px-2.5 py-2 group-hover:bg-[#faf8fb]">
                      <div className="flex items-center justify-end gap-1">
                        {onDelete?.(quote)}
                        {["draft", "submitted_new", "under_review", "sent"].includes(stage) && onLossClose?.(quote)}
                        <Button type="button" size="sm" variant="outline" className="h-7 border-[#4e2069]/25 px-2 text-[11px] font-semibold text-[#4e2069] hover:bg-[#f4eff7] focus-visible:ring-2 focus-visible:ring-[#4e2069]" onClick={() => onOpen(quote.id, quote)}>
                          {isContinuableDraft ? label("Continue", "Continuar") : label("Open", "Abrir")}
                        </Button>
                      </div>
                    </td>
                  </tr>
              );
            })}
            {quotes.length === 0 && <tr>
              <td colSpan={visibleColumnCount} className="px-6 py-14 text-center">
                <p className="text-sm font-semibold text-[#51465a]">{label("No quote requests found", "No se encontraron solicitudes")}</p>
                <p className="mt-1 text-xs text-[#8c7d93]">{label("Try adjusting the current filters.", "Pruebe ajustar los filtros actuales.")}</p>
              </td>
            </tr>}
          </tbody>
      </WorkspaceTableViewport>

      <footer className="flex flex-wrap items-center justify-between gap-2 px-1 pt-2.5">
        <p className="text-[11px] text-[#8c7d93]">
          {label("Showing", "Mostrando")} <span className="font-mono tabular-nums text-[#5e5067]">{firstResult}–{lastResult}</span> {label("of", "de")} <span className="font-mono tabular-nums text-[#5e5067]">{total}</span>
          {tableState?.totalVerified === false && ` · ${label("loaded matches only", "solo coincidencias cargadas")}`}
        </p>
        {tableState && <nav className="flex items-center gap-1" aria-label={label("Quote table pages", "Páginas de la tabla")}>
          <Button type="button" variant="outline" size="icon" className="h-7 w-7 border-[#4e2069]/20" disabled={page <= 1} onClick={() => tableState.onPage(page - 1)} aria-label={label("Previous page", "Página anterior")}>
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <span className="min-w-[74px] text-center font-mono text-[10px] tabular-nums text-[#756a7c]">{page} / {pageCount}</span>
          <Button type="button" variant="outline" size="icon" className="h-7 w-7 border-[#4e2069]/20" disabled={page >= pageCount} onClick={() => tableState.onPage(page + 1)} aria-label={label("Next page", "Página siguiente")}>
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </nav>}
      </footer>
    </WorkspaceTableShell>
  );
}

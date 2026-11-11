import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertCircle, Inbox, RefreshCw, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import type { InboxStaff, InboxTicket, InboxTicketPage } from "./types";
import { dateLabel } from "./types";

type EnvironmentFilter = "all" | "production" | "development" | "unclassified";

function SkeletonList() {
  return <div className="space-y-2 p-3" aria-label="Loading inbox">
    {[0, 1, 2, 3, 4].map((item) => <div key={item} className="workspace-skeleton h-[78px] animate-pulse" />)}
  </div>;
}

type Props = {
  tickets: InboxTicket[];
  page: InboxTicketPage | undefined;
  staff: InboxStaff[];
  selectedId: string | null;
  query: string;
  statusFilter: string;
  environmentFilter: EnvironmentFilter;
  assignment: "all" | "mine" | "unassigned";
  offset: number;
  isLoading: boolean;
  isError: boolean;
  isFetching: boolean;
  onQuery: (value: string) => void;
  onStatus: (value: string) => void;
  onEnvironment: (value: EnvironmentFilter) => void;
  onAssignment: (value: "all" | "mine" | "unassigned") => void;
  onOffset: (value: number) => void;
  onSelect: (ticket: InboxTicket) => void;
  onRefresh: () => void;
  es: boolean;
  locale: string;
};

export function InboxTicketList(props: Props) {
  const { tickets, page, staff, selectedId, query, statusFilter, environmentFilter, assignment, offset, isLoading, isError, isFetching, es, locale } = props;
  const statusLabel = (value: string) => es
    ? ({ open: "Abierta", pending: "Pendiente", resolved: "Resuelta" }[value] || value)
    : value.charAt(0).toUpperCase() + value.slice(1);
  return <aside className={cn("inbox-ticket-list flex min-h-0 min-w-0 flex-col border-r", selectedId && "inbox-ticket-list-selected")}>
    <div className="space-y-3 border-b p-3">
      <div className="flex items-center justify-between"><h3 className="font-semibold">{es ? "Conversaciones" : "Conversations"}</h3><Button variant="ghost" size="icon" onClick={props.onRefresh} aria-label={es ? "Actualizar bandeja" : "Refresh inbox"}><RefreshCw className="h-4 w-4" /></Button></div>
      <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" placeholder={es ? "Buscar asunto o participante" : "Search subject or participant"} value={query} onChange={(event) => props.onQuery(event.target.value)} /></div>
      <div className="grid grid-cols-2 gap-2">
        <Select value={statusFilter} onValueChange={props.onStatus}><SelectTrigger className="h-9"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todos los estados" : "All statuses"}</SelectItem><SelectItem value="open">{statusLabel("open")}</SelectItem><SelectItem value="pending">{statusLabel("pending")}</SelectItem><SelectItem value="resolved">{statusLabel("resolved")}</SelectItem></SelectContent></Select>
        <Select value={assignment} onValueChange={(value: "all" | "mine" | "unassigned") => props.onAssignment(value)}><SelectTrigger className="h-9"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{es ? "Todos" : "Everyone"}</SelectItem><SelectItem value="mine">{es ? "Asignados a mí" : "Assigned to me"}</SelectItem><SelectItem value="unassigned">{es ? "Sin asignar" : "Unassigned"}</SelectItem></SelectContent></Select>
      </div>
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">{es ? "Filtrar por origen" : "Filter by origin"}</summary>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted/65 p-1">
          {([
            ["all", es ? "Todos" : "All"],
            ["production", es ? "Producción" : "Production"],
            ["development", es ? "Desarrollo" : "Development"],
            ["unclassified", es ? "Sin clasificar" : "Unclassified"],
          ] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={environmentFilter === value}
            onClick={() => props.onEnvironment(value)}
            className={cn("rounded-md px-2 py-1.5 text-xs transition-colors", environmentFilter === value ? "bg-card font-semibold text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>{label}</button>)}
        </div>
        <p className="mt-1 text-[10px] leading-4 text-muted-foreground">{es ? "Filtra por origen del mensaje, no por el entorno desde el que ves la bandeja." : "Filters by message source, not the runtime environment viewing this inbox."}</p>
      </details>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto">
      {isLoading ? <SkeletonList /> : isError ? <div className="p-5 text-center text-sm"><AlertCircle className="mx-auto mb-2 h-5 w-5 text-destructive" /><p>{es ? "No se pudieron cargar las conversaciones." : "Could not load conversations."}</p><Button className="mt-2" size="sm" variant="outline" onClick={props.onRefresh}>{es ? "Reintentar" : "Retry"}</Button></div>
        : tickets.length === 0 ? <div className="px-6 py-12 text-center"><Inbox className="mx-auto h-9 w-9 text-primary/40" /><p className="mt-3 font-semibold">{es ? "Bandeja vacía" : "Inbox is clear"}</p><p className="mt-1 text-sm text-muted-foreground">{es ? "No hay mensajes reales que coincidan. No se muestran conversaciones de ejemplo." : "No real messages match these filters. No sample conversations are shown."}</p></div>
          : tickets.map((ticket) => <button type="button" key={ticket.id} onClick={() => props.onSelect(ticket)} className={cn("w-full border-b p-3 text-left transition-colors hover:bg-muted/60", selectedId === ticket.id && "border-l-2 border-l-primary bg-accent/60")}>
            <div className="flex items-start justify-between gap-2"><span className="line-clamp-1 text-sm font-semibold">{ticket.subject || (es ? "(Sin asunto)" : "(No subject)")}</span><span className="shrink-0 text-[11px] text-muted-foreground">{dateLabel(ticket.updatedAt, locale)}</span></div>
            <p className="mt-1 truncate text-xs text-muted-foreground">{ticket.participants.join(", ") || "—"}</p>
            <p className="mt-1 truncate text-xs text-muted-foreground">{es ? "Correo" : "Email"} · {ticket.customer ? `${ticket.customer.name || ticket.customer.email || ticket.customer.id}` : (es ? "Sin cliente vinculado visible" : "No visible customer link")}</p>
             <div className="mt-2 flex items-center justify-between gap-2"><Badge variant="secondary" className="text-[10px]">{statusLabel(ticket.status)}</Badge><span className="truncate text-[11px] text-muted-foreground">{ticket.assignedTo ? staff.find((member) => member.id === ticket.assignedTo)?.name || (es ? "Asignado" : "Assigned") : (es ? "Sin asignar" : "Unassigned")}</span></div>
             {(() => {
               const ticketOrigins = (ticket as InboxTicket & { environments?: string[] }).environments ?? [];
               const colors: Record<string, string> = {
                 production: "border-emerald-700/20 bg-emerald-700/[.06] text-emerald-800",
                 development: "border-sky-700/20 bg-sky-700/[.06] text-sky-800",
                 unclassified: "border-amber-700/20 bg-amber-700/[.06] text-amber-900",
               };
               const label: Record<string, string> = {
                 production: es ? "Producción" : "Production",
                 development: es ? "Desarrollo" : "Development",
                 unclassified: es ? "Sin clasificar" : "Unclassified",
               };
               return ticketOrigins.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{ticketOrigins.map((origin) => <Badge key={origin} variant="outline" className={cn("h-5 px-1.5 text-[9px]", colors[origin] || "")}>{label[origin] || origin}</Badge>)}</div>;
             })()}
            {ticket.quoteId && <p className="mt-2 text-xs font-medium">{es ? "Cotización vinculada" : "Linked quote"}: {(ticket as InboxTicket & { quote?: { number: string | null } }).quote?.number || ticket.quoteId}</p>}
          </button>)}
    </div>
    <div className="flex items-center justify-between border-t p-2">
      <Button variant="ghost" size="sm" disabled={offset === 0 || isFetching} onClick={() => props.onOffset(Math.max(0, offset - 25))}>{es ? "Anterior" : "Previous"}</Button>
      <span className="text-xs text-muted-foreground">{es ? `Página ${Math.floor(offset / 25) + 1}` : `Page ${Math.floor(offset / 25) + 1}`}</span>
      <Button variant="ghost" size="sm" disabled={!page?.hasMore || isFetching} onClick={() => props.onOffset(offset + 25)}>{es ? "Siguiente" : "Next"}</Button>
    </div>
  </aside>;
}

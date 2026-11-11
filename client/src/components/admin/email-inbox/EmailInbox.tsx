import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { sendWithIntent } from "@/lib/outboundIntent";
import { hasPlatformPermission } from "../../../../../shared/platformAdmin";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { AlertCircle, CheckCircle2, Mail, Plus, X } from "lucide-react";
import { ConversationThread } from "./ConversationThread";
import { InboxTicketList } from "./InboxTicketList";
import { MailboxStatusCards } from "./MailboxStatusCards";
import { canManageCommunicationSettings } from "@shared/communicationAccess";
import { Link } from "wouter";
import { NewConversationDialog } from "./NewConversationDialog";
import { EMAIL_INBOX_API, InboxDetail, InboxMessage, InboxScope, InboxStaff, InboxTicket, InboxTicketPage, inboxScopeKey, inboxScopedUrl, jsonRequest, MailboxStatus } from "./types";
import "./email-inbox.css";

type EnvironmentFilter = "all" | "production" | "development" | "unclassified";

export function EmailInbox({ scope, embedded = false, active = true }: { scope?: InboxScope; embedded?: boolean; active?: boolean }) {
  const identity = useCurrentIdentity();
  const identityKey = JSON.stringify([identity.data?.user?.id, identity.data?.isImpersonated,
    identity.data?.operatorAccess?.activePlatformRole, identity.data?.operatorAccess?.effectivePermissions,
    identity.data?.user?.activePlatformRole, identity.data?.user?.effectivePermissions]);
  const scopeKey = `${inboxScopeKey(scope)}:${identityKey}`;
  return active ? <InboxWorkspace key={`${identityKey}:${scopeKey}`} scope={scope} scopeKey={scopeKey} embedded={embedded} /> : null;
}

function InboxWorkspace({ scope, scopeKey, embedded }: { scope?: InboxScope; scopeKey: string; embedded: boolean }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const locale = es ? "es-MX" : "en-US";
  const queryClient = useQueryClient();
  const identity = useCurrentIdentity();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [environmentFilter, setEnvironmentFilter] = useState<EnvironmentFilter>("all");
  const [assignment, setAssignment] = useState<"all" | "mine" | "unassigned">("all");
  const [offset, setOffset] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [composeGeneration, setComposeGeneration] = useState(0);
  const [successMessage, setSuccessMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const scoped = !!(scope?.customerId?.trim() || scope?.quoteId?.trim() || scope?.serviceId?.trim() || scope?.customerContextQuoteId?.trim());
  const customerScoped = !!(scope?.customerId || scope?.customerContextQuoteId) && !scope?.quoteId && !scope?.serviceId;
  const scopeLabel = scope?.quoteId?.trim() || scope?.serviceId?.trim()
    ? (es ? "Vista filtrada a esta cotización o servicio" : "Filtered to this quote or service")
    : scope?.customerId?.trim() || scope?.customerContextQuoteId?.trim()
      ? (es ? "Todas las conversaciones de este cliente" : "All conversations for this customer")
      : (es ? "Todos los clientes" : "All customers");

  const statusQuery = useQuery<MailboxStatus>({
    queryKey: [EMAIL_INBOX_API, scopeKey, "status"],
    queryFn: () => jsonRequest(inboxScopedUrl(`${EMAIL_INBOX_API}/status`, scope)),
    refetchInterval: 45_000,
    refetchIntervalInBackground: false,
  });
  const status = statusQuery.data;
  const generalReleaseConfirmed = !!status?.generalReleaseApproved;
  const ticketsQuery = useQuery<InboxTicketPage>({
    queryKey: [EMAIL_INBOX_API, scopeKey, "tickets", query, statusFilter, assignment, environmentFilter, offset],
    queryFn: () => {
      const params = new URLSearchParams({ q: query, status: statusFilter, assignment, environment: environmentFilter, offset: String(offset) });
       return jsonRequest(inboxScopedUrl(`${EMAIL_INBOX_API}/tickets?${params}`, scope));
    },
    enabled: !!status?.storeReady,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const detailQuery = useQuery<InboxDetail>({
    queryKey: [EMAIL_INBOX_API, scopeKey, "tickets", selectedId],
    queryFn: () => jsonRequest(inboxScopedUrl(`${EMAIL_INBOX_API}/tickets/${selectedId}`, scope)),
    enabled: !!selectedId && !!status?.storeReady,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const staffQuery = useQuery<{ staff: InboxStaff[] }>({
    queryKey: [EMAIL_INBOX_API, scopeKey, "staff"],
    queryFn: () => jsonRequest(inboxScopedUrl(`${EMAIL_INBOX_API}/staff`, scope)),
    enabled: !!status?.storeReady,
  });
  const createMessage = useMutation({
    mutationFn: (payload: { to: string[]; subject: string; body: string; attachments: Array<{ filename: string; mimeType: string; data: string }> }) =>
      sendWithIntent(inboxScopedUrl(`${EMAIL_INBOX_API}/tickets`, scope), payload),
    onSuccess: (message: InboxMessage) => {
      setNewOpen(false);
       setComposeGeneration(value => value + 1);
      if (message.ticketId) setSelectedId(message.ticketId);
      setOffset(0);
       queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API] });
      setSuccessMessage(es ? "Conversación creada" : "Conversation created");
      setActionError("");
    },
    onError: (error: Error) => setActionError(`${error.message} ${es ? "El borrador permanece disponible y el reintento usa la misma intención." : "Your draft remains available and retry uses the same intent."}`),
  });
  const recipientsQuery = useQuery<{ to: string[]; customerId: string }>({
    queryKey: [EMAIL_INBOX_API, scopeKey, "customer-recipients"],
    queryFn: () => jsonRequest(inboxScopedUrl(`${EMAIL_INBOX_API}/customer-recipients`, scope)),
    enabled: customerScoped && !!status?.storeReady,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API, scopeKey] });
    setSuccessMessage("");
    setActionError("");
  };
  const reportSuccess = (message: string) => { setSuccessMessage(message); setActionError(""); };
  const reportError = (message: string) => { setActionError(message); setSuccessMessage(""); };
  const selectTicket = (ticket: InboxTicket) => {
    setSelectedId(ticket.id);
    setActionError("");
    setSuccessMessage("");
  };
  const effectivePermissions = identity.data?.isImpersonated
    ? identity.data.operatorAccess?.effectivePermissions || []
    : identity.data?.user?.effectivePermissions || [];
  const canLinkQuote = hasPlatformPermission(effectivePermissions, "module:quotes");
  const canLinkContact = hasPlatformPermission(effectivePermissions, "module:users");
  const tickets = status?.storeReady ? ticketsQuery.data?.tickets ?? [] : [];
  const queryFailure = statusQuery.isError || ticketsQuery.isError;

  return <section className="email-inbox-scope min-w-0 space-y-4 break-words [overflow-wrap:anywhere]" aria-label={es ? "Bandeja unificada de correo" : "Unified email inbox"}>
    <div className="workspace-hero !rounded-xl !px-5 !py-5">
      <div className="inbox-hero-content relative z-[1] flex flex-col justify-between gap-4">
        <div>
          <p className="workspace-kicker !text-orange-200">{es ? "ATENCIÓN AL CLIENTE · CORREO" : "CUSTOMER CARE · EMAIL"}</p>
          <h2 className="mt-1 text-2xl font-semibold text-white">{es ? "Bandeja unificada" : "Unified inbox"}</h2>
          <p className="mt-1 max-w-xl text-sm text-white/75">{es ? "Respuestas, asignaciones y notas privadas en un mismo hilo." : "Replies, assignments, and private notes in one thread."}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!embedded && canManageCommunicationSettings(effectivePermissions) && <Link href="/admin/dashboard/communication-settings" className="inline-flex min-h-10 items-center rounded-md border border-white/25 px-3 text-sm text-white">{es ? "Sistema · Comunicaciones" : "System · Communications"}</Link>}
          <Button platformAction="action:communications_inbox:manage" disabled={(scoped && !customerScoped) || (customerScoped && !recipientsQuery.data?.to.length) || !status?.sendReady} className="bg-[hsl(var(--action))] text-[hsl(var(--action-foreground))] hover:bg-[hsl(var(--action)/.86)]" onClick={() => setNewOpen(true)}><Plus className="mr-2 h-4 w-4" />{es ? "Nuevo correo" : "New email"}</Button>
        </div>
      </div>
    </div>
    {customerScoped && <p className="text-sm leading-5 text-muted-foreground">{es ? "Alcance de todo el cliente: incluye conversaciones de sus otras cotizaciones; no se limita a la cotización abierta. Los mensajes nuevos se vinculan al cliente." : "Customer-wide view: includes conversations across this customer's other quotes, not only the quote currently open. New messages link to the customer."}</p>}
    {customerScoped && status?.storeReady && (recipientsQuery.isError || (recipientsQuery.isSuccess && !recipientsQuery.data.to.length)) && <p role="status" className="text-sm text-amber-900">{es ? "No se pudo verificar un correo autorizado del cliente. Revisa el perfil y los vínculos en la bandeja general." : "No authorized customer email could be verified. Review the profile and links in the general inbox."}</p>}

    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2">
      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{es ? "Alcance de esta vista" : "Current view"}</span>
      <span className="text-sm font-medium">{scopeLabel}</span>
    </div>
    {statusQuery.isLoading ? <div className="workspace-skeleton h-14 animate-pulse" /> : status && <MailboxStatusCards status={status} es={es} />}

    {queryFailure && <div className="flex items-center justify-between rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">
      <span>{es ? "No se pudo cargar el estado o la bandeja." : "Could not load mailbox status or inbox."}</span>
      <Button size="sm" variant="outline" onClick={refreshAll}>{es ? "Reintentar" : "Retry"}</Button>
    </div>}
    {successMessage && <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-700/20 bg-emerald-700/[.06] p-3 text-sm text-emerald-900"><CheckCircle2 className="h-4 w-4" />{successMessage}<button className="ml-auto" onClick={() => setSuccessMessage("")} aria-label="Dismiss"><X className="h-4 w-4" /></button></div>}
    {actionError && <div role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"><AlertCircle className="h-4 w-4 shrink-0" /><span>{actionError}</span><button className="ml-auto" onClick={() => setActionError("")} aria-label="Dismiss"><X className="h-4 w-4" /></button></div>}

    {status?.storeReady && <Card className="overflow-hidden">
      <CardContent className={selectedId ? "inbox-layout inbox-layout-selected grid min-h-[620px] min-w-0 grid-cols-1 p-0" : "inbox-layout grid min-h-[620px] min-w-0 grid-cols-1 p-0"}>
        <InboxTicketList
          tickets={tickets}
          page={ticketsQuery.data}
          staff={staffQuery.data?.staff ?? []}
          selectedId={selectedId}
          query={query}
          statusFilter={statusFilter}
          environmentFilter={environmentFilter}
          assignment={assignment}
          offset={offset}
          isLoading={statusQuery.isLoading || ticketsQuery.isLoading}
          isError={ticketsQuery.isError}
          isFetching={ticketsQuery.isFetching}
          onQuery={(value) => { setQuery(value); setOffset(0); }}
          onStatus={(value) => { setStatusFilter(value); setOffset(0); }}
          onEnvironment={(value) => { setEnvironmentFilter(value); setOffset(0); }}
          onAssignment={(value) => { setAssignment(value); setOffset(0); }}
          onOffset={setOffset}
          onSelect={selectTicket}
          onRefresh={() => void ticketsQuery.refetch()}
          es={es}
          locale={locale}
        />
        {selectedId ? <ConversationThread
          key={`${scopeKey}:${selectedId}`}
          ticketId={selectedId}
          scope={scope}
          cacheScopeKey={scopeKey}
          detail={detailQuery.data}
          isLoading={detailQuery.isLoading}
          isError={detailQuery.isError}
          refetchDetail={() => void detailQuery.refetch()}
          status={status}
          staff={staffQuery.data?.staff ?? []}
          releaseConfirmed={generalReleaseConfirmed}
           canLinkQuote={canLinkQuote}
           canLinkContact={canLinkContact}
          onBack={() => setSelectedId(null)}
          onSuccess={reportSuccess}
          onError={reportError}
          es={es}
          locale={locale}
        /> : <main className="inbox-empty-state hidden min-w-0 flex-col items-center justify-center p-8 text-center">
          <Mail className="h-10 w-10 text-primary/35" />
          <h3 className="mt-3 font-semibold">{es ? "Todo listo para atender" : "Ready for the next reply"}</h3>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">{es ? "Elige una conversación para revisar o responder." : "Select a conversation to review or reply."}</p>
        </main>}
      </CardContent>
    </Card>}

    <NewConversationDialog
      key={composeGeneration}
      open={newOpen && (!scoped || customerScoped)}
      allowedRecipients={customerScoped ? recipientsQuery.data?.to ?? [] : undefined}
      pending={createMessage.isPending}
      status={status}
      releaseConfirmed={generalReleaseConfirmed}
      onClose={() => setNewOpen(false)}
      onSend={(payload) => { setActionError(""); createMessage.mutate(payload); }}
      onError={reportError}
    />
  </section>;
}

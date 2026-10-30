import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { sendWithIntent } from "@/lib/outboundIntent";
import { hasPlatformPermission } from "../../../../../shared/platformAdmin";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { AlertCircle, CheckCircle2, Mail, Plus, Settings2, X } from "lucide-react";
import { ConversationThread } from "./ConversationThread";
import { InboxTicketList } from "./InboxTicketList";
import { MailboxSettings } from "./MailboxSettings";
import { MailboxStatusCards } from "./MailboxStatusCards";
import { inboxReadinessExplanation } from "@shared/emailInboxReadiness";
import { NewConversationDialog } from "./NewConversationDialog";
import { EMAIL_INBOX_API, InboxDetail, InboxMessage, InboxStaff, InboxTicket, InboxTicketPage, jsonRequest, MailboxStatus } from "./types";

type EnvironmentFilter = "all" | "production" | "development" | "unclassified";

export function EmailInbox() {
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");
  const [actionError, setActionError] = useState("");

  const statusQuery = useQuery<MailboxStatus>({
    queryKey: [EMAIL_INBOX_API, "status"],
    queryFn: () => jsonRequest(`${EMAIL_INBOX_API}/status`),
  });
  const status = statusQuery.data;
  const sharedStatus = status as (MailboxStatus & { shared?: boolean; storeReady?: boolean }) | undefined;
  const generalReleaseConfirmed = !!status?.generalReleaseApproved;
  const ticketsQuery = useQuery<InboxTicketPage>({
    queryKey: [EMAIL_INBOX_API, "tickets", query, statusFilter, assignment, environmentFilter, offset],
    queryFn: () => {
      const params = new URLSearchParams({ q: query, status: statusFilter, assignment, environment: environmentFilter, offset: String(offset) });
      return jsonRequest(`${EMAIL_INBOX_API}/tickets?${params}`);
    },
    enabled: !!status?.storeReady,
  });
  const detailQuery = useQuery<InboxDetail>({
    queryKey: [EMAIL_INBOX_API, "tickets", selectedId],
    queryFn: () => jsonRequest(`${EMAIL_INBOX_API}/tickets/${selectedId}`),
    enabled: !!selectedId && !!status?.storeReady,
  });
  const staffQuery = useQuery<{ staff: InboxStaff[] }>({
    queryKey: [EMAIL_INBOX_API, "staff"],
    queryFn: () => jsonRequest(`${EMAIL_INBOX_API}/staff`),
    enabled: !!status?.storeReady,
  });
  const createMessage = useMutation({
    mutationFn: (payload: { to: string[]; subject: string; body: string; attachments: Array<{ filename: string; mimeType: string; data: string }> }) =>
      sendWithIntent(`${EMAIL_INBOX_API}/tickets`, payload),
    onSuccess: (message: InboxMessage) => {
      setNewOpen(false);
      if (message.ticketId) setSelectedId(message.ticketId);
      setOffset(0);
      queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API, "tickets"] });
      setSuccessMessage(es ? "Conversación creada" : "Conversation created");
      setActionError("");
    },
    onError: (error: Error) => setActionError(`${error.message} ${es ? "El borrador permanece disponible y el reintento usa la misma intención." : "Your draft remains available and retry uses the same intent."}`),
  });

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API] });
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
  const releaseForGeneration = (_generation: number) => {
    queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API, "status"] });
  };
  const queryFailure = statusQuery.isError || ticketsQuery.isError;

  return <section className="space-y-4" aria-label={es ? "Bandeja de soporte por correo" : "Email support inbox"}>
    <div className="workspace-hero !rounded-xl !px-5 !py-5">
      <div className="relative z-[1] flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <p className="workspace-kicker !text-orange-200">{es ? "SOPORTE · GMAIL" : "SUPPORT · GMAIL"}</p>
          <h2 className="mt-1 text-2xl font-semibold text-white">{es ? "Bandeja de soporte" : "Support inbox"}</h2>
          <p className="mt-1 max-w-xl text-sm text-white/75">{es ? "Respuestas de clientes, operación y notas internas en un solo hilo." : "Customer replies, operational messages and private staff notes in one thread."}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setSettingsOpen((value) => !value)}><Settings2 className="mr-2 h-4 w-4" />{es ? "Configuración" : "Settings"}</Button>
          <Button className="bg-[hsl(var(--action))] text-[hsl(var(--action-foreground))] hover:bg-[hsl(var(--action)/.86)]" onClick={() => setNewOpen(true)}><Plus className="mr-2 h-4 w-4" />{es ? "Nuevo correo" : "New email"}</Button>
        </div>
      </div>
    </div>

    {statusQuery.isLoading ? <div className="workspace-skeleton h-24 animate-pulse" /> : status && <MailboxStatusCards status={status} es={es} locale={locale} />}

    {status && sharedStatus?.shared && !sharedStatus.storeReady && <div role="status" className="flex gap-3 rounded-xl border border-amber-700/25 bg-amber-700/[.07] p-4 text-sm">
      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" />
      <div><p className="font-semibold text-amber-950">{es ? "Almacenamiento compartido pendiente" : "Shared ticket store is not ready"}</p>
        <p className="mt-1 text-amber-950/80">{es ? "La bandeja compartida está diseñada para conservar el mismo estado de tickets entre desarrollo y producción. El almacenamiento compartido aún no está listo; esta vista no confirma activación." : "This inbox is intended to keep one ticket state across development and production. The shared store is not ready yet; this view does not confirm activation."}</p></div>
    </div>}

    {status && (!status.configured || !status.readEnabled || !status.readReady) && <div className="flex gap-3 rounded-xl border border-amber-700/25 bg-amber-700/[.07] p-4 text-sm">
      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" />
      <div><p className="font-semibold text-amber-950">{es ? "El buzón permanece en pausa" : "Mailbox remains paused"}</p>
        <p className="mt-1 text-amber-950/80">{status.reason === "prelaunch_paused"
          ? (es ? "Modo previo al lanzamiento: la sincronización y el envío de Gmail están inactivos hasta aprobar el almacenamiento compartido de producción." : "Prelaunch mode: Gmail sync and sending are inactive until shared production storage is approved.")
          : inboxReadinessExplanation(status.reason, es)} {es ? "La aceptación de Gmail no confirma entrega ni lectura." : "Gmail acceptance does not prove delivery or read."}</p></div>
    </div>}
    {status && !status.configured && <div className="rounded-xl border border-primary/20 bg-card p-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div><p className="font-semibold">{es ? "Configuración del buzón pendiente" : "Mailbox setup is incomplete"}</p>
          <p className="mt-1 text-sm text-muted-foreground">{status?.reason === "production_only_paused"
            ? inboxReadinessExplanation(status.reason, es)
            : (es ? "No hay conversaciones de muestra. Completa las comprobaciones del buzón de producción antes de sincronizar." : "There are no sample conversations. Complete production mailbox checks before synchronizing.")}</p>
          <ul className="mt-3 grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
            {(es ? ["Buzón compartido y remitente U-Storage Go", "Verificar identidad y acceso de lectura", "Aislar vínculos por aplicación y entorno", "Definir etiqueta y fecha de corte"] : ["Shared mailbox and U-Storage Go sender", "Verify identity and read access", "Isolate bindings by app and environment", "Set Gmail label and import cutoff"]).map((step) => <li key={step} className="flex items-center gap-2"><CheckCircle2 className="h-3.5 w-3.5 text-primary" />{step}</li>)}
          </ul>
        </div>
        <Button variant="outline" onClick={() => setSettingsOpen(true)}><Settings2 className="mr-2 h-4 w-4" />{es ? "Abrir configuración" : "Open setup"}</Button>
      </div>
    </div>}

    {queryFailure && <div className="flex items-center justify-between rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">
      <span>{es ? "No se pudo cargar el estado o la bandeja." : "Could not load mailbox status or inbox."}</span>
      <Button size="sm" variant="outline" onClick={refreshAll}>{es ? "Reintentar" : "Retry"}</Button>
    </div>}
    {successMessage && <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-700/20 bg-emerald-700/[.06] p-3 text-sm text-emerald-900"><CheckCircle2 className="h-4 w-4" />{successMessage}<button className="ml-auto" onClick={() => setSuccessMessage("")} aria-label="Dismiss"><X className="h-4 w-4" /></button></div>}
    {actionError && <div role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"><AlertCircle className="h-4 w-4 shrink-0" /><span>{actionError}</span><button className="ml-auto" onClick={() => setActionError("")} aria-label="Dismiss"><X className="h-4 w-4" /></button></div>}

    {settingsOpen && <MailboxSettings
      status={status}
      onClose={() => setSettingsOpen(false)}
      onSuccess={reportSuccess}
      onError={reportError}
      generalReleaseConfirmed={generalReleaseConfirmed}
      onGeneralRelease={releaseForGeneration}
    />}

    <Card className="overflow-hidden">
      <CardContent className="grid min-h-[620px] p-0 lg:grid-cols-[320px_minmax(0,1fr)]">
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
          key={selectedId}
          ticketId={selectedId}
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
        /> : <main className="hidden min-w-0 flex-col items-center justify-center p-8 text-center lg:flex">
          <Mail className="h-10 w-10 text-primary/35" />
          <h3 className="mt-3 font-semibold">{es ? "Todo listo para atender" : "Ready for the next reply"}</h3>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">{es ? "Elige un hilo real o inicia un correo nuevo." : "Select a real thread or start a new email."}</p>
        </main>}
      </CardContent>
    </Card>

    <NewConversationDialog
      open={newOpen}
      pending={createMessage.isPending}
      status={status}
      releaseConfirmed={generalReleaseConfirmed}
      onClose={() => setNewOpen(false)}
      onSend={(payload) => { setActionError(""); createMessage.mutate(payload); }}
      onError={reportError}
    />
  </section>;
}

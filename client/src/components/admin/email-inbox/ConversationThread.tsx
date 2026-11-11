import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { sendWithIntent } from "@/lib/outboundIntent";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { InboxLinkPicker } from "./InboxLinkPicker";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertCircle, ArrowDownLeft, ArrowLeft, ArrowUpRight, AtSign, CheckCircle2, Download,
  FileText, LockKeyhole, Paperclip, Send, UserRound, UsersRound, X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  ALLOWED_ATTACHMENT_TYPES, AttachmentDraft, EMAIL_INBOX_API, encodeFile, InboxAttachment,
  InboxDetail, InboxMessage, InboxNote, InboxScope, InboxStaff, inboxScopeKey, inboxScopedUrl, jsonRequest, MailboxStatus, MAX_ATTACHMENT_BYTES,
  ReplyRecipients,
} from "./types";
import { dateLabel } from "./types";

function StateBadge({ state, es }: { state: InboxMessage["state"]; es: boolean }) {
  const labels: Record<InboxMessage["state"], string> = {
    pending: es ? "En espera local" : "Held locally",
    sending: es ? "Enviando" : "Sending",
    accepted: es ? "Aceptado por Gmail" : "Accepted by Gmail",
    received: es ? "Recibido" : "Received",
    review: es ? "Resultado incierto · revisión" : "Uncertain outcome · review",
    failed: es ? "Fallo local" : "Local failure",
    cancelled: es ? "Cancelado" : "Cancelled",
  };
  const tone = state === "accepted" || state === "received" ? "border-emerald-700/20 bg-emerald-700/10 text-emerald-800"
    : state === "failed" || state === "review" ? "border-destructive/20 bg-destructive/10 text-destructive"
      : "border-amber-700/20 bg-amber-700/10 text-amber-800";
  return <Badge variant="outline" className={cn("font-medium", tone)}>{labels[state]}</Badge>;
}

type InboxContextDetail = InboxDetail & {
  customer?: { id: string; name: string | null; email: string | null } | null;
  quote?: { id: string; number: string | null } | null;
  capabilities?: Partial<{ reply: boolean; privateNotes: boolean; assignment: boolean; status: boolean; attachments: boolean }>;
  ticket: InboxDetail["ticket"] & {
    customer?: { id: string; name: string | null; email: string | null } | null;
    quote?: { id: string; number: string | null } | null;
    capabilities?: Partial<{ reply: boolean; privateNotes: boolean; assignment: boolean; status: boolean; attachments: boolean }>;
  };
};

type Props = {
  ticketId: string;
  scope?: InboxScope;
  cacheScopeKey?: string;
  detail: InboxDetail | undefined;
  isLoading: boolean;
  isError: boolean;
  refetchDetail: () => void;
  status: MailboxStatus | undefined;
  staff: InboxStaff[];
  releaseConfirmed: boolean;
  canLinkQuote: boolean;
  canLinkContact: boolean;
  onBack: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  es: boolean;
  locale: string;
};

export function ConversationThread(props: Props) {
  const { ticketId, scope, detail, isLoading, isError, refetchDetail, status, staff, releaseConfirmed, canLinkQuote, canLinkContact, onBack, onSuccess, onError, es, locale } = props;
  const scopeKey = props.cacheScopeKey || inboxScopeKey(scope);
  const contextDetail = detail as InboxContextDetail | undefined;
  const capabilities = contextDetail?.capabilities || contextDetail?.ticket.capabilities;
  const customerAssociation = contextDetail?.customer ?? contextDetail?.ticket.customer;
  const quoteAssociation = contextDetail?.quote ?? contextDetail?.ticket.quote;
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"reply" | "replyAll">("reply");
  const [replyBody, setReplyBody] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [replyFiles, setReplyFiles] = useState<AttachmentDraft[]>([]);
  const [retryReviewRequired, setRetryReviewRequired] = useState(false);
  const [retryReviewed, setRetryReviewed] = useState(false);
  const [parentChangedSinceAttempt, setParentChangedSinceAttempt] = useState(false);
  const lastAttemptedParentId = useRef<string | null>(null);
  const [quoteLinkError, setQuoteLinkError] = useState("");
  const [contactLinkError, setContactLinkError] = useState("");

  const recipientQuery = useQuery<ReplyRecipients>({
    queryKey: [EMAIL_INBOX_API, scopeKey, "tickets", ticketId, "recipients", mode],
    queryFn: () => jsonRequest(inboxScopedUrl(`${EMAIL_INBOX_API}/tickets/${ticketId}/recipients?mode=${mode}`, scope)),
    enabled: !!status?.sendReady && status.sendEnabled,
    retry: false,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  useEffect(() => {
    if (lastAttemptedParentId.current && recipientQuery.data?.parentId &&
      recipientQuery.data.parentId !== lastAttemptedParentId.current) {
      setParentChangedSinceAttempt(true);
      setRetryReviewRequired(true);
      setRetryReviewed(false);
    }
  }, [recipientQuery.data?.parentId]);

  const timeline = useMemo(() => {
    if (!detail) return [];
    return [
      ...detail.messages.map((item) => ({ kind: "message" as const, item })),
      ...detail.notes.map((item) => ({ kind: "note" as const, item })),
    ].sort((a, b) => new Date(a.item.createdAt).getTime() - new Date(b.item.createdAt).getTime());
  }, [detail]);
  const messageEnvironments = detail?.messages.map((message) =>
    (message as InboxMessage & { environment?: string }).environment,
  ) ?? [];
  const hasUnclassifiedMessages = messageEnvironments.includes("unclassified");
  const linkEnvironment = detail
    ? (detail.ticket as InboxDetail["ticket"] & { linkEnvironment?: string | null }).linkEnvironment
    : null;
  const currentEnvironment = status?.environment;
  const recipientEmails = recipientQuery.data ? [...recipientQuery.data.to, ...recipientQuery.data.cc] : [];
  const controlledOnly = !!status?.controlledRecipient && recipientEmails.length > 0 &&
    recipientEmails.every((email) => email.toLowerCase() === status.controlledRecipient?.toLowerCase());
  const recipientScopeAllowed = releaseConfirmed || controlledOnly;
  const uncertainHumanSend = detail?.messages.some(message => message.origin === "human" && ["review", "sending"].includes(message.state));
  const maySend = !!status?.sendReady && !!status.sendEnabled && recipientScopeAllowed && capabilities?.reply !== false && !uncertainHumanSend;

  const ticketPatch = useMutation({
    mutationFn: ({ patch }: { patch: Record<string, unknown> }) => jsonRequest(inboxScopedUrl(`${EMAIL_INBOX_API}/tickets/${ticketId}`, scope), {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API] });
      onSuccess(es ? "Conversación actualizada" : "Conversation updated");
    },
    onError: (error: Error) => onError(error.message),
  });
  const addNote = useMutation({
    mutationFn: () => jsonRequest<InboxNote>(inboxScopedUrl(`${EMAIL_INBOX_API}/tickets/${ticketId}/notes`, scope), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: noteBody }),
    }),
    onSuccess: () => {
      setNoteBody("");
      queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API] });
      onSuccess(es ? "Nota privada guardada" : "Private note saved");
    },
    onError: (error: Error) => onError(error.message),
  });
  const reply = useMutation({
    mutationFn: async () => {
      if (!recipientQuery.data) throw new Error(es ? "No se pudo confirmar la lista de destinatarios." : "Recipient preview could not be confirmed.");
      if (!maySend) throw new Error(es ? "Solo el destinatario controlado está autorizado hasta la liberación general." : "Only the controlled recipient is in scope until general release.");
      if (retryReviewRequired && !retryReviewed) throw new Error(es ? "Revisa explícitamente los destinatarios y el hilo padre actual antes de reintentar." : "Explicitly review the current recipients and parent thread before retrying.");
      const recipients = recipientQuery.data;
      lastAttemptedParentId.current = recipients.parentId;
      return sendWithIntent(inboxScopedUrl(`${EMAIL_INBOX_API}/tickets/${ticketId}/reply`, scope), {
        body: replyBody.trim(), mode, to: recipients.to, cc: recipients.cc, parentId: recipients.parentId,
        attachments: replyFiles.map(({ filename, mimeType, data }) => ({ filename, mimeType, data })),
      });
    },
    onSuccess: () => {
      setReplyBody(""); setReplyFiles([]); setRetryReviewRequired(false); setRetryReviewed(false);
      setParentChangedSinceAttempt(false);
      onSuccess(es ? "Mensaje aceptado para procesamiento" : "Message accepted for processing");
       queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API] });
       queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API, scopeKey, "tickets", ticketId, "recipients"] });
       queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API, scopeKey, "status"] });
    },
    onError: (error: Error) => {
      setRetryReviewRequired(true);
      setRetryReviewed(false);
      onError(`${error.message} ${es ? "El borrador permanece disponible; revisa la vista previa antes de volver a intentar." : "Your draft remains available; review the preview before trying again."}`);
    },
  });
  const linkEntity = useMutation({
    mutationFn: ({ key, value }: { key: "quoteId" | "contactId"; value: string | null }) => {
      if (value && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
        throw new Error(es ? "Ingresa un UUID válido o deja el campo vacío." : "Enter a valid UUID or leave the field empty.");
      }
       return jsonRequest(inboxScopedUrl(`${EMAIL_INBOX_API}/tickets/${ticketId}`, scope), {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [key]: value }),
      });
    },
    onSuccess: (_data, variables) => {
       queryClient.invalidateQueries({ queryKey: [EMAIL_INBOX_API] });
      if (variables.key === "quoteId") setQuoteLinkError("");
      else setContactLinkError("");
      onSuccess(es ? "Vínculo actualizado" : "Link updated");
    },
    onError: (error: Error, variables) => {
      if (variables.key === "quoteId") setQuoteLinkError(error.message);
      else setContactLinkError(error.message);
      onError(error.message);
    },
  });

  const appendFiles = async (files: FileList | null) => {
    if (!files) return;
    const picked = Array.from(files);
    if (replyFiles.length + picked.length > 3) { onError(es ? "Se permiten hasta 3 archivos." : "You can attach up to 3 files."); return; }
    if (replyFiles.reduce((sum, file) => sum + file.size, 0) + picked.reduce((sum, file) => sum + file.size, 0) > MAX_ATTACHMENT_BYTES) {
      onError(es ? "El total de archivos no puede superar 5 MB." : "Combined attachments cannot exceed 5 MB."); return;
    }
    if (picked.some((file) => !ALLOWED_ATTACHMENT_TYPES.includes(file.type))) {
      onError(es ? "Solo PDF, PNG, JPEG o TXT." : "Only PDF, PNG, JPEG, or TXT files are allowed."); return;
    }
    try {
      const encoded = await Promise.all(picked.map(async (file) => ({
        filename: file.name, mimeType: file.type, data: await encodeFile(file), size: file.size,
      })));
      setReplyFiles((current) => [...current, ...encoded]);
    } catch (error) { onError(error instanceof Error ? error.message : "Could not read file"); }
  };
  const removeFile = (index: number) => setReplyFiles((items) => items.filter((_, itemIndex) => itemIndex !== index));
  const fileControl = <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-muted">
    <Paperclip className="h-4 w-4" /> {es ? "Adjuntar" : "Attach"}
    <input className="sr-only" type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.txt,application/pdf,image/png,image/jpeg,text/plain"
      onChange={(event) => { void appendFiles(event.target.files); event.currentTarget.value = ""; }} />
  </label>;
  const downloadAttachment = async (messageId: string, attachment: InboxAttachment) => {
    try {
      const response = await fetch(inboxScopedUrl(`${EMAIL_INBOX_API}/messages/${messageId}/attachments/${attachment.id}`, scope), { credentials: "include" });
      if (!response.ok) throw new Error(es ? "No se pudo descargar el archivo." : "Attachment download failed.");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a"); link.href = url; link.download = attachment.filename; link.click();
      URL.revokeObjectURL(url);
    } catch (error) { onError(error instanceof Error ? error.message : "Download failed"); }
  };
  const statusLabel = (value: string) => es
    ? ({ open: "Abierta", pending: "Pendiente", resolved: "Resuelta" }[value] || value)
    : value.charAt(0).toUpperCase() + value.slice(1);

  const backButton = <Button variant="ghost" size="icon" onClick={onBack} aria-label={es ? "Volver a la lista" : "Back to list"}><ArrowLeft className="h-4 w-4" /></Button>;
  if (isLoading) return <main className="inbox-thread flex min-h-[620px] min-w-0 flex-col p-4">{backButton}<div className="workspace-skeleton h-12 animate-pulse" /><div className="workspace-skeleton mt-4 h-32 animate-pulse" /><div className="workspace-skeleton mt-4 h-24 animate-pulse" /></main>;
  if (isError || !detail) return <main className="inbox-thread m-auto min-w-0 p-4 text-center">{backButton}<AlertCircle className="mx-auto h-8 w-8 text-destructive" /><p className="mt-2">{es ? "No se pudo abrir el hilo." : "Could not open this thread."}</p><Button className="mt-3" variant="outline" onClick={refetchDetail}>{es ? "Reintentar" : "Retry"}</Button></main>;

  return <main className="inbox-thread flex min-h-[620px] min-w-0 flex-col">
    <div className="inbox-thread-header flex flex-wrap items-center gap-2 border-b p-3">
      {backButton}
      <div className="min-w-[min(100%,12rem)] flex-1"><h3 className="break-words font-semibold">{detail.ticket.subject || (es ? "(Sin asunto)" : "(No subject)")}</h3><p className="break-words text-xs text-muted-foreground">{detail.ticket.participants.join(", ")}</p></div>
      <div className="inbox-thread-controls flex max-w-full flex-wrap gap-2">
        <Select platformAction="action:communications_inbox:manage" disabled={capabilities?.status === false} value={detail.ticket.status} onValueChange={(value) => ticketPatch.mutate({ patch: { status: value } })}><SelectTrigger className="h-9 w-[min(8rem,100%)]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="open">{statusLabel("open")}</SelectItem><SelectItem value="pending">{statusLabel("pending")}</SelectItem><SelectItem value="resolved">{statusLabel("resolved")}</SelectItem></SelectContent></Select>
        <Select platformAction="action:communications_inbox:manage" disabled={capabilities?.assignment === false} value={detail.ticket.assignedTo || "unassigned"} onValueChange={(value) => ticketPatch.mutate({ patch: { assignedTo: value === "unassigned" ? null : value } })}><SelectTrigger className="h-9 w-[min(10rem,100%)]"><SelectValue placeholder={es ? "Asignar personal" : "Assign staff"} /></SelectTrigger><SelectContent><SelectItem value="unassigned">{es ? "Sin asignar" : "Unassigned"}</SelectItem>{staff.map((member) => <SelectItem key={member.id} value={member.id}>{member.name}</SelectItem>)}</SelectContent></Select>
        <Button platformAction="action:communications_inbox:manage" variant={detail.ticket.humanTakeover ? "default" : "outline"} size="sm" disabled={ticketPatch.isPending || capabilities?.status === false} onClick={() => ticketPatch.mutate({ patch: { humanTakeover: !detail.ticket.humanTakeover } })}>{detail.ticket.humanTakeover ? <CheckCircle2 className="mr-2 h-4 w-4" /> : <UserRound className="mr-2 h-4 w-4" />}{detail.ticket.humanTakeover ? (es ? "Control humano" : "Human takeover") : (es ? "Tomar control" : "Take over")}</Button>
      </div>
    </div>
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-b bg-card px-3 py-2 text-xs">
      {customerAssociation
        ? <span><span className="text-muted-foreground">{es ? "Cliente asociado" : "Known customer"}:</span> {customerAssociation.name || customerAssociation.email || (es ? "Cliente" : "Customer")}{customerAssociation.name && customerAssociation.email ? ` · ${customerAssociation.email}` : ""}</span>
        : <span className="font-medium text-amber-900">{canLinkContact
          ? (es ? "Contacto sin coincidencia" : "No matching contact")
          : (es ? "Asociación de cliente no disponible" : "Customer association unavailable")}</span>}
      {quoteAssociation
        ? <span><span className="text-muted-foreground">{es ? "Cotización asociada" : "Known quote"}:</span> {quoteAssociation.number || (es ? "Cotización" : "Quote")}</span>
        : detail.ticket.quoteId && <span className="text-muted-foreground">{es ? "Cotización vinculada" : "Quote linked"} · {es ? "detalles no disponibles" : "details unavailable"}</span>}
      <span className="min-w-0 truncate text-muted-foreground">{es ? "Participantes" : "Participants"}: {detail.ticket.participants.join(", ") || "—"}</span>
    </div>
    {hasUnclassifiedMessages && <div className="flex flex-wrap items-start justify-between gap-3 border-b border-amber-700/15 bg-amber-700/[.045] px-3 py-3">
      <div className="text-xs">
        <p className="font-semibold text-amber-950">{es ? "Hay mensajes sin origen clasificado" : "Some messages have no classified origin"}</p>
        <p className="mt-0.5 text-amber-950/80">{es ? "La clasificación solo se aplica a mensajes desconocidos; los orígenes ya identificados no se modifican." : "Classification applies only to unknown messages; known message origins are never rewritten."}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button platformAction="action:communications_inbox:manage" size="sm" variant="outline" className="h-8 border-emerald-700/20 text-emerald-900" disabled={ticketPatch.isPending}
          onClick={() => ticketPatch.mutate({ patch: { environment: "production" } })}>{es ? "Clasificar como producción" : "Classify as production"}</Button>
        <Button platformAction="action:communications_inbox:manage" size="sm" variant="outline" className="h-8 border-sky-700/20 text-sky-900" disabled={ticketPatch.isPending}
          onClick={() => ticketPatch.mutate({ patch: { environment: "development" } })}>{es ? "Clasificar como desarrollo" : "Classify as development"}</Button>
      </div>
    </div>}
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-b bg-muted/35 px-3 py-2 text-[11px] text-muted-foreground">
      <span className="inline-flex items-center gap-1"><AtSign className="h-3 w-3" />{es ? "De" : "From"}: {status?.from || "hola-go@u-storagelogistics.com"}</span>
      <span>{es ? "Responder a" : "Reply-To"}: {status?.replyTo || "hola-go@u-storagelogistics.com"}</span>
      {linkEnvironment && <span className="rounded bg-muted px-1.5 py-0.5">{es ? `Vínculo originado en ${linkEnvironment}` : `Link source: ${linkEnvironment}`}</span>}
      {canLinkQuote && <InboxLinkPicker ticketId={ticketId} scope={scope} type="quote" es={es} pending={linkEntity.isPending}
        onLink={value => linkEntity.mutate({ key: "quoteId", value })} />}
      {canLinkContact && <InboxLinkPicker ticketId={ticketId} scope={scope} type="customer" es={es} pending={linkEntity.isPending}
        onLink={value => linkEntity.mutate({ key: "contactId", value })} />}
    </div>
    {linkEnvironment && currentEnvironment && linkEnvironment !== currentEnvironment && <div className="border-b border-amber-700/15 bg-amber-700/[.045] px-4 py-2 text-xs text-amber-950">
      {es
        ? `Este vínculo pertenece al entorno ${linkEnvironment}. Un ID de cotización o contacto de otro entorno no necesariamente se resuelve en los datos locales de ${currentEnvironment}.`
        : `This link belongs to the ${linkEnvironment} environment. A quote or contact ID from another environment may not resolve in the local ${currentEnvironment} data.`}
    </div>}
    {(quoteLinkError || contactLinkError) && <div role="alert" className="flex items-center gap-2 border-b bg-destructive/5 px-4 py-2 text-xs text-destructive"><AlertCircle className="h-3.5 w-3.5" />{quoteLinkError || contactLinkError}</div>}

    <div className="min-h-0 min-w-0 flex-1 space-y-5 overflow-y-auto bg-[hsl(var(--background)/.55)] p-3 sm:p-4">
      {timeline.length === 0 ? <div className="py-10 text-center text-sm text-muted-foreground">{es ? "Este hilo todavía no tiene mensajes." : "This thread has no messages yet."}</div> : timeline.map(({ kind, item }) => kind === "note"
        ? <article key={`note-${item.id}`} className="mx-auto max-w-2xl rounded-lg border border-amber-700/20 bg-amber-700/[.06] p-4">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-amber-900"><LockKeyhole className="h-3.5 w-3.5" />{es ? "Nota privada · no se envía" : "Private note · never sent"}</div>
          <p className="whitespace-pre-wrap break-words text-sm">{item.body}</p><p className="mt-2 text-[11px] text-muted-foreground">{dateLabel(item.createdAt, locale, true)}</p>
        </article>
        : <article key={`message-${item.id}`} className={cn("mx-auto max-w-2xl rounded-lg border bg-card p-4 shadow-sm", item.origin === "system" && "border-dashed bg-muted/70", item.origin === "mailbox" && "border-primary/20")}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              {item.direction === "inbound" ? <ArrowDownLeft className="h-4 w-4 text-primary" /> : <ArrowUpRight className="h-4 w-4 text-primary" />}
               <div><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold">{item.senderName || item.from}</p><Badge variant="outline" className="h-5 text-[10px]">{item.origin === "customer" ? (es ? "Cliente" : "Customer") : item.origin === "human" ? (es ? "Personal" : "Staff") : item.origin === "system" ? (es ? "Sistema" : "System") : (es ? "Buzón" : "Mailbox")}</Badge>
                 {(() => {
                   const environment = (item as InboxMessage & { environment?: string }).environment;
                   if (!environment) return null;
                   const names: Record<string, string> = { production: es ? "Producción" : "Production", development: es ? "Desarrollo" : "Development", unclassified: es ? "Sin clasificar" : "Unclassified" };
                   const tones: Record<string, string> = { production: "border-emerald-700/20 bg-emerald-700/[.06] text-emerald-800", development: "border-sky-700/20 bg-sky-700/[.06] text-sky-800", unclassified: "border-amber-700/20 bg-amber-700/[.06] text-amber-900" };
                   return <Badge variant="outline" className={cn("h-5 text-[10px]", tones[environment] || "")}>{es ? "Origen" : "Origin"}: {names[environment] || environment}</Badge>;
                 })()}</div><p className="text-[11px] text-muted-foreground">{item.from} → {item.to.join(", ")}</p>{item.cc.length > 0 && <p className="text-[11px] text-muted-foreground">CC: {item.cc.join(", ")}</p>}</div>
            </div>
            <div className="flex flex-col items-end gap-1"><span className="text-[11px] text-muted-foreground">{dateLabel(item.createdAt, locale, true)}</span><StateBadge state={item.state} es={es} /></div>
          </div>
          <div className="my-3 border-t" /><p className="whitespace-pre-wrap break-words text-sm leading-6">{item.body}</p>
          {item.attachments.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{item.attachments.map((attachment) => <Button key={attachment.id} size="sm" variant="outline" disabled={!attachment.downloadable || capabilities?.attachments === false} onClick={() => void downloadAttachment(item.id, attachment)}><Download className="mr-2 h-3.5 w-3.5" />{attachment.filename}</Button>)}</div>}
          {item.direction === "outbound" && ["pending", "sending", "accepted", "review", "failed", "cancelled"].includes(item.state) && <p className="mt-2 text-[11px] text-muted-foreground">{item.state === "accepted" ? (es ? "Gmail aceptó el mensaje para procesamiento; esto no confirma entrega ni lectura." : "Gmail accepted the message for processing; this does not confirm delivery or read.") : (es ? "Estado de operación: no representa entrega al cliente." : "Operational state only; this is not proof of customer delivery.")}</p>}
        </article>)}
    </div>
    <div className="min-w-0 space-y-3 border-t bg-card p-3">
      <Tabs value={mode} onValueChange={(value) => setMode(value as "reply" | "replyAll")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList className="h-9"><TabsTrigger value="reply">{es ? "Responder" : "Reply"}</TabsTrigger><TabsTrigger value="replyAll">{es ? "Responder a todos" : "Reply all"}</TabsTrigger></TabsList>
          <span className="text-xs text-muted-foreground">{status?.sendReady && status.sendEnabled ? (es ? "Disponible para intentar" : "Available to attempt") : (es ? "Envío pausado" : "Sending paused")}</span>
        </div>
        <TabsContent value="reply" className="mt-2" />
        <TabsContent value="replyAll" className="mt-2" />
      </Tabs>
      {recipientQuery.isLoading ? <div className="workspace-skeleton h-14 animate-pulse" /> : recipientQuery.isError ? <div className="rounded-md bg-muted p-3 text-xs text-muted-foreground">{es ? "Destinatarios no disponibles. No se puede enviar hasta obtener la vista previa del servidor." : "Recipients unavailable. Sending is blocked until the server preview loads."}<Button size="sm" variant="ghost" className="ml-2" onClick={() => void recipientQuery.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div> : recipientQuery.data && <>
        <div className="rounded-md border bg-muted/35 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 font-semibold"><UsersRound className="h-3.5 w-3.5" />{es ? "Destinatarios calculados por el servidor" : "Server-calculated recipients"} <span className="font-normal text-muted-foreground">· {es ? "revisa antes de enviar" : "review before sending"}</span></div>
            <Button size="sm" variant="ghost" className="h-7" onClick={() => void recipientQuery.refetch()}>{es ? "Actualizar vista previa" : "Refresh preview"}</Button>
          </div>
          <p className="mt-1 break-all">{es ? "Para" : "To"}: {recipientQuery.data.to.join(", ")}</p>{recipientQuery.data.cc.length > 0 && <p className="mt-1 break-all">CC: {recipientQuery.data.cc.join(", ")}</p>}
          <p className="mt-1 truncate">{es ? "Asunto" : "Subject"}: {recipientQuery.data.subject}</p>
          {!releaseConfirmed && <p className="mt-2 rounded bg-amber-700/[.07] p-2 text-amber-950">{es ? `Alcance limitado al destinatario controlado: ${status?.controlledRecipient || "no configurado"}. La preparación de envío no libera destinatarios generales.` : `Scope is limited to the controlled recipient: ${status?.controlledRecipient || "not configured"}. Send readiness does not release general recipients.`}</p>}
          {!recipientScopeAllowed && <p className="mt-2 text-destructive">{es ? "Esta vista previa contiene destinatarios fuera del alcance controlado." : "This preview includes recipients outside the controlled scope."}</p>}
          {parentChangedSinceAttempt && <p className="mt-2 rounded bg-amber-700/[.07] p-2 text-amber-950">{es ? "El hilo padre cambió desde el intento anterior. Revisa la nueva vista previa antes de enviar otra vez." : "The parent thread changed since the previous attempt. Review the new preview before sending again."}</p>}
        </div>
      </>}
      {retryReviewRequired && recipientQuery.data && <label className="flex items-start gap-2 rounded-md border border-amber-700/20 bg-amber-700/[.04] p-2 text-xs"><input type="checkbox" checked={retryReviewed} onChange={(event) => setRetryReviewed(event.target.checked)} /><span>{es ? "He revisado de nuevo los destinatarios calculados y el hilo padre actual antes de reintentar. Un cambio del hilo requiere una nueva intención de envío." : "I reviewed the current server-calculated recipients and parent thread again before retrying. A changed parent creates a new send intent."}</span></label>}
      <Textarea disabled={capabilities?.reply === false} value={replyBody} onChange={(event) => setReplyBody(event.target.value)} rows={4} placeholder={es ? "Escribe una respuesta. El contenido se envía como texto sin formato." : "Write a reply. Message content is sent as plain text."} />
      <p className="text-xs leading-5 text-muted-foreground">Redacta deliberadamente en español y revisa el texto antes de enviarlo. El texto del cliente no se traduce automáticamente.</p>
      {uncertainHumanSend && <p role="alert" className="text-xs text-destructive">{es ? "Una respuesta anterior tiene un resultado incierto. Revisa la evidencia de Gmail antes de intentar otro envío; las notas privadas siguen disponibles." : "A previous reply has an uncertain outcome. Reconcile Gmail evidence before another send; private notes remain available."}</p>}
      {replyFiles.length > 0 && <div className="flex flex-wrap gap-2">{replyFiles.map((file, index) => <span key={`${file.filename}-${index}`} className="inline-flex max-w-full items-center gap-2 rounded-md bg-muted px-2 py-1 text-xs"><FileText className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{file.filename}</span><button type="button" onClick={() => removeFile(index)} aria-label={es ? "Quitar archivo" : "Remove attachment"}><X className="h-3.5 w-3.5" /></button></span>)}</div>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {capabilities?.attachments !== false && fileControl}
        <Button platformAction="action:communications_inbox:manage" disabled={!replyBody.trim() || reply.isPending || !recipientQuery.data || !maySend || (retryReviewRequired && !retryReviewed)} onClick={() => reply.mutate()}>
          <Send className="mr-2 h-4 w-4" />{reply.isPending ? (es ? "Procesando..." : "Processing...") : (es ? "Enviar respuesta" : "Send reply")}
        </Button>
      </div>
      <div className="rounded-lg border border-amber-700/20 bg-amber-700/[.04] p-3">
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-amber-900"><LockKeyhole className="h-3.5 w-3.5" />{es ? "Nota privada · nunca se envía" : "Private note · never sent"}</div>
        <div className="flex min-w-0 flex-col gap-2">
          <Textarea disabled={capabilities?.privateNotes === false} value={noteBody} onChange={(event) => setNoteBody(event.target.value)} rows={2} placeholder={es ? "Añade contexto solo para el equipo" : "Add context for staff only"} />
          <Button platformAction="action:communications_inbox:manage" className="sm:self-end" variant="outline" disabled={!noteBody.trim() || addNote.isPending || capabilities?.privateNotes === false} onClick={() => addNote.mutate()}>{addNote.isPending ? (es ? "Guardando..." : "Saving...") : (es ? "Añadir nota" : "Add note")}</Button>
        </div>
      </div>
    </div>
  </main>;
}

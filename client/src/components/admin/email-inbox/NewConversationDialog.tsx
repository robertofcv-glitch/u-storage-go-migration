import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { FileText, Paperclip, Send, X } from "lucide-react";
import { ALLOWED_ATTACHMENT_TYPES, AttachmentDraft, encodeFile, MailboxStatus, MAX_ATTACHMENT_BYTES } from "./types";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Props = {
  open: boolean;
  pending: boolean;
  status: MailboxStatus | undefined;
  releaseConfirmed: boolean;
  onClose: () => void;
  onSend: (data: { to: string[]; subject: string; body: string; attachments: Array<{ filename: string; mimeType: string; data: string }> }) => void;
  onError: (message: string) => void;
  allowedRecipients?: string[];
};

export function NewConversationDialog({ open, pending, status, releaseConfirmed, onClose, onSend, onError, allowedRecipients }: Props) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [attachments, setAttachments] = useState<AttachmentDraft[]>([]);
  if (!open) return null;

  const allowedToSend = !!status?.sendReady && !!status.sendEnabled;
  const recipients = (allowedRecipients ? to ? [to] : allowedRecipients.slice(0, 1) : to.split(",").map((email) => email.trim()).filter(Boolean));
  const customerRecipientsAllowed = !allowedRecipients || recipients.every(email => allowedRecipients.includes(email));
  const recipientScopeAllowed = releaseConfirmed || (!!status?.controlledRecipient && recipients.length > 0 &&
    recipients.every((email) => email.toLowerCase() === status.controlledRecipient?.toLowerCase()));
  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    const picked = Array.from(files);
    if (attachments.length + picked.length > 3) { onError(es ? "Se permiten hasta 3 archivos." : "You can attach up to 3 files."); return; }
    if (attachments.reduce((sum, file) => sum + file.size, 0) + picked.reduce((sum, file) => sum + file.size, 0) > MAX_ATTACHMENT_BYTES) {
      onError(es ? "El total de archivos no puede superar 5 MB." : "Combined attachments cannot exceed 5 MB."); return;
    }
    if (picked.some((file) => !ALLOWED_ATTACHMENT_TYPES.includes(file.type))) {
      onError(es ? "Solo PDF, PNG, JPEG o TXT." : "Only PDF, PNG, JPEG, or TXT files are allowed."); return;
    }
    try {
      const encoded = await Promise.all(picked.map(async (file) => ({ filename: file.name, mimeType: file.type, data: await encodeFile(file), size: file.size })));
      setAttachments((current) => [...current, ...encoded]);
    } catch (error) { onError(error instanceof Error ? error.message : "Could not read file"); }
  };

  return <Dialog open={open} onOpenChange={value => { if (!value && !pending) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
      <DialogTitle className="sr-only">{es ? "Nuevo correo" : "New email"}</DialogTitle>
      <DialogDescription className="sr-only">{es ? "Revisa los destinatarios antes de enviar" : "Review recipients before sending"}</DialogDescription>
      <div className="mb-4 flex items-start justify-between"><div><h3 id="new-mail-title" className="text-lg font-semibold">{es ? "Nuevo correo" : "New email"}</h3><p className="text-sm text-muted-foreground">{es ? "Mensaje de texto sin formato." : "Plain-text message."}</p></div><Button variant="ghost" size="icon" onClick={onClose} aria-label={es ? "Cerrar" : "Close"}><X className="h-4 w-4" /></Button></div>
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">Redacta deliberadamente en español y revisa el texto antes de enviarlo. No se traduce automáticamente.</p>
        <div><Label htmlFor="new-mail-to">{es ? "Para" : "To"}</Label>{allowedRecipients ? <Select value={recipients[0] || ""} onValueChange={setTo}><SelectTrigger id="new-mail-to"><SelectValue /></SelectTrigger><SelectContent>{allowedRecipients.map(email => <SelectItem key={email} value={email}>{email}</SelectItem>)}</SelectContent></Select> : <Input id="new-mail-to" type="text" value={to} onChange={(event) => setTo(event.target.value)} />}
          <p className="mt-1 text-xs text-muted-foreground">{es ? "Destinatarios exactos" : "Exact recipients"}: {recipients.join(", ") || "—"} · CC: —</p>
        </div>
        <div><Label htmlFor="new-mail-subject">{es ? "Asunto" : "Subject"}</Label><Input id="new-mail-subject" value={subject} onChange={(event) => setSubject(event.target.value)} /></div>
        <Textarea rows={7} value={body} onChange={(event) => setBody(event.target.value)} placeholder={es ? "Escribe el mensaje" : "Write the message"} />
        {attachments.length > 0 && <div className="flex flex-wrap gap-2">{attachments.map((file, index) => <span key={`${file.filename}-${index}`} className="inline-flex max-w-full items-center gap-2 rounded-md bg-muted px-2 py-1 text-xs"><FileText className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{file.filename}</span><button type="button" onClick={() => setAttachments((items) => items.filter((_, itemIndex) => itemIndex !== index))} aria-label={es ? "Quitar archivo" : "Remove attachment"}><X className="h-3.5 w-3.5" /></button></span>)}</div>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-muted"><Paperclip className="h-4 w-4" />{es ? "Adjuntar" : "Attach"}<input className="sr-only" type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.txt,application/pdf,image/png,image/jpeg,text/plain" onChange={(event) => { void addFiles(event.target.files); event.currentTarget.value = ""; }} /></label>
            <Button variant="ghost" onClick={onClose}>{es ? "Cancelar" : "Cancel"}</Button>
          </div>
          <Button platformAction="action:communications_inbox:manage" disabled={!recipients.length || !subject.trim() || !body.trim() || pending || !allowedToSend || !recipientScopeAllowed || !customerRecipientsAllowed} onClick={() => onSend({
            to: recipients, subject: subject.trim(), body: body.trim(),
            attachments: attachments.map(({ filename, mimeType, data }) => ({ filename, mimeType, data })),
          })}><Send className="mr-2 h-4 w-4" />{pending ? (es ? "Procesando..." : "Processing...") : (es ? "Crear y enviar" : "Create & send")}</Button>
        </div>
        {!allowedToSend ? <p className="text-xs text-amber-900">{es ? "Envío pausado: no se puede enviar este correo ahora." : "Sending is paused: this email cannot be sent now."}</p>
          : !recipientScopeAllowed ? <p className="text-xs text-amber-900">{es ? `Hasta la liberación general, usa solo el destinatario controlado: ${status?.controlledRecipient || "no configurado"}.` : `Until general release, use only the controlled recipient: ${status?.controlledRecipient || "not configured"}.`}</p> : null}
      </div>
    </DialogContent>
  </Dialog>;
}

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { platformRoleLabel } from "@shared/platformAdmin";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

interface Invitation {
  id: string; version: number; fullName: string; email: string;
  roleSlug: string; roleName: string; status: string; deliveryStatus: string;
}
interface Props {
  invitations: Invitation[];
  roles: { slug: string; name: string }[];
  disabled: boolean;
  deliveryReady: boolean;
  onRefresh: () => Promise<void>;
  onBusyChange: (busy: boolean) => void;
}
const key = (item: Invitation) => `${item.id}:${item.version}`;
const MAX_BATCH = 100;

/** Sends existing, reviewed drafts through the same versioned per-invitation API.
 * No resend, account creation, or automatic retry is performed here. */
export function PlatformInvitationBulkSend(props: Props) {
  const { i18n } = useTranslation();
  const es = (i18n.resolvedLanguage || i18n.language).toLowerCase().startsWith("es");
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<Invitation[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [results, setResults] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const [finished, setFinished] = useState(false);
  const attempted = useRef(new Set<string>());
  const busy = useRef(false);
  const mounted = useRef(true);
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; latest.current.onBusyChange(false); };
  }, []);
  const eligible = props.invitations.filter(item => item.status === "draft" &&
    ["not_sent", "blocked"].includes(item.deliveryStatus) &&
    props.roles.some(role => role.slug === item.roleSlug) && !attempted.current.has(key(item)));
  const unchanged = (item: Invitation) => latest.current.invitations.some(current =>
    key(current) === key(item) && current.status === "draft" &&
    ["not_sent", "blocked"].includes(current.deliveryStatus) &&
    latest.current.roles.some(role => role.slug === current.roleSlug));
  const chosen = review.filter(item => selected.includes(key(item)));
  const stale = chosen.some(item => !unchanged(item));
  const showReview = () => {
    setReview(eligible);
    setSelected(eligible.slice(0, MAX_BATCH).map(key));
    setConfirmed(false);
    setResults({});
    setNotice("");
    setFinished(false);
    setOpen(true);
  };
  const send = async () => {
    if (busy.current || finished || !confirmed || !chosen.length || chosen.length > MAX_BATCH ||
      chosen.some(item => !unchanged(item) || attempted.current.has(key(item))) ||
      latest.current.disabled || !latest.current.deliveryReady) return;
    busy.current = true;
    setSending(true);
    props.onBusyChange(true);
    try {
      for (const item of chosen) {
        if (!mounted.current) return;
        if (latest.current.disabled || !latest.current.deliveryReady || !unchanged(item)) {
          setNotice(es ? "Lote detenido: cambió el acceso, la disponibilidad o una invitación. Los borradores restantes no se enviaron." : "Batch stopped: access, readiness or an invitation changed. Remaining drafts were not sent.");
          break;
        }
        attempted.current.add(key(item));
        try {
          const response = await apiRequest("POST", `/api/admin/platform-invitations/${encodeURIComponent(item.id)}/send`, { version: item.version });
          const payload = await response.json() as { invitation?: { deliveryStatus?: string } };
          if (!mounted.current) return;
          const status = payload.invitation?.deliveryStatus;
          const message = ({
            provider_accepted: es ? "Proveedor aceptó la solicitud; no confirma entrega." : "Provider accepted the request; delivery is not confirmed.",
            queued: es ? "En cola; no confirma entrega." : "Queued; delivery is not confirmed.",
            blocked: es ? "Envío bloqueado. Revisa el historial." : "Send blocked. Check history.",
            failed: es ? "Envío fallido. Revisa el historial." : "Send failed. Check history.",
          } as Record<string, string>)[status || ""] ||
            (es ? "Resultado incierto. Revisa el historial; no reintentes este lote." : "Outcome uncertain. Check history; do not retry this batch.");
          setResults(previous => ({ ...previous, [key(item)]: message }));
          if (!["provider_accepted", "queued"].includes(status || "")) {
            setNotice(es ? "Lote detenido. Revisa el resultado antes de continuar; no hubo reintentos automáticos." : "Batch stopped. Review the outcome before continuing; no automatic retries were made.");
            break;
          }
        } catch (error) {
          if (!mounted.current) return;
          const status = Number((error as Error)?.message?.slice(0, 3));
          setResults(previous => ({ ...previous, [key(item)]: status >= 400 && status < 500
            ? (es ? "Solicitud rechazada. Revisa el historial y tus permisos." : "Request rejected. Check history and your permissions.")
            : (es ? "Resultado incierto. Revisa el historial; no reintentes este lote." : "Outcome uncertain. Check history; do not retry this batch.") }));
          setNotice(es ? "Lote detenido; los borradores restantes no se enviaron. No hubo reintentos automáticos." : "Batch stopped; remaining drafts were not sent. No automatic retries were made.");
          break;
        }
      }
      if (!mounted.current) return;
      setFinished(true);
      try { await latest.current.onRefresh(); } catch {
        if (mounted.current) setNotice(es ? "No se pudo actualizar el historial. Actualízalo antes de continuar." : "History could not refresh. Refresh it before continuing.");
      }
    } finally {
      busy.current = false;
      if (mounted.current) { setSending(false); latest.current.onBusyChange(false); }
    }
  };
  const locked = sending || finished;
  return <>
    <Button type="button" variant="outline" size="sm" className="h-auto min-h-9 whitespace-normal"
      disabled={props.disabled || !props.deliveryReady || eligible.length === 0} onClick={showReview}>
      {es ? `Enviar invitaciones no enviadas (${eligible.length})` : `Send unsent invitations (${eligible.length})`}
    </Button>
    <Dialog open={open} onOpenChange={next => { if (!busy.current) setOpen(next); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{es ? "Enviar invitaciones por lote" : "Send invitations in bulk"}</DialogTitle>
          <DialogDescription>{es ? "Revisa los nombres, correos y roles. Solo se incluyen borradores no enviados; se excluyen envíos previos, en cola o inciertos. Máximo 100 por lote. No se crean cuentas ni se reenvían enlaces." : "Review names, emails and roles. Only unsent drafts are included; previous, queued or uncertain sends are excluded. Maximum 100 per batch. No accounts are created and no links are resent."}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <Checkbox id="bulk-invitations-all" disabled={locked} checked={review.length > 0 && selected.length === Math.min(review.length, MAX_BATCH)}
            onCheckedChange={value => { setSelected(value === true ? review.slice(0, MAX_BATCH).map(key) : []); setConfirmed(false); }} />
          <Label htmlFor="bulk-invitations-all">{es ? "Seleccionar hasta 100 borradores" : "Select up to 100 drafts"}</Label>
        </div>
        <div role="region" aria-label={es ? "Destinatarios del lote" : "Batch recipients"} tabIndex={0} className="max-h-[42dvh] overflow-auto rounded-lg border">
          {review.map((item, index) => <div key={key(item)} className="flex items-start gap-3 border-b p-3 last:border-0">
            <Checkbox id={`bulk-invitation-${index}`} disabled={locked || (!selected.includes(key(item)) && selected.length >= MAX_BATCH)}
              checked={selected.includes(key(item))} onCheckedChange={value => {
                setSelected(previous => value === true ? [...previous, key(item)] : previous.filter(id => id !== key(item)));
                setConfirmed(false);
              }} />
            <div className="min-w-0 text-sm">
              <Label htmlFor={`bulk-invitation-${index}`} className="break-words">{item.fullName} · <span className="break-all">{item.email}</span></Label>
              <p className="mt-1 break-words text-muted-foreground">{platformRoleLabel({ slug: item.roleSlug, name: item.roleName }, es ? "es" : "en")}</p>
              {results[key(item)] && <p role="status" className="mt-1 text-xs">{results[key(item)]}</p>}
              {finished && selected.includes(key(item)) && !results[key(item)] && <p className="mt-1 text-xs">{es ? "No se intentó enviar." : "Send was not attempted."}</p>}
            </div>
          </div>)}
        </div>
        {stale && !locked && <p role="alert" className="text-sm">{es ? "Cambió una invitación. Cierra y vuelve a revisar el lote." : "An invitation changed. Close and review the batch again."}</p>}
        <div className="flex items-start gap-2">
          <Checkbox id="bulk-invitations-confirm" checked={confirmed} disabled={locked || !chosen.length}
            onCheckedChange={value => setConfirmed(value === true)} />
          <Label htmlFor="bulk-invitations-confirm">{es ? `Confirmo enviar estas ${chosen.length} invitaciones a los destinatarios seleccionados.` : `I confirm sending these ${chosen.length} invitations to the selected recipients.`}</Label>
        </div>
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {finished && !notice && <p role="status" className="text-sm">{es ? "Lote terminado. Consulta el historial para confirmar el estado; la aceptación del proveedor no confirma entrega." : "Batch finished. Check history to confirm status; provider acceptance does not confirm delivery."}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={sending} onClick={() => setOpen(false)}>{es ? "Cerrar" : "Close"}</Button>
          <Button type="button" disabled={props.disabled || !props.deliveryReady || locked || !confirmed || !chosen.length || stale}
            onClick={() => void send()}>{sending ? (es ? "Enviando…" : "Sending…") : (es ? `Enviar ${chosen.length} invitaciones` : `Send ${chosen.length} invitations`)}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

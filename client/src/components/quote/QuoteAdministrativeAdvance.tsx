import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function QuoteAdministrativeAdvance({ quoteId, lang, onChanged }: {
  quoteId: string; lang: "es" | "en"; onChanged?: () => unknown;
}) {
  const es = lang === "es", client = useQueryClient(), url = `/api/admin/quotes/${quoteId}/administrative-progression`;
  const [action, setAction] = useState<"advance" | "reopen" | null>(null);
  const [notes, setNotes] = useState(""), [error, setError] = useState("");
  const [intent, setIntent] = useState("");
  const status = useQuery<{ advanced: boolean; available: boolean; canManage: boolean; emailRecorded?: boolean;
    evidence?: { actorName?: string; recordedAt?: string } | null }>({
    queryKey: [url], queryFn: async () => (await apiRequest("GET", url)).json(), retry: false,
  });
  const save = useMutation({
    mutationFn: async () => (await apiRequest("POST", url, {
      key: intent, action, acknowledgeNoSend: true, notes,
    })).json(),
    onSuccess: async () => {
      setAction(null); setNotes(""); setError("");
      // The quote page's lifecycle, next action and stage workspace read the
      // commercial endpoint; refresh it together with the Sales list.
      const base = `/api/admin/quotes/${quoteId}`;
      await Promise.all([client.invalidateQueries({ queryKey: [url] }),
        client.invalidateQueries({ queryKey: ["/api/admin/quotes"] }),
        client.invalidateQueries({ queryKey: [`${base}/commercial`] }),
        client.invalidateQueries({ queryKey: [base] }),
        client.invalidateQueries({ queryKey: [`${base}/sent-followup`] }),
        Promise.resolve(onChanged?.())]);
    },
    onError: (e: Error) => setError(e.message),
  });
  if (status.isLoading) return <p role="status" className="text-xs">{es ? "Consultando avance administrativo…" : "Checking administrative progression…"}</p>;
  if (status.isError) return <div role="alert" className="rounded border p-3 text-sm">
    <p>{es ? "No se pudo verificar el avance. No se cambió la cotización." : "Could not verify progression. The quotation was not changed."}</p>
    <Button type="button" variant="outline" onClick={() => status.refetch()}>{es ? "Reintentar" : "Retry"}</Button>
  </div>;
  if (!status.data?.available && !status.data?.advanced) return null;
  const open = (value: "advance" | "reopen") => { setAction(value); setIntent(crypto.randomUUID()); setNotes(""); setError(""); };
  return <section className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm" data-testid="quote-administrative-advance">
    <h3 className="font-semibold">{status.data?.advanced ? status.data.emailRecorded ? es ? "Enviada · avance confirmado" : "Sent · progression confirmed" : es ? "Avanzada sin enviar" : "Advanced without sending" : es ? "Pasar a Enviada" : "Move to Sent"}</h3>
    <p>{status.data.emailRecorded
      ? es ? "Hay un envío registrado. Revisa el resultado y confirma manualmente el paso a Enviada. No se verifica pago ni aceptación."
        : "An email send is recorded. Review its outcome and manually confirm the move to Sent. Payment and acceptance are not checked."
      : es ? "No hay un correo enviado registrado. Puedes continuar con una advertencia, incluso para servicios históricos. El avance será administrativo: no envía correo ni acredita entrega, pago o aceptación."
        : "No email send is recorded. You can continue with a warning, including historical services. This administrative move does not send email or establish delivery, payment or acceptance."}</p>
    {status.data?.advanced && <p className="text-xs">{status.data.evidence?.actorName || "—"} · {status.data.evidence?.recordedAt ? new Date(status.data.evidence.recordedAt).toLocaleString() : "—"}</p>}
    {status.data?.canManage && <Button type="button" variant="outline" onClick={() => open(status.data!.advanced ? "reopen" : "advance")}>
      {status.data.advanced ? es ? "Volver a revisión" : "Return to review" : status.data.emailRecorded === true ? es ? "Avanzar" : "Advance" : es ? "Avanzar sin enviar" : "Advance without sending"}</Button>}
    <Dialog open={!!action} onOpenChange={value => { if (!save.isPending && !value) setAction(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{action === "advance" ? status.data.emailRecorded ? es ? "Confirmar envío revisado" : "Confirm reviewed send" : es ? "Avanzar sin enviar" : "Advance without sending" : es ? "Volver a revisión" : "Return to review"}</DialogTitle>
          <DialogDescription>{es ? "Se guardará quién realizó este cambio y cuándo. No se enviará ningún mensaje y no se registrará pago, aceptación ni confirmación del servicio."
            : "The actor and current time will be recorded. No message will be sent and no payment, acceptance or service confirmation will be recorded."}</DialogDescription>
          {action === "advance" && status.data.emailRecorded !== true && <p role="alert" className="text-sm text-amber-950">{es
            ? "No hay envío al cliente confirmado. Este avance permite registrar una venta histórica sin enviar la cotización; no acredita entrega."
            : "No customer send is confirmed. This progression allows recording a historical sale without sending the quotation; it is not delivery evidence."}</p>}
        </DialogHeader>
        <Label htmlFor={`progression-notes-${quoteId}`}>{es ? "Nota (opcional)" : "Note (optional)"}</Label>
        <Textarea id={`progression-notes-${quoteId}`} value={notes} disabled={save.isPending} onChange={e => {
          setNotes(e.target.value); setIntent(crypto.randomUUID()); setError("");
        }} />
        {error && <p role="alert">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={save.isPending} onClick={() => setAction(null)}>{es ? "Cancelar" : "Cancel"}</Button>
          <Button type="button" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? es ? "Guardando…" : "Saving…" : es ? "Confirmar avance" : "Confirm progression"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}

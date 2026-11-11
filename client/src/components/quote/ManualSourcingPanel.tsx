import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formatAppointment } from "@shared/cityTime";

export type ManualSourcingStatus = {
  ready: boolean; blocker: string | null; editable: boolean; route: string | null;
  version: number; reviewVersion: number; commercialVersion: number;
  agreementId: string | null; appointment: string | null; timezone: string | null;
  amount: string | null; currency: string | null;
  authority: { id: string; actorId: string; at: string; reason: string } | null;
};
export const manualSourcingKey = (id: string) => [`/api/admin/quotes/${id}/manual-sourcing`];
export function useManualSourcing(id: string, enabled = !!id) {
  return useQuery<ManualSourcingStatus>({
    queryKey: manualSourcingKey(id),
    enabled,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/admin/quotes/${id}/manual-sourcing`, { credentials: "include", signal });
      if (!response.ok) throw new Error("No se pudo verificar la autorización manual.");
      return response.json();
    },
  });
}
export function ManualSourcingPanel({ quoteId, lang, editable }: { quoteId: string; lang: "es" | "en"; editable: boolean }) {
  const status = useManualSourcing(quoteId), qc = useQueryClient();
  const [reason, setReason] = useState(""), [ack, setAck] = useState(false);
  type Pending = { action: "route" | "confirm"; body: Record<string, unknown> };
  const storageKey = `manual-sourcing-command:${quoteId}`;
  const [pending, setPending] = useState<Pending | null>(() => {
    try { return JSON.parse(sessionStorage.getItem(storageKey) || "null"); }
    catch { return null; }
  });
  useEffect(() => {
    try {
      if (pending) sessionStorage.setItem(storageKey, JSON.stringify(pending));
      else sessionStorage.removeItem(storageKey);
    } catch { /* Exact in-memory retry remains available if storage is disabled. */ }
  }, [storageKey, pending]);
  const tr = (es: string, en: string) => lang === "es" ? es : en;
  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: manualSourcingKey(quoteId) }),
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/sourcing`] }),
    qc.invalidateQueries({ queryKey: ["/api/admin/quotes", quoteId, "sourcing"] }),
    qc.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/final-review`] }),
  ]);
  const command = useMutation({
    mutationFn: async (packet: NonNullable<typeof pending>) => {
      const url = packet.action === "route" ? `/api/admin/quotes/${quoteId}/sourcing/route`
        : `/api/admin/quotes/${quoteId}/manual-sourcing/confirm`;
      const r = await fetch(url, { method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(packet.body) });
      if (!r.ok) throw Object.assign(new Error((await r.json()).message), { status: r.status });
      return r.json();
    },
    onSuccess: () => { setPending(null); setAck(false); setReason(""); void refresh(); },
    onError: (e: Error & { status?: number }) => {
      if (e.status && e.status < 500) { setPending(null); setAck(false); void refresh(); }
    },
  });
  const submit = (action: "route" | "confirm") => {
    if (pending) { command.mutate(pending); return; }
    const s = status.data;
    if (!s) return;
    const packet = { action, body: { key: crypto.randomUUID(), expectedVersion: s.version,
      expectedReviewVersion: s.reviewVersion, expectedCommercialVersion: s.commercialVersion,
      ...(action === "route" ? { route: "manual", reason: reason.trim() }
        : { agreementId: s.agreementId, acknowledged: ack, reason: reason.trim() }) } };
    setPending(packet); command.mutate(packet);
  };
  const s = status.data;
  return <section data-testid="manual-sourcing-panel" className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
    <h3 className="font-semibold">{tr("Envío sin Mover", "Send before Mover")}</h3>
    <p>{tr("Mover pendiente · Recursos no reservados. Esta autorización no acepta términos de un Mover ni reserva flota o personal. El pago y el consentimiento siguen siendo obligatorios.",
      "Mover pending · Resources not reserved. This authority does not accept Mover terms or reserve fleet or personnel. Payment and customer acknowledgment remain required.")}</p>
    {status.isError && <p role="alert">{tr("No se pudo verificar la autorización. No se habilita el envío.", "Authority could not be verified. Sending remains blocked.")}</p>}
    {s?.blocker && <p role="status">{s.blocker}</p>}
    {s?.authority && <div data-testid="manual-sourcing-audit"><strong>{tr("Autorización vigente", "Current authority")}</strong>
      <p>{s.authority.reason}</p><p>{s.authority.actorId} · {s.authority.at} · rev {s.reviewVersion}</p></div>}
    {s?.appointment && <p>{formatAppointment(s.appointment, { timezone: s.timezone }, lang)} · {s.amount} {s.currency}</p>}
    {editable && s?.editable && s.ready && !s.blocker && !s.authority && <fieldset className="space-y-3" disabled={command.isPending || !!pending}>
      <Textarea aria-label={tr("Motivo de autorización manual", "Manual authorization reason")} value={reason} maxLength={2000} onChange={e => setReason(e.target.value)} />
      {s.route === "manual" ? <>
        <p>{tr("Guarda primero Precio y fecha. Después confirma por separado este acuerdo exacto.", "Save Price and date first. Then separately confirm this exact agreement.")}</p>
        <label className="flex gap-2"><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} />
          {tr("Revisé el acuerdo y autorizo enviarlo sin Mover ni recursos reservados.", "I reviewed this agreement and authorize sending without a Mover or reserved resources.")}</label>
        <Button disabled={!s.agreementId || !ack || reason.trim().length < 10} onClick={() => submit("confirm")}>{tr("Autorizar envío manual", "Authorize manual sending")}</Button>
      </> : <Button disabled={reason.trim().length < 10} onClick={() => submit("route")}>{tr("Elegir ruta manual", "Choose manual route")}</Button>}
    </fieldset>}
    {pending && !command.isPending && <Button variant="outline" onClick={() => command.mutate(pending)} disabled={command.isPending}>{tr("Reintentar comando", "Retry command")}</Button>}
    {command.isError && <p role="alert">{command.error.message}</p>}
    {(status.isError || s?.blocker) && <Button variant="outline" onClick={() => status.refetch()}>{tr("Reintentar", "Retry")}</Button>}
  </section>;
}

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { formatAppointment } from "@shared/cityTime";

export type ManualSourcingStatus = {
  ready: boolean; blocker: string | null; editable: boolean; route: string | null;
  version: number; reviewVersion: number; commercialVersion: number;
  agreementId: string | null; appointment: string | null; timezone: string | null;
  amount: string | null; currency: string | null;
  authority: { id: string; actorId: string; at: string; reason: string } | null;
  confirmation: { id: string; actorId: string; at: string; reason: string } | null;
  installation?: { ready: boolean; missingColumns: string[]; guardReady: boolean; keyReady: boolean; primaryReady: boolean };
};
export const manualSourcingKey = (id: string) => [`/api/admin/quotes/${id}/manual-sourcing`];
export function useManualSourcing(id: string, enabled = !!id) {
  return useQuery<ManualSourcingStatus>({
    queryKey: manualSourcingKey(id),
    enabled,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/admin/quotes/${id}/manual-sourcing`, { credentials: "include", signal });
      if (!response.ok) throw new Error("No se pudo verificar la asignación manual.");
      return response.json();
    },
  });
}
export function ManualSourcingPanel({ quoteId, lang, editable, authorizeAgreement = false }: {
  quoteId: string; lang: "es" | "en"; editable: boolean; authorizeAgreement?: boolean;
}) {
  const status = useManualSourcing(quoteId), qc = useQueryClient();
  const [ack, setAck] = useState(false);
  type Pending = { action: "confirm"; body: Record<string, unknown> };
  const storageKey = `manual-sourcing-command:${quoteId}`;
  const [pending, setPending] = useState<Pending | null>(() => {
    try { const saved = JSON.parse(sessionStorage.getItem(storageKey) || "null"); return saved?.action === "confirm" ? saved : null; }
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
      const url = `/api/admin/quotes/${quoteId}/manual-sourcing/confirm`;
      const r = await fetch(url, { method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(packet.body) });
      if (!r.ok) throw Object.assign(new Error((await r.json()).message), { status: r.status });
      return r.json();
    },
    onSuccess: () => { setPending(null); setAck(false); void refresh(); },
    onError: (e: Error & { status?: number }) => {
      if (e.status && e.status < 500 && e.status !== 408) { setPending(null); setAck(false); void refresh(); }
    },
  });
  const submit = () => {
    if (pending) { command.mutate(pending); return; }
    const s = status.data;
    if (!s) return;
    const packet: Pending = { action: "confirm", body: { key: crypto.randomUUID(), expectedVersion: s.version,
      expectedReviewVersion: s.reviewVersion, expectedCommercialVersion: s.commercialVersion,
       agreementId: s.agreementId, acknowledged: ack } };
    setPending(packet); command.mutate(packet);
  };
  const s = status.data;
  useEffect(() => { setAck(false); }, [s?.agreementId, s?.route]);
  const blocker = s?.blocker && ({
    "Manual authority setup requires approved installation.": tr("Falta verificar la instalación de autorización manual (columnas, índices y protección inmutable). Pide al responsable de lanzamiento revisarla y reintenta. No se autorizó el envío.", "Manual authority installation (columns, indexes and immutable guard) must be verified. Ask the release administrator to review it and retry. Sending was not authorized."),
    "Use the reasoned bidding-to-direct fallback to retire invitations before manual deferral.": tr("Retira las invitaciones con la salida de Licitación a Asignación directa con motivo antes de elegir Asignación manual.", "Use the reasoned bidding-to-direct fallback to retire invitations before choosing Manual assignment."),
    "Resolve existing partner terms and retained Mover obligations before manual deferral; accepted terms require Operations.": tr("Resuelve las propuestas pendientes antes de continuar. Los términos aceptados del Mover requieren resolución de Operaciones.", "Resolve pending proposals first. Accepted Mover terms require Operations resolution."),
  }[s.blocker] || tr("No se pudo verificar el historial protegido de Movers. Comercial y Operaciones deben revisarlo antes de continuar.", "Protected Mover history could not be verified. Commercial and Operations must review it first."));
  return <section data-testid="manual-sourcing-panel" className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
    <h3 className="font-semibold">{authorizeAgreement ? tr("Autorizar acuerdo exacto", "Authorize exact agreement") : tr("Asignación manual", "Manual assignment")}</h3>
    <p>{tr("La asignación del servicio se gestiona de forma manual, fuera de la plataforma.", "Service assignment is managed manually, outside the platform.")}</p>
    <p>{tr("No se registra aceptación de un Mover de la plataforma ni reserva de recursos. Recursos no reservados. Confirmar la asignación no autoriza preparar ni enviar; el pago y el consentimiento siguen siendo obligatorios.",
      "No platform Mover acceptance or resource reservation is recorded. Resources not reserved. Assignment confirmation does not authorize preparation or sending; payment and customer acknowledgment remain required.")}</p>
    {status.isError && <p role="alert">{tr("No se pudo verificar la autorización. No se habilita el envío.", "Authority could not be verified. Sending remains blocked.")}</p>}
    {blocker && <p role="status">{blocker}</p>}
    {s?.installation && !s.installation.ready && <p role="status">
      {tr("Registro protegido pendiente", "Protected record pending")}: {[
        s.installation.missingColumns.length && tr("columnas", "columns"),
        !s.installation.guardReady && tr("protección inmutable", "immutable guard"),
        !s.installation.keyReady && tr("clave única", "unique key"),
        !s.installation.primaryReady && tr("clave primaria", "primary key"),
      ].filter(Boolean).join(", ")}. {tr("El responsable técnico debe preparar este entorno aprobado; reintenta después. Republicar no instala funciones ni protecciones.", "The technical administrator must prepare this approved environment; retry afterward. Republishing does not install functions or guards.")}
    </p>}
    {!authorizeAgreement && s?.confirmation && <div data-testid="manual-assignment-audit"><strong>{tr("Asignación confirmada", "Assignment confirmed")}</strong>
      <p>{s.confirmation.reason}</p><p>{s.confirmation.actorId} · {s.confirmation.at}</p></div>}
    {!authorizeAgreement && !s?.confirmation && <p>{tr("Confirma el método con una nota para completar Asignación.", "Confirm the method with a note to complete Allocation.")}</p>}
    {authorizeAgreement && s?.authority && <div data-testid="manual-sourcing-audit"><strong>{tr("Autorización vigente", "Current authority")}</strong>
      <p>{s.authority.reason}</p><p>{s.authority.actorId} · {s.authority.at} · rev {s.reviewVersion}</p></div>}
    {authorizeAgreement && s?.appointment && <p>{formatAppointment(s.appointment, { timezone: s.timezone }, lang)} · {s.amount} {s.currency}</p>}
    {authorizeAgreement && !s?.agreementId && <div className="space-y-2">
      <p>{tr("Guarda Precio y fecha antes de autorizar ese acuerdo exacto aquí.", "Save Price and date before authorizing that exact agreement here.")}</p>
      <Button variant="outline" onClick={() => document.dispatchEvent(new CustomEvent("commercial-reveal-step", { detail: { step: "price" } }))}>{tr("Precio y fecha", "Price and date")}</Button>
    </div>}
    {authorizeAgreement && editable && s?.editable && s.route === "manual" && s.ready && !s.blocker && !s.authority && <fieldset className="space-y-3" disabled={command.isPending || !!pending}>
      {s.confirmation && <p>{s.confirmation.reason}</p>}
        <label className="flex gap-2"><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} />
          {tr("Revisé el acuerdo y autorizo enviarlo sin Mover ni recursos reservados.", "I reviewed this agreement and authorize sending without a Mover or reserved resources.")}</label>
        <Button disabled={!s.agreementId || !s.confirmation || !ack} onClick={submit}>{tr("Autorizar acuerdo", "Authorize agreement")}</Button>
    </fieldset>}
    {authorizeAgreement && pending && !command.isPending && <Button variant="outline" onClick={() => command.mutate(pending)} disabled={command.isPending}>{tr("Reintentar comando", "Retry command")}</Button>}
    {command.isError && <p role="alert">{command.error.message}</p>}
    {(status.isError || s?.blocker) && <Button variant="outline" onClick={() => status.refetch()}>{tr("Reintentar", "Retry")}</Button>}
  </section>;
}

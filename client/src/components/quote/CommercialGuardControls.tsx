import { PlatformSelect } from "@/components/ui/platform-select";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { COMMERCIAL_LABELS, type CommercialStage, type CommercialState } from "@shared/quoteLifecycle";

type State = {
  completion?: { serviceId: string; completedAt: string; actorId: string; evidenceReference: string } | null;
  stage: CommercialState; version: number; ambiguous: boolean;
  fallback?: boolean;
  creatorId: string | null; ownerId: string | null; ownerAtSendId: string | null; ownerAtConfirmationId: string | null;
  transitions: Array<{ toStage: CommercialStage; blockedReason: string | null }>;
  safeguards?: { currentSend: boolean; fullyPaid: boolean; hasFundsOrUncertainty: boolean };
  reopenBlockedReason?: string | null;
  audit: Array<{ id: string; eventType: string; actorType: string; actorId: string | null; ownerId: string | null; revision: number; createdAt: string }>;
};

export function CommercialGuardControls({ quoteId, lang }: { quoteId: string; lang: "es" | "en" }) {
  const cache = useQueryClient();
  const [reason, setReason] = useState("");
  const [selected, setSelected] = useState("");
  const [followupChannel, setFollowupChannel] = useState("phone");
  const [followupEvidence, setFollowupEvidence] = useState("");
  const [attempt, setAttempt] = useState<{ signature: string; key: string } | null>(null);
  const path = `/api/admin/quotes/${quoteId}/commercial`;
  const state = useQuery<State>({ queryKey: [path], queryFn: async () => {
    const r = await fetch(path, { credentials: "include" });
    if (!r.ok) throw new Error("Commercial state unavailable");
    return r.json();
  } });
  const owners = useQuery<{ teamMembers: Array<{ id: string; fullName: string | null }> }>({
    queryKey: ["/api/admin/quotes/eligible-owners"],
  });
  const command = useMutation({
    mutationFn: async (action: { command: string; toStage?: string; ownerId?: string | null; channel?: string; evidenceReference?: string }) => {
      const body = { ...action, expectedVersion: state.data!.version, reason: reason.trim() };
      const signature = JSON.stringify(body);
      const key = attempt?.signature === signature ? attempt.key : crypto.randomUUID();
      setAttempt({ signature, key });
      const r = await fetch(path, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, key }) });
      if (!r.ok) throw new Error((await r.json()).message || "Action failed");
      return r.json();
    },
    onSuccess: async () => {
      setAttempt(null); setReason("");
      await Promise.all([
        cache.invalidateQueries({ queryKey: [path] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/history`] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
        cache.invalidateQueries({ queryKey: ['/api/admin/quotes'] }),
        cache.invalidateQueries({ queryKey: ['/api/admin/quotes/sales-attribution'] }),
        cache.invalidateQueries({ queryKey: ['admin-quotes'] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/review-workspace`] }),
        cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/final-review`] }),
      ]);
    },
    onError: async () => {
      // Conflict responses must refresh the version without replaying a command.
      await cache.invalidateQueries({ queryKey: [path] });
      await cache.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] });
    },
  });
  if (state.isLoading) return <p>{lang === "es" ? "Verificando etapa comercial…" : "Checking commercial stage…"}</p>;
  if (state.isError || !state.data) return <div role="alert"><p>{lang === "es" ? "No se pudo verificar la etapa. Los cambios están bloqueados." : "Stage could not be verified. Changes are blocked."}</p><Button variant="outline" onClick={() => state.refetch()}>{lang === "es" ? "Reintentar" : "Retry"}</Button></div>;
  const data = state.data;
  const name = (id: string | null) => owners.data?.teamMembers.find(u => u.id === id)?.fullName || id || "—";
  const navigate = (tab: "offers" | "details" | "activity") => window.dispatchEvent(new CustomEvent("quote-workspace-navigate", { detail: { tab } }));
  const blockedCopy = (reason: string) => lang !== "es" ? reason
    : reason.includes("Historical") ? "Concilia la evidencia histórica antes de cambiar la etapa."
    : reason.includes("delivery evidence") ? "Falta evidencia de entrega exitosa de la oferta vigente."
    : reason.includes("100%") ? "Falta pago verificado del 100% del total final en la moneda cotizada."
    : reason.includes("Submit the draft") ? "Envía el borrador antes de entrar al embudo comercial."
    : reason.includes("reopening") || reason.includes("reopen") ? "Usa la reapertura controlada para invalidar la oferta anterior y conservar las obligaciones."
    : reason.includes("structured") ? "Registra un motivo estructurado de cierre."
    : reason.includes("finance") || reason.includes("Paid") ? "Los fondos y obligaciones requieren revisión financiera."
    : reason;
  return <Card data-testid="commercial-guard-controls">
    <CardHeader><CardTitle>{COMMERCIAL_LABELS[data.stage][lang]}</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm text-muted-foreground">{lang === "es"
        ? "Confirmada requiere pago verificado del 100% en la moneda cotizada. Anticipos, recibos, aceptación y saldos condonados o diferidos no confirman."
        : "Confirmation requires verified payment of 100% in the quoted currency. Deposits, receipts, acceptance and waived or deferred balances do not confirm."}</p>
      {data.ambiguous && <p role="status">{data.fallback
        ? (lang === "es" ? "Nueva corresponde a una clasificación histórica sin resolver, no a una nueva solicitud. El historial y las obligaciones se conservan; la revisión normal depende de sus salvaguardas." : "New represents unresolved historical classification, not a new submission. History and obligations are retained; normal review remains subject to safeguards.")
        : (lang === "es" ? "Se requiere conciliación de evidencia histórica; no se cambiarán los datos originales." : "Historical evidence requires reconciliation; original records will not be rewritten.")}</p>}
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div><dt>{lang === "es" ? "Creador original" : "Original creator"}</dt><dd>{name(data.creatorId)}</dd></div>
        <div><dt>{lang === "es" ? "Responsable actual" : "Current owner"}</dt><dd>{name(data.ownerId)}</dd></div>
        <div><dt>{lang === "es" ? "Responsable al enviar" : "Owner at send"}</dt><dd>{name(data.ownerAtSendId)}</dd></div>
        <div><dt>{lang === "es" ? "Responsable al confirmar" : "Owner at confirmation"}</dt><dd>{name(data.ownerAtConfirmationId)}</dd></div>
      </dl>
      <label className="block text-sm">{lang === "es" ? "Motivo de la acción (obligatorio)" : "Action reason (required)"}
        <Textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={2000} />
      </label>
      <div className="flex flex-wrap gap-2">
        <label>{lang === "es" ? "Responsable" : "Owner"} <PlatformSelect className="rounded border p-2" value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">{lang === "es" ? "Sin asignar" : "Unassigned"}</option>
          {owners.data?.teamMembers.map(u => <option key={u.id} value={u.id}>{u.fullName || u.id}</option>)}
        </PlatformSelect></label>
        <Button variant="outline" disabled={!owners.data || !reason.trim() || command.isPending}
          onClick={() => command.mutate({ command: "assign", ownerId: selected || null })}>{lang === "es" ? "Asignar / quitar" : "Assign / unassign"}</Button>
      </div>
      <div className="space-y-2">
        <details className="rounded-md border p-3">
          <summary className="cursor-pointer font-semibold">{lang === "es" ? "Registrar contacto / seguimiento" : "Record contact / follow-up"}</summary>
          <p className="my-2 text-xs text-muted-foreground">{lang === "es" ? "Disponible en todas las etapas. Usa el motivo de arriba para el resultado del contacto. Para el cierre de ofertas vencidas registra los intentos de la versión vigente en Ofertas y pagos." : "Available at every stage. Use the action reason above for the contact outcome. For expired-offer closure, record current-revision attempts in Offers / payments."}</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">{lang === "es" ? "Canal" : "Channel"} <PlatformSelect className="rounded border bg-background p-2" value={followupChannel} onChange={e => setFollowupChannel(e.target.value)}><option value="phone">{lang === "es" ? "Teléfono" : "Phone"}</option><option value="email">{lang === "es" ? "Correo" : "Email"}</option><option value="sms">SMS</option><option value="whatsapp">WhatsApp</option></PlatformSelect></label>
            <label className="min-w-0 flex-1 text-sm">{lang === "es" ? "Evidencia de contacto" : "Contact evidence"}<Textarea value={followupEvidence} onChange={e => setFollowupEvidence(e.target.value)} maxLength={2000} /></label>
            <Button variant="outline" disabled={!reason.trim() || !followupEvidence.trim() || command.isPending} onClick={() => command.mutate({ command: "followup", channel: followupChannel, evidenceReference: followupEvidence.trim() })}>{lang === "es" ? "Guardar contacto" : "Save contact"}</Button>
          </div>
        </details>
        <h3 className="font-semibold">{lang === "es" ? "Salvaguardas y acciones disponibles" : "Safeguards and available actions"}</h3>
        {data.completion && <section className="rounded border p-3 text-sm">
          <h4 className="font-semibold">{lang === "es" ? "Evidencia de servicio realizado" : "Successful service completion evidence"}</h4>
          <p>{new Date(data.completion.completedAt).toLocaleString(lang === "es" ? "es-MX" : "en-US")} · {data.completion.actorId}</p>
          <p>{data.completion.evidenceReference}</p>
          <a className="underline" href={`/admin/dashboard/services/${data.completion.serviceId}`}>{lang === "es" ? "Ver servicio vinculado" : "View linked service"}</a>
        </section>}
        {data.safeguards && !["draft", "lost", "cancelled", "confirmed", "completed"].includes(data.stage) && <ul className="space-y-2 rounded-md border p-3 text-sm">
          {!data.safeguards.currentSend && <li>{lang === "es" ? "Falta envío exitoso de la oferta vigente; preparar o generar un PDF no equivale a enviar." : "Current-offer delivery is missing; preparing or generating a PDF is not sending."} <Button variant="link" className="h-auto whitespace-normal p-0" onClick={() => navigate("offers")}>{lang === "es" ? "Revisar y enviar oferta" : "Review and send offer"}</Button></li>}
          {!data.safeguards.fullyPaid && <li>{lang === "es" ? "Falta pago verificado del 100% y conciliación de excepciones en la moneda cotizada." : "100% verified payment and exception reconciliation in the quoted currency are required."} <Button variant="link" className="h-auto whitespace-normal p-0" onClick={() => navigate("offers")}>{lang === "es" ? "Revisar pagos y evidencia" : "Review payments and evidence"}</Button></li>}
          {data.safeguards.hasFundsOrUncertainty && <li>{lang === "es" ? "Hay fondos o evidencia pendiente; no se permite marcar Perdida." : "Funds or unresolved evidence prevent marking Lost."}</li>}
          {data.ambiguous && <li><Button variant="link" className="h-auto p-0" onClick={() => navigate("activity")}>{lang === "es" ? "Revisar historial" : "Review history"}</Button></li>}
        </ul>}
        <p className="text-xs text-muted-foreground">{lang === "es"
          ? "Confirmación, pérdida y cancelación se gestionan desde el flujo financiero para conservar evidencia y conciliación."
          : "Confirmation, lost outcomes, and cancellation are managed through Finance so evidence and reconciliation remain intact."}</p>
        {data.transitions.filter(t => t.toStage !== data.stage && t.toStage !== "submitted_new" && !(data.stage === "submitted_new" && t.toStage === "under_review") && !["confirmed", "closed_won", "lost", "closed_lost", "cancelled", "canceled"].includes(t.toStage)).map(t =>
          <div key={t.toStage} className="flex flex-wrap items-center gap-2">
            <Button variant="outline" disabled={!!t.blockedReason || !reason.trim() || command.isPending}
              onClick={() => command.mutate({ command: "transition", toStage: t.toStage })}>{COMMERCIAL_LABELS[t.toStage][lang]}</Button>
            {t.blockedReason && <span className="text-xs text-muted-foreground">{blockedCopy(t.blockedReason)} <Button variant="link" className="h-auto whitespace-normal p-0 text-xs" onClick={() => navigate(t.toStage === "under_review" ? "details" : "offers")}>{lang === "es" ? "Ver acción requerida" : "View required action"}</Button></span>}
          </div>)}
        {["sent", "lost", "cancelled"].includes(data.stage) && <Button variant="outline"
          disabled={!!data.reopenBlockedReason || !reason.trim() || command.isPending} onClick={() => command.mutate({ command: "reopen" })}>
          {lang === "es" ? "Reabrir e invalidar oferta anterior" : "Reopen and invalidate old offer"}
        </Button>}
        {data.reopenBlockedReason && ["sent", "lost", "cancelled"].includes(data.stage) && <p className="text-xs text-muted-foreground">{blockedCopy(data.reopenBlockedReason)}</p>}
      </div>
      {command.error && <p role="alert" className="text-sm text-destructive">{command.error.message}</p>}
      <details><summary>{lang === "es" ? "Auditoría interna (últimos 100 eventos)" : "Internal audit (latest 100 events)"}</summary>
        <ol className="mt-3 space-y-2 text-xs">{data.audit.map(e => <li key={e.id}>
          {new Date(e.createdAt).toLocaleString()} · {e.eventType} · {e.actorId ? name(e.actorId) : e.actorType} · {lang === "es" ? "Responsable" : "Owner"}: {name(e.ownerId)} · v{e.revision}
        </li>)}</ol>
      </details>
    </CardContent>
  </Card>;
}

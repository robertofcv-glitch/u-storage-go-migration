import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { COMMERCIAL_LABELS, type CommercialStage, type CommercialState } from "@shared/quoteLifecycle";

type State = {
  stage: CommercialState; version: number; ambiguous: boolean;
  creatorId: string | null; ownerId: string | null; ownerAtSendId: string | null; ownerAtConfirmationId: string | null;
  transitions: Array<{ toStage: CommercialStage; blockedReason: string | null }>;
  paidCancellationAuthorization?: { id: string; policyVersion: string } | null;
  audit: Array<{ id: string; eventType: string; actorType: string; actorId: string | null; ownerId: string | null; revision: number; createdAt: string }>;
};

export function CommercialGuardControls({ quoteId, lang }: { quoteId: string; lang: "es" | "en" }) {
  const cache = useQueryClient();
  const [reason, setReason] = useState("");
  const [selected, setSelected] = useState("");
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
    mutationFn: async (action: { command: string; toStage?: string; ownerId?: string | null; authorizationId?: string }) => {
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
      ]);
    },
  });
  if (state.isLoading) return <p>{lang === "es" ? "Verificando etapa comercial…" : "Checking commercial stage…"}</p>;
  if (!state.data) return <p role="alert">{lang === "es" ? "No se pudo verificar la etapa. Los cambios están bloqueados." : "Stage could not be verified. Changes are blocked."}</p>;
  const data = state.data;
  const name = (id: string | null) => owners.data?.teamMembers.find(u => u.id === id)?.fullName || id || "—";
  return <Card data-testid="commercial-guard-controls">
    <CardHeader><CardTitle>{COMMERCIAL_LABELS[data.stage][lang]}</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm text-muted-foreground">{lang === "es"
        ? "Confirmada requiere pago verificado del 100% en la moneda cotizada. Anticipos, recibos, aceptación y saldos condonados o diferidos no confirman."
        : "Confirmation requires verified payment of 100% in the quoted currency. Deposits, receipts, acceptance and waived or deferred balances do not confirm."}</p>
      {data.ambiguous && <p role="status">{lang === "es" ? "Se requiere conciliación de evidencia histórica; no se cambiarán los datos originales." : "Historical evidence requires reconciliation; original records will not be rewritten."}</p>}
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
        <label>{lang === "es" ? "Responsable" : "Owner"} <select className="rounded border p-2" value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">{lang === "es" ? "Sin asignar" : "Unassigned"}</option>
          {owners.data?.teamMembers.map(u => <option key={u.id} value={u.id}>{u.fullName || u.id}</option>)}
        </select></label>
        <Button variant="outline" disabled={!owners.data || !reason.trim() || command.isPending}
          onClick={() => command.mutate({ command: "assign", ownerId: selected || null })}>{lang === "es" ? "Asignar / quitar" : "Assign / unassign"}</Button>
      </div>
      <div className="space-y-2">
        {data.stage === "confirmed" && data.paidCancellationAuthorization && <div className="space-y-2">
          <p className="text-sm">{lang === "es" ? "Cancelación autorizada bajo la política" : "Cancellation authorized under policy"}: {data.paidCancellationAuthorization.policyVersion}.
            {lang === "es" ? " Las obligaciones de pago y reembolso se conservan." : " Payment and refund obligations remain recorded."}</p>
          <Button variant="destructive" disabled={!reason.trim() || command.isPending} onClick={() => command.mutate({
            command: "cancel_paid", authorizationId: data.paidCancellationAuthorization!.id,
          })}>{lang === "es" ? "Aplicar cancelación autorizada" : "Apply authorized cancellation"}</Button>
        </div>}
        {data.transitions.filter(t => t.toStage !== data.stage && t.toStage !== "submitted_new").map(t =>
          <div key={t.toStage} className="flex flex-wrap items-center gap-2">
            <Button variant="outline" disabled={!!t.blockedReason || !reason.trim() || command.isPending}
              onClick={() => command.mutate({ command: "transition", toStage: t.toStage })}>{COMMERCIAL_LABELS[t.toStage][lang]}</Button>
            {t.blockedReason && <span className="text-xs text-muted-foreground">{t.blockedReason}</span>}
          </div>)}
        {["sent", "lost", "cancelled"].includes(data.stage) && <Button variant="outline"
          disabled={!reason.trim() || command.isPending} onClick={() => command.mutate({ command: "reopen" })}>
          {lang === "es" ? "Reabrir e invalidar oferta anterior" : "Reopen and invalidate old offer"}
        </Button>}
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

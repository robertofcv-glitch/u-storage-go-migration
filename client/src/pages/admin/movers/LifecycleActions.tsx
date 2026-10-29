import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { MOVER_ACTIONS, nextMoverLifecycle, type MoverAction } from "@shared/moverLifecycle";
import { PLATFORM_CAPABILITIES } from "@shared/platformAdmin";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PlatformSelect } from "@/components/ui/platform-select";
import { requestJson } from "./api";
import type { Partner } from "./types";

type HistoryResponse = { history: { available: boolean; commandsAvailable: boolean; version: number } };
const labels: Record<MoverAction, { en: string; es: string }> = {
  start_review: { en: "Start review", es: "Iniciar revisión" },
  request_changes: { en: "Request changes", es: "Solicitar cambios" },
  activate: { en: "Approve and activate", es: "Aprobar y activar" },
  deactivate: { en: "Deactivate", es: "Desactivar" },
  reactivate: { en: "Reactivate", es: "Reactivar" },
  reject: { en: "Reject application", es: "Rechazar solicitud" },
  withdraw: { en: "Withdraw application", es: "Retirar solicitud" },
  suspend: { en: "Suspend", es: "Suspender" },
};

/** Adapter for the existing versioned command; all approval rules remain server-side. */
export function LifecycleActions({ partner, scope }: { partner: Partner; scope: string }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const identity = useCurrentIdentity().data;
  const access = identity?.isImpersonated ? identity.operatorAccess : identity?.user;
  const permissions = access?.effectivePermissions || [];
  const allowed = !identity?.isImpersonated && (permissions.includes("*") || permissions.includes(PLATFORM_CAPABILITIES.MOVER_LIFECYCLE_MANAGE));
  const url = `/api/admin/operations/partners/${encodeURIComponent(partner.id)}/lifecycle`;
  const client = useQueryClient();
  const query = useQuery<HistoryResponse>({
    queryKey: [url, scope], enabled: allowed, retry: false,
    queryFn: ({ signal }) => requestJson(url, { signal }),
  });
  const actions = MOVER_ACTIONS.filter(action => {
    try { nextMoverLifecycle(partner.partnerStatus, action); return true; } catch { return false; }
  });
  const [selected, setSelected] = useState<MoverAction | "">("");
  const action = actions.includes(selected as MoverAction) ? selected as MoverAction : actions[0];
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);
  const current = useRef(true);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
      controller.current?.abort();
      void client.cancelQueries({ queryKey: [url, scope] });
      client.removeQueries({ queryKey: [url, scope] });
    };
  }, [url, scope, client]);
  const refresh = () => {
    void query.refetch();
    void client.invalidateQueries({ queryKey: [`/api/admin/operations/partners/${encodeURIComponent(partner.id)}`, scope] });
  };
  const mutation = useMutation({
    mutationFn: async () => {
      controller.current = new AbortController();
      const response = await fetch(url, { method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, signal: controller.current.signal,
        body: JSON.stringify({ action, expectedVersion: query.data!.history.version, reason: reason.trim() }) });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.message || String(response.status));
      }
      return response.json();
    },
    onSuccess: () => {
      if (!current.current) return;
      setFailed(false); setReason(""); setSelected("");
      setNotice(es ? "Etapa actualizada." : "Lifecycle updated.");
      for (const endpoint of ["/api/admin/operations/partners", `/api/admin/operations/partners/${encodeURIComponent(partner.id)}`,
        `/api/admin/operations/partners/${encodeURIComponent(partner.id)}/readiness`, url])
        void client.invalidateQueries({ queryKey: [endpoint, scope] });
    },
    onError: (error: Error) => {
      if (!current.current || error.name === "AbortError") return;
      setFailed(true);
      setNotice(`${es ? "No se cambió la etapa. Revisa los requisitos o actualiza el registro." : "Lifecycle was not changed. Check requirements or refresh the record."} ${error.message}`);
    },
  });
  if (!allowed) return <p className="rounded-lg border p-3 text-sm text-muted-foreground">{es ? "Los cambios de etapa requieren permiso de gestión del ciclo de vida y una sesión sin impersonación." : "Lifecycle changes require lifecycle-management permission and a non-impersonating session."}</p>;
  if (query.isLoading) return <p role="status">{es ? "Verificando acciones de etapa…" : "Checking lifecycle actions…"}</p>;
  if (query.isError || !query.data?.history?.commandsAvailable) return <div className="rounded-lg border border-dashed p-3 text-sm">
    <p>{es ? "Las acciones de etapa no están disponibles hasta preparar la auditoría y sus protecciones." : "Lifecycle actions are unavailable until the audit history and guards are prepared."}</p>
    <Button variant="link" onClick={refresh}>{es ? "Reintentar acciones" : "Retry lifecycle actions"}</Button>
  </div>;
  return <section className="space-y-3 rounded-xl border bg-card p-4">
    <h3 className="font-semibold">{es ? "Cambiar etapa del Mover" : "Change Mover lifecycle"}</h3>
    <p className="text-xs text-muted-foreground">{es ? "La aprobación conserva los requisitos de perfil y documentos. No confirma preparación operativa ni cancela compromisos." : "Approval retains profile and document requirements. It does not confirm operational readiness or cancel commitments."}</p>
    {action ? <form className="space-y-3" onSubmit={event => { event.preventDefault(); if (reason.trim()) mutation.mutate(); }}>
      <Label htmlFor="mover-lifecycle-action">{es ? "Acción de etapa" : "Lifecycle action"}</Label>
      <PlatformSelect id="mover-lifecycle-action" aria-label={es ? "Acción de etapa" : "Lifecycle action"} value={action} disabled={mutation.isPending} onChange={event => setSelected(event.target.value as MoverAction)}>
        {actions.map(value => <option key={value} value={value}>{labels[value][es ? "es" : "en"]}</option>)}
      </PlatformSelect>
      <Label htmlFor="mover-lifecycle-reason">{es ? "Motivo del cambio" : "Reason for change"}</Label>
      <Textarea id="mover-lifecycle-reason" required maxLength={2000} value={reason} disabled={mutation.isPending} onChange={event => setReason(event.target.value)} />
      <Button type="submit" disabled={mutation.isPending || !reason.trim()}>{mutation.isPending ? (es ? "Actualizando…" : "Updating…") : (es ? "Aplicar cambio de etapa" : "Apply lifecycle change")}</Button>
    </form> : <p className="text-sm">{es ? "El estado actual requiere revisión antes de permitir una transición." : "The current state needs review before a transition can be offered."}</p>}
    {notice && <p role={failed ? "alert" : "status"} className="text-sm">{notice}</p>}
    {failed && <Button variant="outline" onClick={refresh}>{es ? "Actualizar registro" : "Refresh record"}</Button>}
  </section>;
}

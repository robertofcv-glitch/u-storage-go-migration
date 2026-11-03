import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { requestJson } from "./api";
import type { Partner } from "./types";

type Activation = { enabled: boolean; bypassed: boolean; available: boolean; updatedAt: string };
type HistoryResponse = {
  history: { available: boolean; commandsAvailable: boolean; version: number };
  activation: Activation;
};

/** Simple administrative activation, on the existing lifecycle endpoint.
 * Ordinary document evidence and permission grants are never fabricated. */
export function LifecycleActions({ partner, scope }: { partner: Partner; scope: string }) {
  const es = useTranslation().i18n.language.startsWith("es");
  const identity = useCurrentIdentity().data;
  const permissions = identity?.user?.effectivePermissions || [];
  const allowed = !identity?.isImpersonated && (permissions.includes("*") || permissions.includes("module:companies"));
  const url = `/api/admin/operations/partners/${encodeURIComponent(partner.id)}/lifecycle`;
  const client = useQueryClient();
  const [notice, setNotice] = useState("");
  const active = useRef({ url, scope });
  active.current = { url, scope };
  const controller = useRef<AbortController | null>(null);
  const query = useQuery<HistoryResponse>({
    queryKey: [url, scope], enabled: allowed, retry: false,
    queryFn: ({ signal }) => requestJson(url, { signal }),
  });
  useEffect(() => {
    active.current = { url, scope };
    setNotice("");
    return () => {
      active.current = { url: "", scope: "retired" }; controller.current?.abort();
      void client.cancelQueries({ queryKey: [url, scope] });
      client.removeQueries({ queryKey: [url, scope] });
    };
  }, [url, scope, client]);
  const mutation = useMutation({
    mutationFn: (enabled: boolean) => {
      controller.current = new AbortController();
      return requestJson<{ activation: Activation; version: number }>(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: enabled ? "activate" : "deactivate", bypassRequirements: true,
          expectedUpdatedAt: query.data!.activation.updatedAt,
          expectedVersion: query.data!.history.version,
          reason: enabled ? "Partner activated by Operations with company-requirement exception" : "Partner deactivated by Operations",
        }), signal: controller.current.signal,
      });
    },
    onSuccess: result => {
      if (active.current.url !== url || active.current.scope !== scope) return;
      client.setQueryData<HistoryResponse>([url, scope], old => old ? {
        ...old, activation: result.activation, history: { ...old.history, version: result.version },
      } : old);
      setNotice(result.activation.enabled
        ? (es ? "Partner activado. Su equipo autorizado puede utilizar las herramientas operativas." : "Partner activated. Its authorized team can use operating tools.")
        : (es ? "Partner desactivado. Se mantienen los registros y compromisos existentes." : "Partner deactivated. Existing records and commitments are retained."));
      for (const endpoint of ["/api/admin/operations/partners",
        `/api/admin/operations/partners/${encodeURIComponent(partner.id)}`,
        `/api/admin/operations/partners/${encodeURIComponent(partner.id)}/readiness`])
        void client.invalidateQueries({ queryKey: [endpoint, scope] });
      void query.refetch();
    },
    onError: (error: Error) => {
      if (active.current.url !== url || active.current.scope !== scope || error.name === "AbortError") return;
      setNotice("");
      void query.refetch();
    },
  });
  if (!allowed) return <p className="rounded-lg border p-3 text-sm text-muted-foreground">{es
    ? "Utiliza una sesión propia de administrador con acceso a Movers para activar el partner."
    : "Use your own administrator session with Mover management access to activate the partner."}</p>;
  return <section className="space-y-3 rounded-xl border bg-card p-5">
    <div className="flex items-center justify-between gap-4">
      <div>
        <h3 className="font-semibold">{es ? "Activar partner" : "Activate partner"}</h3>
        <p id="partner-activation-description" className="mt-1 text-sm text-muted-foreground">{es
          ? "La activación administrativa marca la empresa como Activa y habilita a su equipo autorizado, sin exigir perfil completo ni aprobación documental."
          : "Administrative activation marks the company Active and enables its authorized team, without requiring profile completion or document approval."}</p>
      </div>
      <Switch aria-label={es ? "Activar partner" : "Activate partner"}
        aria-describedby="partner-activation-description" checked={query.data?.activation?.enabled === true}
        disabled={query.isFetching || mutation.isPending || !query.data?.activation?.available}
        onCheckedChange={enabled => mutation.mutate(enabled)} />
    </div>
    {query.data?.activation?.enabled && !query.data.activation.bypassed && <Button variant="outline"
      disabled={query.isFetching || mutation.isPending} onClick={() => mutation.mutate(true)}>
      {es ? "Confirmar activación sin requisitos" : "Confirm activation without prerequisites"}
    </Button>}
    <p className="text-xs text-muted-foreground">{es
      ? "La excepción queda registrada dentro de la activación. Al desactivar, se bloquea el acceso operativo; no se eliminan recursos ni compromisos. Los permisos y controles técnicos siguen vigentes."
      : "The exception is recorded as part of activation. Deactivation blocks operational access without deleting resources or commitments. Permissions and technical checks remain in force."}</p>
    {query.isLoading && <p role="status">{es ? "Verificando activación…" : "Checking activation…"}</p>}
    {(query.isError || query.data?.activation?.available === false) && <div role="alert">
      <p>{es ? "No se pudo verificar la activación. Revisa la configuración técnica antes de cambiarla." : "Activation could not be verified. Check technical setup before changing it."}</p>
      <Button variant="outline" onClick={() => void query.refetch()}>{es ? "Reintentar activación" : "Retry activation"}</Button>
    </div>}
    {mutation.isError && <p role="alert">{es ? "No se guardó la activación. Actualiza y reintenta." : "Activation was not saved. Refresh and retry."} {mutation.error.message}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}

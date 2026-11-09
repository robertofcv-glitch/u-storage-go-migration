import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { activationError, MoverRequestError, requestJson } from "./api";
import type { Partner } from "./types";
import { isPartnerDataQuery } from "@/contexts/PartnerCompanyContext";

type Activation = { enabled: boolean; bypassed: boolean; available: boolean; updatedAt: string };
type HistoryResponse = {
  history: { available: boolean; commandsAvailable: boolean; version: number };
  activation: Activation;
  capabilities: { canActivate: boolean; canDeactivate: boolean; code: string };
};

/** Simple administrative activation, on the existing lifecycle endpoint.
 * Ordinary document evidence and permission grants are never fabricated. */
export function LifecycleActions({ partner, scope }: { partner: Partner; scope: string }) {
  const es = useTranslation().i18n.language.startsWith("es");
  const url = `/api/admin/operations/partners/${encodeURIComponent(partner.id)}/lifecycle`;
  const client = useQueryClient();
  const [notice, setNotice] = useState("");
  const active = useRef({ url, scope });
  active.current = { url, scope };
  const controller = useRef<AbortController | null>(null);
  const query = useQuery<HistoryResponse>({
    queryKey: [url, scope], retry: false, staleTime: 0,
    queryFn: async ({ signal }) => {
      const result = await requestJson<HistoryResponse>(url, { signal });
      if (!result?.activation || !result?.history || !result?.capabilities)
        throw new MoverRequestError(503, "ACTIVATION_SETUP_REQUIRED");
      return result;
    },
  });
  useEffect(() => {
    active.current = { url, scope };
    setNotice("");
    mutation.reset();
    return () => {
      active.current = { url: "", scope: "retired" }; controller.current?.abort();
      void client.cancelQueries({ queryKey: [url, scope] });
      client.removeQueries({ queryKey: [url, scope] });
    };
  }, [url, scope, client]);
  const mutation = useMutation({
    mutationFn: async (command: { enabled: boolean; url: string; scope: string; partnerId: string; updatedAt: string; version: number }) => {
      controller.current = new AbortController();
      const result = await requestJson<{ activation: Activation; version: number }>(command.url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: command.enabled ? "activate" : "deactivate", bypassRequirements: true,
          expectedUpdatedAt: command.updatedAt,
          expectedVersion: command.version,
          reason: command.enabled ? "Partner activated by Operations with company-requirement exception" : "Partner deactivated by Operations",
        }), signal: controller.current.signal,
      });
      if (!result?.activation?.available || result.activation.enabled !== command.enabled
        || command.enabled && result.activation.bypassed !== true || !Number.isInteger(result.version))
        throw new MoverRequestError(503, "ACTIVATION_SETUP_REQUIRED");
      return result;
    },
    onSuccess: (result, command) => {
      if (active.current.url !== command.url || active.current.scope !== command.scope) return;
      client.setQueryData<HistoryResponse>([command.url, command.scope], old => old ? {
        ...old, activation: result.activation, history: { ...old.history, version: result.version },
      } : old);
      setNotice(result.activation.enabled
        ? (es ? "Partner activado. Su equipo autorizado puede utilizar las herramientas operativas." : "Partner activated. Its authorized team can use operating tools.")
        : (es ? "Partner desactivado. Se mantienen los registros y compromisos existentes." : "Partner deactivated. Existing records and commitments are retained."));
      for (const endpoint of ["/api/admin/operations/partners",
        `/api/admin/operations/partners/${encodeURIComponent(command.partnerId)}`,
        `/api/admin/operations/partners/${encodeURIComponent(command.partnerId)}/readiness`])
        void client.invalidateQueries({ queryKey: [endpoint, command.scope] });
      void client.invalidateQueries({ predicate: q => isPartnerDataQuery(q.queryKey) || q.queryKey[0] === "partner-companies"
        || typeof q.queryKey[0] === "string" && q.queryKey[0].startsWith(`/api/admin/operations/partners/${encodeURIComponent(command.partnerId)}/`) });
      void query.refetch();
    },
    onError: (error: Error, command) => {
      if (active.current.url !== command.url || active.current.scope !== command.scope || error.name === "AbortError") return;
      setNotice("");
      // An uncertain response may follow a committed write. Re-read without
      // retrying the command or optimistically claiming activation succeeded.
      void query.refetch();
    },
  });
  const save = (enabled: boolean) => {
    if (!query.data) return;
    mutation.mutate({ enabled, url, scope, partnerId: partner.id,
      updatedAt: query.data.activation.updatedAt, version: query.data.history.version });
  };
  const capabilities = query.data?.capabilities;
  const allowed = query.data?.activation?.enabled ? capabilities?.canDeactivate : capabilities?.canActivate;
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
        disabled={query.isFetching || mutation.isPending || !query.data?.activation?.available || !allowed}
        onCheckedChange={save} />
    </div>
    {query.data?.activation?.enabled && !query.data.activation.bypassed && <Button variant="outline"
      disabled={query.isFetching || mutation.isPending || !capabilities?.canActivate} onClick={() => save(true)}>
      {es ? "Confirmar activación sin requisitos" : "Confirm activation without prerequisites"}
    </Button>}
    <p className="text-xs text-muted-foreground">{es
      ? "La excepción queda registrada dentro de la activación. Al desactivar, se bloquea el acceso operativo; no se eliminan recursos ni compromisos. Los permisos y controles técnicos siguen vigentes."
      : "The exception is recorded as part of activation. Deactivation blocks operational access without deleting resources or commitments. Permissions and technical checks remain in force."}</p>
    {query.isLoading && <p role="status">{es ? "Verificando activación…" : "Checking activation…"}</p>}
    {capabilities && !allowed && <p role="alert">{activationError(
      new MoverRequestError(capabilities.code === "ACTIVATION_SETUP_REQUIRED" ? 503 : 403, capabilities.code), es)}</p>}
    {(query.isError || query.data?.activation?.available === false) && <div role="alert">
      <p>{query.error ? activationError(query.error, es) : (es ? "La configuración técnica de activación no está disponible." : "Technical activation setup is unavailable.")}</p>
      <Button variant="outline" onClick={() => void query.refetch()}>{es ? "Consultar estado" : "Check state"}</Button>
    </div>}
    {mutation.isError && <div role="alert"><p>{activationError(mutation.error, es)}</p>
      <Button variant="outline" onClick={() => void query.refetch()}>{es ? "Consultar estado" : "Check state"}</Button>
    </div>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}

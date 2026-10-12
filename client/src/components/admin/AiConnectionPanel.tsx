import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Bot, Loader2, RefreshCw } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest } from "@/lib/queryClient";
import type { AiConnectionState, AiConnectionStatus } from "@shared/aiConnectionStatus";

const statusKey = ["/api/admin/llm/status"];
type DisplayState = AiConnectionState | "checking" | "unavailable";
type AnthropicSource = "replit_managed" | "anthropic_direct";
type AiConnectionStatusWithSources = AiConnectionStatus & {
  anthropicSource?: AnthropicSource;
  anthropicSources?: Record<AnthropicSource, boolean>;
};

export function AiConnectionPanel() {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const queryClient = useQueryClient();
  const [proofExpired, setProofExpired] = useState(false);
  const [draftSource, setDraftSource] = useState<AnthropicSource>("replit_managed");
  const [sourceEditing, setSourceEditing] = useState(false);
  const status = useQuery<AiConnectionStatusWithSources>({
    queryKey: statusKey,
    queryFn: async () => (await apiRequest("GET", statusKey[0])).json(),
    retry: false, staleTime: 15_000, refetchInterval: 30_000, refetchOnWindowFocus: true,
  });
  const anthropicProvider = status.data?.providers.find(provider => provider.id === "anthropic");
  const savedSource: AnthropicSource = status.data?.anthropicSource
    ?? (anthropicProvider?.credentialSource === "anthropic_direct" ? "anthropic_direct" : "replit_managed");
  const sourceIsDirty = draftSource !== savedSource;
  const sourceConfigured: Record<AnthropicSource, boolean> = {
    replit_managed: status.data?.anthropicSources?.replit_managed
      ?? anthropicProvider?.credentialSource === "replit_managed",
    anthropic_direct: status.data?.anthropicSources?.anthropic_direct
      ?? anthropicProvider?.credentialSource === "anthropic_direct",
  };
  useEffect(() => {
    if (status.data && !sourceEditing) {
      setDraftSource(savedSource);
    }
  }, [savedSource, sourceEditing, status.data]);
  const check = useMutation({
    mutationFn: async (): Promise<AiConnectionStatus> =>
      (await apiRequest("POST", "/api/admin/llm/check")).json(),
    onSuccess: result => queryClient.setQueryData(statusKey, result),
  });
  const saveSource = useMutation({
    mutationFn: async (source: AnthropicSource): Promise<AiConnectionStatusWithSources> =>
      (await apiRequest("POST", "/api/admin/llm/anthropic-source", { source })).json(),
    onSuccess: result => {
      queryClient.setQueryData(statusKey, result);
      setDraftSource(result.anthropicSource ?? draftSource);
      setSourceEditing(false);
    },
  });
  useEffect(() => {
    setProofExpired(false);
    if (!status.data?.nextCheckAt) return;
    const expires = Date.parse(status.data.nextCheckAt);
    if (!Number.isFinite(expires)) return;
    const timer = setTimeout(() => {
      setProofExpired(true);
      // Metadata refresh only: this never makes a billable provider request.
      void queryClient.invalidateQueries({ queryKey: statusKey });
    }, Math.max(0, expires - Date.now()));
    return () => clearTimeout(timer);
  }, [status.data?.nextCheckAt, queryClient]);

  const descriptions: Record<DisplayState, string> = {
    not_configured: es
      ? "No hay credenciales compatibles configuradas en esta app."
      : "No supported credentials are configured in this app.",
    not_checked: es
      ? "Credenciales presentes · Falta una prueba en vivo vigente."
      : "Credentials present · A current live check is needed.",
    connected: es ? "Conexión en vivo verificada para este modelo." : "Live connection verified for this model.",
    failed: es
      ? "La prueba en vivo falló. Revisa las credenciales, la facturación, el modelo y la red."
      : "Live test failed. Check credentials, billing, model availability and network.",
    checking: es ? "Verificando conexión…" : "Checking connection…",
    unavailable: es ? "No se pudo obtener el estado. Vuelve a intentarlo." : "Could not retrieve status. Please retry.",
  };
  const colors: Record<DisplayState, string> = {
    connected: "bg-green-500", failed: "bg-red-500", not_configured: "bg-red-500",
    not_checked: "bg-amber-500", checking: "bg-blue-500 animate-pulse", unavailable: "bg-slate-400",
  };
  const rows = status.data?.providers ?? [
    { id: "anthropic", model: "", state: "not_checked", checkedAt: null },
    { id: "openai", model: "", state: "not_checked", checkedAt: null },
  ];
  const requestFailed = status.isError || check.isError;

  return (
    <Card data-testid="ai-connection-panel">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bot className="h-5 w-5" />
          {es ? "Conexiones con proveedores de IA" : "AI Provider Connections"}
        </CardTitle>
        <CardDescription>
          {es
            ? "Los permisos del espacio de trabajo no prueban una conexión. Una prueba en vivo verifica el modelo mostrado."
            : "Workspace permissions do not prove connectivity. A live test verifies the displayed model."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-5 rounded-lg border bg-muted/50 p-4" aria-live="polite">
          {rows.map(provider => {
            const state: DisplayState = check.isPending || status.isLoading ? "checking"
              : requestFailed ? "unavailable"
              : proofExpired && (provider.state === "connected" || provider.state === "failed")
                ? "not_checked" : provider.state as AiConnectionState;
            return (
              <div key={provider.id} className="flex items-start gap-3"
                data-testid={`ai-provider-${provider.id}`} data-state={state}>
                <span className={`mt-1.5 h-3 w-3 shrink-0 rounded-full ${colors[state]}`} aria-hidden="true" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="font-medium">
                    {provider.id === "anthropic" ? "Anthropic" : "OpenAI"}
                    {provider.model && <span className="ml-2 break-all text-sm text-muted-foreground">{provider.model}</span>}
                  </div>
                  <div className="text-sm text-muted-foreground">{descriptions[state]}</div>
                  {"credentialSource" in provider && provider.credentialSource !== "not_configured" && (
                    <div className="text-xs text-muted-foreground">
                      {provider.credentialSource === "anthropic_direct"
                        ? (es ? "Clave personal · Facturado directamente por Anthropic, no por Replit."
                          : "Personal key · Billed directly by Anthropic, not Replit.")
                        : (es ? "Acceso administrado · Facturación de Replit."
                          : "Managed access · Replit billing.")}
                    </div>
                  )}
                  {!requestFailed && !check.isPending && provider.checkedAt && (
                    <div className="text-xs text-muted-foreground">
                      {es ? "Última prueba:" : "Last tested:"}{" "}
                      {new Date(provider.checkedAt).toLocaleString(es ? "es-MX" : "en-US")}
                      {"latencyMs" in provider && typeof provider.latencyMs === "number" && ` · ${provider.latencyMs} ms`}
                    </div>
                  )}
                  {provider.id === "anthropic" && (
                    <div className="mt-3 max-w-2xl space-y-3 rounded-md border bg-background/70 p-3">
                      <div className="space-y-1">
                        <label htmlFor="anthropic-source" className="text-sm font-medium">
                          {es ? "Origen de credenciales de Claude" : "Claude credential source"}
                        </label>
                        <p id="anthropic-source-help" className="text-xs text-muted-foreground">
                          {es
                            ? "El acceso nativo administrado de Replit consume créditos de Replit. La clave personal se factura en tu cuenta de Anthropic."
                            : "Native Replit-managed access uses Replit credits. A personal key is billed to your Anthropic account."}
                        </p>
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <Select
                          value={draftSource}
                          disabled={check.isPending || status.isLoading || saveSource.isPending}
                          onValueChange={value => {
                            const nextSource = value as AnthropicSource;
                            setDraftSource(nextSource);
                            setSourceEditing(nextSource !== savedSource);
                            saveSource.reset();
                          }}
                        >
                          <SelectTrigger
                            id="anthropic-source"
                            aria-describedby="anthropic-source-help anthropic-source-availability"
                            className="min-w-0 flex-1"
                            data-testid="select-anthropic-source"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="replit_managed" disabled={!sourceConfigured.replit_managed}>
                              {es ? "Claude nativo administrado por Replit" : "Native Replit-managed Claude"}
                            </SelectItem>
                            <SelectItem value="anthropic_direct" disabled={!sourceConfigured.anthropic_direct}>
                              {es ? "Clave personal de Anthropic" : "Personal Anthropic API key"}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={!sourceIsDirty || !sourceConfigured[draftSource] || saveSource.isPending || check.isPending || status.isLoading}
                          onClick={() => saveSource.mutate(draftSource)}
                          data-testid="button-save-anthropic-source"
                        >
                          {saveSource.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                          {saveSource.isPending
                            ? (es ? "Guardando…" : "Saving…")
                            : (es ? "Guardar origen" : "Save source")}
                        </Button>
                      </div>
                      <div id="anthropic-source-availability" className="space-y-1 text-xs text-muted-foreground">
                        <p>
                          {es ? "Credenciales disponibles:" : "Credentials available:"}{" "}
                          {es ? "Claude administrado por Replit" : "Replit-managed Claude"} —{" "}
                          {sourceConfigured.replit_managed ? (es ? "Sí" : "Yes") : (es ? "No" : "No")}
                          {" · "}
                          {es ? "Clave personal de Anthropic" : "Personal Anthropic key"} —{" "}
                          {sourceConfigured.anthropic_direct ? (es ? "Sí" : "Yes") : (es ? "No" : "No")}
                        </p>
                        <p>
                          {es
                            ? "Al cambiar el origen se borra la prueba anterior. Después, ejecuta explícitamente una nueva prueba en vivo. No hay cambio automático entre fuentes."
                            : "Changing the source clears the previous proof. Then explicitly run a new live check. There is no automatic fallback between key sources."}
                        </p>
                      </div>
                      {saveSource.isError && (
                        <p role="alert" className="text-sm text-red-700">
                          {es ? "No se pudo guardar el origen. Inténtalo de nuevo." : "Could not save the source. Please try again."}
                        </p>
                      )}
                      {saveSource.isSuccess && !sourceIsDirty && (
                        <p role="status" className="text-sm text-green-700">
                          {es
                            ? "Origen guardado. Ejecuta una nueva prueba en vivo para verificar la conexión."
                            : "Source saved. Run a new live check to verify the connection."}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {status.data?.providers.every(p => p.state === "not_configured") && !requestFailed && !check.isPending && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            {es
              ? "Configura ANTHROPIC_API_KEY en Secrets para Claude, o usa conexiones administradas de Replit. Esta prueba no activa ni crea credenciales."
              : "Configure ANTHROPIC_API_KEY in Secrets for Claude, or use Replit-managed connections. This test does not activate or create credentials."}
          </div>
        )}
        {requestFailed && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            {es
              ? "No se pudo actualizar el estado. La conexión no se puede confirmar; comprueba tu sesión e inténtalo de nuevo."
              : "Could not update status. Connectivity cannot be confirmed; check your session and retry."}
          </div>
        )}
        <div className="flex flex-col items-start gap-2">
          <Button variant="outline" disabled={check.isPending || status.isLoading || saveSource.isPending}
            onClick={() => {
              // A successful refresh recovers a previous GET error before probing.
              if (status.isError) void status.refetch().then(result => { if (!result.isError) check.mutate(); });
              else check.mutate();
            }}
            data-testid="button-check-ai-connections">
            {check.isPending || status.isLoading
              ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              : <RefreshCw className="mr-2 h-4 w-4" />}
            {es ? "Actualizar y probar conexiones" : "Refresh and test connections"}
          </Button>
          <p className="text-xs text-muted-foreground">
            {es
              ? "Envía una solicitud pequeña a cada proveedor configurado. Anthropic factura el uso de claves personales; las conexiones administradas pueden consumir créditos de Replit. Los resultados se reutilizan durante 60 segundos."
              : "Sends a small request to each configured provider. Personal-key usage is billed by Anthropic; managed connections may use Replit credits. Results are reused for 60 seconds."}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

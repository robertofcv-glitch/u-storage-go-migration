import { useQuery } from "@tanstack/react-query";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertTriangle, CircleHelp, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

type ServiceKey = "payments" | "email" | "whatsapp" | "crm" | "audio";
interface ServiceReadiness {
  credentials: "present" | "missing" | "unknown";
  credentialSource: string;
  liveProof: "unverified";
  migrationBlocked: boolean;
  enabled: boolean;
  available: boolean;
  reason: string;
}
interface ReadinessPayload {
  migrationBlocked: boolean;
  services: Record<ServiceKey, ServiceReadiness>;
}

export function AdminServiceReadiness() {
  const { i18n } = useTranslation();
  const isEs = i18n.language.startsWith("es");
  const { data, isLoading, isError, refetch } = useQuery<ReadinessPayload>({
    queryKey: ["/api/admin/service-readiness"],
    queryFn: async () => {
      const response = await fetch("/api/admin/service-readiness", { credentials: "include" });
      if (!response.ok) throw new Error("Could not load service readiness");
      return response.json();
    },
    staleTime: 30_000,
    retry: false,
  });
  const labels: Record<ServiceKey, string> = {
    payments: isEs ? "Pagos" : "Payments",
    email: "Email",
    whatsapp: "WhatsApp",
    crm: "CRM",
    audio: isEs ? "Audio" : "Audio",
  };
  const credentialLabel = (value: ServiceReadiness["credentials"]) => value === "present"
    ? (isEs ? "Credenciales detectadas" : "Credentials detected")
    : value === "missing" ? (isEs ? "Credenciales faltantes" : "Credentials missing")
      : (isEs ? "Credenciales desconocidas" : "Credentials unknown");
  const reasonLabel = (reason: string, service: ServiceReadiness) => {
    const labels: Record<string, string> = {
      migration_paused: isEs ? "Pausado durante la migración." : "Paused during migration.",
      not_configured: isEs ? "No configurado; el servicio no está disponible." : "Not configured; service is unavailable.",
      configuration_unknown: isEs ? "No se pudo confirmar la configuración." : "Configuration could not be confirmed.",
      approval_required: isEs ? "Pendiente de aprobación." : "Approval is required.",
      disabled: isEs ? "El servicio está desactivado." : "Service is disabled.",
      configured_unverified: isEs ? "Configurado, pero sin prueba de funcionamiento en vivo." : "Configured, but live operation is unverified.",
    };
    if (reason) return labels[reason] || (isEs ? "El servicio no está disponible actualmente." : "Service is currently unavailable.");
    if (!service.enabled) return isEs ? "El servicio está desactivado." : "Service is disabled.";
    if (service.credentials === "missing") return isEs ? "No configurado; el servicio no está disponible." : "Not configured; service is unavailable.";
    return isEs ? "El servicio no está disponible actualmente." : "Service is currently unavailable.";
  };

  return (
    <Card data-testid="admin-service-readiness">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{isEs ? "Disponibilidad y preparación del servicio" : "Service readiness and availability"}</CardTitle>
      </CardHeader>
      <CardContent>
        {isLoading ? <div className="space-y-2" aria-label={isEs ? "Cargando estado" : "Loading status"}>
          {[0, 1, 2].map(item => <div key={item} className="h-12 rounded-md bg-muted animate-pulse" />)}
        </div> : isError || !data ? (
          <Alert role="alert"><AlertTriangle className="h-4 w-4" /><AlertDescription>
            {isEs ? "No se pudo cargar el estado. " : "Readiness could not be loaded. "}
            <button type="button" className="underline" onClick={() => void refetch()}>{isEs ? "Reintentar" : "Retry"}</button>
          </AlertDescription></Alert>
        ) : (
          <div className="space-y-3">
            {data.migrationBlocked && <Alert className="border-amber-300 bg-amber-50"><AlertTriangle className="h-4 w-4" /><AlertDescription>
              {isEs ? "Modo de migración activo: el envío de correos, WhatsApp, pagos y CRM está pausado. Guardar cambios en la plataforma funciona con normalidad."
                : "Migration mode is on: outgoing email, WhatsApp, payments and CRM are paused. Saving changes on the platform works normally."}
            </AlertDescription></Alert>}
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {(Object.keys(labels) as ServiceKey[]).map(key => {
                const item = data.services[key];
                if (!item) return null;
                const notConfigured = item.reason === "not_configured" || item.credentials === "missing";
                return <div key={key} className="rounded-md border p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <strong>{labels[key]}</strong>
                    <div className="flex flex-wrap justify-end gap-1">
                      <Badge variant={item.available ? "default" : "secondary"}>
                        {item.reason === "configured_unverified"
                          ? (isEs ? "Sin verificar" : "Unverified")
                          : item.available ? (isEs ? "Disponible" : "Available")
                          : notConfigured ? (isEs ? "No disponible · No configurado" : "Unavailable · Not configured")
                            : (isEs ? "Pausado" : "Paused")}
                      </Badge>
                      <Badge variant="outline">
                        {item.enabled ? (isEs ? "Habilitado" : "Enabled") : (isEs ? "Deshabilitado" : "Disabled")}
                      </Badge>
                    </div>
                  </div>
                  <div className="mt-2 flex items-center gap-1.5 text-muted-foreground">
                    {item.credentials === "present" ? <ShieldCheck className="h-3.5 w-3.5" /> : <CircleHelp className="h-3.5 w-3.5" />}
                    <span>{credentialLabel(item.credentials)}{item.credentialSource ? ` · ${item.credentialSource}` : ""}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-muted-foreground">
                    <CircleHelp className="h-3.5 w-3.5" />
                    <span>{isEs ? "Prueba en vivo: no verificada" : "Live proof: unverified"}</span>
                  </div>
                  {item.migrationBlocked && <p className="mt-1 text-amber-800">{isEs ? "Bloqueado por migración" : "Blocked by migration"}</p>}
                  {(!item.available || item.reason) && <p className="mt-1 text-muted-foreground">{reasonLabel(item.reason, item)}</p>}
                </div>;
              })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

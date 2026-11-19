import { useQuery } from "@tanstack/react-query";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertTriangle, CheckCircle2, CircleSlash, Wrench } from "lucide-react";
import { useTranslation } from "react-i18next";
import { SERVICE_IDS, serviceReasonText, serviceStateLabel, type ServiceId, type ServiceReadiness } from "@shared/serviceReadiness";
import type { WhatsAppCloudStatus } from "@shared/whatsappCloud";
import { WhatsAppCloudEvidence } from "./WhatsAppCloudSettings";

interface ReadinessPayload {
  outboundPaused: boolean;
  services: Partial<Record<ServiceId, ServiceReadiness>>;
  whatsappCloud?: WhatsAppCloudStatus;
}

const stateStyles = {
  ready: { variant: "default" as const, Icon: CheckCircle2, tone: "text-emerald-700" },
  needs_setup: { variant: "secondary" as const, Icon: Wrench, tone: "text-amber-800" },
  turned_off: { variant: "outline" as const, Icon: CircleSlash, tone: "text-muted-foreground" },
};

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
  const labels: Record<ServiceId, string> = {
    email: isEs ? "Correo (Gmail)" : "Email (Gmail)",
    notifications: isEs ? "Notificaciones automáticas" : "Automatic notifications",
    whatsapp: "WhatsApp",
    payments: isEs ? "Pagos (Stripe)" : "Payments (Stripe)",
    toku: isEs ? "Pagos (Toku)" : "Payments (Toku)",
    crm: "CRM (Salesforce)",
    audio: "Audio",
  };

  return (
    <Card data-testid="admin-service-readiness">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{isEs ? "Estado de los servicios" : "Service status"}</CardTitle>
      </CardHeader>
      <CardContent>
        {isLoading ? <div className="space-y-2" aria-label={isEs ? "Cargando estado" : "Loading status"}>
          {[0, 1, 2].map(item => <div key={item} className="h-12 rounded-md bg-muted animate-pulse" />)}
        </div> : isError || !data ? (
          <Alert role="alert"><AlertTriangle className="h-4 w-4" /><AlertDescription>
            {isEs ? "No se pudo cargar el estado. " : "Status could not be loaded. "}
            <button type="button" className="underline" onClick={() => void refetch()}>{isEs ? "Reintentar" : "Retry"}</button>
          </AlertDescription></Alert>
        ) : (
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {SERVICE_IDS.map(key => {
              const item = data.services?.[key];
              if (!item) return null;
              const style = stateStyles[item.state] ?? stateStyles.needs_setup;
              return <div key={key} className="rounded-md border p-3 text-sm" data-testid={`service-status-${key}`} data-state={item.state}>
                <div className="flex items-center justify-between gap-2">
                  <strong>{labels[key]}</strong>
                  <Badge variant={style.variant} className="gap-1">
                    <style.Icon className="h-3.5 w-3.5" aria-hidden />
                    {serviceStateLabel(item.state, isEs)}
                  </Badge>
                </div>
                <p className={`mt-2 ${style.tone}`}>{serviceReasonText(item.reason, isEs)}</p>
                {key === "whatsapp" && data.whatsappCloud && <div className="mt-2 border-t pt-2">
                  <WhatsAppCloudEvidence status={data.whatsappCloud} es={isEs} />
                </div>}
              </div>;
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

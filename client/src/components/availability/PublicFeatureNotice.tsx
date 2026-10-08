import { useQuery } from "@tanstack/react-query";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";

type FeatureName = "payments" | "email" | "whatsapp" | "crm" | "audio";
interface PublicFeatures {
  migrationBlocked: boolean;
  features: Record<FeatureName, { available: boolean; reason: string }>;
}

export function usePublicFeatures() {
  return useQuery<PublicFeatures>({
    queryKey: ["/api/features"],
    queryFn: async () => {
      const response = await fetch("/api/features");
      if (!response.ok) throw new Error("Could not load feature availability");
      return response.json();
    },
    staleTime: 30_000,
    retry: false,
  });
}

export function PublicFeatureNotice({ feature }: { feature: FeatureName }) {
  const { i18n } = useTranslation();
  const isEs = i18n.language.startsWith("es");
  const { data, isLoading, isError } = usePublicFeatures();
  if (isLoading) return null;
  if (isError) return (
    <Alert className="border-amber-300 bg-amber-50 text-amber-950" role="status">
      <AlertTriangle className="h-4 w-4" />
      <AlertDescription>{isEs ? "No se pudo comprobar la disponibilidad del servicio." : "Service availability could not be checked."}</AlertDescription>
    </Alert>
  );
  const item = data?.features?.[feature];
  if (!item) return (
    <Alert className="border-amber-300 bg-amber-50 text-amber-950" role="status">
      <AlertTriangle className="h-4 w-4" />
      <AlertDescription>{isEs ? "No se pudo confirmar la disponibilidad del servicio." : "Service availability could not be confirmed."}</AlertDescription>
    </Alert>
  );
  if (item.available && !data?.migrationBlocked && item.reason !== "configured_unverified") return null;
  const copy = {
    payments: isEs ? "Los pagos están pausados temporalmente. Puedes continuar y volver a intentarlo más tarde." : "Payments are temporarily paused. You can continue and try again later.",
    email: isEs ? "El correo electrónico está pausado temporalmente. Las solicitudes no se enviarán hasta que el servicio esté disponible." : "Email is temporarily paused. Requests will not be sent until the service is available.",
    whatsapp: isEs ? "WhatsApp está pausado temporalmente." : "WhatsApp is temporarily paused.",
    crm: isEs ? "El servicio CRM no está disponible temporalmente." : "The CRM service is temporarily unavailable.",
    audio: isEs ? "El procesamiento de audio no está disponible temporalmente." : "Audio processing is temporarily unavailable.",
  }[feature];
  const reasonCopy: Record<string, string> = {
    migration_paused: isEs ? "El servicio está pausado mientras se completa una actualización." : "The service is paused while an update is completed.",
    not_configured: isEs ? "Este servicio aún no está configurado." : "This service is not configured yet.",
    configuration_unknown: isEs ? "No se pudo confirmar la configuración del servicio." : "Service configuration could not be confirmed.",
    approval_required: isEs ? "El servicio está pendiente de aprobación." : "This service is awaiting approval.",
    disabled: isEs ? "Este servicio está desactivado temporalmente." : "This service is temporarily disabled.",
    configured_unverified: isEs
      ? "La configuración está presente, pero el funcionamiento en vivo aún no está verificado."
      : "Configuration is present, but live operation has not been verified.",
  };
  const customerMessage = item.reason ? reasonCopy[item.reason] || copy : copy;
  return (
    <Alert className="border-amber-300 bg-amber-50 text-amber-950" role="status">
      <AlertTriangle className="h-4 w-4" />
      <AlertDescription>
        {customerMessage}
        {data?.migrationBlocked && (
          <span className="block mt-1">{isEs ? "Los cambios de servicio están pausados durante una actualización." : "Service changes are paused during an update."}</span>
        )}
      </AlertDescription>
    </Alert>
  );
}

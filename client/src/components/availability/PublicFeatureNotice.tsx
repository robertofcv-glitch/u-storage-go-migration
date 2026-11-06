import { useQuery } from "@tanstack/react-query";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { serviceReasonText, serviceStateLabel, type ServiceId, type ServiceState } from "@shared/serviceReadiness";

type FeatureName = ServiceId;
interface PublicFeatures {
  outboundPaused?: boolean;
  features: Partial<Record<FeatureName, { available: boolean; state?: ServiceState; reason: string }>>;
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

/** True only when the server reports the service as ready. */
export function featureReady(data: PublicFeatures | undefined, feature: FeatureName): boolean {
  const item = data?.features?.[feature];
  return item?.available === true && (item.state === undefined || item.state === "ready");
}

/** Customers see a neutral notice; staff pages pass `staff` to see the state and plain reason. */
export function PublicFeatureNotice({ feature, staff = false }: { feature: FeatureName; staff?: boolean }) {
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
  if (featureReady(data, feature)) return null;
  const customerCopy: Record<FeatureName, string> = {
    payments: isEs ? "Los pagos en línea no están disponibles por ahora. Puedes continuar y volver a intentarlo más tarde." : "Online payments are not available right now. You can continue and try again later.",
    toku: isEs ? "Los pagos en línea no están disponibles por ahora. Puedes continuar y volver a intentarlo más tarde." : "Online payments are not available right now. You can continue and try again later.",
    email: isEs ? "El envío de correos no está disponible por ahora." : "Email sending is not available right now.",
    notifications: isEs ? "Las notificaciones automáticas no están disponibles por ahora." : "Automatic notifications are not available right now.",
    whatsapp: isEs ? "WhatsApp no está disponible por ahora." : "WhatsApp is not available right now.",
    crm: isEs ? "El servicio CRM no está disponible por ahora." : "The CRM service is not available right now.",
    audio: isEs ? "El procesamiento de audio no está disponible por ahora." : "Audio processing is not available right now.",
  };
  return (
    <Alert className="border-amber-300 bg-amber-50 text-amber-950" role="status" data-testid={`feature-notice-${feature}`}>
      <AlertTriangle className="h-4 w-4" />
      <AlertDescription>
        {staff
          ? <><strong>{serviceStateLabel(item.state, isEs)}:</strong> {serviceReasonText(item.reason, isEs)}</>
          : customerCopy[feature]}
      </AlertDescription>
    </Alert>
  );
}

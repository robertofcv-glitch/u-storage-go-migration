import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { emailDeliveryReadiness } from "@shared/emailDeliveryReadiness";
import { inboxReadinessExplanation } from "@shared/emailInboxReadiness";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Readiness = ReturnType<typeof emailDeliveryReadiness>;
const gates = {
  storage: ["Almacenamiento", "Storage"],
  mailboxIdentity: ["Identidad verificada", "Verified identity"],
  binding: ["Vínculo actual del proveedor", "Current provider binding"],
  intake: ["Aprobación de lectura", "Intake approval"],
  sendAuthorization: ["Aprobación de envío", "Send approval"],
  transactionalRelease: ["Liberación transaccional", "Transactional release"],
} as const;

export function CommunicationReadiness() {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const query = useQuery<Readiness>({
    queryKey: ["/api/admin/communication-readiness"],
    queryFn: async () => {
      const response = await fetch("/api/admin/communication-readiness", { credentials: "include" });
      if (!response.ok) throw new Error("Readiness unavailable");
      return response.json();
    },
    retry: false,
  });
  const data = query.data;
  const preview = data?.gates.storage.reason === "production_only_paused";
  return <Card>
    <CardHeader><CardTitle>{es ? "Preparación y próximos pasos" : "Readiness and next steps"}</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      {query.isLoading ? <p role="status">{es ? "Comprobando metadatos…" : "Checking metadata…"}</p>
        : !data ? <p role="alert">{es ? "No se pudo verificar la preparación. No se presume disponible." : "Readiness could not be verified. Availability is not assumed."}</p>
        : <>
          <p role="status" className="rounded-lg border p-3 text-sm">{preview
            ? inboxReadinessExplanation("production_only_paused", es)
            : es ? "Estos metadatos describen este entorno; no son una prueba de conexión, entrega ni lectura." : "This metadata describes this environment; it is not proof of connection, delivery or read."}</p>
          <p className="text-sm">{es ? "Entorno observado" : "Observed environment"}: {data.observedEnvironment}. {data.production.state === "unknown"
            ? (es ? "Producción no verificada desde la vista previa." : "Production is not verified from preview.")
            : (es ? "Metadatos del entorno publicado." : "Published-runtime metadata.")}</p>
          <dl className="grid gap-3 sm:grid-cols-2">
            {Object.entries(gates).map(([key, labels]) => {
              const gate = data.gates[key as keyof typeof gates];
              return <div key={key} className="min-w-0 rounded-lg border p-3 text-sm">
                <dt className="font-medium">{labels[es ? 0 : 1]}</dt>
                <dd>{gate.state === "configured" ? (es ? "Configurado; no prueba de entrega" : "Configured; not delivery proof")
                  : preview ? (es ? "Vista previa inactiva" : "Preview inactive")
                  : gate.state === "unknown" ? (es ? "No verificado" : "Not verified") : (es ? "Bloqueado" : "Blocked")}</dd>
              </div>;
            })}
          </dl>
          <p className="text-sm font-medium">{preview
            ? (es ? "Siguiente paso: abre la aplicación publicada y revisa allí la preparación con el propietario. No reconectes Gmail para corregir esta vista previa." : "Next step: open the published app and review readiness there with the owner. Do not reconnect Gmail to fix this preview.")
            : (es ? "Siguiente paso: revisa identidad, lectura y envío con el propietario en los controles de aprobación. Cada aprobación es independiente." : "Next step: review identity, intake and sending with the owner in approval controls. Each approval is independent.")}</p>
          {data.safeguards.migrationBlocked && <p className="text-sm">{inboxReadinessExplanation("migration_outbound_paused", es)}</p>}
          <p className="text-xs text-muted-foreground">{es ? "Guardar configuración no libera ni reproduce mensajes retenidos. La aceptación del proveedor no confirma recepción externa." : "Saving configuration does not release or replay held messages. Provider acceptance does not prove external receipt."}</p>
        </>}
      <Button variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>{es ? "Actualizar preparación" : "Refresh readiness"}</Button>
    </CardContent>
  </Card>;
}

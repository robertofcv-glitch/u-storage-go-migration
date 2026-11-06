import { useQuery } from "@tanstack/react-query";
import type { WebsiteCollectionStatus } from "@shared/websiteAnalytics";
import { Button } from "@/components/ui/button";

export function WebsiteCollectionDiagnostics({ collection, loading, es, reportAttempt }: {
  collection?: WebsiteCollectionStatus; loading: boolean; es: boolean; reportAttempt: number;
}) {
  // The separate guarded read still works when report storage is unavailable.
  const query = useQuery<WebsiteCollectionStatus>({
    // A new failed report refresh must not reuse an earlier successful storage
    // diagnosis just because this fallback remained enabled across both errors.
    queryKey: ["/api/admin/website-analytics/collection", reportAttempt],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/website-analytics/collection", { credentials: "include", signal });
      if (!response.ok) throw new Error("DIAGNOSTICS_UNAVAILABLE");
      return response.json();
    },
    enabled: !collection && !loading,
    retry: false,
  });
  const status = collection || (!query.isError ? query.data : undefined);
  const diagnostics = status?.diagnostics;
  const failures = es ? {
    "disabled": "Recopilación apagada con el interruptor",
    "storage-unavailable": "Falta la tabla de visitas o no es compatible",
    "read-only": "La base de datos solo permite lectura",
    "permission-denied": "La base de datos no permite guardar visitas",
    "connection-unavailable": "No se pudo conectar con la base de datos a tiempo",
    "write-failed": "Falló el guardado por un motivo sin clasificar",
  } : {
    "disabled": "Collection switched off",
    "storage-unavailable": "The visits table is missing or incompatible",
    "read-only": "The database only allows reading",
    "permission-denied": "The database does not allow saving visits",
    "connection-unavailable": "Could not reach the database in time",
    "write-failed": "Saving failed for an unclassified reason",
  };
  const time = (value: string | null) => value
    ? new Intl.DateTimeFormat(es ? "es" : "en", { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" }).format(new Date(value)) + " UTC"
    : null;
  return <details className="rounded-xl border border-[#d7e3e2] bg-[#fbfdfb] p-4 text-sm" data-testid="website-target-diagnostics">
    <summary className="cursor-pointer font-semibold">{es ? "Diagnóstico de recopilación" : "Collection diagnostics"}</summary>
    {status && diagnostics ? <div className="mt-3 space-y-2">
      <p>{es ? "Registro de visitas" : "Visit recording"}: <strong>{diagnostics.collection === "disabled"
        ? (es ? "Apagado" : "Switched off") : (es ? "Encendido" : "On")}</strong></p>
      <p>{es ? "Entorno del servidor" : "Server environment"}: <strong>{status.environment === "published"
        ? (es ? "Publicado" : "Published") : (es ? "Vista previa" : "Preview")}</strong></p>
      <p>{es ? "Almacenamiento" : "Storage"}: {diagnostics.storage === "checks-passed"
        ? (es ? "Comprobaciones superadas" : "Checks passed")
        : diagnostics.reason ? failures[diagnostics.reason] : (es ? "Sin verificar" : "Unverified")}</p>
      <p>{es ? "Última visita guardada" : "Last saved visit"}: {time(status.lastCommittedAt)
        ?? (es ? "Ninguna desde que inició este servidor" : "None since this server started")}</p>
      <p>{es ? "Último fallo" : "Last failure"}: {status.lastFailure && status.lastFailureAt
        ? `${failures[status.lastFailure]} · ${time(status.lastFailureAt)}`
        : (es ? "Ninguno" : "None")}</p>
      <p className="text-xs text-[#718381]">{es
        ? "Solo refleja este servidor desde que inició. Este entorno no cambia al seleccionar otro filtro del informe."
        : "Reflects this server since it started. This environment does not change with the report filter."}</p>
    </div> : <p className="mt-3">{loading || query.isFetching
      ? (es ? "Comprobando…" : "Checking…")
      : (es ? "Diagnóstico no disponible." : "Diagnostics unavailable.")}</p>}
    {!collection && <Button className="mt-3" variant="outline" disabled={query.isFetching || loading} onClick={() => void query.refetch()}>
      {es ? "Actualizar diagnóstico" : "Refresh diagnostics"}
    </Button>}
  </details>;
}

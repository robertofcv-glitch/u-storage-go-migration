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
    "approval-required": "Falta aprobación del destino",
    "storage-unavailable": "Almacenamiento incompatible o no disponible",
    "read-only": "Destino de solo lectura",
    "permission-denied": "Permisos insuficientes",
    "connection-unavailable": "Conexión o tiempo de espera no disponible",
    "write-failed": "Fallo sin clasificar",
  } : {
    "approval-required": "Target approval required",
    "storage-unavailable": "Storage incompatible or unavailable",
    "read-only": "Read-only target",
    "permission-denied": "Insufficient permissions",
    "connection-unavailable": "Connection or deadline unavailable",
    "write-failed": "Unclassified failure",
  };
  return <details className="rounded-xl border border-[#d7e3e2] bg-[#fbfdfb] p-4 text-sm" data-testid="website-target-diagnostics">
    <summary className="cursor-pointer font-semibold">{es ? "Diagnóstico del destino · solo lectura" : "Target diagnostics · read-only"}</summary>
    {status && diagnostics ? <div className="mt-3 space-y-2">
      <p>{es ? "Entorno del servidor" : "Server environment"}: <strong>{status.environment === "published"
        ? (es ? "Publicado" : "Published") : (es ? "Vista previa" : "Preview")}</strong></p>
      <p>{es ? "Este entorno no cambia al seleccionar otro filtro del informe." : "This environment does not change with the report filter."}</p>
      <p>{es ? "Referencia de aprobación del destino" : "Target approval reference"}:</p>
      <code className="block select-all break-all rounded bg-muted p-2">{diagnostics.approvalReference}</code>
      <p>{es ? "Aprobación coincidente" : "Matching approval"}: {diagnostics.approvalMatches ? (es ? "Sí" : "Yes") : (es ? "No" : "No")}</p>
      <p>{es ? "Almacenamiento y permisos" : "Storage and permissions"}: {diagnostics.storage === "checks-passed"
        ? (es ? "Comprobaciones de lectura superadas" : "Read-only checks passed")
        : diagnostics.reason ? failures[diagnostics.reason] : (es ? "Sin verificar" : "Unverified")}</p>
      <p className="break-all">{es ? "Referencia del proceso y destino" : "Process target reference"}: {diagnostics.databaseTargetReference}</p>
      <p>{es ? "Inicio del proceso" : "Process started"}: {status.processStartedAt}</p>
      <p>{es ? "Comprobado" : "Checked"}: {status.checkedAt}</p>
      <p className="text-xs">{es
        ? "No se intentó guardar nada. Estas comprobaciones no prueban compatibilidad completa ni un guardado. La referencia identifica el destino; no es una credencial ni aprueba activarlo. Solo refleja este proceso. No repitas visitas mientras la recopilación esté bloqueada."
        : "No writes were attempted. These checks do not prove full compatibility or a commit. The reference identifies the target; it is not a credential or approval to activate it. Current process only. Do not repeat visits while collection is blocked."}</p>
    </div> : <p className="mt-3">{loading || query.isFetching
      ? (es ? "Comprobando…" : "Checking…")
      : (es ? "Diagnóstico no disponible; no se confirma el destino." : "Diagnostics unavailable; target not confirmed.")}</p>}
    {!collection && <Button className="mt-3" variant="outline" disabled={query.isFetching || loading} onClick={() => void query.refetch()}>
      {es ? "Actualizar diagnóstico" : "Refresh diagnostics"}
    </Button>}
  </details>;
}

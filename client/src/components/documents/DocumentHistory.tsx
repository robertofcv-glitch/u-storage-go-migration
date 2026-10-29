import { useQuery } from "@tanstack/react-query";
import { Clock3, History, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DocumentHistoryEvent } from "./documentTypes";
import { usePartnerFetch } from "@/hooks/usePartnerRequest";

const localizedAction = (action: string, isSpanish: boolean) => {
  const key = action.toLowerCase().replace(/[_\s-]+/g, "");
  const labels: Record<string, [string, string]> = {
    upload: ["Subida", "Uploaded"],
    uploaded: ["Subida", "Uploaded"],
    renew: ["Renovación", "Renewed"],
    renewed: ["Renovación", "Renewed"],
    replace: ["Versión reemplazada", "Version replaced"],
    replaced: ["Versión reemplazada", "Version replaced"],
    submitted: ["Enviado a revisión", "Submitted for review"],
    submitcopy: ["Copia enviada a revisión", "Copy submitted for review"],
    approved: ["Aprobado", "Approved"],
    rejected: ["Rechazado", "Rejected"],
    changesrequested: ["Cambios solicitados", "Changes requested"],
    deleted: ["Eliminado", "Deleted"],
    archived: ["Archivado", "Archived"],
  };
  const match = Object.entries(labels).find(([name]) => key.includes(name));
  return match ? match[1][isSpanish ? 0 : 1] : action;
};

type HistoryProps = { documentId: string; admin?: boolean; isSpanish: boolean };
export function DocumentHistory(props: HistoryProps) {
  return props.admin ? <HistoryContent {...props} request={window.fetch.bind(window)} /> : <MoverHistory {...props} />;
}
function MoverHistory(props: HistoryProps) {
  const fetch = usePartnerFetch();
  return <HistoryContent {...props} request={fetch} />;
}
function HistoryContent({ documentId, admin = false, isSpanish, request }: HistoryProps & { request: typeof fetch }) {
  const url = admin ? `/api/admin/documents/${documentId}/history` : `/api/mover/documents/${documentId}/history`;
  const history = useQuery<DocumentHistoryEvent[]>({
    queryKey: ["document-history", admin ? "admin" : "mover", documentId],
    queryFn: async ({ signal }) => {
      const response = await request(url, { signal, credentials: "include" });
      if (!response.ok) throw new Error("History unavailable");
      return response.json();
    },
  });
  return <div className="mt-3 border-t pt-3">
    <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><History className="h-3.5 w-3.5" />{isSpanish ? "Historial de versiones y revisión" : "Version & review history"}</p>
    {history.isLoading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : history.isError
      ? <Button variant="ghost" size="sm" onClick={() => history.refetch()}>{isSpanish ? "Reintentar historial" : "Retry history"}</Button>
      : history.data?.length ? <div className="space-y-2">{history.data.map(event => <div key={event.id} className="flex flex-col items-start gap-1 text-xs sm:flex-row sm:gap-2">
        {event.action.toLowerCase().includes("upload") || event.action.toLowerCase().includes("renew") ? <RotateCcw className="mt-0.5 h-3.5 w-3.5 text-action" /> : <Clock3 className="mt-0.5 h-3.5 w-3.5 text-muted-foreground" />}
        <div className="min-w-0 flex-1"><span className="font-medium">{localizedAction(event.action, isSpanish)}</span>{event.note && <p className="break-words text-muted-foreground">{event.note}</p>}</div>
        <span className="min-w-0 max-w-full break-words text-muted-foreground sm:ml-auto sm:max-w-[13rem] sm:text-right">{event.actorName || event.actor || event.actorId || (isSpanish ? "Sistema" : "System")} · {new Date(event.createdAt).toLocaleString(isSpanish ? "es-MX" : "en-US")}</span>
      </div>)}</div> : <p className="text-xs text-muted-foreground">{isSpanish ? "Sin eventos registrados." : "No recorded events."}</p>}
  </div>;
}

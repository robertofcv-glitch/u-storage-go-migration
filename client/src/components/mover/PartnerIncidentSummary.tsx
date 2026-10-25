import type { PartnerJob } from "@shared/partnerJobs";
import { Badge } from "@/components/ui/badge";

export function PartnerIncidentSummary({ job, es }: { job: PartnerJob; es: boolean }) {
  const incidents = (job.events || []).filter(event => event.type === "report" && event.kind === "incident");
  return <section className="rounded-xl border bg-card p-4" aria-label={es ? "Incidencias" : "Incidents"}>
    <h3 className="text-lg font-semibold">{es ? "Incidencias" : "Incidents"}</h3>
    <p className="mt-1 text-xs text-muted-foreground">{es
      ? "La resolución operativa no cierra obligaciones de Atención al cliente ni autoriza cargos."
      : "Operational resolution does not close Customer Care obligations or authorize charges."}</p>
    {incidents.length ? <ul className="mt-3 space-y-3">{incidents.map(incident => {
      const review = (job.events || []).filter(event => event.type === "review" && event.reportId === incident.id).at(-1);
      const resolved = (incident.reviewState || review?.decision) === "resolved";
      return <li key={incident.id} className="rounded-md border p-3 text-sm">
        <Badge variant={resolved ? "secondary" : "outline"}>{resolved ? (es ? "Resuelta" : "Resolved") : (es ? "Abierta" : "Open")}</Badge>
        <p className="mt-2 whitespace-pre-wrap">{incident.note}</p>
        <p className="mt-1 text-xs text-muted-foreground">{es ? "Reportó" : "Reported by"}: {incident.actorId || "—"} · {incident.occurredAt || incident.recordedAt}</p>
        {review && <p className="mt-1 text-xs text-muted-foreground">{es ? "Última revisión" : "Latest review"}: {review.note} · {review.actorId} · {review.recordedAt}</p>}
      </li>;
    })}</ul> : <p className="mt-3 text-sm text-muted-foreground">{es ? "Sin incidencias reportadas." : "No reported incidents."}</p>}
  </section>;
}

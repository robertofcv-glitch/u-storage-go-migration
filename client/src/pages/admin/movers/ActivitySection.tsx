import { Activity, ArrowUpRight, CircleAlert, Clock3, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { QualityEvent } from "@shared/moverQuality";
import { useMoverActivity } from "./api";

function formatDate(value: string, es: boolean) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(es ? "es-MX" : "en-US", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function eventLink(event: QualityEvent, partnerId: string) {
  return `/api/admin/operations/partners/${encodeURIComponent(partnerId)}/activity/${encodeURIComponent(event.source)}/${encodeURIComponent(event.sourceId)}`;
}

export function ActivitySection({ id, scope }: { id: string; scope: string }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const query = useMoverActivity(id, scope);
  if (query.isLoading) return <section className="space-y-4" aria-label={es ? "Cargando actividad" : "Loading activity"}><div className="workspace-skeleton h-28"/><div className="workspace-skeleton h-64"/></section>;
  if (query.isError || !query.data) return <section className="rounded-xl border bg-card p-6"><p role="alert">{(query.error instanceof Error ? query.error.message : "") === "403" ? (es ? "Acceso denegado a la actividad de esta empresa." : "Access to this company’s activity was denied.") : (es ? "No se pudo cargar la actividad." : "Activity could not be loaded.")}</p><Button className="mt-4" variant="outline" onClick={() => void query.refetch()}><RefreshCw className="mr-2 h-4 w-4"/>{es ? "Reintentar" : "Retry"}</Button></section>;
  const { activity, sources } = query.data;
  return <section className="space-y-5">
    <header className="border-b border-border/70 pb-5"><p className="workspace-kicker">{es ? "REGISTRO COMPARTIDO DE OPERACIONES" : "PERSISTENT OPERATIONS RECORD"}</p><h2 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">{es ? "Actividad" : "Activity"}</h2><p className="mt-2 max-w-2xl text-sm text-muted-foreground">{es ? "Cronología de eventos de origen. Los enlaces abren el registro original mediante su identificador exacto." : "A persistent timeline of source events. Links open the original record by its exact event identifier."}</p></header>
    <Card className="border-border/80"><CardHeader className="bg-muted/25 pb-3"><CardTitle className="flex items-center gap-2 text-base"><Activity className="h-4 w-4 text-primary"/>{es ? "Cobertura de fuentes" : "Source coverage"}</CardTitle></CardHeader><CardContent className="flex flex-wrap gap-2 pt-4">{sources.map((source) => <Badge key={source.source} variant={source.available ? "outline" : "secondary"} className="gap-1.5"><span className={`h-1.5 w-1.5 rounded-full ${source.available ? "bg-emerald-600" : "bg-muted-foreground"}`}/>{source.source.replaceAll("_", " ")} · {source.available ? (es ? "disponible" : "available") : (es ? "no disponible" : "unavailable")}</Badge>)}</CardContent></Card>
    <p className="text-sm text-muted-foreground">{es ? "Una fuente disponible no garantiza un historial completo. Solo se muestran hechos registrados; actores, motivos y cambios históricos ausentes siguen sin conocerse. Se omiten notas privadas de personal, detalles del cliente y metadatos de servicio." : "An available source does not guarantee complete history. Only recorded facts are shown; missing actors, reasons and historical changes remain unknown. Private personnel notes, customer details and service metadata are omitted."}</p>
    {activity.length ? <ol className="relative space-y-3 before:absolute before:bottom-5 before:left-[19px] before:top-5 before:w-px before:bg-border">{activity.map((event) => <li key={event.id} className="relative pl-12">
      <span className="absolute left-0 top-4 flex h-10 w-10 items-center justify-center rounded-xl border bg-card text-primary"><Clock3 className="h-4 w-4"/></span>
       <Card className="border-border/80"><CardContent className="p-4 sm:p-5"><div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><p className="text-sm font-semibold">{event.action.replaceAll("_", " ")}</p><p className="mt-1 break-all text-xs text-muted-foreground">{formatDate(event.recordedAt, es)} · {es ? "Actor" : "Actor"}: {event.actorName || event.actorId || (es ? "No registrado" : "Not recorded")}</p></div><Badge variant="outline">{event.source.replaceAll("_", " ")}</Badge></div>
        {event.reason && <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-foreground/85">{event.reason}</p>}
        <a href={eventLink(event, id)} className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline">{es ? "Abrir registro de origen" : "Open source record"}<ArrowUpRight className="h-3.5 w-3.5"/></a>
      </CardContent></Card>
    </li>)}</ol> : <div className="rounded-xl border border-dashed bg-muted/15 px-5 py-10 text-center"><span className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><CircleAlert className="h-5 w-5"/></span><h3 className="mt-3 text-sm font-semibold">{es ? "Aún no hay eventos" : "No activity yet"}</h3><p className="mt-1 text-sm text-muted-foreground">{es ? "La actividad aparecerá aquí cuando las fuentes registren eventos." : "Activity will appear as source systems record events."}</p></div>}
  </section>;
}

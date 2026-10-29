import { Link } from "wouter";
import { useTranslation } from "react-i18next";
import { useMoverCommitments } from "./api";
import type { Commitment } from "./types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function JobsSection({ id, scope, quotes }: { id: string; scope: string; quotes: boolean }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const query = useMoverCommitments(id, scope, true);
  if (query.isLoading) return <div className="workspace-skeleton h-48" aria-label={es ? "Cargando trabajos" : "Loading jobs"} />;
  if (query.isError || !query.data) return <div role="alert" className="rounded-xl border p-5 text-sm">{query.error?.message === "403" ? (es ? "Acceso denegado al historial de trabajos." : "Access to job history was denied.") : (es ? "El historial de compromisos no está disponible." : "Commitment history is unavailable.")}<Button variant="link" className="h-auto p-0" onClick={() => void query.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div>;
  const groups: [string, Commitment[]][] = [
    [es ? "Ofertas" : "Bids", query.data.bids],
    [es ? "Asignaciones" : "Assignments", query.data.assignments],
    [es ? "Servicios" : "Services", query.data.services],
  ];
  return <section className="space-y-4">
    <div><p className="workspace-kicker">{es ? "OPERACIONES" : "OPERATIONS"}</p><h2 className="mt-1 text-2xl">{es ? "Compromisos y trabajos" : "Commitments & jobs"}</h2></div>
    <div className="grid gap-4 lg:grid-cols-3">{groups.map(([title, rows]) => <Card key={title}>
      <CardHeader className="pb-2"><CardTitle className="text-base">{title}<span className="ml-2 text-xs font-normal text-muted-foreground">{rows.length}</span></CardTitle></CardHeader>
      <CardContent className="space-y-2">{rows.length ? rows.map((row) => <div key={row.id} className="flex items-center justify-between gap-2 border-t py-2 text-sm"><span className="truncate">{quotes ? <Link className="underline underline-offset-2" href={`/admin/dashboard/quotes/${encodeURIComponent(row.quoteId)}`}>{es ? "Cotización" : "Quote"} · {row.quoteId}</Link> : `${es ? "Cotización" : "Quote"} · ${row.quoteId}`}</span><Badge variant="outline">{row.status}</Badge></div>) : <p className="text-sm text-muted-foreground">{es ? "Sin registros." : "No records."}</p>}</CardContent>
    </Card>)}</div>
  </section>;
}

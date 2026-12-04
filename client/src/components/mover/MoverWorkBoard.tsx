import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { AlertTriangle, ArrowUpRight, BriefcaseBusiness, CheckCircle2, CircleDot, Clock3, RefreshCw } from "lucide-react";
import type { MoverWork, MoverWorkGroup, MoverWorkItem } from "@shared/moverWork";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

type Props = { mode?: "partner" | "admin"; companyId?: string; scope?: string };
const groupOrder: MoverWorkGroup[] = ["bidding", "direct", "upcoming", "in_progress", "history"];
const groupIcon = { bidding: CircleDot, direct: BriefcaseBusiness, upcoming: Clock3, in_progress: ArrowUpRight, history: CheckCircle2 };

export function MoverWorkBoard({ mode = "partner", companyId: adminCompanyId, scope = "" }: Props) {
  return mode === "admin"
    ? <WorkBoard mode="admin" companyId={adminCompanyId} scope={scope} />
    : <PartnerMoverWorkBoard scope={scope} />;
}

function PartnerMoverWorkBoard({ scope }: { scope: string }) {
  const { active } = usePartnerCompany();
  const request = usePartnerRequest();
  return <WorkBoard mode="partner" companyId={active?.company.id} scope={scope} request={request} />;
}

function WorkBoard({ mode, companyId, scope, request }: {
  mode: "partner" | "admin"; companyId?: string; scope: string; request?: ReturnType<typeof usePartnerRequest>;
}) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const queryClient = useQueryClient();
  const queryKey = ["mover-work", companyId, ...(mode === "admin" ? [scope] : [])] as const;
  const query = useQuery<MoverWork>({
    queryKey,
    enabled: !!companyId,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    retry: false,
    queryFn: async ({ signal }) => {
      const url = mode === "admin"
        ? `/api/admin/operations/partners/${encodeURIComponent(companyId!)}/work`
        : "/api/partner/work";
      const response = mode === "admin"
        ? await fetch(url, { signal, credentials: "include" })
        : await request!<MoverWork>(url, { signal });
      if (response instanceof Response) {
        if (!response.ok) throw new Error(String(response.status));
        return response.json() as Promise<MoverWork>;
      }
      return response;
    },
  });
  useEffect(() => () => {
    void queryClient.cancelQueries({ queryKey });
    queryClient.removeQueries({ queryKey });
  // The key is intentionally tied to the selected company and admin access scope.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, mode, scope]);
  const t = (spanish: string, english: string) => es ? spanish : english;

  if (mode === "partner" && !companyId) return <section className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">{t("Selecciona una empresa autorizada para ver el trabajo.", "Select an authorized company to view its work.")}</section>;
  if (query.isLoading || (!query.data && !query.isError)) return <div aria-label={t("Cargando trabajo", "Loading work")} className="space-y-4" data-testid="mover-work-loading">
    <div className="h-24 animate-pulse rounded-2xl bg-muted/70" /><div className="h-40 animate-pulse rounded-2xl bg-muted/50" /><div className="h-64 animate-pulse rounded-2xl bg-muted/50" />
  </div>;
  if (query.isError || !query.data) return <section role="alert" className="rounded-2xl border border-destructive/30 bg-card p-5">
    <p className="font-semibold">{t("No se pudo verificar el trabajo.", "Work could not be verified.")}</p>
    <p className="mt-1 text-sm text-muted-foreground">{t("Los conteos no están disponibles; no se muestran como cero.", "Counts are unavailable and are not shown as zero.")}</p>
    <Button variant="outline" className="mt-4" onClick={() => void query.refetch()}><RefreshCw className="mr-2 h-4 w-4"/>{t("Reintentar", "Retry")}</Button>
  </section>;

  const work = query.data;
  const statusLabels: Record<string, [string, string]> = {
    invited: ["Invitado", "Invited"], viewed: ["Visto", "Viewed"], bid_submitted: ["Oferta presentada", "Bid submitted"],
    submitted: ["Oferta presentada", "Bid submitted"], pending: ["Respuesta pendiente", "Response pending"],
    proposed: ["Asignación propuesta", "Assignment proposed"], accepted: ["Aceptado", "Accepted"],
    declined: ["Rechazado", "Declined"], withdrawn: ["Retirado", "Withdrawn"], closed: ["Cerrado", "Closed"],
    cancelled: ["Cancelado", "Cancelled"], switched_direct: ["Cambio a asignación directa", "Switched to direct allocation"],
    legacy_read_only: ["Histórico de consulta", "Read-only history"], confirmed: ["Confirmado", "Confirmed"],
    preparing: ["En preparación", "Preparing"], ready_for_service: ["Listo para servicio", "Ready for service"],
    en_route: ["En camino", "En route"], in_progress: ["En curso", "In progress"],
    on_hold: ["Compatibilidad · on_hold", "Compatibility · on_hold"],
    exception: ["Compatibilidad · exception", "Compatibility · exception"],
    service_performed: ["Servicio realizado", "Service performed"],
    direct: ["Directa", "Direct"], bidding: ["Licitación", "Bidding"], legacy: ["Histórico", "Historical"],
    partner_ineligible: ["Mover no elegible actualmente", "Mover currently ineligible"], expired: ["Vigencia vencida", "Expired validity"],
    job_changed: ["Cambió el trabajo revisado", "Reviewed job changed"], bid_changed: ["Cambió la oferta seleccionada", "Selected bid changed"],
    pending_operations: ["Asignación pendiente de Operaciones", "Assignment pending Operations"],
    assignment_resolution_required: ["Resolver asignación anterior", "Resolve previous assignment"],
    superseded: ["Versión reemplazada", "Superseded version"], legacy_evidence: ["Evidencia histórica", "Historical evidence"],
  };
  const label = (value: string) => statusLabels[value] ? t(...statusLabels[value]) : value;
  const factRows: [keyof MoverWork["facts"], string, string][] = [
    ["invitations", "Invitaciones", "Invitations"],
    ["selectedCommitments", "Compromisos seleccionados", "Selected commitments"],
    ["acceptedCommitments", "Compromisos aceptados", "Accepted commitments"],
    ["paidBookings", "Reservas pagadas", "Paid bookings"],
    ["acceptedAssignments", "Asignaciones aceptadas", "Accepted assignments"],
  ];
  const groupLabels: Record<MoverWorkGroup, [string, string]> = {
    bidding: ["Licitaciones", "Bidding"], direct: ["Propuestas directas", "Direct proposals"],
    upcoming: ["Próximos", "Upcoming"], in_progress: ["En curso", "In progress"], history: ["Historial", "History"],
  };
  const resolutionLabels: Record<MoverWorkItem["resolution"], [string, string]> = {
    respond_bid: ["Responder a licitación", "Respond to bid"], respond_proposal: ["Responder a propuesta", "Respond to proposal"],
    respond_assignment: ["Responder a asignación", "Respond to assignment"], commercial_review: ["Revisión Comercial", "Commercial review"],
    operations_review: ["Revisión de Operaciones", "Operations review"], service_detail: ["Abrir servicio", "Open service"], read_only: ["Solo lectura", "Read only"],
  };
  const itemLabel = (item: MoverWorkItem) => item.folio || `${t("Cotización", "Quote")} ${item.quoteId}`;
  return <div className="space-y-5" data-testid="mover-work-board">
    <section className="overflow-hidden rounded-2xl border border-[#d8cddd] bg-card">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border/70 px-5 py-5 sm:px-6">
        <div><p className="text-[11px] font-bold uppercase tracking-[.18em] text-primary">{t("Vista de despacho", "Dispatch work view")}</p>
          <h2 className="mt-1 text-xl font-semibold tracking-tight">{t("Cada etapa, sin confundir compromiso con servicio", "Every stage, without mistaking commitment for service")}</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t("Las propuestas, aceptaciones, asignaciones y servicios son hechos distintos. Solo los servicios asignados aparecen como trabajo confirmado.", "Proposals, acceptances, assignments and services are distinct facts. Only assigned services appear as confirmed work.")}</p>
        </div>
        <span className="rounded-lg bg-primary/10 px-3 py-2 text-xs font-semibold text-primary">{t("Estado verificado", "Verified state")}</span>
      </div>
      <div className="grid grid-cols-2 divide-x divide-y divide-border/70 sm:grid-cols-3 lg:grid-cols-5">
        {factRows.map(([key, spanish, english]) => <div className="px-4 py-4" key={key}>
          <p className="font-mono text-2xl font-semibold tabular-nums" data-testid={`mover-work-fact-${key}`}>{work.facts[key]}</p>
          <p className="mt-1 text-xs leading-snug text-muted-foreground">{t(spanish, english)}</p>
        </div>)}
      </div>
    </section>

    <section className="rounded-2xl border bg-card p-5 sm:p-6">
      <div className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-primary"/><h3 className="font-semibold">{t("Elegibilidad operativa", "Operational eligibility")}</h3></div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {([["directAllocation", "Asignación directa", "Direct allocation"], ["bidding", "Licitaciones", "Bidding"]] as const).map(([key, esLabel, enLabel]) => <div key={key} className="flex items-center justify-between gap-3 rounded-xl bg-muted/45 px-4 py-3">
          <span className="text-sm">{t(esLabel, enLabel)}</span><Badge variant={work.eligibility[key] ? "default" : "outline"}>{work.eligibility[key] ? t("Disponible", "Eligible") : t("No disponible", "Not eligible")}</Badge>
        </div>)}
      </div>
      {work.eligibility.issues.length > 0 && <ul className="mt-3 space-y-2">{work.eligibility.issues.map((issue, index) => <li key={`${issue}-${index}`} className="flex gap-2 rounded-lg border border-amber-300/70 bg-amber-50/60 px-3 py-2 text-sm text-amber-950"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0"/>{issue}</li>)}</ul>}
    </section>

    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2"><div><p className="text-[11px] font-bold uppercase tracking-[.17em] text-muted-foreground">{t("Trabajo por etapa", "Work by stage")}</p><h3 className="mt-1 text-lg font-semibold">{t("No son trabajos sumados", "Not additive job totals")}</h3></div><p className="text-xs text-muted-foreground">{t("El conteo de cada columna usa su propia etapa.", "Each column count reflects its own stage.")}</p></div>
      <div className="grid gap-3 xl:grid-cols-5">
        {groupOrder.map(group => {
          const Icon = groupIcon[group];
          const items = work.items.filter(item => item.group === group);
          return <section key={group} className="min-w-0 rounded-xl border bg-card" aria-label={t(...groupLabels[group])}>
            <header className="flex items-center justify-between gap-2 border-b px-4 py-3"><h4 className="flex items-center gap-2 text-sm font-semibold"><Icon className="h-4 w-4 text-primary"/>{t(...groupLabels[group])}</h4><span data-testid={`mover-work-count-${group}`} className="font-mono text-xs text-muted-foreground">{work.counts[group]}</span></header>
            <div className="space-y-2 p-3">
              {items.length ? items.map(item => <article key={`${item.kind}:${item.id}`} className="rounded-lg border border-border/75 bg-background p-3">
                <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="truncate text-sm font-semibold">{itemLabel(item)}</p><p className="mt-1 text-xs text-muted-foreground">{label(item.status)}{item.method ? ` · ${label(item.method)}` : ""}</p></div>
                  {item.paidBooking && <Badge className="shrink-0" variant="secondary">{t("Pagado", "Paid")}</Badge>}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {item.selected && <Badge variant="outline">{t("Seleccionado", "Selected")}</Badge>}
                  {item.sourcingAccepted && <Badge variant="outline">{t("Aceptación registrada", "Acceptance recorded")}</Badge>}
                  {item.assignmentStatus && <Badge variant="outline">{t("Asignación", "Assignment")} · {label(item.assignmentStatus)}</Badge>}
                </div>
                {item.issue && <p className="mt-2 rounded-md bg-amber-50 px-2.5 py-2 text-xs leading-relaxed text-amber-950"><span className="font-semibold">{t("Incidencia", "Issue")}: </span>{label(item.issue)}</p>}
                <Link href={item.href} className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-primary underline-offset-4 hover:underline">{t(...resolutionLabels[item.resolution])}<ArrowUpRight className="h-3.5 w-3.5"/></Link>
              </article>) : <p className="rounded-lg border border-dashed px-3 py-5 text-center text-xs text-muted-foreground">{t("Sin registros en esta etapa.", "No records in this stage.")}</p>}
            </div>
          </section>;
        })}
      </div>
    </section>

    {work.impact.length > 0 && <section className="rounded-2xl border border-[#ddc98f] bg-[#fffaf0] p-5 sm:p-6">
      <div className="flex items-start gap-3"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#8d681e]"/><div><p className="text-[11px] font-bold uppercase tracking-[.17em] text-[#8d681e]">{t("Impacto de cambios", "Change impact")}</p><h3 className="mt-1 text-lg font-semibold">{t("Las obligaciones existentes se conservan", "Existing obligations are retained")}</h3>
        <p className="mt-1 text-sm text-[#6d5a32]">{t("Las propuestas enviadas, compromisos aceptados, reservas pagadas y asignaciones aceptadas se conservan. No hay cancelación automática.", "Sent proposals, accepted commitments, paid bookings and accepted assignments are retained. Nothing is automatically cancelled.")}</p></div></div>
      <div className="mt-4 space-y-2">{work.impact.map((item, index) => <div key={`${item.kind}:${item.id}:${index}`} className="flex flex-col gap-3 rounded-xl border border-[#e9d9ad] bg-card p-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0"><p className="font-semibold">{itemLabel(item)} <span className="font-normal text-muted-foreground">· {label(item.status)}</span></p>
          <p className="mt-1 text-sm text-muted-foreground"><span className="font-medium">{t("Incidencia", "Issue")}: </span>{item.issue ? label(item.issue) : t("No se reportó otra incidencia.", "No additional issue reported.")}</p>
          <p className="mt-2 text-xs font-semibold text-[#725723]">{item.resolution === "commercial_review"
            ? t("Propuesta sin protección: requiere revisión Comercial.", "Unprotected proposal: Commercial review is required.")
            : item.resolution === "operations_review"
              ? t("Trabajo aceptado o pagado: requiere revisión de Operaciones.", "Accepted or paid work: Operations review is required.")
              : t("La evidencia y obligación se conservan; no hay cancelación automática.", "Evidence and obligations are retained; no automatic cancellation.")}</p>
        </div>
        <Link href={item.href} className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-primary underline-offset-4 hover:underline">{t(...resolutionLabels[item.resolution])}<ArrowUpRight className="h-3.5 w-3.5"/></Link>
      </div>)}</div>
    </section>}
  </div>;
}

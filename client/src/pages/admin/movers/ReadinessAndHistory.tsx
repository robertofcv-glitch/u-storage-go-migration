import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useMoverReadiness } from "./api";

export function ReadinessPanel({ id, scope, compact = false }: { id: string; scope: string; compact?: boolean }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const query = useMoverReadiness(id, scope);
  if (query.isLoading) return <div className="workspace-skeleton h-28" aria-label={es?"Cargando preparación":"Loading readiness"} />;
  if (query.isError || !query.data) return <div role="status" className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{query.error?.message==="403"?(es?"Acceso denegado a la preparación.":"Readiness access was denied."):(es?"Preparación no disponible; no se infiere a partir del estado.":"Readiness unavailable; it is not inferred from lifecycle status.")} <Button variant="link" className="h-auto p-0" onClick={() => void query.refetch()}><RefreshCw className="mr-1 h-3 w-3"/>{es?"Reintentar":"Retry"}</Button></div>;
  const readiness = query.data;
  const dims = [["companyApproval",es?"Aprobación":"Company approval"],["profileCompletion",es?"Perfil":"Profile"],["documentCompliance",es?"Documentos":"Documents"],["methodParticipation",es?"Participación":"Participation"],["technicalReadiness",es?"Recursos":"Resources"],["jobFit",es?"Adecuación":"Job fit"]] as const;
  const labels: Record<string,string> = { ready: es?"Listo":"Ready", excepted: es?"Exceptuado por activación":"Excepted by activation", blocked: es?"Bloqueado":"Blocked", unknown:es?"Desconocido":"Unknown", unavailable:es?"No disponible":"Unavailable" };
  const explanation = (d: { reasons: string[]; evidenceState?: string }) => d.evidenceState
    ? (es ? `Evidencia sin modificar: ${labels[d.evidenceState]}. La excepción habilita herramientas de empresa, no aprueba documentos ni acredita despacho.`
      : `Unchanged evidence: ${labels[d.evidenceState]}. The exception enables company tools, not document approval or dispatch readiness.`)
    : d.reasons.map(reason => ({
      company_not_approved: es ? "La empresa no tiene aprobación activa." : "The company is not actively approved.",
      profile_incomplete: es ? "La finalización del perfil no está confirmada." : "Profile completion is not confirmed.",
      documents_not_compliant: es ? "No se ha acreditado el cumplimiento documental." : "Document compliance has not been established.",
      method_not_enabled: es ? "La participación en este método no está habilitada o no pudo verificarse." : "Method participation is not enabled or could not be verified.",
      resources_not_ready: es ? "Faltan recursos o su preparación técnica requiere verificación." : "Resources are missing or their technical readiness needs verification.",
      job_fit_not_verified: es ? "La adecuación a un servicio específico no se ha verificado." : "Fit for a specific job has not been verified.",
    }[reason] || reason)).join(" ");
  return <section className="rounded-xl border bg-card p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-sm font-semibold">{es?"Preparación independiente":"Independent readiness"}</p><p className="mt-1 text-xs text-muted-foreground">{readiness.dispatchable === true ? (es?"Todas las dimensiones están listas.":"All dimensions are ready.") : (es?"La preparación no se deriva del estado de aprobación.":"Readiness is independent of approval status.")}</p></div><Badge variant="outline" className={readiness.dispatchable ? "border-emerald-300 bg-emerald-50 text-emerald-800" : ""}>{readiness.dispatchable ? labels.ready : es?"No lista":"Not ready"}</Badge></div>
    <div className={`mt-4 grid gap-2 ${compact?"grid-cols-2 sm:grid-cols-3":"sm:grid-cols-2 lg:grid-cols-3"}`}>{dims.map(([key,label])=>{const d=readiness.dimensions?.[key];return <div key={key} className="rounded-lg bg-muted/60 p-3"><div className="flex justify-between gap-2"><span className="text-xs font-medium">{label}</span><span className="text-[11px] text-muted-foreground">{labels[d?.state || "unavailable"]}</span></div>{d?.reasons?.length ? <p className="mt-1 text-[11px] leading-4 text-muted-foreground">{explanation(d)}</p>:null}</div>})}</div>
    {!compact && <p className="mt-3 text-xs text-muted-foreground">{readiness.resources?.available ? (es?`Vehículos activos: ${readiness.resources.activeVehicles ?? "—"} · Personal activo: ${readiness.resources.activeStaff ?? "—"}`:`Active vehicles: ${readiness.resources.activeVehicles ?? "—"} · Active staff: ${readiness.resources.activeStaff ?? "—"}`) : (es?"Conteo de recursos no disponible.":"Resource counts unavailable.")}</p>}
  </section>;
}

export function LifecycleHistory({data,isError,es}:{data:unknown;isError:boolean;es:boolean}){
  const history=data as {available?:boolean;version?:number;events?:Array<{id?:string;version?:number;action?:string;fromState?:string;toState?:string;reason?:string;createdAt?:string}>;legacyHistory?:Array<{id?:string;fromStatus?:string|null;toStatus?:string;actorName?:string|null;note?:string|null;createdAt?:string}>}|undefined;
  const events=history?.events||[];
  const legacy=history?.legacyHistory||[];
  return <section id="status-history" className="rounded-xl border bg-card p-5"><div className="flex flex-wrap items-baseline justify-between gap-2"><div><p className="workspace-kicker">{es?"AUDITORÍA":"AUDIT"}</p><h2 className="mt-1 text-xl">{es?"Historial de ciclo de vida":"Lifecycle history"}</h2></div><span className="text-xs text-muted-foreground">{history?.version!==undefined?`${es?"Versión":"Version"} ${history.version}`:""}</span></div>
    {isError?<p className="mt-4 text-sm text-muted-foreground">{es?"No se pudo leer el historial.":"History could not be read."}</p>:!history?.available?<p className="mt-4 text-sm text-muted-foreground">{es?"La auditoría de ciclo de vida no está disponible en este entorno.":"Lifecycle audit is unavailable in this environment."}</p>:!events.length&&!legacy.length?<p className="mt-4 text-sm text-muted-foreground">{es?"No hay cambios registrados.":"No changes recorded."}</p>:<div className="mt-4 grid gap-4 lg:grid-cols-2">{events.length>0&&<div><h3 className="mb-2 text-sm font-semibold">{es?"Eventos de ciclo de vida":"Lifecycle events"}</h3><ol className="space-y-2">{events.map((e,i)=><li key={e.id||e.version||i} className="border-l-2 border-primary/30 pl-3"><p className="text-sm font-medium">{e.action||"—"} · {e.fromState||"—"} → {e.toState||"—"}</p><p className="text-xs text-muted-foreground">{e.reason||"—"}{e.createdAt?` · ${new Date(e.createdAt).toLocaleString(es?"es":"en")}`:""}</p></li>)}</ol></div>}{legacy.length>0&&<div><h3 className="mb-2 text-sm font-semibold">{es?"Historial anterior":"Legacy status history"}</h3><ol className="space-y-2">{legacy.map((e,i)=><li key={e.id||i} className="border-l-2 border-muted pl-3"><p className="text-sm font-medium">{e.fromStatus||"—"} → {e.toStatus}</p><p className="text-xs text-muted-foreground">{e.note||e.actorName||"—"}{e.createdAt?` · ${new Date(e.createdAt).toLocaleString(es?"es":"en")}`:""}</p></li>)}</ol></div>}</div>}
  </section>;
}

import type { ReactNode } from "react";
import { CalendarDays, CheckCircle2, ClipboardCheck, Clock3, FileCheck2, Flag, HelpCircle, MapPin, PauseCircle, Truck, UserRound, XCircle, type LucideIcon } from "lucide-react";
import { SERVICE_LIFECYCLE, serviceLifecycleForRecord } from "@shared/serviceLifecycle";

type Lang = "es" | "en";
type StagePresentation = { icon: LucideIcon; task: [string, string] };
// Presentation only. Never use these descriptions to infer command authority.
const stages: Record<string, StagePresentation> = {
  confirmed: { icon: CheckCircle2, task: ["Inicia la preparación de CX y revisa la información operativa guardada.", "Begin CX preparation and review the saved operational details."] },
  preparing: { icon: ClipboardCheck, task: ["Revisa las seis secciones y entrega a Operaciones. Abrir una sección no la completa.", "Review the six sections and submit to Operations. Opening a section does not complete it."] },
  operations_preparing: { icon: ClipboardCheck, task: ["Valida la entrega de CX y los recursos actuales; confirma o devuelve las secciones pendientes.", "Validate the CX handoff and current resources; confirm or return outstanding sections."] },
  ready_for_service: { icon: Clock3, task: ["Espera la salida real. La preparación aprobada no registra ejecución ni acredita pagos.", "Wait for actual departure. Approved preparation neither records execution nor proves payment."] },
  en_route: { icon: Truck, task: ["Registra el inicio real cuando el equipo comience el servicio, con su evidencia.", "Record the actual start with evidence when the crew begins the service."] },
  in_progress: { icon: MapPin, task: ["Registra el resultado físico, los pendientes y los incidentes con evidencia de ejecución.", "Record the physical outcome, outstanding items and incidents with execution evidence."] },
  service_performed: { icon: FileCheck2, task: ["Consulta el resultado y da seguimiento a los pendientes. El cierre administrativo es independiente.", "Review the outcome and follow up on outstanding items. Administrative closure is separate."] },
  closed: { icon: Flag, task: ["Consulta el resultado, el seguimiento y el historial conservado del servicio.", "Review the outcome, follow-up and retained service history."] },
  on_hold: { icon: PauseCircle, task: ["Revisa el motivo y el historial antes de reanudar con el permiso correspondiente.", "Review the reason and history before resuming with the required permission."] },
  cancelled: { icon: XCircle, task: ["Consulta el motivo y los movimientos financieros autorizados sin alterar el acuerdo original.", "Review the reason and authorized financial records without changing the original agreement."] },
};
export function serviceStagePresentation(stage: string) {
  const resolved = serviceLifecycleForRecord({ stage });
  return { ...resolved, ...(stages[resolved.stage || ""] || { icon: HelpCircle,
    task: ["Etapa histórica o sin clasificar. Consulta el expediente; no se infieren transiciones.", "Historical or unclassified stage. Consult the record; no transitions are inferred."] as [string, string] }) };
}
export function ServiceIcon({ icon: Icon }: { icon: LucideIcon }) {
  return <span aria-hidden="true" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#4e2069]/10 bg-[#f3eef3] text-[#4e2069]"><Icon className="h-4 w-4" strokeWidth={2} /></span>;
}
export function ServiceStageHeading({ stage, lang, children }: { stage: string; lang: Lang; children?: ReactNode }) {
  const view = serviceStagePresentation(stage);
  const label = SERVICE_LIFECYCLE.find(item => item.key === view.stage)?.[lang]
    || (lang === "es" ? "Etapa sin clasificar" : "Unclassified stage");
  return <header data-testid="service-stage-heading" className="min-w-0 rounded-xl border border-[#4e2069]/20 bg-[#f7f1f8] p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 flex-1 items-start gap-3"><ServiceIcon icon={view.icon} /><div className="min-w-0">
        <p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#b85631]">{lang === "es" ? "Tarea actual · Servicios" : "Current task · Services"}</p>
        <h2 className="mt-1 break-words text-xl font-semibold text-[#24152e]">{label}</h2>
        <p className="mt-1 max-w-3xl text-sm text-[#6d6075]">{view.task[lang === "es" ? 0 : 1]}</p>
        {view.compatibility === "legacy_evidence_only" && <p className="mt-2 text-xs text-[#765c34]">{lang === "es" ? "Registro histórico: se conserva la evidencia original, sin fabricar revisiones." : "Historical record: original evidence is retained; reviews are not fabricated."}</p>}
        {!view.stage && <p className="mt-2 break-all text-xs text-[#765c34]">{lang === "es" ? "Etapa original" : "Original stage"}: {stage || "—"}</p>}
      </div></div>
      {children && <div className="flex max-w-full flex-wrap gap-2">{children}</div>}
    </div>
  </header>;
}
export function ServiceSpaceHeading({ icon, title, description, children }: { icon: LucideIcon; title: string; description?: string; children?: ReactNode }) {
  return <header className="flex min-w-0 flex-wrap items-start justify-between gap-3 rounded-xl border border-[#4e2069]/15 bg-[#fffdfa] p-4">
    <div className="flex min-w-0 flex-1 gap-3"><ServiceIcon icon={icon} /><div className="min-w-0"><h2 className="text-base font-semibold text-[#24152e]">{title}</h2>
      {description && <p className="mt-1 text-sm text-[#6d6075]">{description}</p>}</div></div>{children}
  </header>;
}
export function ServiceRecordSummary({ customer, appointment, quoteReference, responsible, summary, lang }: {
  customer: string; appointment: string; quoteReference: string; responsible: string; summary: string; lang: Lang;
}) {
  return <section aria-label={lang === "es" ? "Resumen del servicio" : "Service summary"} className="min-w-0 rounded-xl border border-[#4e2069]/20 bg-[#fffdfa] px-3 py-3 shadow-sm sm:px-4">
    <dl className="grid min-w-0 gap-x-6 gap-y-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
      {[{ icon: UserRound, label: lang === "es" ? "Cliente" : "Customer", value: customer },
        { icon: CalendarDays, label: lang === "es" ? "Cita actual" : "Current appointment", value: appointment, testId: "service-current-appointment" },
        { icon: FileCheck2, label: lang === "es" ? "Cotización de origen" : "Originating quote", value: quoteReference },
        { icon: ClipboardCheck, label: lang === "es" ? "Siguiente responsable" : "Next responsible team", value: responsible }].map(item =>
        <div key={item.label} className="min-w-0" data-testid={item.testId}><dt className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[.12em] text-[#6d6075]"><item.icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{item.label}</dt>
          <dd className="mt-1 break-words font-medium text-[#24152e]">{item.value}</dd></div>)}
    </dl>
    <details className="mt-3 border-t border-[#4e2069]/10 pt-2 text-xs text-[#6d6075]"><summary className="cursor-pointer rounded py-1 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069]">{lang === "es" ? "Preparación y vigencia" : "Preparation and currency"}</summary><p className="pt-2">{summary}</p></details>
  </section>;
}

import { ArrowRight, BadgeCheck, CircleAlert, CircleDot, FileCheck2, FileText, Send } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { COMMERCIAL_GROUP_LABELS, COMMERCIAL_LABELS, type CommercialStage } from "@shared/quoteLifecycle";
import { SALES_STAGE_COLORS } from "@shared/quoteSalesWorkspace";

type GuideStage = "draft" | CommercialStage | "closed";
const stages: GuideStage[] = ["draft", "submitted_new", "under_review", "sent", "closed"];
const icons = [CircleDot, FileText, CircleAlert, Send, BadgeCheck];
const copy = {
  draft: { en: "Started, not submitted. The saved route stays on this same request while staff continue the capture wizard; it is not yet a sale or a personal verified submission.", es: "Iniciada, aún no enviada. La ruta guardada permanece en esta misma solicitud mientras el equipo continúa la captura; todavía no es una venta ni un envío personal verificado." },
  submitted_new: { en: "A submitted request enters the sales queue.", es: "La solicitud enviada entra a la cola comercial." },
  under_review: { en: "The team validates details and prepares an offer.", es: "El equipo valida los detalles y prepara una oferta." },
  sent: { en: "A customer offer is recorded after successful delivery evidence.", es: "La oferta se registra después de contar con evidencia de envío exitoso." },
  confirmed: { en: "A fully paid booking linked to one service, awaiting execution. Not a completed sale.", es: "Reserva totalmente pagada, vinculada a un servicio pendiente de ejecución. No es una venta realizada." },
  completed: { en: "The linked confirmed service was successfully performed, with authorized completion evidence.", es: "El servicio confirmado vinculado se realizó exitosamente, con evidencia de cierre autorizado." },
  cancelled: { en: "Branch after confirmation: customer, company or provider cancellation. Financial obligations remain; initiator does not determine refund entitlement.", es: "Rama después de Confirmada: cancelación del cliente, empresa o proveedor. Conserva obligaciones; el iniciador no determina el reembolso." },
  lost: { en: "Branch before confirmation: an unconverted opportunity without funds or uncertainty, including customer withdrawal.", es: "Rama antes de Confirmada: oportunidad sin conversión, fondos ni incertidumbre, incluido el desistimiento del cliente." },
  closed: { en: "One group with four distinct outcomes. Booked is not performed; cancellation preserves the existing refund and obligation workflow; lost is an unpaid, non-converted opportunity.", es: "Un grupo con cuatro resultados distintos. Programada no significa realizada; la cancelación conserva el flujo vigente de reembolsos y obligaciones; Perdida es una oportunidad no convertida y sin pagos." },
};

export function LifecycleGuide({ spanish }: { spanish: boolean }) {
  const lang = spanish ? "es" : "en";
  return (
      <div className="sales-lifecycle-guide space-y-5">
      <div className="workspace-hero">
        <p className="relative z-10 text-xs font-bold uppercase tracking-[.16em] text-[#ffb37a]">{spanish ? "Referencia comercial" : "Commercial reference"}</p>
        <h2 className="relative z-10 mt-2 max-w-2xl text-2xl text-white sm:text-3xl">{spanish ? "Un ciclo claro, respaldado por evidencia." : "A clear lifecycle, grounded in evidence."}</h2>
        <p className="relative z-10 mt-2 max-w-2xl text-sm text-white/80">{spanish ? "Estas etapas definen el enfoque del espacio de trabajo de cada cotización. Aquí solo se consultan; las acciones permitidas viven en el detalle." : "These stages shape each quote’s workspace. This page is reference-only; permitted actions live in quote details."}</p>
      </div>
      <div className="sales-lifecycle-grid grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {stages.map((stage, index) => {
          const Icon = icons[index];
          const terminal = stage === "closed";
          const stageColor = stage === "closed" ? "#63576e" : SALES_STAGE_COLORS[stage as Exclude<GuideStage, "closed">];
          return <Card key={stage} className="overflow-hidden border-[#4e2069]/15">
            <CardContent className="flex gap-3 p-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ color: stageColor, backgroundColor: `${stageColor}16` }}><Icon className="h-5 w-5" /></span>
              <div className="min-w-0">
                <div className="flex items-center gap-2"><span className="font-mono text-xs text-muted-foreground">{terminal ? (spanish ? "Resultados" : "Outcomes") : stage === "draft" ? (spanish ? "Inicio" : "Start") : `0${index}`}</span><h3 className="font-semibold">{stage === "closed" ? COMMERCIAL_GROUP_LABELS.closed[lang] : COMMERCIAL_LABELS[stage][lang]}</h3></div>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{copy[stage][lang]}</p>
                {stage === "closed" && <ul className="mt-3 space-y-1.5 border-t pt-3 text-xs">
                  {(["confirmed", "completed", "lost", "cancelled"] as CommercialStage[]).map(state => <li key={state}><strong>{COMMERCIAL_LABELS[state][lang]}</strong>{state === "confirmed" ? ` — ${copy.confirmed[lang]}` : state === "completed" ? ` — ${copy.completed[lang]}` : state === "lost" ? ` — ${copy.lost[lang]}` : ` — ${copy.cancelled[lang]}`}</li>)}
                </ul>}
                {index < 3 && !terminal && <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-[#4e2069]">{spanish ? "Progresión habitual" : "Typical progression"}<ArrowRight className="h-3 w-3" /></span>}
              </div>
            </CardContent>
          </Card>;
        })}
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-xl border border-[#ff6c00]/35 bg-[#fff7f0] p-4">
          <div className="flex items-center gap-2 font-semibold"><Send className="h-4 w-4 text-[#a84b00]" />{spanish ? "Enviar" : "Sending"}</div>
          <p className="mt-1 text-sm text-muted-foreground">{spanish ? "No basta cambiar una etiqueta: se necesita evidencia del envío exitoso al cliente." : "A label alone is not enough: successful customer-delivery evidence is required."}</p>
        </div>
        <div className="rounded-xl border border-[#28715c]/30 bg-[#eff8f3] p-4">
          <div className="flex items-center gap-2 font-semibold"><FileCheck2 className="h-4 w-4 text-[#28715c]" />{spanish ? "Confirmar" : "Confirmation"}</div>
          <p className="mt-1 text-sm text-muted-foreground">{spanish ? "Requiere pago completo verificado, asociado a la oferta y moneda vigentes." : "Requires verified full payment tied to the current offer and currency."}</p>
        </div>
        <div className="rounded-xl border border-[#697384]/25 bg-[#f4f5f7] p-4">
          <div className="flex items-center gap-2 font-semibold"><CircleAlert className="h-4 w-4 text-[#697384]" />{spanish ? "Iniciadas e historial" : "Started quotes and history"}</div>
           <p className="mt-1 text-sm text-muted-foreground">{spanish ? "Las cotizaciones en Iniciada aún no se han enviado. Las solicitudes sin etapa verificada aparecen en Nueva; las advertencias de evidencia conservan las obligaciones y protecciones, sin crear un nuevo envío." : "Started quotes are not submitted yet. Requests without a verified stage appear in New; evidence warnings preserve obligations and safeguards without creating a new submission."}</p>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{spanish ? "Los cambios controlados se realizan desde el detalle de la cotización y respetan las protecciones comerciales y de pago." : "Controlled changes happen in quote details and retain commercial and payment safeguards."}</p>
    </div>
  );
}

import { ArrowRight, BadgeCheck, CircleAlert, FileCheck2, FileText, Send, XCircle } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { COMMERCIAL_LABELS, type CommercialStage } from "@shared/quoteLifecycle";
import { SALES_STAGE_COLORS } from "@shared/quoteSalesWorkspace";

const stages: CommercialStage[] = ["submitted_new", "under_review", "sent", "confirmed", "cancelled", "lost"];
const icons = [FileText, CircleAlert, Send, BadgeCheck, XCircle, XCircle];
const copy = {
  submitted_new: { en: "A submitted request enters the sales queue.", es: "La solicitud enviada entra a la cola comercial." },
  under_review: { en: "The team validates details and prepares an offer.", es: "El equipo valida los detalles y prepara una oferta." },
  sent: { en: "A customer offer is recorded after successful delivery evidence.", es: "La oferta se registra después de contar con evidencia de envío exitoso." },
  confirmed: { en: "Confirmation requires verified full payment in the quoted currency.", es: "La confirmación requiere el pago total verificado en la moneda cotizada." },
  cancelled: { en: "A closed outcome; existing obligations still need review.", es: "Un cierre; las obligaciones existentes aún deben revisarse." },
  lost: { en: "Closed without a win, subject to the required review.", es: "Cierre sin venta, sujeto a la revisión requerida." },
};

export function LifecycleGuide({ spanish }: { spanish: boolean }) {
  const lang = spanish ? "es" : "en";
  return (
    <div className="space-y-5">
      <div className="workspace-hero">
        <p className="relative z-10 text-xs font-bold uppercase tracking-[.16em] text-[#ffb37a]">{spanish ? "Referencia comercial" : "Commercial reference"}</p>
        <h2 className="relative z-10 mt-2 max-w-2xl text-2xl text-white sm:text-3xl">{spanish ? "Un ciclo claro, respaldado por evidencia." : "A clear lifecycle, grounded in evidence."}</h2>
        <p className="relative z-10 mt-2 max-w-2xl text-sm text-white/80">{spanish ? "Estas etapas definen el enfoque del espacio de trabajo de cada cotización. Aquí solo se consultan; las acciones permitidas viven en el detalle." : "These stages shape each quote’s workspace. This page is reference-only; permitted actions live in quote details."}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {stages.map((stage, index) => {
          const Icon = icons[index];
          const terminal = stage === "cancelled" || stage === "lost";
          return <Card key={stage} className="overflow-hidden border-[#4e2069]/15">
            <CardContent className="flex gap-3 p-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ color: SALES_STAGE_COLORS[stage], backgroundColor: `${SALES_STAGE_COLORS[stage]}16` }}><Icon className="h-5 w-5" /></span>
              <div className="min-w-0">
                <div className="flex items-center gap-2"><span className="font-mono text-xs text-muted-foreground">0{index + 1}</span><h3 className="font-semibold">{COMMERCIAL_LABELS[stage][lang]}</h3></div>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{copy[stage][lang]}</p>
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
          <div className="flex items-center gap-2 font-semibold"><CircleAlert className="h-4 w-4 text-[#697384]" />{spanish ? "Borradores e historial" : "Drafts and history"}</div>
          <p className="mt-1 text-sm text-muted-foreground">{spanish ? "Los borradores aún no son oportunidades enviadas. Los registros históricos no verificados requieren conciliación antes de cambiar de etapa." : "Drafts are not submitted opportunities. Unverified historical records need reconciliation before a stage change."}</p>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{spanish ? "Los cambios controlados se realizan desde el detalle de la cotización y respetan las protecciones comerciales y de pago." : "Controlled changes happen in quote details and retain commercial and payment safeguards."}</p>
    </div>
  );
}

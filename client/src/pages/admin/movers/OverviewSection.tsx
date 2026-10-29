import { useTranslation } from "react-i18next";
import { ShieldCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useMoverReadiness } from "./api";
import { ReadinessPanel, LifecycleHistory } from "./ReadinessAndHistory";
import { ParticipationSection } from "./ParticipationSection";
import { LifecycleActions } from "./LifecycleActions";
import type { MoverSection, Partner } from "./types";

export function OverviewSection({ partner, id, scope, onNavigate }: {
  partner: Partner; id: string; scope: string; onNavigate: (section: MoverSection) => void;
}) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const readiness = useMoverReadiness(id, scope);
  const actionLinks: [MoverSection, string, string][] = [
    ["general", es ? "Completar perfil" : "Complete profile", es ? "Revisar la información canónica" : "Review canonical business information"],
    ["documents", es ? "Revisar documentos" : "Review documents", es ? "Abrir solo los envíos compartidos para revisión" : "Open only submissions shared for review"],
    ["personnel", es ? "Revisar personal" : "Review drivers & staff", es ? "Vista de recursos existente · solo lectura" : "Existing resource view · read-only"],
    ["fleet", es ? "Revisar vehículos" : "Review vehicles", es ? "Vehículos registrados y estado" : "Registered vehicles and status"],
    ["availability", es ? "Ver disponibilidad" : "View availability", es ? "Calendario efectivo · solo lectura" : "Effective calendar · read-only"],
    ["jobs", es ? "Ver trabajos" : "View jobs", es ? "Ofertas, asignaciones y servicios" : "Bids, assignments and services"],
  ];
  return <div className="space-y-5">
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(320px,.75fr)]">
      <section className="space-y-4">
        <div><p className="workspace-kicker">{es ? "Resumen operativo" : "OPERATIONS SUMMARY"}</p><h2 className="mt-1 text-2xl">{es ? "Estado y próximos pasos" : "Status & next steps"}</h2></div>
        <ReadinessPanel id={id} scope={scope} compact />
        <div className="grid gap-2 sm:grid-cols-2">{actionLinks.map(([section, title, desc]) => <button key={section} type="button" onClick={() => onNavigate(section)} className="workspace-card p-4 text-left"><span className="block text-sm font-semibold">{title}</span><span className="mt-1 block text-xs leading-5 text-muted-foreground">{desc}</span></button>)}</div>
      </section>
      <div className="space-y-4">
        <LifecycleActions partner={partner} scope={scope} />
        <ParticipationSection partner={partner} id={id} scope={scope} />
        <Card><CardHeader className="pb-2"><CardTitle className="text-base">{es ? "Estado de la empresa" : "Company record"}</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
          <div className="flex justify-between gap-3"><span className="text-muted-foreground">{es ? "Estado anterior" : "Legacy status"}</span><span className="font-medium">{partner.partnerStatus || "—"}</span></div>
          <div><p className="text-xs text-muted-foreground">{es ? "Zonas de servicio" : "Service areas"}</p><p className="mt-1">{partner.serviceAreas?.length ? partner.serviceAreas.join(" · ") : "—"}</p></div>
          <div className="border-t pt-3"><p className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-4 w-4"/>{readiness.isError ? (es ? "Lectura de preparación no disponible" : "Readiness unavailable") : readiness.isLoading ? (es ? "Preparación independiente…" : "Independent readiness…") : readiness.data?.dispatchable ? (es ? "Apta para despacho" : "Dispatchable") : (es ? "Preparación no confirmada" : "Readiness not confirmed")}</p></div>
        </CardContent></Card>
      </div>
    </div>
    <LifecycleHistory data={readiness.data?.history} isError={readiness.isError} es={es} />
  </div>;
}

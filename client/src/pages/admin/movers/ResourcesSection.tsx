import { PartnerFleetManager } from "@/components/mover/PartnerFleetManager";
import MoverDrivers from "@/pages/mover/MoverDrivers";
import MoverCalendar from "@/pages/mover/MoverCalendar";
import type { Partner } from "./types";

export function ResourcesSection({ type, partner, scope, es }: { type: "personnel" | "fleet" | "availability"; partner: Partner; scope: string; es: boolean }) {
  const drivers = type === "personnel";
  const vehicles = type === "fleet";
  const title = vehicles ? (es ? "Vehículos" : "Vehicles") : drivers ? (es ? "Conductores y personal" : "Drivers & staff") : (es ? "Disponibilidad efectiva" : "Effective availability");
  return <section className="space-y-4">
    <div><p className="workspace-kicker">{es ? "RECURSOS" : "RESOURCES"}</p><h2 className="mt-1 text-2xl">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{es ? "Vista de operaciones existente, solo lectura. No cambia el espacio de empresa ni los permisos de cuenta." : "Existing operations view, read-only. Does not change company selection or account permissions."}</p></div>
    <div key={`${scope}:${partner.id}:${type}`} className="overflow-hidden rounded-xl border bg-card p-3 sm:p-5">{vehicles ? <PartnerFleetManager operationsView={{ company: partner, scope }} /> : drivers ? <MoverDrivers operationsView={{ company: partner, scope }} /> : <MoverCalendar operationsView={{ company: partner, scope }} />}</div>
  </section>;
}

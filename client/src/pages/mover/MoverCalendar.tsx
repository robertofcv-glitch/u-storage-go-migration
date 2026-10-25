import { useTranslation } from "react-i18next";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CalendarDays, Car, Users } from "lucide-react";
import { PartnerOperationsAgenda } from "@/components/mover/PartnerOperationsAgenda";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";

export default function MoverCalendar({ operationsView }: { operationsView?: import("@/components/mover/operationsResourceView").OperationsResourceView } = {}) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const membership = usePartnerCompany();
  const active = operationsView || membership.active;
  const timezone = active?.company.operatingTimezone || "America/Mexico_City";
  const links = [{ href: "/mover/dashboard/drivers?tab=personal", label: es ? "Personal operativo" : "Operational personnel", icon: Users }, { href: "/mover/dashboard/fleet", label: es ? "Flota" : "Fleet", icon: Car }, { href: "/mover/dashboard/calendar", label: es ? "Calendario operativo" : "Operations calendar", icon: CalendarDays }];
  const content = <div className="mx-auto w-full max-w-6xl space-y-6">
    <div><p className="workspace-kicker">{es ? "Agenda del socio" : "Partner agenda"}</p><h1 className="text-3xl text-[var(--usg-ink)]">{es ? "Calendario operativo" : "Operations calendar"}</h1><p className="text-muted-foreground">{es ? "Disponibilidad, excepciones y servicios asignados en la zona horaria de la empresa." : "Availability, exceptions and assigned services in the company timezone."}</p></div>
    <Card className="border-orange-200/70"><CardContent className="grid gap-4 p-5 sm:grid-cols-3"><div><p className="text-sm text-muted-foreground">{es ? "Zona horaria" : "Time zone"}</p><p className="font-semibold">{timezone}</p></div><div><p className="text-sm text-muted-foreground">{es ? "Buffer de viaje" : "Travel buffer"}</p><p className="font-semibold">{active?.company.travelBufferMinutes ?? 60} min</p></div><div><p className="text-sm text-muted-foreground">{es ? "Buffer entre servicios" : "Turnaround buffer"}</p><p className="font-semibold">{active?.company.turnaroundBufferMinutes ?? 30} min</p></div></CardContent></Card>
    <PartnerOperationsAgenda operationsView={operationsView} />
  </div>;
  return operationsView ? content : <DashboardLayout links={links} userType="mover">{content}</DashboardLayout>;
}
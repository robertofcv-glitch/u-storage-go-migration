import { LayoutDashboard, Building2, FileCheck, Truck, FileText, Car, Users, CalendarDays } from "lucide-react";
import type { TFunction } from "i18next";

export function getPartnerSidebarLinks(t: TFunction, language: string) {
  const es = language.startsWith("es");
  return [
    { href: "/mover/dashboard", label: t("dashboard.mover.nav.overview"), icon: LayoutDashboard },
    { href: "/mover/dashboard/jobs", label: t("dashboard.mover.nav.jobs"), icon: Truck },
    { href: "/mover/dashboard/quotes", label: t("dashboard.mover.nav.quotes"), icon: FileText },
    { href: "/mover/dashboard/documents", label: es ? "Documentos" : "Documents", icon: FileCheck },
    { href: "/mover/dashboard/fleet", label: t("dashboard.mover.nav.fleet"), icon: Car },
    { href: "/mover/dashboard/drivers", label: t("dashboard.mover.nav.drivers"), icon: Users },
    { href: "/mover/dashboard/calendar", label: es ? "Calendario operativo" : "Operations calendar", icon: CalendarDays },
    { href: "/mover/dashboard/profile", label: t("dashboard.mover.nav.profile"), icon: Building2 },
    { href: "/mover/dashboard/company", label: es ? "Empresa y equipo" : "Company & team", icon: Users },
  ];
}

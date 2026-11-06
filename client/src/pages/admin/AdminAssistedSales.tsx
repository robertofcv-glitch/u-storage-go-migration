import { useTranslation } from "react-i18next";
import { useLocation } from "wouter";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWorkspaceHeadingFocus } from "@/hooks/useWorkspaceHeadingFocus";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";

export default function AdminAssistedSales() {
  const { i18n } = useTranslation();
  const [, navigate] = useLocation();
  const heading = useWorkspaceHeadingFocus("assisted");
  const spanish = i18n.language.startsWith("es");
  return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div className="sales-workspace sales-workspace-page flex flex-col gap-5 pb-8">
    <header>
      <p className="workspace-kicker">{spanish ? "Comercial · espacio de ventas" : "Commercial · sales workspace"}</p>
      <h1 ref={heading} tabIndex={-1} className="mt-1 text-2xl font-bold tracking-tight">{spanish ? "Venta asistida" : "Assisted sales"}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{spanish ? "Inicia una nueva cotización con el cliente." : "Start a new quote with the customer."}</p>
    </header>
    <section className="workspace-hero sales-hero flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
      <div className="relative z-10">
        <p className="text-xs font-bold uppercase tracking-[.16em] text-[#ffb37a]">{spanish ? "Captura y preparación" : "Capture & preparation"}</p>
        <h2 className="mt-1 text-2xl text-white">{spanish ? "Deja lista la siguiente oportunidad." : "Get the next opportunity ready."}</h2>
        <p className="mt-1 text-sm text-white/75">{spanish ? "Identifica al cliente y completa su solicitud de mudanza." : "Identify the customer and complete their moving request."}</p>
      </div>
      <Button platformAction="capability:quotes:assisted" onClick={() => navigate("/admin/dashboard/quotes/assisted")} className="relative z-10 shrink-0 border-0 bg-[#ff6c00] text-[#24152e] hover:bg-[#e85f00]">
        <Plus className="mr-2 h-4 w-4" />{spanish ? "Nueva venta asistida" : "New assisted sale"}
      </Button>
    </section>
  </div></DashboardLayout>;
}

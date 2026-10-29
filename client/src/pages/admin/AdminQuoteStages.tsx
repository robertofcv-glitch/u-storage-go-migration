import { useTranslation } from "react-i18next";
import { useWorkspaceHeadingFocus } from "@/hooks/useWorkspaceHeadingFocus";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { LifecycleGuide } from "@/components/quote/sales/LifecycleGuide";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";

export default function AdminQuoteStages() {
  const { i18n } = useTranslation();
  const spanish = i18n.language.startsWith("es");
  const heading = useWorkspaceHeadingFocus("quote-stages");
  return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin">
    <div className="workspace-page sales-workspace sales-workspace-page sales-lifecycle-page space-y-5 pb-8">
      <header className="sales-page-heading">
        <p className="workspace-kicker">{spanish ? "Comercial · espacio de ventas" : "Commercial · sales workspace"}</p>
        <h1 ref={heading} tabIndex={-1} className="mt-1 text-2xl font-bold tracking-tight">{spanish ? "Etapas de cotización" : "Quote stages"}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{spanish ? "Consulta cómo avanza cada solicitud y qué evidencia respalda sus cambios." : "See how each request progresses and what evidence supports each change."}</p>
      </header>
      <LifecycleGuide spanish={spanish} />
    </div>
  </DashboardLayout>;
}

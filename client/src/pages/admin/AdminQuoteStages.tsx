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
    <div className="workspace-page space-y-5 pb-8">
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold tracking-tight">{spanish ? "Etapas de cotización" : "Quote stages"}</h1>
      <LifecycleGuide spanish={spanish} />
    </div>
  </DashboardLayout>;
}

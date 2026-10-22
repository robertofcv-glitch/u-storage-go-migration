import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { useTranslation } from "react-i18next";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import { AdminCompaniesUsers } from "./AdminCompaniesUsers";

/** Compatibility export only. No separate legacy grant or approval controls. */
export function AdminAdminsContent() {
  return <AdminCompaniesUsers />;
}

export default function AdminAdmins() {
  const { i18n } = useTranslation();
  return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin">
    <AdminAdminsContent />
  </DashboardLayout>;
}

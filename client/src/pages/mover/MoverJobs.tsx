import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { LayoutDashboard, FileText, Car, Building2, Truck, Users, FileCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { PartnerAssignments } from "@/components/mover/PartnerAssignments";
import { PartnerJobsWorkspace } from "@/components/mover/PartnerJobsWorkspace";
import { useRoute } from "wouter";
import { useOperationalSetup } from "@/hooks/useOperationalSetup";
import { OperationalSetupNotice } from "@/components/mover/OperationalSetupNotice";
import { MoverWorkBoard } from "@/components/mover/MoverWorkBoard";
import { PartnerBidInvitations } from "@/components/mover/PartnerBidInvitations";
import { PartnerDirectProposals } from "@/components/mover/PartnerDirectProposals";
import { useSearch } from "wouter";

export default function MoverJobs() {
  const access = useOperationalSetup();
  const { t, i18n } = useTranslation();
  const isSpanish = i18n.language === 'es';
  const [, detailParams] = useRoute("/mover/dashboard/jobs/:serviceId");
  const search = new URLSearchParams(useSearch());
  const invitationId = search.get("invitationId");
  const commitmentId = search.get("commitmentId");
  const assignmentId = search.get("assignmentId");

  const sidebarLinks = [
    { href: "/mover/dashboard", label: t('dashboard.mover.nav.overview'), icon: LayoutDashboard },
    { href: "/mover/dashboard/profile", label: t('dashboard.mover.nav.profile'), icon: Building2 },
    { href: "/mover/dashboard/documents", label: isSpanish ? 'Documentos' : 'Documents', icon: FileCheck },
    { href: "/mover/dashboard/jobs", label: t('dashboard.mover.nav.jobs'), icon: Truck },
    { href: "/mover/dashboard/quotes", label: t('dashboard.mover.nav.quotes'), icon: FileText },
    { href: "/mover/dashboard/fleet", label: t('dashboard.mover.nav.fleet'), icon: Car },
    { href: "/mover/dashboard/drivers", label: t('dashboard.mover.nav.drivers'), icon: Users },
  ];

  return (
    <DashboardLayout links={sidebarLinks} userType="mover">
      <div className="flex flex-col gap-4 lg:gap-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--usg-ink)]">{t('dashboard.mover.nav.jobs')}</h1>
          <p className="text-muted-foreground">{isSpanish ? "Decisiones de despacho, sin ambigüedad." : "Dispatch decisions, without ambiguity."}</p>
        </div>

        {access.canRead && <OperationalSetupNotice access={access} destination="jobs" />}
        {detailParams?.serviceId ? <PartnerJobsWorkspace serviceId={detailParams.serviceId} /> :
          invitationId ? <PartnerBidInvitations /> :
          commitmentId ? <PartnerDirectProposals showBids={false} /> :
          assignmentId ? <PartnerAssignments includeSourcing={false} /> :
          <MoverWorkBoard />}
      </div>
    </DashboardLayout>
  );
}

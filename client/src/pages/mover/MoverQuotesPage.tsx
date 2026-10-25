import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { LayoutDashboard, FileText, Car, Building2, Truck, Users, Loader2, FileCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { MoverQuotes } from "@/components/mover/MoverQuotes";
import { PartnerDirectProposals } from "@/components/mover/PartnerDirectProposals";
import { usePartnerDetails } from "@/hooks/usePartnerDetails";
import { Button } from "@/components/ui/button";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";

export default function MoverQuotesPage() {
  const { t, i18n } = useTranslation();
  const { active } = usePartnerCompany();
  const isSpanish = i18n.language === 'es';

  const { data: details, isLoading, error, refetch } = usePartnerDetails();
  const profileData = details?.company;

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
          <h1 className="text-2xl font-bold tracking-tight text-[var(--usg-ink)]">{t('dashboard.mover.nav.quotes')}</h1>
          <p className="text-muted-foreground">{isSpanish ? "Propuestas directas e invitaciones a licitar en la misma cuenta. Las ofertas históricas son de consulta." : "Direct proposals and bid invitations in the same account. Historical offers are read-only."}</p>
        </div>

        {error ? <div role="alert"><p>{isSpanish ? "No pudimos cargar la empresa." : "Could not load company."}</p><Button onClick={() => void refetch()}>{isSpanish ? "Reintentar" : "Try again"}</Button></div> : isLoading ? (
          <div className="flex items-center justify-center h-64">
            <Loader2 className="h-8 w-8 animate-spin text-[var(--usg-orange)]" />
          </div>
        ) : profileData?.id ? (
          <><PartnerDirectProposals key={profileData.id} /><MoverQuotes moverProfileId={profileData.id} /></>
        ) : (
          <div className="flex items-center justify-center h-64 text-slate-400 border-2 border-dashed rounded-lg">
            {t('dashboard.mover.profile.noProfile')}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

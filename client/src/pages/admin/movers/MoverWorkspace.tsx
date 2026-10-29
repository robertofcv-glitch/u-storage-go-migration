import { Link, useLocation, useSearch } from "wouter";
import { useTranslation } from "react-i18next";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { Activity, ArrowLeft, BadgeCheck, BriefcaseBusiness, Building2, CalendarDays, FileText, LayoutDashboard, Settings2, Truck, Users, WalletCards } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useMoverDetail } from "./api";
import { DocumentsSection } from "./DocumentsSection";
import { JobsSection } from "./JobsSection";
import { OverviewSection } from "./OverviewSection";
import { ProfileSection } from "./ProfileSection";
import { ResourcesSection } from "./ResourcesSection";
import { FinanceSection } from "./FinanceSection";
import { QualitySection } from "./QualitySection";
import { ActivitySection } from "./ActivitySection";
import type { MoverSection } from "./types";
import { lifecycleLabels } from "@shared/moverLifecycle";
import { DashboardSection } from "@/components/DashboardSection";

const sections: { key: MoverSection; icon: typeof LayoutDashboard; en: string; es: string }[] = [
  { key: "overview", icon: LayoutDashboard, en: "Overview", es: "Resumen" },
  { key: "general", icon: Settings2, en: "General information & coverage", es: "Información general y cobertura" },
  { key: "documents", icon: FileText, en: "Documents", es: "Documentos" },
  { key: "personnel", icon: Users, en: "Drivers & staff", es: "Conductores y personal" },
  { key: "fleet", icon: Truck, en: "Vehicles", es: "Vehículos" },
  { key: "availability", icon: CalendarDays, en: "Availability", es: "Disponibilidad" },
  { key: "jobs", icon: BriefcaseBusiness, en: "Jobs", es: "Trabajos" },
  { key: "finance", icon: WalletCards, en: "Finance", es: "Finanzas" },
  { key: "quality", icon: BadgeCheck, en: "Quality & incidents", es: "Calidad e incidentes" },
  { key: "activity", icon: Activity, en: "Activity", es: "Actividad" },
];

function selectedSection(params: URLSearchParams): MoverSection {
  const legacy = params.get("resource");
  if (legacy === "calendar") return "availability";
  if (legacy === "fleet" || legacy === "personnel") return legacy;
  const requested = params.get("section");
  return sections.some(({ key }) => key === requested) ? requested as MoverSection : "overview";
}

function usePermissions() {
  const identity = useCurrentIdentity().data;
  const access = identity?.isImpersonated ? identity.operatorAccess : identity?.user;
  const permissions = access?.effectivePermissions || [];
  return {
    quotes: permissions.includes("*") || permissions.includes("module:quotes"),
    users: permissions.includes("*") || permissions.includes("module:users"),
    payments: permissions.includes("*") || permissions.includes("module:payments"),
  };
}

export function MoverWorkspace({ partnerId, scope }: { partnerId: string; scope: string }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const [, setLocation] = useLocation();
  const rawSearch = useSearch();
  const params = new URLSearchParams(rawSearch);
  const section = selectedSection(params);
  const { quotes, users, payments } = usePermissions();
  const detail = useMoverDetail(partnerId, scope);
  const partner = detail.data?.partner;
  const base = `/admin/dashboard/partners/${encodeURIComponent(partnerId)}`;
  const documentContext = new URLSearchParams(params);
  documentContext.delete("resource");
  documentContext.set("section", "documents");
  const documentQueue = `/admin/dashboard/partner-documents?partner=${encodeURIComponent(partnerId)}&returnTo=${encodeURIComponent(`${base}?${documentContext}`)}`;
  const backQuery = new URLSearchParams(params);
  backQuery.delete("section");
  backQuery.delete("resource");
  const backHref = `/admin/dashboard/partners${backQuery.size ? `?${backQuery.toString()}` : ""}`;
  const navigate = (nextSection: MoverSection) => {
    const next = new URLSearchParams(params);
    next.delete("resource");
    next.set("section", nextSection);
    setLocation(`${base}?${next.toString()}`);
  };

  if (detail.isLoading) return <main className="workspace-page space-y-4"><div className="workspace-skeleton h-10 w-52"/><div className="workspace-skeleton h-36"/><div className="workspace-skeleton h-64"/></main>;
  if (detail.isError || !partner) return <main className="workspace-page rounded-xl border bg-card p-8"><p role="alert">{detail.error?.message === "403" ? (es ? "Acceso denegado a esta empresa." : "Access to this company was denied.") : (es ? "No se pudo cargar esta empresa." : "This mover could not be loaded.")}</p><div className="mt-4 flex gap-2"><Button variant="outline" onClick={() => void detail.refetch()}>{es ? "Reintentar" : "Retry"}</Button><Button onClick={() => setLocation(backHref)}><ArrowLeft className="mr-2 h-4 w-4"/>{es ? "Volver al directorio" : "Back to directory"}</Button></div></main>;

  const lifecycle = partner.lifecycle || "unknown";
  return <main className="workspace-page space-y-5">
    <Link href={backHref} className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4"/>{es ? "Directorio de Movers" : "Mover directory"}</Link>
    <header className="rounded-2xl border bg-card p-5 sm:p-7">
      <div className="flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
        <div className="flex min-w-0 items-start gap-4"><span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Building2 className="h-6 w-6"/></span><div className="min-w-0"><p className="workspace-kicker">{es ? "OPERACIONES / MOVERS" : "OPERATIONS / MOVERS"}</p><h1 className="mt-1 break-words text-2xl sm:text-3xl">{partner.companyName}</h1><div className="mt-3 flex flex-wrap gap-2"><Badge variant="outline">{lifecycleLabels[lifecycle][es ? "es" : "en"]}</Badge>{partner.isInternal && <Badge variant="secondary">{es ? "Flota interna" : "Internal fleet"}</Badge>}{partner.reviewOwner && <Badge variant="outline">{es ? "Responsable" : "Owner"} · {partner.reviewOwner.fullName || partner.reviewOwner.email}</Badge>}</div></div></div>
        <div className="flex flex-wrap gap-2">{partner.companyId && users && <Link className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm hover:bg-accent" href={`/admin/dashboard/companies/${encodeURIComponent(partner.companyId)}`}>{es ? "Empresa vinculada" : "Linked company"}<ArrowLeft className="h-3 w-3 rotate-180"/></Link>}<Link className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm hover:bg-accent" href={documentQueue}>{es ? "Cola de documentos" : "Document review queue"}</Link></div>
      </div>
      <nav aria-label={es ? "Secciones de empresa" : "Company sections"} className="mt-6 flex gap-1 overflow-x-auto border-t pt-3">
        {sections.map(({ key, icon: Icon, en, es: label }) => {
          const target = new URLSearchParams(params);
          target.delete("resource");
          target.set("section", key);
          return <Link key={key} href={`${base}?${target}`} aria-current={section === key ? "page" : undefined} className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg px-3 text-sm transition-colors ${section === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}><Icon className="h-4 w-4"/>{es ? label : en}</Link>;
        })}
      </nav>
    </header>
    <div key={`${scope}:${partnerId}:${section}`} className="min-w-0"><DashboardSection>
      {section === "overview" && <OverviewSection partner={partner} id={partnerId} scope={scope} onNavigate={navigate}/>}
      {section === "general" && <ProfileSection id={partnerId} scope={scope} companyName={partner.companyName}/>}
      {section === "documents" && <DocumentsSection partner={partner} es={es}/>}
      {section === "personnel" && <ResourcesSection type="personnel" partner={partner} scope={scope} es={es}/>}
      {section === "fleet" && <ResourcesSection type="fleet" partner={partner} scope={scope} es={es}/>}
      {section === "availability" && <ResourcesSection type="availability" partner={partner} scope={scope} es={es}/>}
      {section === "jobs" && <JobsSection id={partnerId} scope={scope}/>}
      {section === "finance" && <FinanceSection id={partnerId} scope={scope} allowed={payments} quotes={quotes}/>}
      {section === "quality" && <QualitySection id={partnerId} scope={scope}/>}
      {section === "activity" && <ActivitySection id={partnerId} scope={scope}/>}
    </DashboardSection></div>
  </main>;
}

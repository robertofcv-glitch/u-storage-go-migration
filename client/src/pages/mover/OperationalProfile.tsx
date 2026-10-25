import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { useTranslation } from "react-i18next";
import { ArrowLeft, UserRound, UserRoundCheck } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";

type OwnProfile = { personnel: { id: string; name: string; role: string; isActive: boolean }; membership: { id: string; role: string; status: string } };

export default function OperationalProfile() {
  const dispatchRequest = usePartnerRequest();
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const partner = usePartnerCompany();
  const scope = JSON.stringify([partner.active?.company.id, partner.active?.membership.id, partner.active?.membership.role, partner.active?.membership.status]);
  const profile = useQuery<OwnProfile>({
    queryKey: ["partner-operational-profile", scope],
    queryFn: ({ signal }) => dispatchRequest<OwnProfile>("/api/partner/operational/profile", { signal }),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 15000,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const role = (value: string) => value === "driver" ? (es ? "Conductor" : "Driver") : value === "helper" ? (es ? "Auxiliar de carga" : "Moving assistant") : (es ? "Otro" : "Other");
  const links = [
    { href: "/mover/dashboard/my-jobs", label: es ? "Mis trabajos" : "My jobs", icon: UserRoundCheck },
    { href: "/mover/dashboard/my-profile", label: es ? "Mi perfil" : "My profile", icon: UserRound },
  ];
  return <DashboardLayout links={links} userType="mover"><div className="mx-auto w-full max-w-3xl space-y-5">
    <header className="rounded-2xl bg-[#382443] p-5 text-white sm:p-7"><p className="text-[11px] font-bold uppercase tracking-[.22em] text-[#ffb26e]">{es ? "Tu acceso" : "Your access"}</p><h1 className="mt-2 text-3xl font-semibold">{es ? "Mi perfil operativo" : "My operational profile"}</h1><p className="mt-2 text-sm text-white/70">{es ? "Información básica para confirmar quién eres en el equipo." : "Basic information to confirm your identity on the team."}</p></header>
    <Link href="/mover/dashboard/my-jobs" className="inline-flex h-10 items-center rounded-md px-3 text-sm hover:bg-accent"><ArrowLeft className="mr-2 h-4 w-4" />{es ? "Volver a mis trabajos" : "Back to my jobs"}</Link>
    {profile.isLoading || profile.isFetching ? <div role="status" aria-label={es ? "Cargando perfil" : "Loading profile"} className="h-44 animate-pulse rounded-xl bg-[#f2edf3]" /> : profile.isError ? <Card><CardContent className="space-y-3 py-10 text-center"><p role="alert" className="text-sm text-destructive">{es ? "No se pudo cargar tu perfil." : "Your profile could not be loaded."}</p><Button variant="outline" onClick={() => void profile.refetch()}>{es ? "Reintentar" : "Retry"}</Button></CardContent></Card> : <Card><CardContent className="space-y-5 p-5 sm:p-7"><div className="flex items-center gap-4"><div className="grid h-14 w-14 place-items-center rounded-full bg-[#f3edf4] text-[#754e7b]"><UserRound className="h-7 w-7" /></div><div><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{es ? "Nombre" : "Name"}</p><h2 className="mt-1 text-xl font-semibold text-[#382443]">{profile.data?.personnel.name}</h2></div></div><div className="grid gap-3 sm:grid-cols-2"><div className="rounded-xl border p-4"><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{es ? "Función operativa" : "Operational function"}</p><div className="mt-2"><Badge variant="outline">{role(profile.data?.personnel.role || "")}</Badge></div></div><div className="rounded-xl border p-4"><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{es ? "Estado del registro" : "Personnel status"}</p><div className="mt-2"><Badge className={profile.data?.personnel.isActive ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-slate-200 bg-slate-100 text-slate-700"}>{profile.data?.personnel.isActive ? (es ? "Activo" : "Active") : (es ? "Inactivo" : "Inactive")}</Badge></div></div></div><p className="border-t pt-4 text-xs leading-relaxed text-muted-foreground">{es ? "Este perfil no muestra ni modifica accesos de empresa, documentos privados ni datos de otras personas." : "This profile does not expose or change company access, private documents, or other people’s information."}</p></CardContent></Card>}
  </div></DashboardLayout>;
}

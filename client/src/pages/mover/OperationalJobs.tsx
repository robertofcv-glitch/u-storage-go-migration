import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "wouter";
import { useTranslation } from "react-i18next";
import { CalendarDays, MapPin, Route, UserRound, RefreshCw, ArrowLeft } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { intervalLabel } from "@shared/quoteDateDisplay";
import { formatAppointment } from "@shared/cityTime";
import { serviceReference } from "@shared/serviceIdentity";

type Job = { id: string; serviceId: string; serviceNumber?: string | null; startsAt: string; endsAt: string; originAddress: string; destinationAddress: string; serviceTimezone: string | null;
  agreedServiceStart?: string | null; originCity?: string | null; destinationCity?: string | null; destinationTimezone?: string | null };
type Profile = { personnel: { id: string; name: string; role: string; isActive: boolean }; membership: { id: string; role: string; status: string } };
const formatShift = (job: Job, locale: string) => {
  const lang = locale.startsWith("es") ? "es" : "en";
  const pickup = formatAppointment(job.agreedServiceStart, { city: job.originCity || undefined, timezone: job.serviceTimezone }, lang);
  const delivery = job.destinationTimezone && job.destinationTimezone !== job.serviceTimezone
    ? ` · ${job.destinationCity || "—"} · ${job.destinationTimezone}` : "";
  return `${lang === "es" ? "Recolección" : "Pickup"}: ${pickup}. ${lang === "es" ? "Intervalo operativo (no es cita de entrega)" : "Operating interval (not a delivery appointment)"}: ${intervalLabel(job.startsAt, job.endsAt, job.serviceTimezone, lang)}${delivery}`;
};

export default function OperationalJobs() {
  const dispatchRequest = usePartnerRequest();
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const { id } = useParams<{ id?: string }>();
  const isDetail = !!id;
  const partner = usePartnerCompany();
  const scope = JSON.stringify([partner.active?.company.id, partner.active?.membership.id, partner.active?.membership.role, partner.active?.membership.status]);
  const profile = useQuery<Profile>({
    queryKey: ["partner-operational-profile", scope],
    queryFn: ({ signal }) => dispatchRequest<Profile>("/api/partner/operational/profile", { signal }),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 15000,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const jobs = useQuery<{ jobs: Job[] }>({
    queryKey: ["partner-operational-jobs", scope],
    enabled: !isDetail,
    queryFn: ({ signal }) => dispatchRequest<{ jobs: Job[] }>("/api/partner/operational/jobs", { signal }),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 15000,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const detail = useQuery<{ job: Job }>({
    queryKey: ["partner-operational-job", scope, id],
    enabled: !!id,
    queryFn: ({ signal }) => dispatchRequest<{ job: Job }>(`/api/partner/operational/jobs/${encodeURIComponent(id!)}`, { signal }),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 15000,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const links = [
    { href: "/mover/dashboard/my-jobs", label: es ? "Mis trabajos" : "My jobs", icon: Route },
    { href: "/mover/dashboard/my-profile", label: es ? "Mi perfil" : "My profile", icon: UserRound },
  ];
  const job = detail.data?.job;
  const retry = () => { void profile.refetch(); void (isDetail ? detail.refetch() : jobs.refetch()); };
  return <DashboardLayout links={links} userType="mover"><div className="mx-auto w-full max-w-4xl space-y-5">
    <header className="overflow-hidden rounded-2xl bg-[#382443] p-5 text-white sm:p-7">
      <p className="text-[11px] font-bold uppercase tracking-[.22em] text-[#ffb26e]">{es ? "Tu jornada" : "Your workday"}</p>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-4"><div><h1 className="text-3xl font-semibold">{es ? "Mis trabajos" : "My jobs"}</h1><p className="mt-2 text-sm text-white/70">{es ? "Solo verás los servicios asignados a ti." : "You’ll only see services assigned to you."}</p></div>{profile.data?.personnel && <div className="rounded-xl border border-white/15 bg-white/10 px-4 py-3"><p className="flex items-center gap-2 text-sm font-semibold"><UserRound className="h-4 w-4 text-[#ffb26e]" />{profile.data.personnel.name}</p><p className="mt-1 text-xs text-white/65">{profile.data.personnel.role === "driver" ? (es ? "Conductor" : "Driver") : profile.data.personnel.role === "helper" ? (es ? "Auxiliar de carga" : "Moving assistant") : profile.data.personnel.role}</p></div>}</div>
    </header>
    {isDetail ? <div>
      <Link href="/mover/dashboard/my-jobs" className="mb-3 inline-flex h-10 items-center rounded-md px-3 text-sm hover:bg-accent"><ArrowLeft className="mr-2 h-4 w-4" />{es ? "Volver a mis trabajos" : "Back to my jobs"}</Link>
      {detail.isLoading || detail.isFetching || profile.isLoading || profile.isFetching ? <div role="status" className="h-56 animate-pulse rounded-xl bg-[#f2edf3]" /> : detail.isError || profile.isError ? <Card><CardContent className="py-12 text-center">
        <p role="alert" className="text-sm text-destructive">{es ? "Este trabajo no está disponible o ya no está asignado a ti." : "This job is unavailable or is no longer assigned to you."}</p>
        <Button variant="outline" className="mt-3" onClick={retry}>{es ? "Volver a intentar" : "Try again"}</Button>
      </CardContent></Card> : job && <Card className="border-[#e8e0e9]"><CardContent className="space-y-6 p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{es ? "Servicio asignado" : "Assigned service"}</p>
          <h2 className="mt-1 text-2xl font-semibold text-[#382443]">{es ? "Trabajo" : "Job"} · {serviceReference(job.serviceNumber, es ? "es" : "en")}</h2></div><Badge variant="outline">{es ? "Asignado" : "Assigned"}</Badge></div>
        <div className="flex items-start gap-3 rounded-xl bg-[#f8f4f9] p-4"><CalendarDays className="mt-0.5 h-5 w-5 shrink-0 text-[#754e7b]" /><div><p className="font-medium">{formatShift(job, es ? "es-MX" : "en-US")}</p><p className="mt-1 text-xs text-muted-foreground">{job.serviceTimezone}</p></div></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border p-4"><p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"><MapPin className="h-4 w-4" />{es ? "Origen" : "Origin"}</p><p className="mt-2 text-sm font-medium">{job.originAddress}</p></div>
          <div className="rounded-xl border p-4"><p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"><MapPin className="h-4 w-4 text-[#d66d2d]" />{es ? "Destino" : "Destination"}</p><p className="mt-2 text-sm font-medium">{job.destinationAddress}</p></div>
        </div>
        <p className="border-t pt-4 text-xs leading-relaxed text-muted-foreground">{es ? "La información mostrada es para coordinar este trabajo. No se muestran datos comerciales ni de otros servicios." : "This information is provided to coordinate this job. Commercial details and other services are not shown."}</p>
      </CardContent></Card>}
    </div> : jobs.isLoading || jobs.isFetching || profile.isLoading || profile.isFetching ? <div role="status" aria-label={es ? "Cargando trabajos" : "Loading jobs"} className="space-y-3">{[0, 1].map(item => <div key={item} className="h-36 animate-pulse rounded-xl bg-[#f2edf3]" />)}</div> : jobs.isError || profile.isError ? <Card><CardContent className="py-12 text-center">
      <p role="alert" className="text-sm text-destructive">{es ? "No se pudieron cargar tus trabajos." : "Your jobs could not be loaded."}</p><Button className="mt-3" variant="outline" onClick={retry}><RefreshCw className="mr-2 h-4 w-4" />{es ? "Reintentar" : "Retry"}</Button>
    </CardContent></Card> : jobs.data?.jobs.length ? <div className="space-y-3">{jobs.data.jobs.map(jobItem => <Link key={jobItem.id} href={`/mover/dashboard/my-jobs/${encodeURIComponent(jobItem.id)}`} className="group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#754e7b]">
      <Card className="transition-colors group-hover:border-[#9b7aa2]"><CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div><p className="font-semibold text-[#382443]">{es ? "Trabajo asignado" : "Assigned job"} · {serviceReference(jobItem.serviceNumber, es ? "es" : "en")}</p><p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground"><CalendarDays className="h-4 w-4" />{formatShift(jobItem, es ? "es-MX" : "en-US")}</p></div>
        <div className="flex min-w-0 gap-2 text-xs text-muted-foreground sm:max-w-[55%]"><MapPin className="mt-0.5 h-4 w-4 shrink-0" /><span className="truncate">{jobItem.originAddress} → {jobItem.destinationAddress}</span></div>
      </CardContent></Card>
    </Link>)}</div> : <Card className="border-dashed"><CardContent className="py-14 text-center"><div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[#f3edf4]"><Route className="h-6 w-6 text-[#754e7b]" /></div><h2 className="mt-4 text-lg font-semibold text-[#382443]">{es ? "Todavía no tienes trabajos asignados" : "No jobs assigned yet"}</h2><p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{es ? "Cuando la empresa te asigne un servicio, aparecerá aquí. No se muestran otros trabajos de la empresa." : "When your company assigns a service to you, it will appear here. Other company jobs are not shown."}</p></CardContent></Card>}
  </div></DashboardLayout>;
}

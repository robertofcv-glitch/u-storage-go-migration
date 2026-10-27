import { PlatformSelect } from "@/components/ui/platform-select";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useRoute, useSearch } from "wouter";
import { PartnerFleetManager } from "@/components/mover/PartnerFleetManager";
import MoverDrivers from "@/pages/mover/MoverDrivers";
import MoverCalendar from "@/pages/mover/MoverCalendar";
import { useTranslation } from "react-i18next";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Building2, Search, ArrowUpRight, ArrowLeft, RefreshCw, ShieldCheck, Truck, CircleDot, SlidersHorizontal } from "lucide-react";

type Participation = { reviewed: boolean; enabled: boolean; directAllocation: boolean; bidding: boolean; version: number };
type Partner = {
  id: string; companyName: string; isInternal: boolean; partnerStatus: string;
  serviceAreas: string[]; participation: Participation; companyId: string | null;
  participationAvailable?: boolean;
  eligibleDirectAllocation?: boolean; eligibleBidding?: boolean; companyActive?: boolean;
  classification?: string | null;
  operatingTimezone?: string | null; travelBufferMinutes?: number | null; turnaroundBufferMinutes?: number | null;
};
type DirectoryResponse = { partners: Partner[] };
type Commitments = { bids: { id: string; quoteId: string; status: string }[]; assignments: { id: string; quoteId: string; status: string }[]; services: { id: string; quoteId: string; status: string }[] };
type DetailResponse = { partner: Partner; commitments: Commitments; legacyProfileAccess?: boolean };

function useAccessScope() {
  const identity = useCurrentIdentity();
  const access = identity.data?.isImpersonated ? identity.data.operatorAccess : identity.data?.user;
  return JSON.stringify([identity.sessionId, identity.data?.user?.id, identity.data?.isImpersonated, access?.activePlatformRole, [...(access?.effectivePermissions || [])].sort()]);
}

function usePartnersDirectory() {
  const scope = useAccessScope();
  const key = ["/api/admin/operations/partners", scope] as const;
  const query = useQuery<DirectoryResponse>({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/admin/operations/partners", { signal, credentials: "include" });
      if (!res.ok) throw new Error(`${res.status}`);
      return res.json();
    },
    retry: false,
  });
  const client = useQueryClient();
  useEffect(() => () => {
    void client.cancelQueries({ queryKey: key });
    client.removeQueries({ queryKey: key });
  }, [client, scope]);
  return query;
}

const copy = {
  en: {
    eyebrow: "OPERATIONS / MOVERS", title: "Operations Movers", intro: "Manage which companies can receive new sourcing opportunities. Existing commitments stay intact.",
    search: "Search company or service area", all: "All Movers", active: "Enabled", inactive: "Disabled", internal: "Internal fleet", external: "External company", setup: "Setup needed",
    noResults: "No companies match this view.", back: "All Movers", loading: "Loading Mover directory", error: "Mover directory could not be loaded.", retry: "Try again",
    participation: "Sourcing participation", enabled: "Eligible for new sourcing", direct: "Direct allocation", bidding: "Bidding", internalFleet: "Internal fleet", save: "Save configuration", saving: "Saving…", cancel: "Discard changes",
    note: "These settings only restrict new sourcing. They do not cancel bids, assignments, or services already in progress.", setupNote: "Review these settings and save to record the first participation review. Internal fleet still requires real resources and Mover acceptance.",
    participationUnavailable: "Participation setup is unavailable for this partner. The optional participation schema is not configured, so these settings cannot be edited or saved. This is different from a partner awaiting its first review.",
    status: "Mover status", areas: "Service areas", profile: "Mover profile", documents: "Documents", history: "Status history", membership: "Company membership",
    commitments: "Commitment history", bids: "Bids", assignments: "Assignments", services: "Services", none: "No records yet.", quote: "Quote", statusLabel: "Status",
    saveError: "Configuration was not saved.", conflict: "Another administrator changed these settings. Reload this record before saving.", permissionHint: "Membership management requires the users permission.",
    updated: "Configuration saved", filter: "Filter by participation", allStates: "Every state", needsSetup: "Needs setup", enabledState: "Enabled", disabledState: "Disabled",
    companyInactive: "Company inactive",
  },
  es: {
    eyebrow: "OPERACIONES / MOVERS", title: "Movers de operaciones", intro: "Administra qué empresas pueden recibir nuevas oportunidades. Los compromisos existentes permanecen intactos.",
    search: "Buscar empresa o zona de servicio", all: "Todos los Movers", active: "Habilitados", inactive: "Deshabilitados", internal: "Flota interna", external: "Empresa externa", setup: "Configuración pendiente",
    noResults: "Ninguna empresa coincide con esta vista.", back: "Todos los Movers", loading: "Cargando directorio de Movers", error: "No se pudo cargar el directorio.", retry: "Intentar de nuevo",
    participation: "Participación en asignaciones", enabled: "Elegible para nuevas asignaciones", direct: "Asignación directa", bidding: "Cotización competitiva", internalFleet: "Flota interna", save: "Guardar configuración", saving: "Guardando…", cancel: "Descartar cambios",
    note: "Estos ajustes solo restringen nuevas asignaciones. No cancelan ofertas, asignaciones ni servicios en curso.", setupNote: "Revisa y guarda estos ajustes para registrar la primera revisión de participación. La flota interna también requiere recursos reales y aceptación del Mover.",
    participationUnavailable: "La configuración de participación no está disponible para este Mover. El esquema opcional de participación no está configurado, por lo que estos ajustes no se pueden editar ni guardar. Esto es distinto de un Mover que aún espera su primera revisión.",
    status: "Estado del Mover", areas: "Zonas de servicio", profile: "Perfil del Mover", documents: "Documentos", history: "Historial de estado", membership: "Membresía de empresa",
    commitments: "Historial de compromisos", bids: "Ofertas", assignments: "Asignaciones", services: "Servicios", none: "Aún no hay registros.", quote: "Cotización", statusLabel: "Estado",
    saveError: "No se guardó la configuración.", conflict: "Otro administrador modificó estos ajustes. Recarga este registro antes de guardar.", permissionHint: "La gestión de membresías requiere permiso de usuarios.",
    updated: "Configuración guardada", filter: "Filtrar por participación", allStates: "Todos los estados", needsSetup: "Pendiente", enabledState: "Habilitado", disabledState: "Deshabilitado",
    companyInactive: "Empresa inactiva",
  },
} as const;
type PartnerCopy = { [K in keyof typeof copy.en]: string };

function tagClass(tone: "green" | "amber" | "stone" | "blue") {
  return tone === "green" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : tone === "amber" ? "border-amber-200 bg-amber-50 text-amber-800" : tone === "blue" ? "border-sky-200 bg-sky-50 text-sky-800" : "border-stone-200 bg-stone-100 text-stone-700";
}

function PartnerBadges({ partner, text }: { partner: Partner; text: PartnerCopy }) {
  return <div className="flex flex-wrap gap-1.5">
    {partner.participationAvailable === false
      ? <Badge variant="outline" className={tagClass("stone")}>{text.participationUnavailable}</Badge>
      : !partner.participation.reviewed && <Badge variant="outline" className={tagClass("amber")}>{text.setup}</Badge>}
    <Badge variant="outline" className={tagClass(partner.isInternal ? "blue" : "stone")}>{partner.isInternal ? text.internal : text.external}</Badge>
    {partner.participation.reviewed && <Badge variant="outline" className={tagClass(partner.participation.enabled ? "green" : "stone")}>{partner.participation.enabled ? text.active : text.inactive}</Badge>}
    {(partner.eligibleDirectAllocation ?? partner.participation.directAllocation) && <Badge variant="outline" className={tagClass("green")}>{text.direct}</Badge>}
    {(partner.eligibleBidding ?? partner.participation.bidding) && <Badge variant="outline" className={tagClass("blue")}>{text.bidding}</Badge>}
    {partner.companyActive === false && <Badge variant="outline" className={tagClass("amber")}>{text.companyInactive}</Badge>}
  </div>;
}

function Directory() {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const text = es ? copy.es : copy.en;
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const directory = usePartnersDirectory();
  const partners = directory.isError ? [] : directory.data?.partners ?? [];
  const visible = useMemo(() => partners.filter((partner) => {
    const term = search.trim().toLocaleLowerCase();
    const matchesTerm = !term || `${partner.companyName} ${partner.serviceAreas.join(" ")}`.toLocaleLowerCase().includes(term);
    const matchesFilter = filter === "all" || (filter === "setup" ? partner.participationAvailable !== false && !partner.participation.reviewed : filter === "enabled" ? partner.participation.enabled : filter === "internal" ? partner.isInternal : filter === "external" ? !partner.isInternal : filter === "direct" ? partner.eligibleDirectAllocation : filter === "bidding" ? partner.eligibleBidding : partner.participation.reviewed && !partner.participation.enabled);
    return matchesTerm && matchesFilter;
  }), [partners, search, filter]);
  return <main className="mx-auto w-full max-w-7xl space-y-7">
    <header className="relative overflow-hidden rounded-3xl bg-[#243d39] px-6 py-8 text-[#f7f1e4] sm:px-9 sm:py-10">
      <div className="absolute -right-8 -top-16 h-64 w-64 rounded-full border border-[#f1c879]/20" />
      <div className="absolute -right-1 top-0 h-44 w-44 rounded-full border border-[#f1c879]/20" />
      <p className="mb-4 flex items-center gap-2 text-xs font-semibold uppercase tracking-[.2em] text-[#e5bd70]"><Truck className="h-4 w-4" />{text.eyebrow}</p>
      <h1 className="max-w-2xl text-3xl font-semibold tracking-tight sm:text-4xl">{text.title}</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-[#f7f1e4]/75 sm:text-base">{text.intro}</p>
      <div className="mt-7 flex items-center gap-2 text-sm text-[#f7f1e4]/80"><Building2 className="h-4 w-4 text-[#e5bd70]" />{directory.data ? `${partners.length} ${es ? "empresas registradas" : "companies in directory"}` : text.loading}</div>
    </header>
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="h-11 rounded-xl border-[#d8d2c4] bg-[#fbfaf6] pl-10" placeholder={text.search} value={search} onChange={(event) => setSearch(event.target.value)} /></div>
        <label className="flex h-11 items-center gap-2 rounded-xl border border-[#d8d2c4] bg-[#fbfaf6] px-3 text-xs font-medium text-muted-foreground"><SlidersHorizontal className="h-4 w-4" /><span className="sr-only">{text.filter}</span><PlatformSelect aria-label={text.filter} className="max-w-44 bg-transparent text-sm text-foreground outline-none" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">{text.allStates}</option><option value="setup">{text.needsSetup}</option><option value="enabled">{text.enabledState}</option><option value="disabled">{text.disabledState}</option><option value="internal">{text.internal}</option><option value="external">{text.external}</option><option value="direct">{text.direct}</option><option value="bidding">{text.bidding}</option></PlatformSelect></label>
      </div>
      {directory.isLoading && <div aria-label={text.loading} className="space-y-3">{[0,1,2].map((item) => <div key={item} className="h-24 animate-pulse rounded-2xl border bg-[#f4f1e8]" />)}</div>}
      {directory.isError && <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-900"><p>{text.error}</p><Button variant="outline" className="mt-3" onClick={() => void directory.refetch()}><RefreshCw className="mr-2 h-4 w-4" />{text.retry}</Button></div>}
      {!directory.isLoading && !directory.isError && visible.length === 0 && <div className="rounded-2xl border border-dashed border-[#c9c2b2] bg-[#f7f5ef] px-6 py-12 text-center"><Building2 className="mx-auto h-8 w-8 text-[#73837a]" /><p className="mt-3 text-sm text-muted-foreground">{text.noResults}</p></div>}
      <div className="space-y-3">{visible.map((partner, index) => <Link key={partner.id} href={`/admin/dashboard/partners/${encodeURIComponent(partner.id)}`} className="group block rounded-2xl border border-[#dfdbd0] bg-[#fbfaf6] p-4 transition-colors hover:border-[#9aab9f] hover:bg-white sm:p-5" style={{ animationDelay: `${index * 35}ms` }}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-start gap-3"><div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#e9eee8] text-[#436358]"><Building2 className="h-5 w-5" /></div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h2 className="truncate text-base font-semibold text-[#263b35]">{partner.companyName}</h2><PartnerBadges partner={partner} text={text} /></div><p className="mt-1 truncate text-sm text-muted-foreground">{partner.serviceAreas.length ? partner.serviceAreas.join(" · ") : "—"}</p></div></div>
          <ArrowUpRight className="hidden h-5 w-5 shrink-0 text-[#75877d] transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 sm:block" />
        </div>
      </Link>)}</div>
    </section>
  </main>;
}

function PartnerDetail() {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const text = es ? copy.es : copy.en;
  const [match, params] = useRoute("/admin/dashboard/partners/:partnerId");
  const id = match ? params?.partnerId : undefined;
  const [, setLocation] = useLocation();
  const scope = useAccessScope();
  const activeRecord = useRef({ id, scope });
  activeRecord.current = { id, scope };
  const saveController = useRef<AbortController | null>(null);
  const queryClient = useQueryClient();
  const resource = new URLSearchParams(useSearch()).get("resource");
  const key = ["/api/admin/operations/partners", id, scope] as const;
  const detail = useQuery<DetailResponse>({
    queryKey: key,
    enabled: !!id,
    retry: false,
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/admin/operations/partners/${encodeURIComponent(id!)}`, { signal, credentials: "include" });
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
  });
  const row = detail.data?.partner;
  const [draft, setDraft] = useState<Participation & { isInternal: boolean } | null>(null);
  const [conflict, setConflict] = useState(false);
  useEffect(() => {
    setDraft(null);
    setConflict(false);
  }, [id, scope]);
  useEffect(() => {
    if (row) setDraft({ ...row.participation, isInternal: row.isInternal });
  }, [row?.id, row?.participation.version]);
  useEffect(() => () => {
    if (id) {
      activeRecord.current = { id: undefined, scope: "retired" };
      saveController.current?.abort();
      saveController.current = null;
      void queryClient.cancelQueries({ queryKey: key });
      queryClient.removeQueries({ queryKey: key });
    }
  }, [id, scope, queryClient]);
  const mutation = useMutation({
    mutationFn: async ({ partnerId, scopeKey, data }: { partnerId: string; scopeKey: string; data: Participation & { isInternal: boolean } }) => {
      const controller = new AbortController();
      saveController.current = controller;
      const res = await fetch(`/api/admin/operations/partners/${encodeURIComponent(partnerId)}/participation`, {
        method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: data.enabled, directAllocation: data.directAllocation, bidding: data.bidding, isInternal: data.isInternal, version: data.version }),
        signal: controller.signal,
      });
      if (!res.ok) {
        if (res.status === 409) throw Object.assign(new Error(text.conflict), { conflict: true });
        throw new Error(`${text.saveError} (${res.status})`);
      }
      return { partner: await res.json() as Partner, partnerId, scopeKey };
    },
    onSuccess: ({ partner: updated, partnerId, scopeKey }) => {
      if (activeRecord.current.id !== partnerId || activeRecord.current.scope !== scopeKey) return;
      queryClient.setQueryData<DetailResponse>(key, (old) => old ? { ...old, partner: updated } : old);
      queryClient.setQueryData<DirectoryResponse>(["/api/admin/operations/partners", scopeKey], (old) => old ? { partners: old.partners.map((item) => item.id === updated.id ? updated : item) } : old);
      setDraft({ ...updated.participation, isInternal: updated.isInternal });
      setConflict(false);
    },
    onError: (error: Error & { conflict?: boolean }, variables) => {
      if (activeRecord.current.id === variables.partnerId && activeRecord.current.scope === variables.scopeKey && error.name !== "AbortError") setConflict(!!error.conflict);
    },
  });
  const permissions = useCurrentIdentity().data;
  const currentAccess = permissions?.isImpersonated ? permissions.operatorAccess : permissions?.user;
  const allowQuotes = currentAccess?.effectivePermissions?.includes("*") || currentAccess?.effectivePermissions?.includes("module:quotes");
  const allowUsers = currentAccess?.effectivePermissions?.includes("*") || currentAccess?.effectivePermissions?.includes("module:users");
  const commitRows = row ? [
    { title: text.bids, rows: detail.data?.commitments.bids || [] },
    { title: text.assignments, rows: detail.data?.commitments.assignments || [] },
    { title: text.services, rows: detail.data?.commitments.services || [] },
  ] : [];
  const cancel = () => setLocation("/admin/dashboard/partners");
  if (detail.isLoading) return <div className="mx-auto w-full max-w-5xl space-y-5"><div className="h-9 w-48 animate-pulse rounded bg-[#e9e6dd]" /><div className="h-64 animate-pulse rounded-3xl bg-[#e9e6dd]" /><div className="h-44 animate-pulse rounded-3xl bg-[#e9e6dd]" /></div>;
  if (detail.isError || !row || !draft) return <div className="mx-auto max-w-3xl rounded-3xl border border-[#dfdbd0] bg-[#fbfaf6] p-8"><p role="alert" className="text-[#754b3d]">{detail.isError ? text.error : (es ? "No se encontró este Mover." : "This Mover could not be found.")}</p><div className="mt-5 flex gap-3"><Button variant="outline" onClick={() => void detail.refetch()}>{text.retry}</Button><Button onClick={cancel}>{text.back}</Button></div></div>;
  const dirty = draft.enabled !== row.participation.enabled || draft.directAllocation !== row.participation.directAllocation || draft.bidding !== row.participation.bidding || draft.isInternal !== row.isInternal;
  const setDraftValue = (keyName: "enabled" | "directAllocation" | "bidding" | "isInternal", value: boolean) => setDraft((current) => current ? { ...current, [keyName]: value } : current);
  return <main className="mx-auto w-full max-w-6xl space-y-6">
    <Button variant="ghost" onClick={cancel} className="-ml-3 text-muted-foreground"><ArrowLeft className="mr-2 h-4 w-4" />{text.back}</Button>
    <header className="rounded-3xl border border-[#dfdbd0] bg-[#fbfaf6] p-5 sm:p-8">
      <p className="text-xs font-semibold uppercase tracking-[.18em] text-[#72837a]">{text.eyebrow}</p>
      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between"><div className="flex items-start gap-3"><div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#e9eee8] text-[#436358]"><Building2 /></div><div><h1 className="text-2xl font-semibold tracking-tight text-[#263b35] sm:text-3xl">{row.companyName}</h1><div className="mt-2"><PartnerBadges partner={row} text={text} /></div></div></div><div className="flex flex-wrap gap-2">
         {detail.data?.legacyProfileAccess === true && <Link className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm hover:bg-accent" href={`/admin/dashboard/movers/${encodeURIComponent(row.id)}`}>{text.profile}<ArrowUpRight className="h-3.5 w-3.5" /></Link>}
         <Link className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm hover:bg-accent" href={`/admin/dashboard/partner-documents?partner=${encodeURIComponent(row.id)}`}>{text.documents}<ArrowUpRight className="h-3.5 w-3.5" /></Link>
         {detail.data?.legacyProfileAccess === true && <Link className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm hover:bg-accent" href={`/admin/dashboard/movers/${encodeURIComponent(row.id)}#status-history`}>{text.history}<ArrowUpRight className="h-3.5 w-3.5" /></Link>}
         {allowUsers && row.companyId && <Link className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm hover:bg-accent" href={`/admin/dashboard/companies/${encodeURIComponent(row.companyId)}`}>{text.membership}<ArrowUpRight className="h-3.5 w-3.5" /></Link>}
      </div></div>
    </header>
    <nav aria-label={es ? "Recursos del Mover" : "Mover resources"} className="flex flex-wrap gap-2">
      {([["fleet", es ? "Flota" : "Fleet"], ["personnel", es ? "Personal" : "Personnel"], ["calendar", es ? "Disponibilidad efectiva" : "Effective availability"]] as const).map(([view, label]) => <Link key={view} href={`/admin/dashboard/partners/${encodeURIComponent(row.id)}?resource=${view}`} className="rounded-md border px-3 py-2 text-sm hover:bg-accent">{label}</Link>)}
    </nav>
    {resource && <section key={`${scope}:${row.id}:${resource}`} className="space-y-3 rounded-xl border p-4">
      <p className="text-sm text-muted-foreground">{es ? "Vista de los recursos existentes, solo lectura. No cambia la empresa activa ni los permisos de la cuenta." : "Read-only view of existing resources. Does not change the active company or account permissions."}</p>
      {resource === "fleet" && <PartnerFleetManager operationsView={{ company: row, scope }} />}
      {resource === "personnel" && <MoverDrivers operationsView={{ company: row, scope }} />}
      {resource === "calendar" && <MoverCalendar operationsView={{ company: row, scope }} />}
    </section>}
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(300px,.82fr)]">
      <Card className="overflow-hidden rounded-3xl border-[#dfdbd0] bg-[#fbfaf6]">
        <CardHeader className="border-b border-[#e9e5dc] px-5 py-5 sm:px-7"><div className="flex items-center gap-2 text-[#75877d]"><SlidersHorizontal className="h-4 w-4" /><span className="text-xs font-semibold uppercase tracking-[.15em]">{text.eyebrow}</span></div><CardTitle className="pt-1 text-xl text-[#263b35]">{text.participation}</CardTitle></CardHeader>
        <CardContent className="space-y-1 p-5 sm:p-7">
           {row.participationAvailable === false
             ? <p className="mb-4 rounded-xl border border-stone-200 bg-stone-100 p-3 text-sm text-stone-700">{text.participationUnavailable}</p>
             : !row.participation.reviewed && <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{text.setupNote}</p>}
          {([
            ["enabled", text.enabled],
            ["directAllocation", text.direct],
            ["bidding", text.bidding],
            ["isInternal", text.internalFleet],
            ] as ["enabled" | "directAllocation" | "bidding" | "isInternal", string][]).map(([field, label]) => <label key={field} className="flex min-h-14 items-center justify-between gap-4 border-b border-[#e9e5dc] py-3 last:border-0"><span className="text-sm font-medium text-[#354840]">{label}</span><Switch checked={draft[field]} disabled={row.participationAvailable === false || mutation.isPending} onCheckedChange={(checked) => setDraftValue(field, checked)} aria-label={label} /></label>)}
          <div className="mt-5 rounded-2xl bg-[#eef1eb] p-4 text-sm leading-6 text-[#495a50]"><ShieldCheck className="mr-2 inline h-4 w-4 text-[#597464]" />{text.note}</div>
          {conflict && <p role="alert" className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{text.conflict} <Button variant="link" className="h-auto p-0 text-amber-950 underline" onClick={() => void detail.refetch()}>{text.retry}</Button></p>}
          {mutation.isError && !conflict && <p role="alert" className="mt-4 text-sm text-destructive">{mutation.error.message || text.saveError}</p>}
        <div className="mt-5 flex flex-wrap justify-end gap-2"><Button variant="outline" disabled={row.participationAvailable === false || !dirty || mutation.isPending} onClick={() => setDraft({ ...row.participation, isInternal: row.isInternal })}>{text.cancel}</Button><Button disabled={row.participationAvailable === false || (!dirty && row.participation.reviewed) || conflict || mutation.isPending} onClick={() => mutation.mutate({ partnerId: id!, scopeKey: scope, data: draft })}>{mutation.isPending ? text.saving : text.save}</Button></div>
          {mutation.isSuccess && <p role="status" className="mt-3 text-right text-sm text-emerald-800">{text.updated}</p>}
        </CardContent>
      </Card>
      <Card className="rounded-3xl border-[#dfdbd0] bg-[#fbfaf6]">
        <CardHeader className="pb-3"><CardTitle className="text-lg text-[#263b35]">{text.status}</CardTitle></CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-center gap-3"><CircleDot className="h-4 w-4 text-[#75877d]" /><span className="text-sm capitalize">{row.partnerStatus || "—"}</span></div>
          <div><p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{text.areas}</p><div className="flex flex-wrap gap-2">{row.serviceAreas.length ? row.serviceAreas.map((area) => <Badge key={area} variant="outline" className="border-[#d8d2c4] bg-[#f4f1e8] font-normal">{area}</Badge>) : <span className="text-sm text-muted-foreground">—</span>}</div></div>
          <p className="text-xs text-muted-foreground">{!allowUsers && row.companyId ? text.permissionHint : row.companyId ? `${es ? "Empresa vinculada" : "Linked company"} · ${row.companyId}` : (es ? "Sin empresa vinculada" : "No linked company")}</p>
        </CardContent>
      </Card>
    </div>
    <section className="space-y-3">
      <div><p className="text-xs font-semibold uppercase tracking-[.16em] text-[#72837a]">{text.eyebrow}</p><h2 className="mt-1 text-xl font-semibold text-[#263b35]">{text.commitments}</h2></div>
      <div className="grid gap-3 md:grid-cols-3">{commitRows.map((group) => <Card key={group.title} className="rounded-2xl border-[#dfdbd0] bg-[#fbfaf6]"><CardHeader className="pb-2"><CardTitle className="text-base text-[#354840]">{group.title}</CardTitle></CardHeader><CardContent className="space-y-2">{group.rows.length ? group.rows.map((item) => <div key={item.id} className="flex items-center justify-between gap-3 border-t border-[#e9e5dc] py-2 text-sm"><span className="truncate text-muted-foreground">{allowQuotes ? <a className="underline underline-offset-2 hover:text-foreground" href={`/admin/dashboard/quotes/${encodeURIComponent(item.quoteId)}`}>{text.quote} · {item.quoteId}</a> : `${text.quote} · ${item.quoteId}`}</span><Badge variant="outline" className="shrink-0 font-normal">{item.status}</Badge></div>) : <p className="py-2 text-sm text-muted-foreground">{text.none}</p>}</CardContent></Card>)}</div>
    </section>
  </main>;
}

export default function AdminPartners() {
  const [detailMatch, params] = useRoute("/admin/dashboard/partners/:partnerId");
  const scope = useAccessScope();
  return detailMatch ? <PartnerDetail key={`${params?.partnerId}:${scope}`} /> : <Directory key={scope} />;
}

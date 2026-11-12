import { PlatformSelect } from "@/components/ui/platform-select";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, Search, Users, Shield, Plus, ChevronLeft, ChevronRight, RefreshCw, ArrowUpRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useSearch } from "wouter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { tabKeyboardNavigation } from "@/lib/tabKeyboard";
import { SuperAdminDelete } from "@/components/admin/SuperAdminDelete";
import { StaffAccessRequests } from "@/components/admin/StaffAccessRequests";
import { PlatformAdminInvitations } from "@/components/admin/PlatformAdminInvitations";
import { CreateMoverDialog } from "@/components/admin/CreateMoverDialog";
import { AccountIdentity } from "@/components/AccountIdentity";
import { normalizeCompanies, normalizeUsers, organizationRequest, useOrganizationQueries } from "@/lib/organization";
import type { OrganizationCompany } from "@/lib/organization";
import { accountIdentityLabel } from "@shared/accountIdentity";
import { DirectInternalAccess } from "@/components/admin/DirectInternalAccess";
import { UserActivityDates, userActivityHint } from "@/components/admin/UserActivityDates";

type WorkspaceTab = "companies" | "users" | "administration";
const pageSize = 12;
const displayName = (company: Partial<OrganizationCompany>) => company.name || company.companyName || "—";
const valueLabel = (value: string) => value.replaceAll("_", " ");
const paramsFor = (search: string) => new URLSearchParams(search);

export function AdminCompaniesUsers() {
  const { i18n } = useTranslation();
  const es = i18n.language.toLowerCase().startsWith("es");
  const [location, setLocation] = useLocation();
  const search = useSearch();
  const queryParams = useMemo(() => paramsFor(search), [search]);
  const identity = useCurrentIdentity();
  const [createOpen, setCreateOpen] = useState(false);
  const [createType, setCreateType] = useState<"client" | "partner">("partner");
  const staffAccess = useQuery<{ canReview: boolean }>({ queryKey: ["/api/staff-access/reviewer"], enabled: identity.isSuccess });
  const staffRequests = useQuery<{ requests: Array<{ status: string }> }>({
    queryKey: ["/api/admin/access-requests"],
    enabled: staffAccess.data?.canReview === true,
  });
  const access = identity.data as any;
  const principal = access?.isImpersonated ? access?.operatorAccess : access?.user;
  const permissions: string[] = principal?.effectivePermissions || [];
  const platformRoles: string[] = principal?.platformRoles || [];
  const isSuper = access?.isImpersonated !== true && principal?.activePlatformRole === "super_admin" && platformRoles.includes("super_admin");
  const canCompanies = isSuper || permissions.includes("*") || permissions.includes("module:companies");
  const canUsers = isSuper || permissions.includes("*") || permissions.includes("module:users");
  const canAdmin = isSuper || staffAccess.data?.canReview === true;
  const selectedTab = queryParams.get("tab") || (queryParams.get("profile") ? "users" : "companies");
  const tab: WorkspaceTab = ["companies", "users", "administration"].includes(selectedTab) ? selectedTab as WorkspaceTab : "companies";
  const stateKey = tab === "companies" ? "c" : "u";
  const textSearch = queryParams.get(`${stateKey}search`) || (tab === "users" ? queryParams.get("search") || "" : "");
  const status = queryParams.get(`${stateKey}status`) || "all";
  const companyKind = queryParams.get("ckind") || (selectedTab === "movers" ? "partner" : "all");
  const profile = queryParams.get("uprofile") || (tab === "users" ? queryParams.get("profile") : null) || "all";
  const membershipAccess = queryParams.get("uaccess") || "all";
  const companyFilter = queryParams.get("ucompany") || "all";
  const currentPage = Math.max(1, Number(queryParams.get(`${stateKey}page`) || "1") || 1);
  const [searchDraft, setSearchDraft] = useState(textSearch);
  useEffect(() => setSearchDraft(textSearch), [textSearch]);

  const writeParams = (updates: Record<string, string | null>, replace = true) => {
    const next = new URLSearchParams(search);
    Object.entries(updates).forEach(([key, value]) => value ? next.set(key, value) : next.delete(key));
    const suffix = next.toString();
    setLocation(`${location.split("?")[0]}${suffix ? `?${suffix}` : ""}`, { replace });
  };
  const changeTab = (next: WorkspaceTab) => writeParams({ tab: next }, false);
  const setFilter = (key: string, value: string) => writeParams({ [key]: value === "all" ? null : value, [`${stateKey}page`]: null });
  const updateSearch = (value: string) => {
    setSearchDraft(value);
    writeParams({ [`${stateKey}search`]: value || null, search: null, [`${stateKey}page`]: null });
  };
  useEffect(() => {
    const next = new URLSearchParams(search);
    let changed = false;
    if (next.get("tab") === "movers") {
      next.set("tab", "companies");
      if (!next.has("ckind")) next.set("ckind", "partner");
      changed = true;
    }
    if (next.has("profile")) {
      const legacyProfile = next.get("profile") || "";
      if (!next.has("uprofile")) next.set("uprofile", legacyProfile);
      if (!next.has("tab")) next.set("tab", legacyProfile === "admin" ? "administration" : "users");
      next.delete("profile");
      changed = true;
    }
    if (next.has("search")) {
      const legacyTab = next.get("tab") || (next.has("profile") ? "users" : "companies");
      const searchKey = legacyTab === "users" || legacyTab === "administration" || legacyTab === "movers" && next.has("profile") ? "usearch" : "csearch";
      if (!next.has(searchKey)) next.set(searchKey, next.get("search") || "");
      next.delete("search");
      changed = true;
    }
    if (changed) setLocation(`${location.split("?")[0]}?${next.toString()}`, { replace: true });
  }, [search, location, setLocation]);
  const queryState = useOrganizationQueries(tab === "companies" ? textSearch : "", { companies: identity.isSuccess && canCompanies, users: identity.isSuccess && canUsers });
  const reconciliation = useQuery<any>({
    queryKey: ["/api/admin/organization/reconciliation"],
    enabled: identity.isSuccess && canCompanies,
    queryFn: async () => organizationRequest("/api/admin/organization/reconciliation"),
  });
  const companies = normalizeCompanies(queryState.companies.data);
  const users = normalizeUsers(queryState.users.data);
  const companyRows = companies.filter(company => {
    const typeOk = companyKind === "all" || companyKind === "client"
      ? companyKind === "all" || ["client", "both"].includes(company.classification || "client")
      : ["partner", "both"].includes(company.classification || "client");
    const companyStatus = company.status || (company.isActive === false ? "suspended" : "active");
    const haystack = `${displayName(company)} ${company.id} ${company.accountSearch || ""} ${company.owner?.fullName || ""} ${company.owner?.email || ""}`.toLowerCase();
    return typeOk && (status === "all" || companyStatus === status) && (!textSearch || haystack.includes(textSearch.toLowerCase()));
  });
  const userRows = users.filter(user => {
    const memberships = user.memberships || [];
    const profiles = user.profiles || (user.userType ? [user.userType] : []);
    const name = accountIdentityLabel(user, es);
    const haystack = `${name} ${user.id} ${user.email || ""} ${user.intakeEmail || ""} ${memberships.map(item => displayName(item.company || {})).join(" ")}`.toLowerCase();
    const userStatus = user.status || "active";
    const pending = memberships.some(item => item.membership?.status === "invited" || !!item.membership?.invitedEmail);
    const matchesProfile = profile === "all" || (profile === "client" && (profiles.includes("client") || memberships.some(item => ["client", "both"].includes(item.company?.classification || "")))) ||
      (profile === "mover" && profiles.includes("mover")) ||
      (profile === "admin" && (profiles.includes("admin") || user.roles?.some(role => role.role === "admin") || (isSuper && (user.platformRoles || []).length > 0)));
    const accessOk = membershipAccess === "all" ||
      (membershipAccess === "pending" ? pending :
      membershipAccess === "member" ? memberships.some(item => item.membership?.status === "active") :
      membershipAccess === "suspended" ? memberships.some(item => item.membership?.status === "suspended") :
      memberships.length === 0);
    const companyOk = companyFilter === "all" || memberships.some(item => item.company?.id === companyFilter);
    return matchesProfile && accessOk && companyOk && (status === "all" || userStatus === status) && (!textSearch || haystack.includes(textSearch.toLowerCase()));
  });
  const linkedCompanies = Array.from(new Map(users.flatMap(user => (user.memberships || []).map(item => item.company).filter(Boolean)).map(company => [company!.id, company!])).values());
  const staffRows = isSuper ? users.filter(user =>
    (user.profiles || (user.userType ? [user.userType] : [])).includes("admin") ||
    (user.platformRoles || user.roles?.map(role => role.role) || []).length > 0,
  ) : [];
  const profileBadges = (user: any) => {
    const badges = new Set<string>(user.profiles || (user.userType ? [user.userType] : []));
    (user.roles || []).forEach((role: { role: string }) => { if (["client", "admin"].includes(role.role)) badges.add(role.role); });
    return Array.from(badges).filter(profile => profile !== "admin" || isSuper || user.userType === "admin" || user.profiles?.includes("admin") || user.roles?.some((role: { role: string }) => role.role === "admin"));
  };
  const rows = tab === "companies" ? companyRows : userRows;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(currentPage, pageCount);
  const visibleRows = rows.slice((page - 1) * pageSize, page * pageSize);
  const changePage = (value: number) => writeParams({ [`${stateKey}page`]: value <= 1 ? null : String(value) });
  const classification = (value?: string) => value === "both" ? (es ? "Cliente + Mover" : "Client + Mover") : value === "partner" ? "Mover" : (es ? "Cliente" : "Client");
  const statusText = (value?: string) => value === "suspended" || value === "inactive" ? (es ? "Suspendida" : "Suspended") : (es ? "Activa" : "Active");
  const directoryTitle = tab === "companies" ? (es ? "Empresas" : "Companies") : tab === "users" ? (es ? "Usuarios" : "Users") : (es ? "Administración" : "Administration");
  const diagnosticGroups = [
    ["missingGeneralizedCompanies", es ? "Empresas canónicas ausentes" : "Missing canonical companies"],
    ["missingGeneralizedMemberships", es ? "Membresías canónicas ausentes" : "Missing canonical memberships"],
    ["missingLegacyMemberships", es ? "Membresías heredadas ausentes" : "Missing legacy memberships"],
    ["ambiguousCompanies", es ? "Empresas ambiguas" : "Ambiguous companies"],
    ["ownerConflicts", es ? "Conflictos de propiedad" : "Owner conflicts"],
    ["orphanedRelationships", es ? "Relaciones huérfanas" : "Orphaned relationships"],
    ["pendingInvitations", es ? "Invitaciones pendientes" : "Pending invitations"],
  ] as const;
  const loading = tab === "companies" ? queryState.companies.isLoading : queryState.users.isLoading;
  const errored = tab === "companies" ? queryState.companies.isError : queryState.users.isError;
  const refetch = tab === "companies" ? queryState.companies.refetch : queryState.users.refetch;
  const openCreation = (kind: "client" | "partner") => { setCreateType(kind); setCreateOpen(true); };

  return <main className="min-w-0 space-y-6">
    <header className="relative overflow-hidden rounded-2xl border border-[color-mix(in_srgb,var(--usg-orange)_24%,var(--usg-border))] bg-[linear-gradient(120deg,color-mix(in_srgb,var(--usg-orange)_10%,var(--usg-paper)),var(--usg-paper)_58%,color-mix(in_srgb,var(--usg-purple)_8%,var(--usg-paper)))] p-5 sm:p-8">
      <div className="absolute -right-10 -top-16 h-48 w-48 rounded-full border-[28px] border-[color-mix(in_srgb,var(--usg-orange)_10%,transparent)]" aria-hidden="true" />
      <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[var(--usg-purple)]">{es ? "Espacio de administración" : "Administration workspace"}</p>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div><h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{es ? "Empresas y personas" : "Companies & people"}</h1><p className="mt-2 max-w-2xl text-sm text-muted-foreground">{es ? "Una vista confiable de las organizaciones, las cuentas y quién puede acceder a cada espacio." : "One dependable view of organizations, accounts, and who can access each workspace."}</p></div>
        <div className="flex gap-2 text-sm"><span className="rounded-lg bg-background/80 px-3 py-2"><b>{companies.length}</b> {es ? "empresas" : "companies"}</span><span className="rounded-lg bg-background/80 px-3 py-2"><b>{users.length}</b> {es ? "personas" : "people"}</span></div>
      </div>
    </header>
    <nav className="flex flex-wrap gap-2 border-b pb-3" role="tablist" onKeyDown={tabKeyboardNavigation} aria-label={es ? "Secciones de administración" : "Administration sections"}>
      {canCompanies && <Button role="tab" tabIndex={tab === "companies" ? 0 : -1} aria-selected={tab === "companies"} variant={tab === "companies" ? "default" : "ghost"} onClick={() => changeTab("companies")}><Building2 className="mr-2 h-4 w-4" />{es ? "Empresas" : "Companies"}</Button>}
      {canUsers && <Button role="tab" tabIndex={tab === "users" ? 0 : -1} aria-selected={tab === "users"} variant={tab === "users" ? "default" : "ghost"} onClick={() => changeTab("users")}><Users className="mr-2 h-4 w-4" />{es ? "Usuarios" : "Users"}</Button>}
      {canAdmin && <Button role="tab" tabIndex={tab === "administration" ? 0 : -1} aria-selected={tab === "administration"} onClick={() => changeTab("administration")} variant={tab === "administration" ? "default" : "ghost"}><Shield className="mr-2 h-4 w-4" />{es ? "Administración" : "Administration"}{staffAccess.data?.canReview && <Badge variant="secondary" className="ml-2">{staffRequests.data?.requests.filter(request => request.status === "pending").length ?? "—"}</Badge>}</Button>}
    </nav>
    {staffAccess.isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/60 bg-amber-50/60 px-4 py-3 text-sm text-amber-950"><span>{es ? "No se pudo comprobar el acceso a Administración." : "Administration access could not be verified."}</span><Button variant="outline" size="sm" onClick={() => void staffAccess.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div>}

    {tab === "administration" ? <div className="space-y-5">
      <div><h2 className="text-xl font-semibold">{es ? "Acceso interno" : "Internal access"}</h2><p className="text-sm text-muted-foreground">{es ? "Las funciones de plataforma son independientes de los roles de empresa." : "Platform authority is separate from company membership."}</p></div>
      {staffAccess.isError && <div role="alert" className="rounded-lg border p-4 text-sm">{es ? "No se pudo comprobar el acceso administrativo." : "Could not verify administration access."}<Button className="ml-3" variant="outline" size="sm" onClick={() => void staffAccess.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div>}
      {canAdmin ? <StaffAccessRequests /> : <Card><CardContent className="py-8 text-sm text-muted-foreground">{es ? "No tienes permiso para consultar el acceso del personal." : "You do not have permission to view staff access."}</CardContent></Card>}
      {isSuper && <><DirectInternalAccess initialSearch={queryParams.get("grantSearch") || ""} /><PlatformAdminInvitations /><Card><CardHeader><CardTitle>{es ? "Miembros del personal" : "Staff members"}</CardTitle></CardHeader><CardContent className="space-y-3"><p className="text-sm text-muted-foreground">{es ? "Los roles internos se administran en el registro de persona. Las membresías de empresa no conceden acceso de plataforma." : "Internal roles are managed on the person record. Company memberships do not grant platform access."}</p>{staffRows.length ? staffRows.map(person => <div key={person.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"><div className="min-w-0"><AccountIdentity account={person} /><p className="mt-1 text-xs text-muted-foreground">{(person.platformRoles || []).map(valueLabel).join(" · ") || (es ? "Rol interno asignado" : "Internal role assigned")}</p></div><Button variant="outline" size="sm" onClick={() => setLocation(`/admin/dashboard/users/${person.id}?returnTo=${encodeURIComponent(location + (search ? `?${search}` : ""))}`)}>{es ? "Abrir persona" : "Open person"} <ArrowUpRight className="ml-2 h-3 w-3" /></Button></div>) : <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{es ? "No hay miembros del personal disponibles." : "No staff members available."}</p>}</CardContent></Card></>}
    </div> : <>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" /><Input value={searchDraft} onChange={event => updateSearch(event.target.value)} aria-label={es ? "Buscar" : "Search"} placeholder={es ? "Buscar por nombre, correo o empresa" : "Search name, email, or company"} className="pl-9" /></div>
          {tab === "companies" && canCompanies && <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => openCreation("client")}><Plus className="mr-2 h-4 w-4" />{es ? "Crear cliente" : "Create client"}</Button><Button onClick={() => openCreation("partner")}><Plus className="mr-2 h-4 w-4" />{es ? "Crear Mover" : "Create Mover"}</Button></div>}
        </div>
      <div className="flex flex-wrap gap-2">
          <label className="sr-only" htmlFor="org-status">{es ? "Estado" : "Status"}</label><PlatformSelect id="org-status" className="h-10 rounded-md border bg-background px-3 text-sm" value={status} onChange={event => setFilter(`${stateKey}status`, event.target.value)}><option value="all">{es ? "Todos los estados" : "All statuses"}</option><option value="active">{es ? "Activas" : "Active"}</option><option value="suspended">{es ? "Suspendidas" : "Suspended"}</option><option value="inactive">{es ? "Inactivas" : "Inactive"}</option></PlatformSelect>
          {tab === "companies" ? <><label className="sr-only" htmlFor="company-kind">{es ? "Tipo" : "Type"}</label><PlatformSelect id="company-kind" className="h-10 rounded-md border bg-background px-3 text-sm" value={companyKind} onChange={event => setFilter("ckind", event.target.value)}><option value="all">{es ? "Todas las empresas" : "All companies"}</option><option value="client">{es ? "Clientes" : "Clients"}</option><option value="partner">Movers</option></PlatformSelect></> : <>
            <label className="sr-only" htmlFor="user-profile">{es ? "Perfil" : "Profile"}</label><PlatformSelect id="user-profile" className="h-10 rounded-md border bg-background px-3 text-sm" value={profile} onChange={event => writeParams({ uprofile: event.target.value === "all" ? null : event.target.value, profile: null, upage: null })}><option value="all">{es ? "Todos los perfiles" : "All profiles"}</option><option value="client">{es ? "Cliente" : "Client"}</option><option value="mover">Socio</option><option value="admin">{es ? "Administrador" : "Administrator"}</option></PlatformSelect>
            <label className="sr-only" htmlFor="user-access">{es ? "Acceso de empresa" : "Company access"}</label><PlatformSelect id="user-access" className="h-10 rounded-md border bg-background px-3 text-sm" value={membershipAccess} onChange={event => setFilter("uaccess", event.target.value)}><option value="all">{es ? "Todo acceso" : "All access"}</option><option value="member">{es ? "Con membresía activa" : "Active membership"}</option><option value="suspended">{es ? "Membresías suspendidas" : "Suspended memberships"}</option><option value="pending">{es ? "Invitaciones pendientes" : "Pending invitations"}</option><option value="none">{es ? "Sin empresa" : "No company"}</option></PlatformSelect>
            <label className="sr-only" htmlFor="user-company">{es ? "Empresa" : "Company"}</label><PlatformSelect id="user-company" className="h-10 max-w-full rounded-md border bg-background px-3 text-sm" value={companyFilter} onChange={event => setFilter("ucompany", event.target.value)}><option value="all">{es ? "Todas las empresas" : "All companies"}</option>{linkedCompanies.map(company => <option key={company.id} value={company.id}>{displayName(company)}</option>)}</PlatformSelect>
          </>}
        </div>
      </div>
      {!canCompanies && tab === "companies" ? <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">{es ? "Tu rol activo no tiene acceso a Empresas." : "Your active role does not have access to Companies."}</CardContent></Card> : !canUsers && tab === "users" ? <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">{es ? "Tu rol activo no tiene acceso a Usuarios." : "Your active role does not have access to Users."}</CardContent></Card> : <Card className="overflow-hidden">
        <CardHeader className="flex flex-row flex-wrap items-end justify-between gap-3 border-b bg-muted/20"><div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">{es ? "Directorio" : "Directory"}</p><CardTitle className="mt-1 text-xl">{directoryTitle}<span className="ml-2 text-sm font-normal text-muted-foreground">{rows.length}</span></CardTitle></div><p className="text-sm text-muted-foreground">{tab === "companies" ? (es ? "Una empresa puede tener capacidad de cliente, Mover o ambas." : "A company may support client, Mover, or both capabilities.") : (es ? "Cada ID conserva sus perfiles e historial. Los contactos de captura no verifican una cuenta." : "Each ID retains its profiles and history. Intake contacts do not verify an account.")}</p></CardHeader>
        <CardContent className="space-y-3 p-3 sm:p-5">
          {tab === "users" && <p className="text-xs text-muted-foreground">{userActivityHint(es)}</p>}
          {loading ? <div role="status" className="space-y-3 py-3">{[0,1,2].map(item => <div key={item} className="h-20 animate-pulse rounded-xl bg-muted" />)}</div> :
            errored ? <div role="alert" className="rounded-xl border border-destructive/25 p-8 text-center"><p>{es ? "No se pudieron cargar los registros." : "Records could not be loaded."}</p><Button className="mt-3" variant="outline" onClick={() => void refetch()}><RefreshCw className="mr-2 h-4 w-4" />{es ? "Reintentar" : "Retry"}</Button></div> :
            !visibleRows.length ? <div className="rounded-xl border border-dashed px-5 py-14 text-center"><Building2 className="mx-auto mb-3 h-7 w-7 text-muted-foreground" /><p className="font-medium">{es ? "No hay resultados para estos filtros" : "No results for these filters"}</p><p className="mt-1 text-sm text-muted-foreground">{es ? "Prueba otra búsqueda o cambia los filtros." : "Try another search or adjust your filters."}</p></div> :
            visibleRows.map((record: any) => tab === "companies" ? <article key={record.id} className="flex min-w-0 flex-col gap-4 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 gap-3"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[color-mix(in_srgb,var(--usg-orange)_13%,var(--usg-paper))] text-[var(--usg-orange)]"><Building2 className="h-5 w-5" /></span><div className="min-w-0"><a href={`/admin/dashboard/companies/${record.id}?returnTo=${encodeURIComponent(location + (search ? `?${search}` : ""))}`} className="break-words font-semibold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{displayName(record)}</a><p className="mt-1 break-all text-xs text-muted-foreground">{record.memberCount ?? 0} {es ? "miembros" : "members"} · {record.id}</p><div className="mt-2 flex flex-wrap items-center gap-2 text-sm"><span className="text-muted-foreground">{es ? "Propietario" : "Owner"}</span><AccountIdentity account={record.owner} /></div></div></div>
              <div className="flex flex-wrap items-center gap-2 sm:justify-end"><Badge variant="outline">{classification(record.classification)}</Badge><Badge variant={record.isActive === false || record.status === "suspended" ? "secondary" : "default"}>{statusText(record.status || (record.isActive === false ? "suspended" : "active"))}</Badge><SuperAdminDelete kind="companies" id={record.id} compact /></div>
            </article> : <article key={record.id} className="flex min-w-0 flex-col gap-4 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0"><a href={`/admin/dashboard/users/${record.id}?returnTo=${encodeURIComponent(location + (search ? `?${search}` : ""))}`} className="break-words font-semibold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><AccountIdentity account={record} identityState={record.clientAccessState || "review"} intakeEmail={record.intakeEmail} accountEmailConflict={record.accountEmailConflict} /></a><p className="mt-1 break-all text-xs text-muted-foreground">ID: {record.id} · {record.memberships?.length || 0} {es ? "relaciones" : "relationships"}</p><div className="mt-2 flex flex-wrap gap-1">{profileBadges(record).map((item: string) => <Badge key={item} variant="outline">{item === "client" ? (es ? "Cliente" : "Client") : item === "mover" ? "Socio" : (es ? "Administrador" : "Administrator")}</Badge>)}{isSuper && (record.platformRoles || []).map((item: string) => <Badge key={item} variant="secondary">{valueLabel(item)}</Badge>)}{record.memberships?.slice(0, 3).map((membership: any, index: number) => <Badge key={membership.membership?.id || index} variant="outline">{displayName(membership.company || {})}</Badge>)}</div></div>
              <div className="min-w-0 sm:ml-auto"><UserActivityDates createdAt={record.createdAt} lastActiveAt={record.lastActiveAt} /></div>
              <div className="flex flex-wrap items-center gap-2"><Badge variant={record.status === "suspended" ? "secondary" : "default"}>{statusText(record.status)}</Badge><SuperAdminDelete kind="users" id={record.id} compact /></div>
            </article>)}
          {!loading && !errored && rows.length > pageSize && <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4"><span className="text-sm text-muted-foreground">{es ? `Página ${page} de ${pageCount}` : `Page ${page} of ${pageCount}`}</span><div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" disabled={page <= 1} onClick={() => changePage(page - 1)}><ChevronLeft className="mr-1 h-4 w-4" />{es ? "Anterior" : "Previous"}</Button><Button variant="outline" size="sm" disabled={page >= pageCount} onClick={() => changePage(page + 1)}>{es ? "Siguiente" : "Next"}<ChevronRight className="ml-1 h-4 w-4" /></Button></div></div>}
        </CardContent>
      </Card>}
      {tab === "companies" && canCompanies && <details className="rounded-xl border bg-muted/10">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{es ? "Diagnósticos de empresa · solo lectura" : "Company diagnostics · read only"}</summary>
        <div className="space-y-3 border-t p-4 text-sm">
          <p className="text-muted-foreground">{es ? "Informe técnico para operadores. No modifica datos." : "Technical report for operators. This report does not change data."}</p>
          {reconciliation.isLoading ? <div role="status" className="h-8 animate-pulse rounded bg-muted" /> : reconciliation.isError ?
            <div role="alert" className="flex flex-wrap items-center gap-3"><span>{es ? "No se pudo cargar el informe." : "The report could not be loaded."}</span><Button size="sm" variant="outline" onClick={() => void reconciliation.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div> :
            <><div className="flex flex-wrap gap-4 text-muted-foreground"><span>{es ? "Paridad" : "Parity"}: <b className="text-foreground">{reconciliation.data?.parity || "—"}</b></span><span>{es ? "Empresas heredadas" : "Legacy companies"}: <b className="text-foreground">{reconciliation.data?.legacyCompanies ?? "—"}</b></span><span>{es ? "Empresas canónicas" : "Canonical companies"}: <b className="text-foreground">{reconciliation.data?.generalizedCompanies ?? "—"}</b></span></div>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{diagnosticGroups.map(([key, title]) => <div key={key} className="rounded-md border px-3 py-2 text-muted-foreground">{title}<strong className="ml-2 text-foreground">{reconciliation.data?.[key]?.length ?? 0}</strong></div>)}</div>
              {reconciliation.data?.generatedAt && <p className="text-xs text-muted-foreground">{es ? "Generado" : "Generated"} · {new Date(reconciliation.data.generatedAt).toLocaleString(es ? "es-MX" : "en-US")}</p>}
              {diagnosticGroups.map(([key, title]) => {
                const problems: Array<Record<string, any>> = reconciliation.data?.[key] || [];
                return problems.length ? <section key={key} className="space-y-2 border-t pt-3"><h3 className="font-medium">{title} <Badge variant="secondary">{problems.length}</Badge></h3>{problems.map((problem, index) => {
                  const companyId = problem.companyId || problem.organizationId || problem.id || problem.legacyCompanyId;
                  const userId = problem.userId || problem.accountId;
                  const membershipId = problem.membershipId || problem.relationshipId;
                  return <div key={`${companyId || "record"}-${membershipId || index}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"><div className="min-w-0 break-words"><p>{problem.reason || problem.message || (es ? "Registro relacionado" : "Related record")}</p><p className="mt-1 text-xs text-muted-foreground">{[companyId && `Empresa: ${companyId}`, userId && `Usuario: ${userId}`, membershipId && `Membresía: ${membershipId}`].filter(Boolean).join(" · ") || (es ? "Identificador no disponible" : "Identifier unavailable")}</p></div><span className="flex gap-2">{canCompanies && companyId && <Button size="sm" variant="outline" onClick={() => setLocation(`/admin/dashboard/companies/${companyId}?returnTo=${encodeURIComponent(location + (search ? `?${search}` : ""))}${membershipId ? `#membership-${membershipId}` : ""}`)}>{es ? "Ver empresa" : "View company"}</Button>}{canUsers && userId && <Button size="sm" variant="outline" onClick={() => setLocation(`/admin/dashboard/users/${userId}?returnTo=${encodeURIComponent(location + (search ? `?${search}` : ""))}${membershipId ? `#membership-${membershipId}` : ""}`)}>{es ? "Ver usuario" : "View user"}</Button>}</span></div>;
                })}</section> : null;
              })}
              {!diagnosticGroups.some(([key]) => (reconciliation.data?.[key] || []).length) && <p className="text-muted-foreground">{es ? "Sin hallazgos reportados." : "No reported findings."}</p>}
            </>}
        </div>
      </details>}
    </>}
    <CreateMoverDialog open={createOpen} classification={createType} onOpenChange={setCreateOpen} />
  </main>;
}

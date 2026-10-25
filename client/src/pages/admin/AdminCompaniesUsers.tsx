import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, Eye, Search, Shield, Users, RefreshCw, ClipboardCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useSearch } from "wouter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import {
  normalizeCompanies, normalizeUsers, OrganizationCompany, OrganizationUser,
  useCreateOrganization, useInviteOrganizationUser, useOrganizationQueries,
} from "@/lib/organization";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { SuperAdminDelete } from "@/components/admin/SuperAdminDelete";
import { StaffAccessRequests } from "@/components/admin/StaffAccessRequests";
import { PlatformAdminInvitations } from "@/components/admin/PlatformAdminInvitations";
import { AccountIdentity } from "@/components/AccountIdentity";
import { accountIdentityLabel } from "@shared/accountIdentity";

const PAGE_SIZE = 10;
const contactEmail = (u: OrganizationUser) => u.email || (u.clientAccessState === "review" ? u.intakeEmail : null);
const contactPhone = (u: OrganizationUser) => u.phone || (u.clientAccessState === "review" ? u.intakePhone : null);
const display = (u: OrganizationUser) => u.fullName || [u.firstName, u.lastName].filter(Boolean).join(" ") || contactEmail(u) || "—";
const companyName = (c: Partial<OrganizationCompany>) => c.name || c.companyName || "—";
const selectClass = "h-10 rounded-md border bg-background px-3 text-sm";
const clientAccessLabels: Record<string, { es: string; en: string; className: string }> = {
  unclaimed: { es: "Sin reclamar", en: "Unclaimed", className: "bg-amber-100 text-amber-800" },
  claimed: { es: "Reclamado", en: "Claimed", className: "bg-sky-100 text-sky-800" },
  review: { es: "En revisión", en: "Under review", className: "bg-orange-100 text-orange-800" },
  verified: { es: "Verificado", en: "Verified", className: "bg-emerald-100 text-emerald-800" },
};

export function AdminCompaniesUsers() {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const [location, setLocation] = useLocation();
  const search = useSearch();
  const currentView = `${location}?${search}`;
  const { toast } = useToast();
  const initialUserView = currentView.includes("tab=users") || currentView.includes("profile=admin") || currentView.includes("profile=mover");
  const [tab, setTab] = useState<"companies" | "users" | "movers">(initialUserView ? "users" : "companies");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({ status: "all", profile: "all", platformRole: "all", classification: "all", membershipRole: "all", invitation: "all" });
  const [createOpen, setCreateOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [name, setName] = useState(""); const [kind, setKind] = useState("client"); const [ownerUserId, setOwnerUserId] = useState("");
  const [ownerSearch, setOwnerSearch] = useState("");
  const [email, setEmail] = useState(""); const [memberRole, setMemberRole] = useState("member"); const [selectedCompanies, setSelectedCompanies] = useState<string[]>([]);
  const [inviteLinks, setInviteLinks] = useState<string[]>([]);
  const [inviteResult, setInviteResult] = useState<{ email: string; user: OrganizationUser | null; companyIds: string[] } | null>(null);
  const active = useCurrentIdentity();
  const activeUser = active.data?.user;
  const permissions = active.data?.operatorAccess?.effectivePermissions || activeUser?.effectivePermissions || [];
  const superAdmin = permissions.includes("*") || active.data?.operatorAccess?.platformRoles?.includes("super_admin") || activeUser?.platformRoles?.includes("super_admin") || false;
  const canManageCompanies = superAdmin || permissions.includes("module:companies");
  const canManageUsers = superAdmin || permissions.includes("module:users");
  const canManageInvite = canManageCompanies && canManageUsers;
  const { companies, users } = useOrganizationQueries(query, {
    companies: active.isSuccess && canManageCompanies,
    users: active.isSuccess && canManageUsers,
  });
  const reconciliation = useQuery<any>({
    queryKey: ["/api/admin/organization/reconciliation"],
    enabled: active.isSuccess && canManageCompanies,
    queryFn: async () => {
      const response = await fetch("/api/admin/organization/reconciliation", { credentials: "include" });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || "Could not load reconciliation report");
      return response.json();
    },
  });
  const create = useCreateOrganization();
  const invite = useInviteOrganizationUser();
  const companyList = normalizeCompanies(companies.data).filter(c =>
    (!query.trim() || `${companyName(c)} ${c.id} ${c.accountSearch || ""}`.toLowerCase().includes(query.trim().toLowerCase())) &&
    (filters.classification === "all" || (c.classification || "client") === filters.classification) &&
    (filters.status === "all" || (c.status || (c.isActive === false ? "inactive" : "active")) === filters.status));
  const userList = normalizeUsers(users.data).filter(u => {
    const memberships = u.memberships || [];
    const roles = (u.platformRoles || u.roles?.map(r => r.role) || []);
    const profiles = u.profiles || (u.userType ? [u.userType] : []);
    const invitation = memberships.some(m => m.membership?.status === "invited" || (!m.membership?.status && !!m.membership?.invitedEmail)) ? "invited" : "none";
    const haystack = `${display(u)} ${contactEmail(u) || ""} ${contactPhone(u) || ""} ${memberships.map(m => companyName(m.company || {})).join(" ")}`.toLowerCase();
    return (!query.trim() || haystack.includes(query.trim().toLowerCase())) &&
      (filters.status === "all" || (u.status || "active") === filters.status) &&
      (filters.profile === "all" || profiles.includes(filters.profile)) &&
      (filters.platformRole === "all" || roles.includes(filters.platformRole)) &&
      (filters.membershipRole === "all" || memberships.some(m => m.membership?.role === filters.membershipRole)) &&
      (filters.invitation === "all" || invitation === filters.invitation);
  });
  const moverList = companyList.filter(company => ["partner", "both"].includes(company.classification || "client"));
  const clientCompanyList = companyList.filter(company => ["client", "both"].includes(company.classification || "client"));
  const rows = tab === "companies" ? clientCompanyList : tab === "movers" ? moverList : userList;
  const paged = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  useEffect(() => { if (page > pages) setPage(pages); }, [page, pages]);
  const setFilter = (key: keyof typeof filters, value: string) => { setPage(1); setFilters(current => ({ ...current, [key]: value })); };
  const reset = () => { setQuery(""); setPage(1); setFilters({ status: "all", profile: "all", platformRole: "all", classification: "all", membershipRole: "all", invitation: "all" }); };
  const label = (value: string) => value.replaceAll("_", " ");
  const classificationLabel = (value: string) => value === "both" ? (es ? "Cliente y Mover" : "Client & Mover") : value === "partner" ? "Mover" : (es ? "Cliente" : "Client");
  useEffect(() => {
    if (currentView.includes("profile=admin")) {
      setTab("users");
      setFilters(current => ({ ...current, profile: "admin" }));
    } else if (currentView.includes("profile=mover")) {
      setTab("users");
      setFilters(current => ({ ...current, profile: "mover" }));
    } else if (currentView.includes("tab=movers")) {
      setTab("movers");
    } else if (currentView.includes("tab=users")) {
      setTab("users");
    }
  }, [currentView]);
  useEffect(() => {
    if (!active.isSuccess) return;
    if (tab === "companies" && !canManageCompanies && canManageUsers) setTab("users");
    if (tab === "users" && !canManageUsers && canManageCompanies) setTab("companies");
    if (tab === "movers" && !canManageCompanies && canManageUsers) setTab("users");
  }, [active.isSuccess, canManageCompanies, canManageUsers, tab]);
  const currentQuery = tab === "users" ? users : companies;
  const renderUserRow = (user: OrganizationUser) => {
    const accessLabel = user.clientAccessState ? clientAccessLabels[user.clientAccessState] : null;
    const accountStatus = user.status || "active";
    return <div key={user.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
      <div className="min-w-0">
        <AccountIdentity account={user} />
        {!user.email && user.intakeEmail && <p className="text-sm [overflow-wrap:anywhere]">{es ? "Contacto de captura (no es correo de cuenta): " : "Intake contact (not account email): "}{user.intakeEmail}</p>}
        <p className="text-sm text-muted-foreground">
          {contactPhone(user) || "—"}
          {" · "}{user.memberships?.length || 0} {es ? "relaciones" : "relationships"}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={accountStatus === "active" ? "default" : "secondary"}>
          {accountStatus === "suspended"
            ? (es ? "Suspendido" : "Suspended")
            : accountStatus === "inactive"
              ? (es ? "Inactivo" : "Inactive")
              : (es ? "Activo" : "Active")}
        </Badge>
        {accessLabel && <Badge className={accessLabel.className}>{es ? accessLabel.es : accessLabel.en}</Badge>}
        {user.platformRoles?.slice(0, 2).map(r => <Badge key={r} variant="secondary">{label(r)}</Badge>)}
        {user.memberships?.slice(0, 2).map(m => <Badge variant="outline" key={m.membership?.id || m.company?.id}>{companyName(m.company || {})} · {m.membership?.role || "member"}</Badge>)}
        <Button size="sm" variant="outline" onClick={() => setLocation(`/admin/dashboard/users/${user.id}`)}><Eye className="mr-1 h-4 w-4" />{es ? "Ver usuario" : "View user"}</Button>
        <SuperAdminDelete kind="users" id={user.id} compact />
      </div>
    </div>;
  };

  return <div className="min-w-0 space-y-6">
    <StaffAccessRequests />
    <header><h1 className="text-2xl font-bold">{es ? "Empresas y usuarios" : "Companies & users"}</h1><p className="text-muted-foreground">{es ? "Centro canónico de organizaciones, relaciones y acceso." : "Canonical command center for organizations, relationships and access."}</p></header>
    <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label={es ? "Vista de organización" : "Organization view"}>
      {canManageCompanies && <Button role="tab" aria-selected={tab === "companies"} variant={tab === "companies" ? "default" : "outline"} onClick={() => { setTab("companies"); setPage(1); }}><Building2 className="mr-2 h-4 w-4" />{es ? "Empresas" : "Companies"}</Button>}
      {canManageUsers && <Button role="tab" aria-selected={tab === "users"} variant={tab === "users" ? "default" : "outline"} onClick={() => { setTab("users"); setPage(1); }}><Users className="mr-2 h-4 w-4" />{es ? "Usuarios" : "Users"}</Button>}
      {canManageCompanies && <Button role="tab" aria-selected={tab === "movers"} variant={tab === "movers" ? "default" : "outline"} onClick={() => { setTab("movers"); setPage(1); }}><Users className="mr-2 h-4 w-4" />Movers</Button>}
      {canManageUsers && <Button variant="outline" onClick={() => { setTab("users"); setFilter("profile", "admin"); setLocation("/admin/dashboard/usuarios?profile=admin"); }}><Shield className="mr-2 h-4 w-4" />{es ? "Administradores" : "Administrators"}</Button>}
      {tab === "movers" && canManageCompanies ? <Button onClick={() => setCreateOpen(true)}>{es ? "Crear Mover" : "Create Mover"}</Button> : tab === "users" && canManageUsers && canManageCompanies ? <Button onClick={() => setInviteOpen(true)}>{es ? "Crear enlace de membresía" : "Create company membership link"}</Button> : null}
      <div className="relative ml-auto min-w-[220px]"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input aria-label={es ? "Buscar organizaciones" : "Search organizations"} className="pl-9" value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} placeholder={es ? "Buscar..." : "Search..."} /></div>
    </div>
    <div className="flex flex-wrap gap-2">
      <select aria-label={es ? "Estado" : "Status"} className={selectClass} value={filters.status} onChange={e => setFilter("status", e.target.value)}><option value="all">{es ? "Todos los estados" : "All statuses"}</option><option value="active">{es ? "Activo" : "Active"}</option><option value="inactive">{es ? "Inactivo" : "Inactive"}</option><option value="suspended">{es ? "Suspendido" : "Suspended"}</option></select>
       {tab !== "users" ? <select aria-label={es ? "Clasificación" : "Classification"} className={selectClass} value={filters.classification} onChange={e => setFilter("classification", e.target.value)}><option value="all">{es ? "Todas las clasificaciones" : "All classifications"}</option>{["client", "partner", "both"].map(v => <option key={v} value={v}>{classificationLabel(v)}</option>)}</select> : <>
         <select aria-label={es ? "Perfil" : "Profile"} className={selectClass} value={filters.profile} onChange={e => setFilter("profile", e.target.value)}><option value="all">{es ? "Todos los perfiles" : "All profiles"}</option><option value="client">{es ? "Usuario" : "User"}</option><option value="mover">Mover</option><option value="admin">{es ? "Administrador" : "Admin"}</option></select>
        <select aria-label={es ? "Rol de plataforma" : "Platform role"} className={selectClass} value={filters.platformRole} onChange={e => setFilter("platformRole", e.target.value)}><option value="all">{es ? "Todos los roles de plataforma" : "All platform roles"}</option>{["super_admin", "operations", "commercial", "accounting", "customer_service"].map(v => <option key={v} value={v}>{label(v)}</option>)}</select>
        <select aria-label={es ? "Rol de membresía" : "Membership role"} className={selectClass} value={filters.membershipRole} onChange={e => setFilter("membershipRole", e.target.value)}><option value="all">{es ? "Todos los roles de empresa" : "All company roles"}</option>{["owner", "admin", "member", "viewer", "dispatcher", "fleet_manager", "accountant"].map(v => <option key={v} value={v}>{label(v)}</option>)}</select>
        <select aria-label={es ? "Invitación" : "Invitation"} className={selectClass} value={filters.invitation} onChange={e => setFilter("invitation", e.target.value)}><option value="all">{es ? "Todas las invitaciones" : "All invitations"}</option><option value="invited">{es ? "Pendiente" : "Pending"}</option><option value="none">{es ? "Sin invitación" : "No invitation"}</option></select>
      </>}
      <Button variant="ghost" size="sm" onClick={reset}><RefreshCw className="mr-1 h-4 w-4" />{es ? "Limpiar" : "Reset"}</Button>
    </div>
     {canManageCompanies && <Card><CardHeader><CardTitle className="flex items-center gap-2"><ClipboardCheck className="h-5 w-5" />{es ? "Higiene de organizaciones" : "Organization hygiene"}</CardTitle></CardHeader><CardContent>
       {reconciliation.isLoading ? <p className="text-sm text-muted-foreground" role="status">{es ? "Revisando consistencia…" : "Checking consistency…"}</p> :
        reconciliation.isError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{es ? "No se pudo cargar el informe de solo lectura." : "The read-only report could not be loaded."}</span><Button size="sm" variant="outline" onClick={() => reconciliation.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div> :
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
            <span>{es ? "Paridad" : "Parity"}: <Badge variant={reconciliation.data?.parity === "ok" ? "default" : "secondary"}>{reconciliation.data?.parity || (es ? "Sin estado" : "No status")}</Badge></span>
            <span className="text-muted-foreground">{es ? "Empresas heredadas" : "Legacy companies"}: <strong className="text-foreground">{reconciliation.data?.legacyCompanies ?? "—"}</strong></span>
            <span className="text-muted-foreground">{es ? "Empresas canónicas" : "Canonical companies"}: <strong className="text-foreground">{reconciliation.data?.generalizedCompanies ?? "—"}</strong></span>
            {(["missingGeneralizedCompanies", "missingGeneralizedMemberships", "missingLegacyMemberships", "ambiguousCompanies"] as const).map(key => {
              const count = reconciliation.data?.[key]?.length ?? 0;
              return <span key={key} className="text-muted-foreground">{label(key)}: <strong className="text-foreground">{count}</strong></span>;
            })}
            <span className="text-xs text-muted-foreground">{es ? "Solo lectura · no modifica datos" : "Read-only · no data is changed"}</span>
          </div>
          {reconciliation.data?.generatedAt && <p className="text-xs text-muted-foreground">{es ? "Generado:" : "Generated:"} {new Date(reconciliation.data.generatedAt).toLocaleString(es ? "es" : "en")}</p>}
          {([
            ["ownerConflicts", es ? "Conflictos de propiedad" : "Owner conflicts"],
            ["orphanedRelationships", es ? "Relaciones huérfanas" : "Orphaned relationships"],
            ["pendingInvitations", es ? "Invitaciones pendientes" : "Pending invitations"],
          ] as const).map(([key, title]) => {
            const issues: Array<{ companyId: string; userId?: string; membershipId?: string; reason: string }> = reconciliation.data?.[key] || [];
            if (!issues.length) return null;
            return <section key={key} className="space-y-2 border-t pt-3">
              <h3 className="font-medium">{title} <Badge variant="secondary">{issues.length}</Badge></h3>
              <div className="space-y-2">{issues.map((issue, index) => <div key={`${issue.companyId}-${issue.membershipId || index}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
                <div className="min-w-0"><p className="text-sm">{issue.reason}</p><p className="text-xs text-muted-foreground">{issue.membershipId ? `ID: ${issue.membershipId}` : issue.companyId}</p></div>
                <div className="flex flex-wrap gap-2">
                  {issue.companyId && <Button size="sm" variant="outline" onClick={() => setLocation(`/admin/dashboard/companies/${issue.companyId}${issue.membershipId ? `#membership-${issue.membershipId}` : ""}`)}>{es ? "Ver empresa" : "View company"}</Button>}
                  {issue.userId && <Button size="sm" variant="outline" onClick={() => setLocation(`/admin/dashboard/users/${issue.userId}${issue.membershipId ? `#membership-${issue.membershipId}` : ""}`)}>{es ? "Ver usuario" : "View user"}</Button>}
                </div>
              </div>)}</div>
            </section>;
          })}
        </div>}
     </CardContent></Card>}
     <Card><CardHeader><CardTitle>{rows.length} {tab === "companies" ? (es ? "empresas cliente" : "client companies") : tab === "movers" ? "Movers" : (es ? "usuarios" : "users")}</CardTitle></CardHeader><CardContent className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
      {(active.isLoading || currentQuery.isLoading) ? <p className="py-10 text-center text-muted-foreground" role="status">{es ? "Cargando..." : "Loading..."}</p> :
        (!canManageCompanies && !canManageUsers) ? <p className="py-10 text-center text-muted-foreground">{es ? "Tu rol activo no tiene acceso a Empresas ni Usuarios." : "Your active role does not have access to Companies or Users."}</p> :
        currentQuery.isError ? <div className="py-10 text-center text-destructive"><p>{es ? "No se pudieron cargar los datos de esta vista." : "Could not load data for this view."}</p><Button variant="outline" className="mt-3" onClick={() => currentQuery.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div> :
         !paged.length ? <p className="py-10 text-center text-muted-foreground">{es ? "No se encontraron resultados." : "No results found."}</p> : paged.map(item => tab !== "users" ?
          <div key={(item as OrganizationCompany).id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
            <div className="min-w-0 [overflow-wrap:anywhere]"><p className="font-medium">{companyName(item as OrganizationCompany)}</p><p className="text-sm text-muted-foreground">{(item as OrganizationCompany).memberCount != null ? `${(item as OrganizationCompany).memberCount} ${es ? "miembros" : "members"}` : (item as OrganizationCompany).id}</p><p className="text-xs">{es ? "Cuenta propietaria" : "Owner account"}</p><AccountIdentity account={(item as OrganizationCompany).owner} /></div>
             <div className="flex flex-wrap items-center gap-2"><Badge>{classificationLabel((item as OrganizationCompany).classification || "client")}</Badge><Badge variant="outline">{(item as OrganizationCompany).isActive === false ? (es ? "Inactiva" : "Inactive") : (es ? "Activa" : "Active")}</Badge><Button size="sm" variant="outline" onClick={() => setLocation(`/admin/dashboard/companies/${(item as OrganizationCompany).id}`)}><Eye className="mr-1 h-4 w-4" />{es ? "Ver" : "View"}</Button><SuperAdminDelete kind="companies" id={(item as OrganizationCompany).id} compact /></div>
          </div> :
           renderUserRow(item as OrganizationUser))}
      {pages > 1 && <div className="flex items-center justify-between border-t pt-4"><span className="text-sm text-muted-foreground">{es ? `Página ${page} de ${pages}` : `Page ${page} of ${pages}`}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>{es ? "Anterior" : "Previous"}</Button><Button size="sm" variant="outline" disabled={page === pages} onClick={() => setPage(page + 1)}>{es ? "Siguiente" : "Next"}</Button></div></div>}
    </CardContent></Card>
    {canManageInvite && inviteResult && <div className="min-w-0 space-y-2 rounded border p-3 [overflow-wrap:anywhere]" role="status">
      <AccountIdentity account={inviteResult.user} pending={!inviteResult.user} invitedEmail={inviteResult.email} />
      <p>{inviteResult.companyIds.map(id => { const company = normalizeCompanies(companies.data).find(company => company.id === id); return company ? companyName(company) : id; }).join(" · ")}</p>
    </div>}
    {canManageInvite && inviteLinks.map((link, i) => <div key={link} className="min-w-0 space-y-2 rounded border p-3"><p className="text-xs text-muted-foreground">{es ? "Enlace de membresía de empresa · no otorga permisos de plataforma" : "Company membership link · does not grant platform permissions"}</p><div className="flex min-w-0 flex-wrap gap-2"><Input className="min-w-0" aria-label={`${es ? "Enlace de membresía" : "Membership link"} ${i + 1}`} readOnly value={link} /><Button variant="outline" onClick={() => navigator.clipboard.writeText(link)}>{es ? "Copiar" : "Copy"}</Button></div></div>)}
     <Dialog open={createOpen} onOpenChange={setCreateOpen}><DialogContent className="min-w-0 [overflow-wrap:anywhere]"><DialogHeader><DialogTitle>{es ? "Crear Mover" : "Create Mover"}</DialogTitle><p className="text-sm text-muted-foreground">{es ? "La creación administrativa está reservada a Movers. Las empresas cliente se crean desde el flujo de cliente." : "Admin creation is reserved for Movers. Client companies are created through the client workflow."}</p></DialogHeader>
       <div className="min-w-0 space-y-3"><Input aria-label={es ? "Nombre de empresa" : "Company name"} value={name} onChange={e => setName(e.target.value)} placeholder={es ? "Nombre de empresa" : "Company name"} />
         <Input aria-label={es ? "Buscar propietario por nombre o correo" : "Search owner by name or email"} value={ownerSearch} onChange={event => setOwnerSearch(event.target.value)} />
         <select aria-label={es ? "Propietario" : "Owner"} className="h-10 w-full min-w-0 rounded-md border px-3" value={ownerUserId} onChange={e => setOwnerUserId(e.target.value)}><option value="">{es ? "Selecciona propietario" : "Select owner"}</option>{normalizeUsers(users.data).filter(u => u.id === ownerUserId || accountIdentityLabel(u, es).toLowerCase().includes(ownerSearch.toLowerCase())).map(u => <option key={u.id} value={u.id}>{accountIdentityLabel(u, es)}</option>)}</select>
         {ownerUserId && <AccountIdentity account={normalizeUsers(users.data).find(u => u.id === ownerUserId)} />}
         {users.isError && <p role="alert">{es ? "No se pudieron cargar las cuentas." : "Accounts could not be loaded."}</p>}
       </div><DialogFooter><Button variant="outline" onClick={() => setCreateOpen(false)}>{es ? "Cancelar" : "Cancel"}</Button><Button disabled={!name.trim() || !ownerUserId || create.isPending || users.isError} onClick={() => create.mutate({ name, classification: "partner", ownerUserId }, { onSuccess: () => { setCreateOpen(false); setName(""); toast({ title: es ? "Mover creado" : "Mover created" }); }, onError: e => toast({ title: e.message, variant: "destructive" }) })}>{es ? "Crear Mover" : "Create Mover"}</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={inviteOpen} onOpenChange={setInviteOpen}><DialogContent className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]"><DialogHeader><DialogTitle>{es ? "Crear enlace de membresía de empresa" : "Create company membership link"}</DialogTitle><p className="text-sm text-muted-foreground">{es ? "Esto crea un enlace para incorporarse a una empresa. No envía un correo ni concede permisos de plataforma." : "This creates a link to join a company. It does not send an email or grant platform permissions."}</p></DialogHeader>
      <div className="min-w-0 space-y-3"><Input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="email@example.com" aria-label={es ? "Correo de invitación" : "Invitation email"} />
        <select aria-label={es ? "Rol de membresía" : "Membership role"} className="h-10 w-full min-w-0 rounded-md border px-3" value={memberRole} onChange={e => setMemberRole(e.target.value)}><option value="owner">Owner</option><option value="admin">Admin</option><option value="member">Member</option><option value="viewer">Viewer</option></select>
        {normalizeCompanies(companies.data).map(c => <label className="flex min-w-0 gap-2 text-sm" key={c.id}><input type="checkbox" checked={selectedCompanies.includes(c.id)} onChange={e => setSelectedCompanies(e.target.checked ? [...selectedCompanies, c.id] : selectedCompanies.filter(id => id !== c.id))} />{companyName(c)}</label>)}
      </div><DialogFooter><Button variant="outline" onClick={() => setInviteOpen(false)}>{es ? "Cancelar" : "Cancel"}</Button>
        <Button disabled={!email || !selectedCompanies.length || invite.isPending} onClick={() => invite.mutate({ email, memberships: selectedCompanies.map(companyId => ({ companyId, role: memberRole })) }, {
          onSuccess: (data: any, variables: any) => {
            setInviteResult({ user: data?.user || null, email: variables.email, companyIds: variables.memberships.map((membership: any) => membership.companyId) });
            setInviteOpen(false); setEmail(""); setSelectedCompanies([]);
            setInviteLinks((data?.inviteTokens || []).map((item: any) => `${window.location.origin}/accept-company-invitation/${item.token || item}`));
            toast({ title: data?.user ? (es ? "Membresía creada" : "Membership created") : (es ? "Enlace de membresía creado" : "Membership link created"), description: es ? "No se envió ningún correo." : "No email was sent." });
          }, onError: e => toast({ title: e.message, variant: "destructive" }),
        })}>{es ? "Crear enlace" : "Create link"}</Button>
      </DialogFooter></DialogContent></Dialog>
    {tab === "users" && filters.profile === "admin" && permissions.includes("*") && active.data?.isImpersonated !== true && <PlatformAdminInvitations />}
  </div>;
}
import { PlatformSelect } from "@/components/ui/platform-select";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRoute, useLocation, useSearch } from "wouter";
import { ArrowLeft, Building2, MailPlus, ShieldAlert } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useTranslation } from "react-i18next";
import { useToast } from "@/hooks/use-toast";
import type { OrganizationImpactPreview } from "@shared/organization";
import { SuperAdminDelete } from "@/components/admin/SuperAdminDelete";
import { DeletionReturn, useDeletionReturn } from "@/components/admin/DeletionReturn";
import { OrganizationRelationships } from "@/components/admin/OrganizationRelationships";
import { AccountIdentity } from "@/components/AccountIdentity";
import { organizationMembershipRoles, organizationRoleLabel } from "@shared/organization";
import { Link } from "wouter";
import { MembershipStatusControl } from "@/components/admin/MembershipStatusControl";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { invalidateOrganizationQueries } from "@/lib/organization";
import { RegisteredAccountPicker, type RegisteredAccount } from "@/components/RegisteredAccountPicker";

async function req(url: string, init?: RequestInit) {
  const response = await fetch(url, { credentials: "include", ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || "Request failed");
  return response.json();
}

async function memberRequest(url: string, init?: RequestInit) {
  const response = await fetch(url, { credentials: "include", ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(JSON.stringify({
    code: typeof body?.code === "string" ? body.code : undefined,
    message: response.status < 500 && typeof body?.message === "string" ? body.message : undefined,
  }));
  return body;
}

function membershipErrorMessage(error: unknown, es: boolean) {
  let code = "";
  let message = "";
  try {
    const parsed = JSON.parse(error instanceof Error ? error.message : "");
    code = typeof parsed.code === "string" ? parsed.code : "";
    message = typeof parsed.message === "string" ? parsed.message : "";
  } catch {
    message = error instanceof Error ? error.message : "";
  }
  if (/schema|migration|table|column|relation|setup|personnel/i.test(code)) {
    return es ? "La configuración de la base de datos requiere una actualización antes de administrar miembros. Solicita al equipo técnico que complete la configuración." : "Member management needs a database setup update. Ask the technical team to complete the required setup.";
  }
  return message || (es ? "No se pudo completar la acción de acceso. Revisa los datos e inténtalo de nuevo." : "The access action could not be completed. Review the details and try again.");
}

function personnelErrorMessage(error: unknown, es: boolean) {
  let code = "";
  try { code = JSON.parse(error instanceof Error ? error.message : "").code || ""; } catch {}
  if (code === "PARTNER_TEAM_SCHEMA_UNAVAILABLE")
    return es
      ? "El acceso Operativo aún no está habilitado: falta la configuración protegida de personal. No se puede vincular a esta persona hasta completar esa configuración."
      : "Operative access is not enabled yet: protected personnel setup is missing. This person cannot be linked until that setup is complete.";
  return es ? "No se pudo cargar el personal revisado." : "Could not load reviewed personnel.";
}

export default function AdminCompanyDetails() {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const [location, setLocation] = useLocation();
  const search = useSearch();
  const deletionReturn = useDeletionReturn();
  const [, params] = useRoute("/admin/dashboard/companies/:companyId");
  const id = params?.companyId;
  const requestedReturn = new URLSearchParams(search).get("returnTo");
  const returnTo = requestedReturn && /^\/admin\/dashboard\/(?:usuarios|companies\/[A-Za-z0-9_-]+|users\/[A-Za-z0-9_-]+)(?:[?#]|$)/.test(requestedReturn) ? requestedReturn : "/admin/dashboard/usuarios";
  const qc = useQueryClient();
  const { toast } = useToast();
  const currentIdentity = useCurrentIdentity();
  const identityAccess = currentIdentity.data?.operatorAccess || currentIdentity.data?.user;
  const canViewUsers = currentIdentity.data?.isImpersonated !== true && (identityAccess?.effectivePermissions?.includes("*") || identityAccess?.effectivePermissions?.includes("module:users"));
  const [email, setEmail] = useState("");
  const [selectedUser, setSelectedUser] = useState<RegisteredAccount | null>(null);
  const [newEmailReady, setNewEmailReady] = useState(false);
  const [inviteRole, setInviteRole] = useState("member");
  const [personnelId, setPersonnelId] = useState("");
  const [name, setName] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [inviteRecipient, setInviteRecipient] = useState<{ companyId: string; email: string } | null>(null);
  const [inviteDelivery, setInviteDelivery] = useState<{ status: string; message?: string; active: boolean } | null>(null);
  const [lifecycleOpen, setLifecycleOpen] = useState(false);
  const detail = useQuery<any>({ queryKey: [`/api/admin/companies/${id}`], queryFn: () => req(`/api/admin/companies/${id}`), enabled: !!id });
  const company = detail.isError ? undefined : detail.data?.company || detail.data;
  const memberships = detail.data?.memberships || company?.memberships || [];
  const classification = company?.classification || "client";
  const needsPersonnel = classification !== "client" && inviteRole === "operative";
  const personnel = useQuery<{ personnel: Array<{ id: string; name: string; role: string }> }>({
    queryKey: [`/api/admin/companies/${id}/invitation-personnel`],
    queryFn: () => memberRequest(`/api/admin/companies/${id}/invitation-personnel`),
    enabled: !!id && !!company && needsPersonnel,
    retry: false,
  });
  useEffect(() => setPersonnelId(""), [id, inviteRole]);
  useEffect(() => {
    setEmail("");
    setSelectedUser(null);
    setNewEmailReady(false);
    setInviteLink("");
    setInviteRecipient(null);
    setInviteDelivery(null);
  }, [id]);
  const companySuspended = company?.isActive === false || company?.status === "suspended";
  const supportedRoles = organizationMembershipRoles(classification) as string[];
  const defaultInviteRole = classification === "partner" ? "operative" : "member";
  const owner = memberships.find((entry: any) => (entry.user?.id || (entry.membership || entry).userId) === company?.ownerUserId);
  const lifecycleOperation = companySuspended ? "reactivate" : "suspend";
  const impact = useQuery<OrganizationImpactPreview>({
    queryKey: [`/api/admin/companies/${id}/impact-preview`, lifecycleOperation],
    queryFn: () => req(`/api/admin/companies/${id}/impact-preview?operation=${lifecycleOperation}`),
    enabled: lifecycleOpen && !!id,
  });
  useEffect(() => { if (company?.name) setName(company.name); }, [company?.id, company?.name]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: [`/api/admin/companies/${id}`] });
    qc.invalidateQueries({ queryKey: ["/api/admin/companies"] });
    qc.invalidateQueries({ queryKey: ["/api/admin/users"] });
    void invalidateOrganizationQueries(qc);
    qc.invalidateQueries({ queryKey: currentIdentity.queryKey });
  };
  const save = useMutation({
    mutationFn: (data: any) => req(`/api/admin/companies/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    onSuccess: () => { refresh(); toast({ title: es ? "Empresa actualizada" : "Company updated" }); },
    onError: () => toast({ title: es ? "No se pudo actualizar" : "Update failed", description: es ? "Inténtalo de nuevo. Los cambios siguen en el formulario." : "Try again. Your changes remain in the form.", variant: "destructive" }),
  });
  const lifecycle = useMutation({
    mutationFn: (isActive: boolean) => req(`/api/admin/companies/${id}`, { method: "PATCH", body: JSON.stringify({ isActive }) }),
    onSuccess: (_data, isActive) => { refresh(); setLifecycleOpen(false); toast({ title: isActive ? (es ? "Empresa reactivada" : "Company reactivated") : (es ? "Empresa suspendida" : "Company suspended") }); },
    onError: () => toast({ title: es ? "No se pudo cambiar el estado" : "Status change failed", description: es ? "No se aplicó ningún cambio. Inténtalo de nuevo." : "No change was applied. Please try again.", variant: "destructive" }),
  });
  const member = useMutation({
    mutationFn: async ({ membershipId, method, data }: any) => ({
      ...await (method === "POST"
        ? memberRequest(`/api/admin/companies/${id}/memberships`, { method, body: JSON.stringify(data) })
        : req(`/api/admin/companies/${id}/memberships${membershipId ? `/${membershipId}` : ""}`, { method, body: data && JSON.stringify(data) })),
      invitationContext: { companyId: id, email: data?.email },
    }),
    onSuccess: (data: any, variables: any) => {
      refresh();
      const token = data?.inviteToken || data?.token;
      if (variables.method === "POST") {
        const path = data?.invitationPath || (token ? `${classification !== "client" && ["admin", "operative"].includes(variables.data?.role) ? "/mover/invitations/" : "/accept-company-invitation/"}${token}` : "");
        setInviteLink(path ? new URL(path, window.location.origin).toString() : "");
        setInviteRecipient(path ? data.invitationContext : null);
        const active = data?.membership?.status === "active";
        setInviteDelivery({ status: data?.delivery?.status || "not_requested", message: data?.delivery?.message, active });
        setSelectedUser(null);
        setNewEmailReady(false);
        setEmail("");
      }
      toast({ title: variables.method === "POST" ? (data?.membership?.status === "active" ? (es ? "Acceso añadido" : "Access added") : (es ? "Invitación creada" : "Invitation created")) : (es ? "Membresía actualizada" : "Membership updated") });
    },
    onError: error => toast({ title: es ? "No se pudo completar la acción de acceso" : "Access action failed", description: membershipErrorMessage(error, es), variant: "destructive" }),
  });
  const queryMemberOptions = (query: string, cursor = "", signal?: AbortSignal) => req(`/api/admin/companies/${encodeURIComponent(id || "")}/member-options?q=${encodeURIComponent(query)}&cursor=${encodeURIComponent(cursor)}`, { signal });
  if (detail.isLoading) return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div className="py-12 text-center text-muted-foreground">{es ? "Cargando empresa…" : "Loading company…"}</div></DashboardLayout>;
  if (detail.isError) return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div role="alert" className="space-y-3">
    <DeletionReturn />
    <p>{es ? "No se pudo cargar la empresa. Puede que ya no exista o que el acceso no esté disponible." : "Could not load the company. It may no longer exist or access may be unavailable."}</p>
    <Button variant="outline" onClick={() => detail.refetch()}>{es ? "Reintentar" : "Retry"}</Button>
    <Button variant="outline" onClick={() => setLocation(returnTo)}>{es ? "Volver a organizaciones" : "Back to organizations"}</Button>
  </div></DashboardLayout>;
  if (!company) return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div className="py-12 text-center">{es ? "Empresa no encontrada" : "Company not found"}</div></DashboardLayout>;

  return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div className="space-y-6">
    <DeletionReturn />
    <Button variant="ghost" onClick={() => setLocation(returnTo)}><ArrowLeft className="mr-2 h-4 w-4" />{es ? "Volver a organizaciones" : "Back to organizations"}</Button>
    <Card className="border-primary/20 bg-primary/5">
      <CardHeader><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 [overflow-wrap:anywhere]"><CardTitle className="flex items-center gap-2"><Building2 className="shrink-0" />{company.name || company.companyName || (es ? "Empresa sin nombre" : "Unnamed company")}</CardTitle><CardDescription className="mt-1">{es ? "Contacto de empresa: " : "Business contact: "}{company.email || company.contactEmail || (es ? "No disponible" : "Unavailable")}</CardDescription></div><Badge variant={companySuspended ? "secondary" : "default"}>{companySuspended ? (es ? "Suspendida" : "Suspended") : (es ? "Activa" : "Active")}</Badge></div></CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-wrap gap-2 text-sm"><Badge variant="outline">{classification === "both" ? (es ? "Cliente y Mover" : "Client & Mover") : classification === "partner" ? "Mover" : (es ? "Cliente" : "Client")}</Badge><span className="text-muted-foreground">{memberships.length} {es ? "miembro(s)" : "member(s)"}</span><span>{es ? "Cuenta propietaria: " : "Owner account: "}<AccountIdentity account={owner?.user} /></span></div>
        <div className="flex flex-wrap gap-2"><Button platformAction="action:companies:manage" variant={companySuspended ? "default" : "destructive"} onClick={() => setLifecycleOpen(true)} disabled={lifecycle.isPending}>{companySuspended ? (es ? "Reactivar empresa" : "Reactivate company") : (es ? "Suspender empresa" : "Suspend company")}</Button><SuperAdminDelete kind="companies" id={company.id || id} onDeleted={() => deletionReturn.path ? deletionReturn.returnToPreview() : setLocation(returnTo, { replace: true })} /></div>
      </CardContent>
    </Card>
    <Card><CardHeader><CardTitle>{es ? "Perfil de empresa" : "Company profile"}</CardTitle><CardDescription>{es ? "Las capacidades existentes se conservan. Cambiar el nombre no modifica relaciones ni permisos de plataforma." : "Existing capabilities are preserved. Renaming does not change relationships or platform permissions."}</CardDescription></CardHeader><CardContent className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"><label className="space-y-1 text-sm"><span>{es ? "Nombre de empresa" : "Company name"}</span><Input platformAction="action:companies:manage" value={name} onChange={event => setName(event.target.value)} /></label><Button platformAction="action:companies:manage" className="self-end" disabled={!name.trim() || save.isPending} onClick={() => save.mutate({ name: name.trim() })}>{es ? "Guardar nombre" : "Save name"}</Button></CardContent></Card>
     <Card><CardHeader><CardTitle>{es ? "Miembros y acceso" : "Members & access"}</CardTitle><CardDescription>{es ? "Busca una cuenta registrada o escribe un correo nuevo. El correo de invitación solo se solicita al enviar el formulario." : "Search for a registered account or enter a new email. An invitation email is only requested when you submit the form."}</CardDescription></CardHeader><CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <RegisteredAccountPicker
            inputId="company-member-account"
            value={email}
            selectedUser={selectedUser}
            onValueChange={value => { setEmail(value); setNewEmailReady(false); }}
            onUserChange={setSelectedUser}
            queryUsers={queryMemberOptions}
            scopeKey={id || ""}
            disabled={member.isPending}
            onNewEmailReady={setNewEmailReady}
          />
          <div className="flex flex-col gap-2 sm:flex-row">
            <PlatformSelect aria-label={es ? "Rol de invitación" : "Invitation role"} className="h-10 min-w-0 rounded-md border bg-background px-3 text-sm" value={supportedRoles.includes(inviteRole) ? inviteRole : defaultInviteRole} onChange={event => setInviteRole(event.target.value)}>{supportedRoles.filter(role => role !== "owner").map(role => <option key={role} value={role}>{organizationRoleLabel(role, es)}</option>)}</PlatformSelect>
            <Button platformAction="action:companies:manage" type="button" disabled={(!selectedUser && !newEmailReady) || member.isPending || needsPersonnel && (personnel.isLoading || personnel.isError || !personnel.data?.personnel.some(person => person.id === personnelId))} onClick={() => member.mutate({ method: "POST", data: { ...(selectedUser ? { userId: selectedUser.id } : { email: email.trim(), sendInvitation: true }), role: supportedRoles.includes(inviteRole) ? inviteRole : defaultInviteRole, ...(needsPersonnel ? { personnelId } : {}) } })}><MailPlus className="mr-2 h-4 w-4" />{selectedUser ? (es ? "Añadir acceso" : "Add access") : (es ? "Enviar invitación" : "Send invitation")}</Button>
          </div>
        </div>
       {needsPersonnel && <div className="space-y-2 rounded-md border p-3">
         <p className="text-sm">{es ? "Operativo requiere una persona individual activa y revisada de este Mover. Se vinculará a la cuenta al aceptar; no se transfiere historial entre personas." : "Operative access requires an active reviewed individual from this Mover. The account is linked on acceptance; history cannot transfer between people."}</p>
         {personnel.isLoading ? <p role="status">{es ? "Cargando personal…" : "Loading personnel…"}</p> : personnel.isError ? <div role="alert"><p>{personnelErrorMessage(personnel.error, es)}</p><Button variant="outline" onClick={() => personnel.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div> : <label className="block space-y-1 text-sm"><span>{es ? "Persona operativa revisada" : "Reviewed individual"}</span><PlatformSelect aria-label={es ? "Persona operativa revisada" : "Reviewed individual"} className="h-10 w-full min-w-0 rounded-md border bg-background px-3" value={personnelId} onChange={event => setPersonnelId(event.target.value)}><option value="">{es ? "Selecciona una persona" : "Select an individual"}</option>{personnel.data?.personnel.map(person => <option key={person.id} value={person.id}>{person.name} · {person.role}</option>)}</PlatformSelect>{!personnel.data?.personnel.length && <p className="text-muted-foreground">{es ? "No hay personas individuales revisadas disponibles. Registra o revisa el personal del Mover antes de invitar." : "No reviewed individuals are available. Register or review Mover personnel before inviting."}</p>}</label>}
       </div>}
       {inviteDelivery && <div className="min-w-0 space-y-2 rounded-md border bg-muted/40 p-3" role="status">
         {inviteRecipient && inviteRecipient.companyId === id && <AccountIdentity pending invitedEmail={inviteRecipient.email} />}
         {inviteDelivery.active ? <p className="text-sm font-medium">{es ? "Acceso añadido. La cuenta ya es miembro activo." : "Access added. The account is now an active member."}</p> : <div className="space-y-1 text-sm">
           <p className="font-medium">{inviteDelivery.status === "accepted"
             ? (es ? "El proveedor de correo aceptó el mensaje. Esto no confirma que haya llegado a la bandeja de entrada." : "The email provider accepted the message. This does not confirm delivery to the inbox.")
             : inviteDelivery.status === "blocked" ? (es ? "El envío de correo fue bloqueado." : "Email sending was blocked.")
               : inviteDelivery.status === "failed" ? (es ? "No se pudo enviar el correo." : "The email could not be sent.")
                 : inviteDelivery.status === "uncertain" ? (es ? "No se pudo confirmar el resultado del envío." : "The email sending outcome could not be confirmed.")
                   : (es ? "La invitación quedó creada; no se solicitó el envío de correo." : "The invitation was created; email sending was not requested.")}</p>
           {inviteDelivery.message && <p className="text-muted-foreground">{inviteDelivery.message}</p>}
         </div>}
         {!inviteDelivery.active && inviteLink && <div className="min-w-0 space-y-2">
           {(inviteDelivery.status === "blocked" || inviteDelivery.status === "failed" || inviteDelivery.status === "uncertain") && <p className="text-sm">{es ? "La invitación sigue disponible; puedes copiar y compartir el enlace." : "The invitation remains available; you can copy and share its link."}</p>}
           <div className="flex min-w-0 flex-wrap gap-2"><Input className="min-w-0" aria-label={es ? "Enlace de invitación" : "Invitation link"} readOnly value={inviteLink} /><Button type="button" variant="outline" onClick={() => void navigator.clipboard.writeText(inviteLink)}>{es ? "Copiar enlace" : "Copy link"}</Button></div>
         </div>}
       </div>}
        {memberships.map((entry: any) => { const membership = entry.membership || entry; const isOwner = membership.role === "owner"; return <div className="flex min-w-0 flex-wrap justify-between gap-2 border-b py-2" id={`membership-${membership.id}`} key={membership.id}>
            <span className="flex min-w-0 flex-wrap items-center gap-2">{canViewUsers && entry.user?.id ? <Link className="rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href={`/admin/dashboard/users/${entry.user.id}?returnTo=${encodeURIComponent(location.split("?")[0])}`}><AccountIdentity account={entry.user} invitedEmail={membership.invitedEmail} pending={membership.status === "invited"} /></Link> : <AccountIdentity account={entry.user} invitedEmail={membership.invitedEmail} pending={membership.status === "invited"} />}</span>
          <div className="flex flex-wrap gap-2">
            {isOwner ? null : (() => {
              const roles = organizationMembershipRoles(classification) as string[];
              const supported = roles.includes(membership.role);
              return membership.status === "invited" ? <span className="max-w-xs text-xs text-muted-foreground"><Badge variant="outline">{organizationRoleLabel(membership.role, es)}</Badge><br />{es ? "Elimina y vuelve a crear la invitación para cambiar el acceso o la persona operativa." : "Remove and recreate the invitation to change access or the reviewed individual."}</span> : supported ? <PlatformSelect aria-label={es ? "Rol del miembro" : "Member role"} className="rounded border bg-background px-2 py-1 text-sm" value={membership.role} disabled={member.isPending} onChange={event => member.mutate({ membershipId: membership.id, method: "PATCH", data: { role: event.target.value } })}>{roles.filter(role => role !== "owner").map(role => <option key={role} value={role}>{organizationRoleLabel(role, es)}</option>)}</PlatformSelect> : <Badge variant="outline">{String(membership.role || "—")} · {es ? "rol heredado (solo lectura)" : "legacy role (read-only)"}</Badge>;
            })()}
            <MembershipStatusControl status={membership.status} owner={isOwner} pending={member.isPending} es={es} onChange={next => member.mutate({ membershipId: membership.id, method: "PATCH", data: { status: next } })} />
          </div></div>; })}
    </CardContent></Card>
     <OrganizationRelationships
       context="company"
       companyId={company.id || id}
       companyName={company.name || company.companyName}
       companyClassification={classification}
       memberships={memberships}
     />
     <AlertDialog open={lifecycleOpen} onOpenChange={open => { if (!lifecycle.isPending) setLifecycleOpen(open); }}><AlertDialogContent className="max-h-[90dvh] min-w-0 overflow-y-auto [overflow-wrap:anywhere]"><AlertDialogHeader><AlertDialogTitle><ShieldAlert className="mr-2 inline h-5 w-5" />{companySuspended ? (es ? "¿Reactivar esta empresa?" : "Reactivate this company?") : (es ? "¿Suspender esta empresa?" : "Suspend this company?")}</AlertDialogTitle><AlertDialogDescription>{impact.isLoading ? (es ? "Calculando el impacto…" : "Calculating impact…") : impact.isError ? (es ? "No se pudo verificar el impacto. Reintenta o cierra este diálogo; no se aplicará ningún cambio." : "Could not verify impact. Retry or close this dialog; no change will be applied.") : companySuspended ? (es ? `La empresa y ${impact.data?.affectedUsers ?? memberships.length} usuario(s) podrán operar de nuevo.` : `The company and ${impact.data?.affectedUsers ?? memberships.length} user(s) can operate again.`) : (es ? `Se detendrán las operaciones para ${impact.data?.affectedUsers ?? memberships.length} usuario(s) y ${impact.data?.affectedQuotes ?? 0} cotización(es). Las membresías, invitaciones y datos se conservarán.` : `Operations will stop for ${impact.data?.affectedUsers ?? memberships.length} user(s) and ${impact.data?.affectedQuotes ?? 0} quote(s). Memberships, invitations, and data will be preserved.`)}</AlertDialogDescription></AlertDialogHeader>{impact.isError && <div className="px-6"><Button type="button" variant="outline" disabled={impact.isFetching || lifecycle.isPending} onClick={() => void impact.refetch()}>{impact.isFetching ? (es ? "Reintentando…" : "Retrying…") : (es ? "Reintentar impacto" : "Retry impact")}</Button></div>}<AlertDialogFooter><AlertDialogCancel disabled={lifecycle.isPending}>{es ? "Cancelar" : "Cancel"}</AlertDialogCancel><Button type="button" disabled={impact.isLoading || impact.isFetching || impact.isError || lifecycle.isPending} onClick={() => lifecycle.mutate(companySuspended)}>{companySuspended ? (es ? "Confirmar reactivación" : "Confirm reactivation") : (es ? "Confirmar suspensión" : "Confirm suspension")}</Button></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </div></DashboardLayout>;
}
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRoute, useLocation } from "wouter";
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

async function req(url: string, init?: RequestInit) {
  const response = await fetch(url, { credentials: "include", ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || "Request failed");
  return response.json();
}

export default function AdminCompanyDetails() {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const [, setLocation] = useLocation();
  const deletionReturn = useDeletionReturn();
  const [, params] = useRoute("/admin/dashboard/companies/:companyId");
  const id = params?.companyId;
  const qc = useQueryClient();
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [inviteRecipient, setInviteRecipient] = useState<{ companyId: string; email: string } | null>(null);
  const [lifecycleOpen, setLifecycleOpen] = useState(false);
  const detail = useQuery<any>({ queryKey: [`/api/admin/companies/${id}`], queryFn: () => req(`/api/admin/companies/${id}`), enabled: !!id });
  const company = detail.isError ? undefined : detail.data?.company || detail.data;
  const memberships = detail.data?.memberships || company?.memberships || [];
  const classification = company?.classification || "client";
  const isClientOnly = classification === "client";
  const owner = memberships.find((entry: any) => (entry.user?.id || (entry.membership || entry).userId) === company?.ownerUserId);
  const lifecycleOperation = company?.isActive === false ? "reactivate" : "suspend";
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
  };
  const save = useMutation({
    mutationFn: (data: any) => req(`/api/admin/companies/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    onSuccess: () => { refresh(); toast({ title: es ? "Empresa actualizada" : "Company updated" }); },
    onError: (error: any) => toast({ title: es ? "No se pudo actualizar" : "Update failed", description: error.message, variant: "destructive" }),
  });
  const lifecycle = useMutation({
    mutationFn: (isActive: boolean) => req(`/api/admin/companies/${id}`, { method: "PATCH", body: JSON.stringify({ isActive }) }),
    onSuccess: (_data, isActive) => { refresh(); setLifecycleOpen(false); toast({ title: isActive ? (es ? "Empresa reactivada" : "Company reactivated") : (es ? "Empresa suspendida" : "Company suspended") }); },
    onError: (error: any) => toast({ title: es ? "No se pudo cambiar el estado" : "Status change failed", description: error.message, variant: "destructive" }),
  });
  const member = useMutation({
    mutationFn: async ({ membershipId, method, data }: any) => ({
      ...await req(`/api/admin/companies/${id}/memberships${membershipId ? `/${membershipId}` : ""}`, { method, body: data && JSON.stringify(data) }),
      invitationContext: { companyId: id, email: data?.email },
    }),
    onSuccess: (data: any, variables: any) => {
      refresh();
      const token = data?.inviteToken || data?.token;
      if (variables.method === "POST") {
        setInviteLink(token ? data?.inviteLink || `${window.location.origin}/accept-company-invitation/${token}` : "");
        setInviteRecipient(token ? data.invitationContext : null);
      }
      if (variables.method === "POST") setEmail("");
      toast({ title: variables.method === "POST" ? (es ? "Invitación creada" : "Invitation created") : (es ? "Membresía actualizada" : "Membership updated") });
    },
    onError: (error: any) => toast({ title: es ? "No se pudo completar" : "Request failed", description: error.message, variant: "destructive" }),
  });
  if (detail.isLoading) return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div className="py-12 text-center text-muted-foreground">{es ? "Cargando empresa…" : "Loading company…"}</div></DashboardLayout>;
  if (detail.isError) return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div role="alert" className="space-y-3">
    <DeletionReturn />
    <p>{es ? "No se pudo cargar la empresa. Puede que ya no exista o que el acceso no esté disponible." : "Could not load the company. It may no longer exist or access may be unavailable."}</p>
    <Button variant="outline" onClick={() => detail.refetch()}>{es ? "Reintentar" : "Retry"}</Button>
    <Button variant="outline" onClick={() => setLocation("/admin/dashboard/usuarios")}>{es ? "Volver a organizaciones" : "Back to organizations"}</Button>
  </div></DashboardLayout>;
  if (!company) return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div className="py-12 text-center">{es ? "Empresa no encontrada" : "Company not found"}</div></DashboardLayout>;

  return <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin"><div className="space-y-6">
    <DeletionReturn />
    <Button variant="ghost" onClick={() => setLocation("/admin/dashboard/usuarios")}><ArrowLeft className="mr-2 h-4 w-4" />{es ? "Volver a organizaciones" : "Back to organizations"}</Button>
    <Card className="border-primary/20 bg-primary/5">
      <CardHeader><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 [overflow-wrap:anywhere]"><CardTitle className="flex items-center gap-2"><Building2 className="shrink-0" />{company.name || company.companyName || (es ? "Empresa sin nombre" : "Unnamed company")}</CardTitle><CardDescription className="mt-1">{es ? "Contacto de empresa: " : "Business contact: "}{company.email || company.contactEmail || (es ? "No disponible" : "Unavailable")}</CardDescription></div><Badge variant={company.isActive === false ? "secondary" : "default"}>{company.isActive === false ? (es ? "Suspendida" : "Suspended") : (es ? "Activa" : "Active")}</Badge></div></CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-wrap gap-2 text-sm"><Badge variant="outline">{classification === "both" ? (es ? "Cliente y Mover" : "Client & Mover") : classification === "partner" ? "Mover" : (es ? "Cliente" : "Client")}</Badge><span className="text-muted-foreground">{memberships.length} {es ? "miembro(s)" : "member(s)"}</span><span>{es ? "Cuenta propietaria: " : "Owner account: "}<AccountIdentity account={owner?.user} /></span></div>
        <div className="flex flex-wrap gap-2"><Button variant={company.isActive === false ? "default" : "destructive"} onClick={() => setLifecycleOpen(true)} disabled={lifecycle.isPending}>{company.isActive === false ? (es ? "Reactivar empresa" : "Reactivate company") : (es ? "Suspender empresa" : "Suspend company")}</Button><SuperAdminDelete kind="companies" id={company.id || id} onDeleted={() => deletionReturn.path ? deletionReturn.returnToPreview() : setLocation("/admin/dashboard/usuarios", { replace: true })} /></div>
      </CardContent>
    </Card>
    <Card><CardHeader><CardTitle>{es ? "Perfil y clasificación" : "Profile & classification"}</CardTitle><CardDescription>{es ? "La clasificación define las operaciones y roles disponibles; no cambia el acceso de plataforma." : "Classification defines operations and available roles; it does not change platform access."}</CardDescription></CardHeader><CardContent className="grid gap-3 sm:grid-cols-3"><Input aria-label={es ? "Nombre de empresa" : "Company name"} value={name || company.name || ""} onChange={event => setName(event.target.value)} /><select aria-label={es ? "Clasificación" : "Classification"} className="rounded-md border px-2" value={classification} onChange={event => save.mutate({ classification: event.target.value })}><option value="client">{es ? "Cliente" : "Client"}</option><option value="partner">Mover</option><option value="both">{es ? "Cliente y Mover" : "Client & Mover"}</option></select><Button disabled={!name.trim() || save.isPending} onClick={() => save.mutate({ name: name.trim() })}>{es ? "Guardar perfil" : "Save profile"}</Button></CardContent></Card>
    <Card><CardHeader><CardTitle>{es ? "Miembros y propietarios" : "Members & ownership"}</CardTitle><CardDescription>{es ? "Estos roles son de la empresa, no roles administrativos de plataforma." : "These are company roles, not platform administration roles."}</CardDescription></CardHeader><CardContent className="space-y-3">
      <div className="flex gap-2"><Input aria-label={es ? "Correo para invitar" : "Invite email"} value={email} onChange={event => setEmail(event.target.value)} placeholder="email@example.com" /><Button disabled={!email || member.isPending} onClick={() => member.mutate({ method: "POST", data: { email, role: isClientOnly ? "member" : "viewer" } })}><MailPlus className="mr-2 h-4 w-4" />{es ? "Invitar" : "Invite"}</Button></div>
      {inviteLink && inviteRecipient && inviteRecipient.companyId === id && <div className="min-w-0 space-y-2 rounded-md border bg-muted/40 p-3">
        <AccountIdentity pending invitedEmail={inviteRecipient.email} />
        <p className="text-sm font-medium">{es ? "Enlace de invitación" : "Invitation link"}</p>
        <div className="flex min-w-0 flex-wrap gap-2"><Input className="min-w-0" aria-label={es ? "Enlace de invitación" : "Invitation link"} readOnly value={inviteLink} /><Button variant="outline" onClick={() => navigator.clipboard.writeText(inviteLink)}>{es ? "Copiar" : "Copy"}</Button></div>
      </div>}
        {memberships.map((entry: any) => { const membership = entry.membership || entry; const isOwner = membership.role === "owner"; return <div className="flex min-w-0 flex-wrap justify-between gap-2 border-b py-2" id={`membership-${membership.id}`} key={membership.id}>
          <span className="flex min-w-0 flex-wrap items-center gap-2"><AccountIdentity account={entry.user} invitedEmail={membership.invitedEmail} pending={membership.status === "invited"} />{isOwner && <Badge variant="outline">{es ? "Propietario" : "Owner"}</Badge>}</span>
          <div className="flex flex-wrap gap-2">
            <select aria-label={es ? "Rol del miembro" : "Member role"} className="rounded border px-1 text-sm" value={membership.role} disabled={isOwner || member.isPending} onChange={event => member.mutate({ membershipId: membership.id, method: "PATCH", data: { role: event.target.value } })}>
              <option value="owner" disabled={!isOwner}>Owner</option><option value="admin">Admin</option>{(classification === "client" || classification === "both") && <><option value="member">Member</option><option value="viewer">Viewer</option></>}{(classification === "partner" || classification === "both") && <><option value="dispatcher">Dispatcher</option><option value="fleet_manager">Fleet manager</option><option value="accountant">Accountant</option></>}
            </select>
            <select aria-label={es ? "Estado de membresía" : "Membership status"} className="rounded border px-1 text-sm" value={membership.status} onChange={event => member.mutate({ membershipId: membership.id, method: "PATCH", data: { status: event.target.value } })}><option value="active">Active</option><option value="suspended">Suspended</option><option value="invited">Invited</option></select>
          </div></div>; })}
    </CardContent></Card>
     <OrganizationRelationships
       context="company"
       companyId={company.id || id}
       companyName={company.name || company.companyName}
       companyClassification={classification}
       memberships={memberships}
     />
     <AlertDialog open={lifecycleOpen} onOpenChange={open => { if (!lifecycle.isPending) setLifecycleOpen(open); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle><ShieldAlert className="mr-2 inline h-5 w-5" />{company.isActive === false ? (es ? "¿Reactivar esta empresa?" : "Reactivate this company?") : (es ? "¿Suspender esta empresa?" : "Suspend this company?")}</AlertDialogTitle><AlertDialogDescription>{impact.isLoading ? (es ? "Calculando el impacto…" : "Calculating impact…") : impact.isError ? (es ? "No se pudo verificar el impacto. Reintenta o cierra este diálogo; no se aplicará ningún cambio." : "Could not verify impact. Retry or close this dialog; no change will be applied.") : company.isActive === false ? (es ? `La empresa y ${impact.data?.affectedUsers ?? memberships.length} usuario(s) podrán operar de nuevo.` : `The company and ${impact.data?.affectedUsers ?? memberships.length} user(s) can operate again.`) : (es ? `Se detendrán las operaciones para ${impact.data?.affectedUsers ?? memberships.length} usuario(s) y ${impact.data?.affectedQuotes ?? 0} cotización(es). Las membresías, invitaciones y datos se conservarán.` : `Operations will stop for ${impact.data?.affectedUsers ?? memberships.length} user(s) and ${impact.data?.affectedQuotes ?? 0} quote(s). Memberships, invitations, and data will be preserved.`)}</AlertDialogDescription></AlertDialogHeader>{impact.isError && <div className="px-6"><Button type="button" variant="outline" disabled={impact.isFetching || lifecycle.isPending} onClick={() => void impact.refetch()}>{impact.isFetching ? (es ? "Reintentando…" : "Retrying…") : (es ? "Reintentar impacto" : "Retry impact")}</Button></div>}<AlertDialogFooter><AlertDialogCancel disabled={lifecycle.isPending}>{es ? "Cancelar" : "Cancel"}</AlertDialogCancel><Button type="button" disabled={impact.isLoading || impact.isFetching || impact.isError || lifecycle.isPending} onClick={() => lifecycle.mutate(company.isActive === false)}>{company.isActive === false ? (es ? "Confirmar reactivación" : "Confirm reactivation") : (es ? "Confirmar suspensión" : "Confirm suspension")}</Button></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </div></DashboardLayout>;
}
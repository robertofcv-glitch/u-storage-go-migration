import { PlatformSelect } from "@/components/ui/platform-select";
import { AccountIdentity } from "@/components/AccountIdentity";
import { accountIdentityLabel } from "@shared/accountIdentity";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { getClientSidebarLinks } from "@/lib/clientSidebar";
import { useToast } from "@/hooks/use-toast";
import { useClientFetch, useClientWorkspace } from "@/components/client/ClientWorkspace";

export default function ClientCompany() {
  const { t, i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const fetch = useClientFetch();
  const workspace = useClientWorkspace();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [inviteLink, setInviteLink] = useState("");
  const [inviteRecipient, setInviteRecipient] = useState<{ companyId: string; email: string } | null>(null);
  const personal = !workspace || workspace.id === "personal";
  const canManage = !personal && ["owner", "admin"].includes(workspace.role);
  const request = async (url: string, method = "GET", body?: unknown, signal?: AbortSignal) => {
    const response = await fetch(url, { method, signal, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || (es ? "No se pudo completar la solicitud" : "Request failed"));
    return data;
  };
  const members = useQuery<any>({
    queryKey: ["/api/client/companies/memberships", workspace?.id],
    queryFn: ({ signal }) => request("/api/client/companies/memberships", "GET", undefined, signal),
    enabled: !personal,
  });
  const fail = (error: Error) => toast({ title: error.message, variant: "destructive" });
  const create = useMutation({
    mutationFn: () => request("/api/client/companies", "POST", { name: name.trim(), confirmed, requestId }),
    onSuccess: async () => {
      setName(""); setConfirmed(false); setRequestId(crypto.randomUUID());
      workspace?.markClean();
      await workspace?.refresh();
      toast({ title: es ? "Empresa creada" : "Company created", description: es ? "Tu espacio Personal no cambió. Selecciona la empresa en el selector de espacios." : "Your Personal workspace is unchanged. Select the company in the workspace selector." });
    },
    onError: fail,
  });
  const invite = useMutation({
    mutationFn: async () => ({
      ...await request("/api/client/companies/memberships", "POST", { email, role }),
      invitationContext: { companyId: workspace?.id, email },
    }),
    onSuccess: data => {
      workspace?.markClean();
      setInviteRecipient(data.invitationContext);
      setEmail("");
      setInviteLink(`${window.location.origin}/accept-company-invitation/${data.inviteToken}`);
      void qc.invalidateQueries({ queryKey: ["/api/client/companies/memberships"] });
      toast({ title: es ? "Enlace creado; no se envió correo" : "Link created; no email sent" });
    }, onError: fail,
  });
  const update = useMutation({
    mutationFn: ({ id, method = "PATCH", data }: { id: string; method?: string; data?: unknown }) =>
      request(`/api/client/companies/memberships/${id}`, method, data),
    onSuccess: async () => { await members.refetch(); await workspace?.refresh(); },
    onError: fail,
  });
  return <DashboardLayout links={getClientSidebarLinks(t)} userType="client"><div className="mx-auto max-w-5xl space-y-6">
    <header><h1 className="text-2xl font-bold">{es ? "Empresa y equipo" : "Company & team"}</h1>
      <p className="text-muted-foreground">{es ? "Las empresas son opcionales. Tu información personal permanece privada." : "Companies are optional. Your personal information stays private."}</p></header>
    <Card><CardHeader><CardTitle>{es ? "Crear empresa" : "Create company"}</CardTitle></CardHeader><CardContent className="space-y-4">
      <Input aria-label={es ? "Nombre de empresa" : "Company name"} value={name} maxLength={200} onChange={event => { setName(event.target.value); setConfirmed(false); }} placeholder={es ? "Nombre de empresa" : "Company name"} />
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
        {es ? "Confirmo crear un grupo nuevo. No se moverán ni compartirán mis cotizaciones o direcciones personales." : "I confirm creating a new group. My personal quotes and addresses will not be moved or shared."}</label>
      <Button disabled={name.trim().length < 2 || !confirmed || create.isPending} onClick={() => create.mutate()}>{create.isPending ? (es ? "Creando…" : "Creating…") : (es ? "Crear empresa" : "Create company")}</Button>
      <p className="text-sm text-muted-foreground">{es ? "¿Tu empresa ya existe? Pide a su propietario un enlace de invitación; no crees otra." : "Already have a company? Ask its owner for an invitation link; do not create another."}</p>
    </CardContent></Card>
    {personal ? <p className="rounded-lg border p-5">{es ? "Estás en Personal. Selecciona una empresa para consultar su equipo." : "You are in Personal. Select a company to see its team."}</p> :
      <Card><CardHeader><CardTitle>{workspace.name} · {es ? "Equipo" : "Team"}</CardTitle><p className="text-sm text-muted-foreground">{es ? "Los roles de empresa no conceden acceso administrativo ni autoridad comercial sobre cotizaciones ajenas." : "Company roles do not grant platform administration or commercial authority over another customer's quotes."}</p></CardHeader>
        <CardContent className="space-y-4">
          {members.isLoading ? <p role="status">{es ? "Cargando…" : "Loading…"}</p> : members.isError ? <div role="alert"><p>{es ? "No se pudo cargar el equipo" : "Could not load team"}</p><Button onClick={() => members.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div> : <>
            {canManage && <div className="flex flex-wrap gap-2"><Input className="min-w-48 flex-1" type="email" aria-label={es ? "Correo del miembro" : "Member email"} value={email} onChange={event => setEmail(event.target.value)} /><PlatformSelect className="rounded-md border bg-background px-3" aria-label={es ? "Rol de empresa" : "Company role"} value={role} onChange={event => setRole(event.target.value)}><option value="admin">Admin</option><option value="member">{es ? "Miembro" : "Member"}</option><option value="viewer">{es ? "Solo lectura" : "Viewer"}</option></PlatformSelect><Button disabled={!email || invite.isPending} onClick={() => invite.mutate()}>{es ? "Crear invitación" : "Create invitation"}</Button></div>}
            {inviteLink && inviteRecipient?.companyId === workspace?.id && <div className="min-w-0 space-y-2">
              <AccountIdentity pending invitedEmail={inviteRecipient?.email} />
              <div className="flex min-w-0 flex-wrap gap-2"><Input className="min-w-0" readOnly aria-label={es ? "Enlace de invitación" : "Invitation link"} value={inviteLink} /><Button variant="outline" onClick={() => navigator.clipboard.writeText(inviteLink)}>{es ? "Copiar" : "Copy"}</Button></div>
            </div>}
            {(members.data?.memberships || []).map((entry: any) => {
              const m = entry.membership;
              const editable = canManage && m.role !== "owner";
              return <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 border-b py-3">
                <div className="min-w-0"><AccountIdentity account={entry.user} invitedEmail={m.invitedEmail} pending={m.status === "invited"} /><Badge variant="outline">{m.role} · {m.status}</Badge></div>
                {editable && <div className="flex flex-wrap gap-2"><PlatformSelect disabled={update.isPending} className="rounded border bg-background px-2" aria-label={es ? "Cambiar rol" : "Change role"} value={m.role} onChange={event => update.mutate({ id: m.id, data: { role: event.target.value } })}><option value="admin">Admin</option><option value="member">{es ? "Miembro" : "Member"}</option><option value="viewer">{es ? "Solo lectura" : "Viewer"}</option></PlatformSelect>
                  {m.status !== "invited" && <Button size="sm" variant="outline" disabled={update.isPending} onClick={() => update.mutate({ id: m.id, data: { status: m.status === "active" ? "suspended" : "active" } })}>{m.status === "active" ? (es ? "Suspender" : "Suspend") : (es ? "Reactivar" : "Reactivate")}</Button>}
                  <Button size="sm" variant="destructive" disabled={update.isPending} onClick={() => { const who = entry.user ? accountIdentityLabel(entry.user, es) : `${es ? "Invitación pendiente" : "Pending invitation"} · ${m.invitedEmail || (es ? "Correo no disponible" : "Email unavailable")}`; if (window.confirm(es ? `¿Quitar la membresía de ${who}? No se elimina la cuenta ni su historial.` : `Remove membership for ${who}? The account and its history will not be deleted.`)) update.mutate({ id: m.id, method: "DELETE" }); }}>{es ? "Quitar" : "Remove"}</Button>
                </div>}
              </div>;
            })}
          </>}
        </CardContent></Card>}
  </div></DashboardLayout>;
}

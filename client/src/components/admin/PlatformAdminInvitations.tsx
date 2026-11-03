import { PlatformSelect } from "@/components/ui/platform-select";
import { useCallback, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Clock3, Mail, Plus, RefreshCw, ShieldCheck, UserRoundCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { platformRoleLabel } from "@shared/platformAdmin";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { apiRequest } from "@/lib/queryClient";
import { invalidateOrganizationQueries } from "@/lib/organization";
import { useToast } from "@/hooks/use-toast";
import { Link } from "wouter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PlatformInvitationImport } from "./PlatformInvitationImport";
import { PlatformInvitationBulkSend } from "./PlatformInvitationBulkSend";

interface PlatformInvitation {
  id: string;
  fullName: string;
  email: string;
  roleSlug: string;
  roleName: string;
  status: "draft" | "pending" | "accepted" | "revoked" | string;
  deliveryStatus: "not_sent" | "blocked" | "queued" | "provider_accepted" | "failed" | "uncertain" | string;
  expiresAt?: string | null;
  acceptedAt?: string | null;
  acceptedUserId?: string | null;
  supersededByDirectGrant?: boolean;
  version: number;
}

interface PlatformRole { slug: string; name: string }
interface InvitationPayload {
  invitations: PlatformInvitation[];
  roles: PlatformRole[];
  delivery?: { ready: boolean; reason: string | null };
}
interface ApiError extends Error { code?: string }

function describeApiError(error: unknown, fallback: string): { message: string; code?: string; supportReference?: string; status?: number } {
  if (!(error instanceof Error)) return { message: fallback };
  const raw = error.message.replace(/^\d{3}:\s*/, "");
  try {
    const payload = JSON.parse(raw) as { message?: string; code?: string; supportReference?: string; error?: { code?: string; message?: string } };
    return { message: fallback, code: payload.code || payload.error?.code,
      status: Number(error.message.slice(0, 3)),
      supportReference: /^[0-9a-f-]{36}$/.test(payload.supportReference || "") ? payload.supportReference : undefined };
  } catch {
    return { message: fallback, code: (error as ApiError).code, status: Number(error.message.slice(0, 3)) };
  }
}

function dateLabel(value: string | null | undefined, locale: string) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

export function PlatformAdminInvitations() {
  const { i18n } = useTranslation();
  const es = (i18n.resolvedLanguage || i18n.language).toLowerCase().startsWith("es");
  const identity = useCurrentIdentity();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const sessionScope = identity.sessionId || "signed-out";
  const queryKey = ["/api/admin/platform-invitations", sessionScope] as const;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<PlatformInvitation | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [roleSlug, setRoleSlug] = useState("");
  const [actionError, setActionError] = useState("");
  const [bulkSending, setBulkSending] = useState(false);

  const invitations = useQuery<InvitationPayload>({
    queryKey,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/platform-invitations", { credentials: "include", signal });
      if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
      return response.json() as Promise<InvitationPayload>;
    },
    enabled: identity.isSuccess && !identity.data?.isImpersonated,
    staleTime: 15_000,
    retry: false,
  });

  const resetForm = useCallback(() => {
    setEditing(null);
    setFullName("");
    setEmail("");
    setRoleSlug("");
    setActionError("");
  }, []);

  useEffect(() => {
    resetForm();
    setDialogOpen(false);
  }, [identity.sessionId, identity.data?.user?.id, identity.data?.isImpersonated, resetForm]);

  const refreshRelated = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey }),
      invalidateOrganizationQueries(queryClient),
      queryClient.invalidateQueries({ queryKey: ["/api/admin/admins"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/admin/non-admin-users"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/staff-access"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/admin/access-requests"] }),
    ]);
  };

  const saveMutation = useMutation({
    mutationFn: async (data: { fullName: string; email: string; roleSlug: string; id?: string; version?: number }) => {
      const response = data.id
        ? await apiRequest("PATCH", `/api/admin/platform-invitations/${encodeURIComponent(data.id)}`, {
          fullName: data.fullName, email: data.email, roleSlug: data.roleSlug, version: data.version,
        })
        : await apiRequest("POST", "/api/admin/platform-invitations", {
          fullName: data.fullName, email: data.email, roleSlug: data.roleSlug,
        });
      return response.json() as Promise<{ invitation: PlatformInvitation }>;
    },
    onSuccess: async () => {
      setDialogOpen(false);
      resetForm();
      await refreshRelated();
      toast({ title: es ? "Invitación guardada" : "Invitation saved" });
    },
    onError: error => {
      const details = describeApiError(error, es ? "No se pudo guardar." : "Could not save invitation.");
      setActionError(details.code ? `${details.message} · ${es ? "Código" : "Code"}: ${details.code}` : details.message);
    },
  });

  const lifecycleMutation = useMutation({
    mutationFn: async ({ item, action }: { item: PlatformInvitation; action: "send" | "resend" | "revoke" }) => {
      const response = await apiRequest("POST", `/api/admin/platform-invitations/${encodeURIComponent(item.id)}/${action}`, { version: item.version });
      return response.json() as Promise<{ invitation: PlatformInvitation }>;
    },
    onSuccess: async () => {
      setActionError("");
      await refreshRelated();
      toast({ title: es ? "Estado de invitación actualizado" : "Invitation status updated" });
    },
    onError: error => {
      const details = describeApiError(error, es ? "No se pudo completar la acción." : "Could not complete this action.");
      setActionError(details.code ? `${details.message} · ${es ? "Código" : "Code"}: ${details.code}` : details.message);
    },
  });

  const canManage = identity.isSuccess && !identity.data?.isImpersonated && invitations.isSuccess;
  const roles = canManage ? invitations.data?.roles || [] : [];
  const openCreate = () => {
    resetForm();
    setRoleSlug(roles[0]?.slug || "");
    setDialogOpen(true);
  };
  const openEdit = (item: PlatformInvitation) => {
    setEditing(item);
    setFullName(item.fullName);
    setEmail(item.email);
    setRoleSlug(item.roleSlug);
    setActionError("");
    setDialogOpen(true);
  };
  const pending = (invitations.data?.invitations || []).filter(item => item.status === "draft" || item.status === "pending");
  const active = (invitations.data?.invitations || []).filter(item => ["accepted", "revoked"].includes(item.status));
  const listError = invitations.isError
    ? describeApiError(invitations.error, es ? "No se pudieron cargar las invitaciones." : "Invitations could not be loaded.")
    : null;
  const accessDenied = identity.data?.isImpersonated || listError?.status === 403 ||
    ["SUPERADMIN_REQUIRED", "IMPERSONATION_NOT_ALLOWED"].includes(listError?.code || "");
  const signInRequired = listError?.status === 401;
  const setupRequired = listError?.code === "INVITATION_SETUP_REQUIRED";
  const loadGuidance = accessDenied
    ? es ? "Acceso denegado. Usa una sesión sin suplantación y el rol activo de superadministrador." : "Access denied. Use a non-impersonating session with the active superadministrator role."
    : signInRequired
    ? es ? "Tu sesión no está disponible. Inicia sesión de nuevo y actualiza este panel." : "Your session is unavailable. Sign in again, then refresh this panel."
    : setupRequired
    ? es ? "Las invitaciones requieren una revisión de configuración. El responsable técnico debe verificar el esquema y los permisos de la base de datos mediante el proceso de liberación aprobado. No se modificó la configuración." : "Invitations require a setup review. The technical operator must verify database schema and privileges through the approved release process. No setup was changed."
    : es ? "No se pudieron cargar los roles y el historial. Reintenta; si el problema continúa, comparte la referencia con soporte técnico. No se envió ninguna invitación." : "Roles and history could not be loaded. Retry; if the problem continues, share the reference with technical support. No invitation was sent.";
  const statusText = (status: string) => ({
    draft: es ? "No invitado" : "Not invited",
    pending: es ? "Pendiente" : "Pending",
    accepted: es ? "Aceptada por destinatario" : "Accepted by recipient",
    revoked: es ? "Revocada" : "Revoked",
    not_sent: es ? "No enviada" : "Not sent",
    blocked: es ? "Bloqueada" : "Blocked",
    queued: es ? "En cola" : "Queued",
    provider_accepted: es ? "Aceptada por proveedor" : "Provider accepted",
    failed: es ? "Fallida" : "Failed",
    uncertain: es ? "Resultado incierto" : "Uncertain",
  } as Record<string, string>)[status] || status.replaceAll("_", " ");

  return <section aria-labelledby="platform-invitations-heading">
    <Card className="border-[color-mix(in_srgb,var(--usg-purple)_22%,var(--usg-border))]">
      <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle id="platform-invitations-heading" className="flex items-center gap-2 text-[var(--usg-purple)]">
            <ShieldCheck className="h-5 w-5" />{es ? "Acceso a la plataforma" : "Platform access"}
          </CardTitle>
          <CardDescription className="mt-2 max-w-2xl">
            {es ? "Las invitaciones pendientes no son cuentas activas. Aquí puedes ver quién ya tiene acceso y quién todavía debe aceptar." : "Pending invitations are not active accounts. See who already has access and who still needs to accept."}
          </CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/dashboard/usuarios?tab=administration" className="inline-flex h-9 items-center justify-center rounded-md border bg-background px-3 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <UserRoundCheck className="mr-2 h-4 w-4" />{es ? "Asignar a cuenta existente" : "Assign existing account"}
          </Link>
          <Button variant="outline" size="sm" onClick={() => void invitations.refetch()} disabled={bulkSending || invitations.isFetching || !!identity.data?.isImpersonated || !identity.isSuccess}>
            <RefreshCw className={`mr-2 h-4 w-4 ${invitations.isFetching ? "animate-spin" : ""}`} />{es ? "Actualizar" : "Refresh"}
          </Button>
          <Button size="sm" onClick={openCreate} disabled={bulkSending || !roles.length}>
            <Plus className="mr-2 h-4 w-4" />{es ? "Nueva invitación" : "New invitation"}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-7">
        {invitations.isSuccess && invitations.data.delivery && (
          <div role="status" className="rounded-lg border bg-muted/30 p-3 text-sm">
            {invitations.data.delivery.ready
              ? es ? "Remitente de Gmail verificado. Cada invitación se envía únicamente al pulsar Enviar; los demás correos siguen pausados."
                : "Gmail sender verified. Invitations send only when you select Send; other email remains paused."
              : invitations.data.delivery.reason === "INVITATION_SETUP_REQUIRED"
                ? es ? "El envío requiere publicar las tablas de invitaciones y evidencia de correo. Puedes guardar borradores; todavía no se enviarán correos."
                  : "Sending requires publishing the invitation and email-evidence tables. You can save drafts; no email will be sent yet."
                : es ? "El envío de invitaciones está pausado: falta completar o verificar la configuración de Gmail. Puedes guardar borradores y volver a actualizar."
                  : "Invitation sending is paused: Gmail configuration needs completion or verification. You can save drafts and refresh again."}
          </div>
        )}
        {identity.data?.isImpersonated ? <div role="alert" className="rounded-lg border p-4 text-sm">{loadGuidance}</div> : invitations.isLoading ? <div role="status" aria-label={es ? "Cargando invitaciones" : "Loading invitations"} className="space-y-3">
          <div className="h-16 animate-pulse rounded-lg bg-muted" /><div className="h-16 animate-pulse rounded-lg bg-muted" />
        </div> : invitations.isError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <span>{loadGuidance}{listError?.supportReference && <span className="ml-2 break-all font-mono text-xs">{es ? "Referencia" : "Reference"}: {listError.supportReference}</span>}</span>
          {!accessDenied && !signInRequired && <Button variant="outline" size="sm" disabled={invitations.isFetching} onClick={() => void invitations.refetch()}>{es ? "Reintentar" : "Retry"}</Button>}
        </div> : <>
          <div>
            <div className="mb-3 flex items-center gap-2"><Mail className="h-4 w-4 text-[var(--usg-orange)]" /><h3 className="font-semibold">{es ? "Invitaciones pendientes" : "Pending invitations"}</h3><Badge variant="secondary">{pending.length}</Badge></div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{es ? "Importación por lote" : "Bulk import"}</p>
                <p className="text-xs text-muted-foreground">{es ? "Revisa filas y guarda solo borradores válidos." : "Review rows and save valid drafts only."}</p>
              </div>
              <div className="flex flex-wrap gap-2">
              <PlatformInvitationBulkSend
                key={`${sessionScope}:${identity.data?.user?.id}:${identity.data?.user?.activePlatformRole}:${identity.data?.isImpersonated}`}
                invitations={invitations.data?.invitations || []}
                roles={roles}
                disabled={!canManage || lifecycleMutation.isPending || saveMutation.isPending}
                deliveryReady={invitations.data?.delivery?.ready === true}
                onRefresh={refreshRelated}
                onBusyChange={setBulkSending}
              />
              <PlatformInvitationImport
                roles={roles}
                existingEmails={pending.map(item => item.email)}
                disabled={!canManage || bulkSending}
                deliveryReady={invitations.data?.delivery?.ready === true}
                onRefresh={refreshRelated}
                sessionScope={`${identity.sessionId || "signed-out"}:${identity.data?.user?.id || "unknown"}:${identity.data?.user?.activePlatformRole || ""}:${identity.data?.isImpersonated ? "impersonated" : "direct"}`}
              />
              </div>
            </div>
            {!pending.length ? <div className="rounded-lg border border-dashed px-4 py-7 text-center text-sm text-muted-foreground">{es ? "No hay invitaciones pendientes. Las cuentas activas se muestran por separado." : "No pending invitations. Active accounts are shown separately."}</div> :
              <div className="space-y-3">{pending.map(item => {
                const canResend = item.status === "pending" && !["queued", "uncertain"].includes(item.deliveryStatus);
                const canSend = item.status === "draft";
                return <article key={item.id} className="rounded-xl border bg-card p-4">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2"><h4 className="font-semibold">{item.fullName}</h4><Badge variant="outline">{statusText(item.status)}</Badge><Badge variant="secondary">{platformRoleLabel({ slug: item.roleSlug, name: item.roleName }, i18n.language)}</Badge></div>
                      <p className="mt-1 break-all text-sm text-muted-foreground">{item.email}</p>
                      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
                        <span>{es ? "Envío" : "Delivery"}: <span className="font-medium text-foreground">{statusText(item.deliveryStatus)}</span></span>
                        <span>{es ? "Vence" : "Expires"}: {dateLabel(item.expiresAt, es ? "es-MX" : "en-US")}</span>
                      </div>
                      {item.deliveryStatus === "provider_accepted" && <p className="mt-2 text-xs leading-5 text-muted-foreground">{es ? "El proveedor aceptó la solicitud de envío; esto no confirma que el correo haya sido entregado." : "The provider accepted the send request; this does not confirm that the email was delivered."}</p>}
                      {item.deliveryStatus === "uncertain" && <p className="mt-2 text-xs leading-5 text-amber-800">{es ? "El resultado del envío no se pudo confirmar. No vuelvas a enviar hasta resolverlo para evitar reemplazar un enlace válido." : "The send outcome could not be confirmed. Resolve this before retrying to avoid replacing a valid link."}</p>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" disabled={bulkSending} onClick={() => openEdit(item)}>{es ? "Editar" : "Edit"}</Button>
                      {canSend && <Button size="sm" onClick={() => lifecycleMutation.mutate({ item, action: "send" })} disabled={bulkSending || lifecycleMutation.isPending || invitations.data?.delivery?.ready === false}>{es ? "Enviar invitación" : "Send invitation"}</Button>}
                      {canResend && <Button size="sm" variant="outline" onClick={() => lifecycleMutation.mutate({ item, action: "resend" })} disabled={bulkSending || lifecycleMutation.isPending || invitations.data?.delivery?.ready === false}>{es ? "Reemplazar enlace y reenviar" : "Replace link & resend"}</Button>}
                      {(item.status === "pending" || item.status === "draft") && <Button size="sm" variant="destructive" onClick={() => {
                        if (window.confirm(es ? `¿Revocar la invitación de ${item.fullName} · ${item.email}?` : `Revoke the invitation for ${item.fullName} · ${item.email}?`)) lifecycleMutation.mutate({ item, action: "revoke" });
                      }} disabled={bulkSending || lifecycleMutation.isPending}>{es ? "Revocar" : "Revoke"}</Button>}
                    </div>
                  </div>
                </article>;
              })}</div>}
          </div>
          <div className="border-t pt-5">
            <div className="mb-3 flex items-center gap-2"><UserRoundCheck className="h-4 w-4 text-[var(--usg-purple)]" /><h3 className="font-semibold">{es ? "Historial de invitaciones" : "Invitation history"}</h3><Badge variant="secondary">{active.length}</Badge></div>
            <p className="mb-3 text-xs text-muted-foreground">{es ? "La aceptación es histórica y no confirma acceso vigente. Consulta la cuenta en el directorio." : "Acceptance is historical, not proof of current access. Check the account in the directory."}</p>
            {!active.length ? <div className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{es ? "Aún no hay invitaciones aceptadas en esta lista." : "There are no accepted invitations in this list yet."}</div> :
              <div className="divide-y rounded-lg border">{active.map(item => <div key={item.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0"><p className="font-medium">{item.fullName}</p><p className="break-all text-sm text-muted-foreground">{item.email}</p></div>
                <div className="flex flex-wrap items-center gap-2"><Badge variant="secondary">{platformRoleLabel({ slug: item.roleSlug, name: item.roleName }, i18n.language)}</Badge><Badge>{statusText(item.status)}</Badge><span className="text-xs text-muted-foreground">{es ? "Envío" : "Delivery"}: <span className="font-medium text-foreground">{statusText(item.deliveryStatus)}</span></span>{item.acceptedAt && <span className="text-xs text-muted-foreground">{es ? "Aceptada" : "Accepted"} · {dateLabel(item.acceptedAt, es ? "es-MX" : "en-US")}</span>}</div>
                {item.status === "revoked" && item.supersededByDirectGrant && <p className="text-xs text-muted-foreground">{es ? "Esta invitación fue reemplazada administrativamente por una asignación directa; no fue aceptada por el destinatario." : "This invitation was administratively superseded by a direct access assignment; it was not accepted by the recipient."}</p>}
              </div>)}</div>}
          </div>
          {roles.length === 0 && <div role="note" className="flex items-start gap-2 rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-950"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{es ? "No hay roles activos con una política válida para asignar. Revisa las definiciones y módulos en la administración de roles; después actualiza este panel. No se crean roles automáticamente." : "No active roles with a valid policy are available to assign. Review role definitions and modules in role administration, then refresh this panel. Roles are not created automatically."}</div>}
          {actionError && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{actionError}</p>}
        </>}
      </CardContent>
    </Card>
    <Dialog open={dialogOpen} onOpenChange={open => { setDialogOpen(open); if (!open) resetForm(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{editing ? (es ? "Editar invitación" : "Edit invitation") : (es ? "Nueva invitación de plataforma" : "New platform invitation")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div><Label htmlFor="platform-invite-name">{es ? "Nombre completo" : "Full name"}</Label><Input id="platform-invite-name" autoComplete="name" maxLength={120} value={fullName} onChange={event => setFullName(event.target.value)} /></div>
          <div><Label htmlFor="platform-invite-email">{es ? "Correo electrónico" : "Email address"}</Label><Input id="platform-invite-email" type="email" autoComplete="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></div>
          <div><Label htmlFor="platform-invite-role">{es ? "Rol de plataforma" : "Platform role"}</Label><PlatformSelect id="platform-invite-role" className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm" value={roleSlug} onChange={event => setRoleSlug(event.target.value)}><option value="">{es ? "Selecciona un rol" : "Choose a role"}</option>{roles.map(role => <option key={role.slug} value={role.slug}>{platformRoleLabel(role, i18n.language)}</option>)}</PlatformSelect></div>
          <p className="flex items-start gap-2 rounded-md bg-muted/60 p-3 text-xs leading-5 text-muted-foreground"><Clock3 className="mt-0.5 h-4 w-4 shrink-0" />{es ? "Guardar solo crea o actualiza el registro. El envío requiere una acción explícita." : "Saving only creates or updates the record. Sending requires a separate, explicit action."}</p>
          {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
        </div>
        <DialogFooter>
          {!editing && email.trim() && <Link href={`/admin/dashboard/usuarios?tab=administration&grantSearch=${encodeURIComponent(email.trim())}`} className="inline-flex h-10 items-center justify-center rounded-md px-3 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {es ? "Buscar cuenta existente" : "Find existing account"}
          </Link>}
          <Button variant="outline" onClick={() => { setDialogOpen(false); resetForm(); }}>{es ? "Cancelar" : "Cancel"}</Button>
          <Button onClick={() => saveMutation.mutate({ fullName: fullName.trim(), email: email.trim(), roleSlug, ...(editing ? { id: editing.id, version: editing.version } : {}) })} disabled={!canManage || !roles.some(role => role.slug === roleSlug) || !fullName.trim() || !email.trim() || !roleSlug || saveMutation.isPending}>
            {saveMutation.isPending ? (es ? "Guardando…" : "Saving…") : (es ? "Guardar" : "Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}

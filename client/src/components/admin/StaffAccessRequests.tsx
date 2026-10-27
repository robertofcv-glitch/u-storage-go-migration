import { PlatformSelect } from "@/components/ui/platform-select";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, Clock3, RefreshCw, ShieldCheck, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { platformRoleLabel } from "@shared/platformAdmin";
import type { StaffApplication, StaffReviewAccess } from "@shared/staffAccess";
import { apiRequest } from "@/lib/queryClient";
import { invalidateOrganizationQueries } from "@/lib/organization";
import { currentIdentityQueryKey, useCurrentIdentity } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";

function readError(error: unknown, fallback: string) {
  if (!(error instanceof Error) || !error.message) return fallback;
  const message = error.message.replace(/^\d{3}:\s*/, "");
  try {
    const payload = JSON.parse(message) as { message?: string };
    return payload.message || message;
  } catch {
    return message;
  }
}

export function StaffAccessRequests() {
  const { i18n } = useTranslation();
  const es = i18n.language.toLowerCase().startsWith("es");
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const identity = useCurrentIdentity();
  const [roleById, setRoleById] = useState<Record<string, string>>({});
  const [reasonById, setReasonById] = useState<Record<string, string>>({});
  const reviewer = useQuery<StaffReviewAccess>({ queryKey: ["/api/staff-access/reviewer"], staleTime: 30_000 });
  const requests = useQuery<{ requests: StaffApplication[] }>({
    queryKey: ["/api/admin/access-requests"],
    enabled: reviewer.data?.canReview === true,
  });
  const reviewSuccess = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["/api/admin/access-requests"] }),
      invalidateOrganizationQueries(queryClient),
      queryClient.invalidateQueries({ queryKey: ["/api/admin/admins"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/admin/non-admin-users"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/impersonate/users"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/impersonate/current"] }),
      queryClient.invalidateQueries({ queryKey: currentIdentityQueryKey(identity.sessionId) }),
    ]);
  };
  const approve = useMutation({
    mutationFn: async ({ id, roleSlug }: { id: string; roleSlug: string }) => {
      const res = await apiRequest("POST", `/api/admin/access-requests/${encodeURIComponent(id)}/approve`, { roleSlug });
      return res.json();
    },
    onSuccess: async () => {
      await reviewSuccess();
      toast({ title: es ? "Solicitud aprobada" : "Application approved" });
    },
    onError: (error: unknown) => toast({ title: es ? "No se pudo aprobar" : "Approval failed", description: readError(error, ""), variant: "destructive" }),
  });
  const deny = useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => apiRequest("POST", `/api/admin/access-requests/${encodeURIComponent(id)}/deny`, { reason }),
    onSuccess: async () => {
      await reviewSuccess();
      toast({ title: es ? "Solicitud rechazada" : "Application denied" });
    },
    onError: (error: unknown) => toast({ title: es ? "No se pudo rechazar" : "Denial failed", description: readError(error, ""), variant: "destructive" }),
  });

  if (reviewer.isLoading) return <Card><CardContent className="py-5"><div className="h-4 w-56 animate-pulse rounded bg-muted" /></CardContent></Card>;
  if (reviewer.isError) return <Card className="border-destructive/30"><CardContent className="flex flex-wrap items-center justify-between gap-3 py-5 text-sm"><span>{readError(reviewer.error, es ? "No se pudo comprobar el acceso de revisión." : "Could not verify review access.")}</span><Button variant="outline" size="sm" onClick={() => void reviewer.refetch()}>{es ? "Reintentar" : "Retry"}</Button></CardContent></Card>;
  if (!reviewer.data?.canReview) return null;

  const pending = (requests.data?.requests || []).filter(request => request.status === "pending");
  return <section aria-labelledby="staff-applications-heading">
    <Card className="border-[color-mix(in_srgb,var(--usg-orange)_35%,var(--usg-border))]">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
        <div>
          <CardTitle id="staff-applications-heading" className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-[var(--usg-purple)]" />{es ? "Solicitudes de acceso del personal" : "Staff access applications"} <Badge variant="secondary">{pending.length}</Badge></CardTitle>
          <CardDescription className="mt-2">{es ? "Revisa cada solicitud y asigna un rol de plataforma específico. La aprobación no es automática." : "Review each application and assign a specific platform role. Registration never grants staff access automatically."}</CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={() => void requests.refetch()} disabled={requests.isFetching}><RefreshCw className={`mr-2 h-4 w-4 ${requests.isFetching ? "animate-spin" : ""}`} />{es ? "Actualizar" : "Refresh"}</Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {requests.isLoading ? <div className="space-y-3" role="status"><div className="h-20 animate-pulse rounded-lg bg-muted" /><div className="h-20 animate-pulse rounded-lg bg-muted" /></div> :
          requests.isError ? <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"><p>{readError(requests.error, es ? "No se pudieron cargar las solicitudes." : "Applications could not be loaded.")}</p><Button variant="outline" size="sm" className="mt-3" onClick={() => void requests.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div> :
          pending.length === 0 ? <div className="rounded-lg border border-dashed px-5 py-8 text-center"><Clock3 className="mx-auto mb-2 h-5 w-5 text-muted-foreground" /><p className="font-medium">{es ? "No hay solicitudes pendientes" : "No pending applications"}</p><p className="mt-1 text-sm text-muted-foreground">{es ? "Las nuevas solicitudes aparecerán aquí." : "New applications will appear here."}</p></div> :
          pending.map(application => {
            const selectedRole = roleById[application.id] || "";
            const reason = reasonById[application.id] || "";
            return <article key={application.id} className="grid gap-4 rounded-xl border bg-card p-4 lg:grid-cols-[minmax(0,1fr)_minmax(250px,320px)]">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{application.fullName}</h3><Badge variant="outline">{es ? "Pendiente" : "Pending"}</Badge></div>
                <p className="mt-1 break-all text-sm text-muted-foreground">{application.email}</p>
                {application.phone && <p className="mt-1 text-sm text-muted-foreground">{application.phone}</p>}
                {application.company && <p className="mt-2 text-sm"><span className="font-medium">{es ? "Área / empresa:" : "Team / company:"}</span> {application.company}</p>}
                {application.justification && <p className="mt-3 whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-sm leading-6">{application.justification}</p>}
                <p className="mt-3 text-xs text-muted-foreground">{es ? "Recibida" : "Received"} · {new Date(application.createdAt).toLocaleString(es ? "es-MX" : "en-US")}</p>
              </div>
              <div className="space-y-3">
                <label className="block text-sm font-medium" htmlFor={`staff-role-${application.id}`}>{es ? "Rol de plataforma requerido" : "Required platform role"}</label>
                <PlatformSelect id={`staff-role-${application.id}`} className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={selectedRole} onChange={event => setRoleById(prev => ({ ...prev, [application.id]: event.target.value }))}>
                  <option value="">{es ? "Selecciona un rol" : "Choose a role"}</option>
                  {reviewer.data.roles.map(role => <option key={role.slug} value={role.slug}>{platformRoleLabel(role, i18n.language)}</option>)}
                </PlatformSelect>
                <Button className="w-full" disabled={!selectedRole || approve.isPending || deny.isPending} onClick={() => approve.mutate({ id: application.id, roleSlug: selectedRole })}><Check className="mr-2 h-4 w-4" />{es ? "Aprobar con este rol" : "Approve with this role"}</Button>
                <label className="block text-sm font-medium" htmlFor={`staff-reason-${application.id}`}>{es ? "Motivo del rechazo" : "Reason for denial"}</label>
                <Textarea id={`staff-reason-${application.id}`} rows={2} maxLength={1000} value={reason} onChange={event => setReasonById(prev => ({ ...prev, [application.id]: event.target.value }))} placeholder={es ? "Explica brevemente (requerido)" : "Briefly explain (required)"} />
                <Button variant="destructive" className="w-full" disabled={reason.trim().length < 3 || deny.isPending || approve.isPending} onClick={() => deny.mutate({ id: application.id, reason: reason.trim() })}><X className="mr-2 h-4 w-4" />{es ? "Rechazar solicitud" : "Deny application"}</Button>
              </div>
            </article>;
          })}
        {reviewer.data.roles.length === 0 && <div role="note" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{es ? "No hay roles de plataforma asignables disponibles. No es posible aprobar solicitudes todavía." : "No assignable platform roles are available. Applications cannot be approved yet."}</div>}
      </CardContent>
    </Card>
  </section>;
}

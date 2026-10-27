import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, Loader2, Search, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { platformRoleLabel } from "@shared/platformAdmin";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { invalidateOrganizationQueries } from "@/lib/organization";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PlatformSelect } from "@/components/ui/platform-select";

interface Account { id: string; fullName: string; email: string }
interface AccountDetail {
  account: Account;
  state: "nonstaff" | "staff" | "legacy";
  eligible: boolean;
  reason: string | null;
  roles: Array<{ slug: string; name: string }>;
  assignedRoles: string[];
}
interface ApiFailure extends Error { code?: string }

function errorCode(error: unknown) {
  if (!(error instanceof Error)) return "";
  try {
    const payload = JSON.parse(error.message.replace(/^\d{3}:\s*/, ""));
    return payload.code || payload.error?.code || "";
  } catch { return (error as ApiFailure).code || ""; }
}

const guidance: Record<string, [string, string]> = {
  SUPERADMIN_REQUIRED: ["Usa una sesión sin suplantación con Super Admin como rol activo.", "Use a non-impersonating session with Super Admin as the active role."],
  ACCOUNT_LINK_REVIEW_REQUIRED: ["La vinculación de esta cuenta requiere revisión. Resuelve la identidad antes de asignar acceso.", "This account link needs review. Resolve the identity before assigning access."],
  VERIFIED_SIGNIN_REQUIRED: ["La cuenta debe completar un inicio de sesión verificado antes de recibir acceso interno.", "The account must complete verified sign-in before receiving internal access."],
  STAFF_EMAIL_NOT_ALLOWED: ["El correo de la cuenta no cumple la política de personal. Revisa la identidad y el correo autorizado.", "The account email does not meet staff policy. Review the identity and approved email."],
  ACCOUNT_INACTIVE: ["La cuenta está inactiva. Reactívala o revisa su estado antes de continuar.", "The account is inactive. Reactivate it or review its status before continuing."],
  EXISTING_STAFF_REVIEW_REQUIRED: ["La cuenta ya tiene acceso interno. Revisa el registro de persona; no se duplicó ningún rol.", "This account already has internal access. Review its person record; no role was duplicated."],
  ROLE_NOT_ASSIGNABLE: ["Ese rol ya no se puede asignar. Actualiza la lista y selecciona un rol disponible.", "That role is no longer assignable. Refresh the list and choose an available role."],
  DELIVERY_REVIEW_REQUIRED: ["Hay una invitación en curso o con entrega incierta. Pide a un operador técnico que revise su estado antes de intentar una asignación directa; no envíes otra invitación.", "An invitation is still active or its delivery is uncertain. Ask a technical operator to review its status before attempting a direct grant; do not send another invitation."],
  ACCESS_CHANGED: ["El acceso cambió mientras revisabas. Actualiza la cuenta y confirma de nuevo.", "Access changed while you were reviewing. Refresh the account and confirm again."],
  INTERNAL_ACCESS_UNAVAILABLE: ["El servicio de acceso interno no está disponible. Reintenta; no se aplicó ningún cambio.", "Internal access is unavailable. Retry; no change was applied."],
};

export function DirectInternalAccess({ personId, initialSearch = "", legacyPanel }: {
  personId?: string;
  initialSearch?: string;
  legacyPanel?: ReactNode;
}) {
  const { i18n } = useTranslation();
  const es = (i18n.resolvedLanguage || i18n.language).toLowerCase().startsWith("es");
  const identity = useCurrentIdentity();
  const queryClient = useQueryClient();
  const session = identity.sessionId || "signed-out";
  const identityData = identity.data as {
    user?: { id?: string; activePlatformRole?: string | null; platformRoles?: string[] } | null;
    operatorAccess?: { activePlatformRole?: string | null; platformRoles?: string[] } | null;
    isImpersonated?: boolean;
  } | undefined;
  const operator = identityData?.operatorAccess || identityData?.user;
  const canGrant = identity.isSuccess && identityData?.isImpersonated !== true &&
    operator?.activePlatformRole === "super_admin" && operator.platformRoles?.includes("super_admin") === true;
  const [search, setSearch] = useState(initialSearch);
  const [selectedId, setSelectedId] = useState(personId || "");
  const [roleSlug, setRoleSlug] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [actionError, setActionError] = useState("");
  const query = search.trim();

  useEffect(() => {
    setSearch(initialSearch);
    setSelectedId(personId || "");
    setRoleSlug("");
    setConfirmOpen(false);
    setActionError("");
  }, [initialSearch, personId, session, identityData?.user?.id, identityData?.isImpersonated, canGrant]);

  const accountsQuery = useQuery<{ accounts: Account[] }>({
    queryKey: ["/api/admin/internal-access/accounts", "search", query, session],
    enabled: !personId && canGrant && query.length >= 2 && query.length <= 120,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/admin/internal-access/accounts?q=${encodeURIComponent(query)}`, { credentials: "include", signal });
      if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
      return response.json();
    },
    retry: false,
  });
  const detailQuery = useQuery<{ account: Account; state: AccountDetail["state"]; eligible: boolean; reason: string | null; roles: AccountDetail["roles"]; assignedRoles: string[] }>({
    queryKey: ["/api/admin/internal-access/accounts", "detail", selectedId, session],
    enabled: !!selectedId && canGrant,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/admin/internal-access/accounts/${encodeURIComponent(selectedId)}`, { credentials: "include", signal });
      if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
      return response.json();
    },
    retry: false,
  });
  const detail: AccountDetail | undefined = detailQuery.data?.account ? {
    account: detailQuery.data.account, state: detailQuery.data.state, eligible: detailQuery.data.eligible,
    reason: detailQuery.data.reason, roles: detailQuery.data.roles || [], assignedRoles: detailQuery.data.assignedRoles || [],
  } : undefined;
  const choices = useMemo(() => detail?.roles || [], [detail?.roles]);
  useEffect(() => {
    setRoleSlug("");
    setActionError("");
    setConfirmOpen(false);
  }, [selectedId, session]);

  const grant = useMutation({
    mutationFn: async () => {
      if (!canGrant || !detail?.eligible || !roleSlug) throw new Error("ACCESS_CHANGED");
      const response = await fetch("/api/admin/internal-access/grants", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId: detail.account.id, roleSlug, expectedEmail: detail.account.email }),
      });
      if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
      return response.json() as Promise<{ granted: true; roleSlug: string }>;
    },
    onSuccess: async () => {
      setConfirmOpen(false);
      setActionError("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/admin/users/${selectedId}`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/users/${selectedId}/roles`] }),
        queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/admin/admins"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/admin/non-admin-users"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/admin/internal-access/accounts"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/admin/internal-access"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/admin/platform-invitations"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/staff-access"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/staff-access/requests"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/staff-access/reviewer"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/admin/access-requests"] }),
        queryClient.invalidateQueries({ queryKey: identity.queryKey }),
        invalidateOrganizationQueries(queryClient),
      ]);
      setRoleSlug("");
    },
    onError: error => setActionError(guidance[errorCode(error)]?.[es ? 0 : 1] ||
      (es ? "No se pudo asignar el acceso. Revisa el estado de la cuenta e inténtalo de nuevo." : "Access could not be assigned. Review the account status and try again.")),
  });

  const busyDenied = identity.isSuccess && !canGrant;
  const selectedAccount = detail?.account;
  const code = errorCode(detailQuery.error);
  const loadError = detailQuery.isError
    ? guidance[code]?.[es ? 0 : 1] || (es ? "No se pudo verificar la cuenta. Reintenta antes de continuar." : "The account could not be verified. Retry before continuing.")
    : "";
  const showLegacy = detail?.state === "legacy" || detail?.state === "staff";
  const roleLabel = (role: { slug: string; name: string }) => platformRoleLabel(role, i18n.language);

  return <Card className="border-[color-mix(in_srgb,var(--usg-purple)_24%,var(--usg-border))]" data-testid="direct-internal-access">
    <CardHeader>
      <CardTitle className="flex items-center gap-2 text-[var(--usg-purple)]"><ShieldCheck className="h-5 w-5" />{es ? "Asignación directa de acceso" : "Direct internal access"}</CardTitle>
      <CardDescription>{personId
        ? es ? "Asigna un rol restringido a esta cuenta existente. No se envía correo ni se requiere aceptación." : "Assign a restricted role to this existing account. No email or acceptance is required."
        : es ? "Busca una cuenta existente por nombre o correo. Esta acción asigna acceso de inmediato y no envía una invitación." : "Find an existing account by name or email. This action assigns access immediately and does not send an invitation."}</CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      {busyDenied ? <div role="alert" className="rounded-lg border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-950">{guidance.SUPERADMIN_REQUIRED[es ? 0 : 1]}</div> : identity.isError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/25 p-3 text-sm"><span>{es ? "No se pudo verificar la sesión administrativa." : "The administrator session could not be verified."}</span><Button size="sm" variant="outline" onClick={() => void identity.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div> : !identity.isSuccess ? <div role="status" className="h-14 animate-pulse rounded-lg bg-muted" /> : <>
        {!personId && <div className="space-y-2">
          <Label htmlFor="direct-access-search">{es ? "Buscar cuenta existente" : "Search existing account"}</Label>
          <div className="relative"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" /><Input id="direct-access-search" autoComplete="off" maxLength={120} minLength={2} value={search} onChange={event => { setSearch(event.target.value); setSelectedId(""); }} placeholder={es ? "Nombre o correo (mín. 2 caracteres)" : "Name or email (at least 2 characters)"} className="pl-9" /></div>
          {query.length > 0 && query.length < 2 && <p className="text-xs text-muted-foreground">{es ? "Escribe al menos 2 caracteres." : "Enter at least 2 characters."}</p>}
          {query.length > 120 && <p className="text-xs text-destructive">{es ? "La búsqueda no puede superar 120 caracteres." : "Search must be 120 characters or fewer."}</p>}
          {accountsQuery.isFetching && <div role="status" className="space-y-2"><div className="h-10 animate-pulse rounded-md bg-muted" /><div className="h-10 animate-pulse rounded-md bg-muted" /></div>}
          {accountsQuery.isError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/25 p-3 text-sm"><span>{es ? "No se pudieron buscar las cuentas." : "Accounts could not be searched."}</span><Button size="sm" variant="outline" onClick={() => void accountsQuery.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div>}
          {!selectedId && !accountsQuery.isFetching && accountsQuery.isSuccess && query.length >= 2 && <div className="max-h-56 divide-y overflow-auto rounded-lg border" role="listbox" aria-label={es ? "Cuentas encontradas" : "Matching accounts"}>
            {accountsQuery.data.accounts.length ? accountsQuery.data.accounts.slice(0, 12).map(account => <button type="button" role="option" aria-selected={selectedId === account.id} key={account.id} onClick={() => { setSelectedId(account.id); setActionError(""); }} className={`block w-full px-3 py-3 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedId === account.id ? "bg-primary/5" : ""}`}><span className="block font-medium">{account.fullName || account.email}</span><span className="block break-all text-sm text-muted-foreground">{account.email}</span></button>) : <p className="p-4 text-sm text-muted-foreground">{es ? "No se encontraron cuentas." : "No accounts found."}</p>}
          </div>}
        </div>}
        {selectedId && (detailQuery.isLoading ? <div role="status" className="space-y-2 rounded-lg border p-4"><div className="h-4 w-1/3 animate-pulse rounded bg-muted" /><div className="h-4 w-2/3 animate-pulse rounded bg-muted" /></div> : detailQuery.isError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/25 p-3 text-sm"><span>{loadError}</span><Button size="sm" variant="outline" onClick={() => void detailQuery.refetch()}>{es ? "Reintentar" : "Retry"}</Button></div> : detail && <>
          <div className="rounded-lg border bg-muted/20 p-4">
            <p className="font-semibold">{selectedAccount?.fullName || selectedAccount?.email}</p>
            <p className="break-all text-sm text-muted-foreground">{selectedAccount?.email}</p>
          </div>
          {detail.state === "nonstaff" && detail.eligible ? <div className="space-y-3 rounded-xl border border-[color-mix(in_srgb,var(--usg-orange)_38%,var(--usg-border))] bg-[color-mix(in_srgb,var(--usg-orange)_6%,var(--usg-paper))] p-4">
            <p className="flex items-start gap-2 text-sm"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />{es ? "Cuenta existente verificada. La asignación será inmediata y no requiere correo." : "Verified existing account. Assignment is immediate and requires no email."}</p>
            <div className="space-y-2"><Label htmlFor="direct-access-role">{es ? "Rol de plataforma" : "Platform role"}</Label><PlatformSelect id="direct-access-role" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={roleSlug} onChange={event => { setRoleSlug(event.target.value); setActionError(""); }}><option value="">{es ? "Selecciona un rol restringido" : "Choose a restricted role"}</option>{choices.map(role => <option key={role.slug} value={role.slug}>{roleLabel(role)}</option>)}</PlatformSelect></div>
            <Button type="button" onClick={() => { setActionError(""); setConfirmOpen(true); }} disabled={!roleSlug || !choices.some(role => role.slug === roleSlug) || grant.isPending}>{es ? "Revisar asignación" : "Review assignment"}</Button>
          </div> : showLegacy ? <div className="space-y-3">
            <p className="rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-950">{detail.state === "legacy"
              ? es ? "Esta cuenta tiene un registro administrativo heredado sin una política de plataforma completa y vigente. Revisa y asigna un rol mediante el editor existente." : "This account has a legacy administrative record without a complete current platform policy. Review and assign a role through the existing editor."
              : es ? `Esta cuenta ya tiene acceso interno: ${detail.assignedRoles.map(slug => roleLabel(choices.find(role => role.slug === slug) || { slug, name: slug })).join(", ")}. Usa el editor para cambiarlo; no se creará una asignación duplicada.` : `This account already has internal access: ${detail.assignedRoles.map(slug => roleLabel(choices.find(role => role.slug === slug) || { slug, name: slug })).join(", ")}. Use the editor to change it; no duplicate assignment will be created.`}</p>
            {legacyPanel}
          </div> : <div role="note" className="flex items-start gap-2 rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-950"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{guidance[detail.reason || ""]?.[es ? 0 : 1] || (es ? "La cuenta no cumple los requisitos para asignación directa. Revisa identidad, acceso y actividad de la cuenta." : "This account is not eligible for direct assignment. Review identity, access, and account activity.")}</div>}
        </>)}
        {actionError && <p role="alert" className="rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-sm text-destructive">{actionError}</p>}
      </>}
    </CardContent>
    <Dialog open={confirmOpen} onOpenChange={open => { if (!grant.isPending) setConfirmOpen(open); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{es ? "Confirmar acceso inmediato" : "Confirm immediate access"}</DialogTitle><DialogDescription>{es ? "El rol se asignará a la cuenta existente ahora. No se enviará correo ni se esperará aceptación del destinatario." : "The role will be assigned to this existing account now. No email will be sent and recipient acceptance is not required."}</DialogDescription></DialogHeader>
        <div className="space-y-3 rounded-lg border bg-muted/20 p-4 text-sm"><p><span className="text-muted-foreground">{es ? "Cuenta" : "Account"}:</span> <strong>{selectedAccount?.fullName}</strong></p><p className="break-all">{selectedAccount?.email}</p><p><span className="text-muted-foreground">{es ? "Rol" : "Role"}:</span> <strong>{roleLabel(choices.find(role => role.slug === roleSlug) || { slug: roleSlug, name: roleSlug })}</strong></p></div>
        <p role="note" className="rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-950">{es ? "Las invitaciones o solicitudes de acceso pendientes pueden quedar reemplazadas administrativamente por esta asignación. Esto no significa que el destinatario haya aceptado una invitación." : "Pending invitations or access applications may be administratively superseded by this grant. This does not mean the recipient accepted an invitation."}</p>
        {actionError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm text-destructive"><span>{actionError}</span>{errorCode(grant.error) === "ACCESS_CHANGED" && <Button size="sm" variant="outline" onClick={() => { setConfirmOpen(false); setActionError(""); setRoleSlug(""); void detailQuery.refetch(); }}>{es ? "Actualizar cuenta" : "Refresh account"}</Button>}</div>}
        <DialogFooter><Button variant="outline" disabled={grant.isPending} onClick={() => setConfirmOpen(false)}>{es ? "Cancelar" : "Cancel"}</Button><Button disabled={grant.isPending || !detail?.eligible} onClick={() => grant.mutate()}>{grant.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{es ? "Asignar rol ahora" : "Assign role now"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </Card>;
}

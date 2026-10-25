import { useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowRightLeft, GitBranch, UserPlus, UserRoundX } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { normalizeCompanies, normalizeUsers, useOrganizationQueries, invalidateOrganizationQueries } from "@/lib/organization";
import type { OrganizationCompany, OrganizationUser } from "@/lib/organization";
import { AccountIdentity } from "@/components/AccountIdentity";
import { accountIdentityLabel } from "@shared/accountIdentity";
import { Input } from "@/components/ui/input";

type Operation = "add" | "remove" | "move" | "transfer";
type Context = "company" | "user";

interface RelationshipChange {
  operation: Operation;
  companyId: string;
  membershipId?: string;
  userId?: string;
  targetCompanyId?: string;
  role?: string;
}

interface RelationshipPreview {
  fingerprint: string;
  operation: Operation;
  source: { id: string; name: string };
  destination: { id: string; name: string };
  user: { id: string; name: string | null; email?: string | null };
  previousOwner?: OrganizationUser | null;
  invitedEmail?: string | null;
  membershipId: string;
  warnings: string[];
  readOnly: true;
}

interface MembershipEntry {
  membership?: Record<string, any>;
  company?: Record<string, any>;
  user?: Record<string, any>;
  [key: string]: any;
}

interface OrganizationRelationshipsProps {
  context: Context;
  memberships: MembershipEntry[];
  companyId?: string;
  companyName?: string;
  companyClassification?: string;
  userId?: string;
  userName?: string;
  userEmail?: string | null;
  onApplied?: () => void;
}

const requestJson = async <T,>(url: string, body: unknown): Promise<T> => {
  const response = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.message || payload?.error || "Request failed");
  return payload as T;
};

const memberOf = (entry: MembershipEntry) => entry.membership || entry;
const companyOf = (entry: MembershipEntry) => entry.company || memberOf(entry).company || {};
const userOf = (entry: MembershipEntry) => entry.user || {};
const companyTitle = (company: Partial<OrganizationCompany> | Record<string, any>) => company.name || company.companyName || "—";

export function OrganizationRelationships({
  context, memberships, companyId, companyName, companyClassification = "client",
  userId, userName, userEmail, onApplied,
}: OrganizationRelationshipsProps) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const personName = (user: Partial<OrganizationUser>) => accountIdentityLabel(user, es);
  const [accountSearch, setAccountSearch] = useState("");
  const identity = useCurrentIdentity();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const session = identity.data as any;
  const access = session?.isImpersonated ? session?.operatorAccess : session?.user;
  const activeRole = access?.activePlatformRole;
  const effectivePermissions: string[] = access?.effectivePermissions || [];
  const platformRoles: string[] = access?.platformRoles || [];
  const canUse = identity.isSuccess && session?.isImpersonated !== true &&
    activeRole === "super_admin" && platformRoles.includes("super_admin") &&
    (effectivePermissions.includes("*") || effectivePermissions.includes("module:users")) &&
    (effectivePermissions.includes("*") || effectivePermissions.includes("module:companies"));
  const organization = useOrganizationQueries("", { companies: canUse, users: canUse });
  const companies = useMemo(() => normalizeCompanies(organization.companies.data)
    .filter((item) => item.id !== companyId && !["inactive", "suspended"].includes(item.status || "")), [organization.companies.data, companyId]);
  const users = useMemo(() => normalizeUsers(organization.users.data).filter((item) => item.isActive !== false), [organization.users.data]);

  const [operation, setOperation] = useState<Operation>("add");
  const [chosenUserId, setChosenUserId] = useState("");
  const [membershipId, setMembershipId] = useState("");
  const [targetCompanyId, setTargetCompanyId] = useState("");
  const [role, setRole] = useState(companyClassification === "client" ? "member" : "viewer");
  const [replacementOwnerId, setReplacementOwnerId] = useState("");
  const [preview, setPreview] = useState<RelationshipPreview | null>(null);
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const previewVersion = useRef(0);

  const membershipRows = useMemo(() => memberships.map((entry) => {
    const member = memberOf(entry);
    const linkedUser = userOf(entry);
    const linkedCompany = companyOf(entry);
    return {
      membership: member,
      company: linkedCompany,
      user: linkedUser,
      userId: member.userId || linkedUser.id,
      companyId: member.companyId || linkedCompany.id,
      label: `${member.userId || linkedUser.id ? personName(context === "user" ? { fullName: userName, email: userEmail } : linkedUser) : `${es ? "Invitación pendiente" : "Pending invitation"} · ${member.invitedEmail || (es ? "Correo no disponible" : "Email unavailable")}`} · ${companyTitle(linkedCompany)}`,
    };
  }).filter((row) => row.membership.id), [memberships, userName, userEmail, es, context]);

  const selectedMembership = membershipRows.find((entry) => entry.membership.id === membershipId);
  const eligibleOwners = membershipRows.filter((entry) =>
    entry.membership.status === "active" && entry.membership.role !== "owner" && entry.userId,
  );
  const targetClassification = context === "user"
    ? companies.find((item) => item.id === targetCompanyId)?.classification || "client"
    : companyClassification;
  const availableRoles = targetClassification === "client"
    ? ["admin", "member", "viewer"]
    : targetClassification === "both" ? ["admin", "member", "dispatcher", "fleet_manager", "accountant", "viewer"]
    : ["admin", "dispatcher", "fleet_manager", "accountant", "viewer"];

  const buildChange = (): RelationshipChange | null => {
    if (operation === "add") {
      const destination = context === "company" ? companyId : targetCompanyId;
      const targetUser = context === "company" ? chosenUserId : userId;
      if (!destination || !targetUser || !role) return null;
      return { operation, companyId: destination, userId: targetUser, role };
    }
    if (operation === "transfer") {
      const sourceMembership = membershipRows.find((entry) => entry.membership.id === membershipId);
      if (!sourceMembership?.companyId || !membershipId || !replacementOwnerId) return null;
      return { operation, companyId: sourceMembership.companyId, membershipId, userId: replacementOwnerId };
    }
    if (!selectedMembership?.companyId || !membershipId) return null;
    if (operation === "move" && !selectedMembership.userId) return null;
    if (operation === "move" && (!targetCompanyId || targetCompanyId === selectedMembership.companyId)) return null;
    return {
      operation,
      companyId: selectedMembership.companyId,
      membershipId,
      ...(operation === "move" ? { targetCompanyId } : {}),
    };
  };

  const changeDraft = buildChange();
  const clearPreview = () => {
    previewVersion.current += 1;
    setPreview(null);
  };
  const previewMutation = useMutation({
    mutationFn: async ({ change }: { change: RelationshipChange; version: number }) => {
      const result = await requestJson<RelationshipPreview>("/api/admin/organization/relationships/preview", { change });
      if (!result?.fingerprint || result.readOnly !== true || result.operation !== change.operation) {
        throw new Error(es
          ? "La respuesta de previsualización no es válida; no se aplicó ningún cambio."
          : "The preview response is invalid; no change was applied.");
      }
      return result;
    },
    onSuccess: (data, variables) => {
      if (variables.version === previewVersion.current) setPreview(data);
    },
    onError: (error: Error, variables) => {
      if (variables.version !== previewVersion.current) return;
      setPreview(null);
      toast({ title: es ? "No se pudo preparar el cambio" : "Could not preview the change", description: error.message, variant: "destructive" });
    },
  });
  const applyMutation = useMutation({
    mutationFn: async (currentPreview: RelationshipPreview) => {
      const result = await requestJson<any>(
        "/api/admin/organization/relationships/apply",
        { change: changeDraft, fingerprint: currentPreview.fingerprint, confirmed: true },
      );
      if (result?.success === false) throw new Error(result.message || (es ? "El servidor no aplicó el cambio." : "The server did not apply the change."));
      return result;
    },
    onSuccess: async () => {
      setConfirmationOpen(false);
      clearPreview();
      setMembershipId("");
      setChosenUserId("");
      setTargetCompanyId("");
      setReplacementOwnerId("");
      await invalidateOrganizationQueries(queryClient);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/admin/organization"] }),
        companyId ? queryClient.invalidateQueries({ queryKey: [`/api/admin/companies/${companyId}`] }) : Promise.resolve(),
        userId ? queryClient.invalidateQueries({ queryKey: [`/api/admin/users/${userId}`] }) : Promise.resolve(),
        userId ? queryClient.invalidateQueries({ queryKey: [`/api/admin/users/${userId}/memberships`] }) : Promise.resolve(),
      ]);
      toast({ title: es ? "Relación actualizada" : "Relationship updated" });
      onApplied?.();
    },
    onError: (error: Error) => {
      setConfirmationOpen(false);
      clearPreview();
      toast({ title: es ? "No se pudo aplicar el cambio" : "Could not apply the change", description: error.message, variant: "destructive" });
    },
  });

  if (!canUse) return null;

  const setOperationDraft = (next: Operation) => {
    setOperation(next);
    setAccountSearch("");
    setMembershipId("");
    setChosenUserId("");
    setTargetCompanyId("");
    setReplacementOwnerId("");
    setRole(companyClassification === "client" ? "member" : "viewer");
    clearPreview();
  };
  const selectClass = "h-10 min-w-0 rounded-md border bg-background px-3 text-sm";
  const roleLabel = (value: string) => value.replaceAll("_", " ");

  return <>
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><GitBranch className="h-5 w-5" />{es ? "Gestionar relaciones" : "Manage relationships"}</CardTitle>
        <CardDescription>{es
          ? "Cada operación se previsualiza y confirma antes de aplicarse. Las relaciones no se borran como historial."
          : "Every operation is previewed and confirmed before it is applied. Relationship changes do not delete history."}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Input aria-label={es ? "Buscar cuenta por nombre o correo" : "Search account by name or email"} value={accountSearch} onChange={event => setAccountSearch(event.target.value)} />
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm font-medium">
            <span>{es ? "Operación" : "Operation"}</span>
            <select className={selectClass + " w-full"} value={operation} onChange={(event) => setOperationDraft(event.target.value as Operation)}>
              <option value="add">{es ? "Añadir persona existente" : "Add existing person"}</option>
              <option value="remove">{es ? "Quitar relación" : "Remove relationship"}</option>
              <option value="move">{es ? "Mover a otra empresa" : "Move to another company"}</option>
              {context === "company" && <option value="transfer">{es ? "Transferir propiedad" : "Transfer ownership"}</option>}
            </select>
          </label>

          {operation === "add" && context === "company" && <label className="space-y-1 text-sm font-medium">
            <span>{es ? "Usuario existente" : "Existing user"}</span>
            <select className={selectClass + " w-full"} value={chosenUserId} onChange={(event) => { setChosenUserId(event.target.value); clearPreview(); }}>
              <option value="">{es ? "Seleccionar usuario" : "Select a user"}</option>
              {users.filter((item) => !membershipRows.some((entry) => entry.userId === item.id) && (item.id === chosenUserId || personName(item).toLowerCase().includes(accountSearch.toLowerCase()))).map((item) => <option key={item.id} value={item.id}>{personName(item)}</option>)}
            </select>
            {chosenUserId && <AccountIdentity account={users.find(item => item.id === chosenUserId)} />}
          </label>}

          {operation === "add" && context === "user" && <label className="space-y-1 text-sm font-medium">
            <span>{es ? "Empresa de destino" : "Destination company"}</span>
            <select className={selectClass + " w-full"} value={targetCompanyId} onChange={(event) => {
              const nextId = event.target.value;
              setTargetCompanyId(nextId);
              const nextClassification = companies.find((item) => item.id === nextId)?.classification || "client";
              setRole(nextClassification === "client" ? "member" : "viewer");
              clearPreview();
            }}>
              <option value="">{es ? "Seleccionar empresa" : "Select a company"}</option>
              {companies.filter((item) => !membershipRows.some((entry) => entry.companyId === item.id)).map((item) => <option key={item.id} value={item.id}>{companyTitle(item)}</option>)}
            </select>
          </label>}

          {(operation === "remove" || operation === "move") && <label className="space-y-1 text-sm font-medium">
            <span>{es ? "Relación existente" : "Existing relationship"}</span>
            <select className={selectClass + " w-full"} value={membershipId} onChange={(event) => { setMembershipId(event.target.value); clearPreview(); }}>
              <option value="">{es ? "Seleccionar relación" : "Select a relationship"}</option>
              {membershipRows.filter((entry) => (operation !== "move" || !!entry.userId) && (entry.membership.id === membershipId || entry.label.toLowerCase().includes(accountSearch.toLowerCase()))).map((entry) => <option key={entry.membership.id} value={entry.membership.id}>{entry.label} · {entry.membership.role || "member"}</option>)}
            </select>
            {selectedMembership && <p className="[overflow-wrap:anywhere]">{selectedMembership.label}</p>}
          </label>}

          {operation === "transfer" && <label className="space-y-1 text-sm font-medium">
            <span>{es ? "Propietario actual" : "Current owner"}</span>
            <select className={selectClass + " w-full"} value={membershipId} onChange={(event) => { setMembershipId(event.target.value); setReplacementOwnerId(""); clearPreview(); }}>
              <option value="">{es ? "Seleccionar propietario" : "Select an owner"}</option>
              {membershipRows.filter((entry) => entry.membership.role === "owner" && entry.membership.status === "active" && (entry.membership.id === membershipId || entry.label.toLowerCase().includes(accountSearch.toLowerCase()))).map((entry) => <option key={entry.membership.id} value={entry.membership.id}>{entry.label}</option>)}
            </select>
            {selectedMembership && <p className="[overflow-wrap:anywhere]">{selectedMembership.label}</p>}
          </label>}

          {operation === "move" && <label className="space-y-1 text-sm font-medium">
            <span>{es ? "Empresa de destino" : "Destination company"}</span>
            <select className={selectClass + " w-full"} value={targetCompanyId} onChange={(event) => { setTargetCompanyId(event.target.value); clearPreview(); }}>
              <option value="">{es ? "Seleccionar empresa" : "Select a company"}</option>
              {companies.filter((item) => item.id !== selectedMembership?.companyId).map((item) => <option key={item.id} value={item.id}>{companyTitle(item)}</option>)}
            </select>
          </label>}

          {operation === "transfer" && <label className="space-y-1 text-sm font-medium">
            <span>{es ? "Nuevo propietario (miembro activo)" : "New owner (active member)"}</span>
            <select className={selectClass + " w-full"} value={replacementOwnerId} onChange={(event) => { setReplacementOwnerId(event.target.value); clearPreview(); }}>
              <option value="">{es ? "Seleccionar miembro activo" : "Select an active member"}</option>
              {eligibleOwners.filter((entry) => entry.companyId === membershipRows.find((row) => row.membership.id === membershipId)?.companyId && (entry.userId === replacementOwnerId || personName(entry.user).toLowerCase().includes(accountSearch.toLowerCase()))).map((entry) => <option key={entry.userId} value={entry.userId}>{personName(entry.user)}</option>)}
            </select>
            {replacementOwnerId && <AccountIdentity account={eligibleOwners.find(entry => entry.userId === replacementOwnerId)?.user} />}
          </label>}

          {operation === "add" && <label className="space-y-1 text-sm font-medium">
            <span>{es ? "Rol de empresa" : "Company role"}</span>
            <select className={selectClass + " w-full"} value={role} onChange={(event) => { setRole(event.target.value); clearPreview(); }}>
              {availableRoles.map((item) => <option key={item} value={item}>{roleLabel(item)}</option>)}
            </select>
          </label>}
        </div>

        {(organization.companies.isLoading || organization.users.isLoading) && <p role="status" className="text-sm text-muted-foreground">{es ? "Cargando opciones…" : "Loading choices…"}</p>}
        {(organization.companies.isError || organization.users.isError) && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          <span>{es ? "No se pudieron cargar usuarios o empresas." : "Could not load users or companies."}</span>
          <Button size="sm" variant="outline" onClick={() => { void organization.companies.refetch(); void organization.users.refetch(); }}>{es ? "Reintentar" : "Retry"}</Button>
        </div>}
        {context === "company" && !membershipRows.length && operation !== "add" && <p className="text-sm text-muted-foreground">{es ? "No hay relaciones existentes aptas para esta operación." : "There are no existing relationships available for this operation."}</p>}
        {context === "company" && <p className="text-xs text-muted-foreground">{companyName}</p>}
        {context === "user" && <AccountIdentity account={{ fullName: userName, email: userEmail }} />}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!changeDraft || previewMutation.isPending || organization.companies.isLoading || organization.users.isLoading || organization.companies.isError || organization.users.isError || applyMutation.isPending}
            onClick={() => {
              if (!changeDraft) return;
              const version = ++previewVersion.current;
              setPreview(null);
              previewMutation.mutate({ change: changeDraft, version });
            }}
          >
            <ArrowRightLeft className="mr-2 h-4 w-4" />{previewMutation.isPending ? (es ? "Preparando…" : "Preparing…") : (es ? "Previsualizar cambio" : "Preview change")}
          </Button>
          {preview && <Badge variant="outline">{es ? "Previsualización de solo lectura" : "Read-only preview"}</Badge>}
        </div>

        {preview && <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <AccountIdentity account={preview.user?.id ? preview.user : null} pending={!!preview.invitedEmail} invitedEmail={preview.invitedEmail} />
            {preview.previousOwner && <span>{es ? "Propietario anterior: " : "Previous owner: "}<AccountIdentity account={preview.previousOwner} /></span>}
            {preview.source?.name && <><span className="text-muted-foreground">{preview.source.name}</span><span aria-hidden="true">→</span></>}
            <span className="font-medium">{preview.destination?.name || (es ? "Sin destino" : "No destination")}</span>
          </div>
          {preview.warnings?.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-amber-800">{preview.warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}</ul>}
          <p className="text-xs text-muted-foreground">{es ? "La previsualización no modifica relaciones ni elimina cuentas." : "Preview does not change relationships or delete accounts."}</p>
          <Button type="button" onClick={() => setConfirmationOpen(true)} disabled={applyMutation.isPending}>
            <UserPlus className="mr-2 h-4 w-4" />{es ? "Revisar y confirmar" : "Review and confirm"}
          </Button>
        </div>}
      </CardContent>
    </Card>

    <AlertDialog open={confirmationOpen} onOpenChange={setConfirmationOpen}>
      <AlertDialogContent className="max-h-[90dvh] min-w-0 overflow-y-auto [overflow-wrap:anywhere] [&_*]:min-w-0 [&_button]:h-auto [&_button]:whitespace-normal">
        <AlertDialogHeader>
          <AlertDialogTitle>{es ? "¿Aplicar este cambio de relación?" : "Apply this relationship change?"}</AlertDialogTitle>
          <AlertDialogDescription>
            {es
              ? "La operación solo cambiará la relación previsualizada. No se elimina la cuenta ni se crea un historial de movimiento."
              : "Only the previewed relationship will change. This does not delete an account or create a movement history."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {preview && <div className="space-y-2 [overflow-wrap:anywhere]">
          <AccountIdentity account={preview.user?.id ? preview.user : null} pending={!!preview.invitedEmail} invitedEmail={preview.invitedEmail} />
          {preview.previousOwner && <p>{es ? "Propietario anterior: " : "Previous owner: "}<AccountIdentity account={preview.previousOwner} /></p>}
          <p>{preview.source?.name} → {preview.destination?.name}</p>
        </div>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={applyMutation.isPending}>{es ? "Volver" : "Back"}</AlertDialogCancel>
          <AlertDialogAction disabled={!preview || !changeDraft || applyMutation.isPending} onClick={(event) => {
            event.preventDefault();
            if (preview && changeDraft) applyMutation.mutate(preview);
          }}>
            {applyMutation.isPending ? (es ? "Aplicando…" : "Applying…") : (es ? "Confirmar cambio" : "Confirm change")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}

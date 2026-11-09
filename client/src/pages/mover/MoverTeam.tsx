import { PlatformSelect } from "@/components/ui/platform-select";
import { AccountIdentity } from "@/components/AccountIdentity";
import { accountIdentityLabel } from "@shared/accountIdentity";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { Building2, Check, CircleUserRound, Clock3, Link2, MailPlus, Search, Shield, UserRound, UserRoundCog, UserX, Users } from "lucide-react";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { PARTNER_ACCESS_PRESETS, partnerCan } from "@shared/partnerAccess";
import { companyProfileSetup } from "@shared/companyProfileSetup";
import { keepTeamSetupDraft, takeTeamSetupDraft } from "./teamSetupDraft";

type Membership = {
  id: string;
  role: string;
  status: string;
  userId?: string | null;
  invitedEmail?: string | null;
  invitationExpiresAt?: string | null;
  personnelId?: string | null;
};
type Person = {
  id: string;
  name: string;
  role: string;
  identityKind: string;
  isActive: boolean;
  memberUserId?: string | null;
  accountLinked?: boolean;
  retiredIdentity?: boolean;
  email?: string | null;
};
type TeamMember = { membership: Membership; user: { id: string; email: string | null; fullName: string | null; firstName?: string | null; lastName?: string | null } | null };
type Commitment = { crewId: string; assignmentId: string; startsAt: string; endsAt: string };
type TeamData = {
  setup?: ReturnType<typeof companyProfileSetup> & { isOwner: boolean; approved: boolean; administrativeOverride?: boolean };
  members: TeamMember[];
  pendingInvitations?: TeamMember[];
  personnel: Person[];
  commitments: Commitment[];
  personnelAvailable?: boolean;
  setupReason?: string | { en?: string; es?: string };
};

const personnelSetupReason = (team: TeamData | undefined, es: boolean) => {
  const reason = team?.setupReason;
  if (typeof reason === "string") return reason;
  if (reason && typeof reason === "object") return (es ? reason.es : reason.en) || reason.en || reason.es || "";
  return es
    ? "La configuración opcional de personal no está disponible en este entorno."
    : "Optional personnel setup is unavailable in this environment.";
};

const labelRole = (role: string, es: boolean) => ({
  owner: es ? "Propietario" : "Owner",
  admin: es ? "Administrador" : "Administrator",
  operative: es ? "Operativo" : "Operative",
  dispatcher: es ? "Operaciones · heredado" : "Dispatcher · legacy",
  fleet_manager: es ? "Flota · heredado" : "Fleet manager · legacy",
  accountant: es ? "Contabilidad · heredado" : "Accountant · legacy",
  viewer: es ? "Solo lectura · heredado" : "Viewer · legacy",
}[role] || role);
const labelFunction = (role: string, es: boolean) => ({
  driver: es ? "Conductor" : "Driver",
  helper: es ? "Auxiliar de carga" : "Moving assistant",
  other: es ? "Otro" : "Other",
}[role] || role);
const pendingInviteStatus = (status: string) => status === "pending" || status === "invited";
const isValidEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
const isExpired = (membership: Membership) => !!membership.invitationExpiresAt
  && Number.isFinite(Date.parse(membership.invitationExpiresAt))
  && Date.parse(membership.invitationExpiresAt) <= Date.now();
const accessLabel = (membership: Membership, es: boolean) => {
  if (pendingInviteStatus(membership.status) && isExpired(membership)) return es ? "Invitación vencida" : "Invitation expired";
  return ({
    active: es ? "Acceso activo" : "Access active",
    pending: es ? "Invitación pendiente" : "Invitation pending",
    invited: es ? "Invitación pendiente" : "Invitation pending",
    suspended: es ? "Acceso suspendido" : "Access suspended",
    revoked: es ? "Acceso revocado" : "Access revoked",
  }[membership.status] || membership.status);
};
const invitationErrorMessage = (error: unknown, es: boolean) => {
  const raw = error instanceof Error ? error.message : "";
  let code = "";
  try {
    const parsed = JSON.parse(raw.includes(":") ? raw.slice(raw.indexOf(":") + 1).trim() : raw);
    code = typeof parsed?.code === "string" ? parsed.code : "";
  } catch {
    // Keep the request layer's sanitized error text.
  }
  if (/schema|migration|table|column|relation|setup|personnel/i.test(code)) {
    return es ? "La configuración de la base de datos requiere una actualización antes de administrar miembros. Solicita al equipo técnico que complete la configuración." : "Member management needs a database setup update. Ask the technical team to complete the required setup.";
  }
  return es
    ? "No se pudo crear la invitación. Revisa los datos e inténtalo de nuevo."
    : "The invitation could not be created. Review the details and try again.";
};

export default function MoverTeam() {
  const dispatchRequest = usePartnerRequest();
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const { active, can } = usePartnerCompany();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "operative">("operative");
  const [invitePersonnel, setInvitePersonnel] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [inviteDelivery, setInviteDelivery] = useState<{ status: string } | null>(null);
  const [error, setError] = useState("");
  const inviteFormRef = useRef<HTMLDivElement>(null);
  const companyId = active?.company.id || "";
  const membershipId = active?.membership.id || "";
  const role = active?.membership.role || "";
  const status = active?.membership.status || "";
  const scope = JSON.stringify([companyId, membershipId, role, status, [...(active?.permissions || [])].sort()]);
  const scopeRef = useRef(scope);
  useEffect(() => {
    scopeRef.current = scope;
    return () => { if (scopeRef.current === scope) scopeRef.current = ""; };
  }, [scope]);
  // Administrative management is shared by owners and admins; this does not
  // grant ownership-transfer authority or bypass live company readiness.
  const isOwner = partnerCan(role, "members:manage") && can("members:manage");
  const emailIsValid = isValidEmail(email);
  const restoredScope = useRef("");
  useEffect(() => {
    if (restoredScope.current === scope) return;
    restoredScope.current = scope;
    const draft = takeTeamSetupDraft(scope);
    setEmail(draft?.email || "");
    setInviteRole(draft?.role || "operative");
    setSearch("");
    setInviteLink("");
    setInviteDelivery(null);
    setInvitePersonnel(draft?.personnel || "");
    setError("");
  }, [scope]);

  const team = useQuery({
    queryKey: ["partner-company-team", companyId, membershipId, role, status, scope],
    enabled: !!active && partnerCan(role, "company:read") && can("company:read"),
    queryFn: ({ signal }) => dispatchRequest<TeamData>("/api/partner/company/team", { signal }),
    retry: false,
  });
  const filtered = useMemo(() => {
    const data = team.data;
    if (!data) return { administrativeMembers: [] as TeamMember[], operativeMembers: [] as TeamMember[], personnel: [] as Person[], pendingInvitations: [] as TeamMember[] };
    const term = search.trim().toLocaleLowerCase();
    const byTerm = (member: TeamMember) => {
      const { membership, user } = member;
      const person = data.personnel.find(row => row.id === membership.personnelId
        || (row.memberUserId && row.memberUserId === (user?.id || membership.userId)));
      const searchable = [user?.fullName, user?.firstName, user?.lastName, user?.email, membership.invitedEmail, person?.name, person?.role, membership.role, membership.status]
        .filter(Boolean).join(" ").toLocaleLowerCase();
      return !term || searchable.includes(term);
    };
    const pendingInvitations = [...data.members, ...(data.pendingInvitations || [])]
      .filter(({ membership }) => pendingInviteStatus(membership.status))
      .filter((member, index, all) => all.findIndex(candidate => candidate.membership.id === member.membership.id) === index)
      .filter(byTerm);
    const nonPendingMembers = data.members.filter(({ membership }) => !pendingInviteStatus(membership.status));
    const administrativeMembers = nonPendingMembers.filter(({ membership }) => membership.role !== "operative").filter(byTerm);
    const operativeMembers = nonPendingMembers.filter(({ membership }) => membership.role === "operative").filter(byTerm);
    const linkedUsers = new Set(nonPendingMembers.map(row => row.user?.id || row.membership.userId));
    const linkedPersonnel = new Set(nonPendingMembers.map(row => row.membership.personnelId).filter(Boolean));
    const personnel = data.personnel
      .filter(person => !linkedPersonnel.has(person.id) && (!person.memberUserId || !linkedUsers.has(person.memberUserId)))
      .filter(person => !term || [person.name, person.role, person.email, person.isActive ? "active" : "inactive"]
        .filter(Boolean).join(" ").toLocaleLowerCase().includes(term));
    return { administrativeMembers, operativeMembers, personnel, pendingInvitations };
  }, [team.data, search]);

  const refreshTeam = async (mutationScope: string | undefined) => {
    if (mutationScope !== scopeRef.current) return;
    setError("");
    await qc.invalidateQueries({ queryKey: ["partner-company-team", companyId, membershipId, role, status] });
  };
  const invite = useMutation({
    mutationFn: (payload: { email: string; role: "admin" | "operative"; personnelId?: string }) => dispatchRequest<{
      membership?: Membership;
      inviteToken?: string;
      invitationPath?: string;
      delivery?: { status?: string; message?: string };
    }>("/api/partner/company/invitations", {
      method: "POST",
      body: JSON.stringify({ email: payload.email, role: payload.role, ...(payload.personnelId ? { personnelId: payload.personnelId } : {}), sendInvitation: true, expectedCompanyId: companyId }),
    }),
    onMutate: () => ({ scope }),
    onSuccess: async (result, _variables, context) => {
      if (context?.scope !== scopeRef.current) return;
      const token = result.inviteToken;
      const path = result.invitationPath || (token ? `/mover/invitations/${encodeURIComponent(token)}` : "");
      setInviteLink(path ? new URL(path, window.location.origin).toString() : "");
       setInviteDelivery({ status: result.delivery?.status || "unknown" });
      setEmail("");
      setInvitePersonnel("");
      await refreshTeam(context?.scope);
    },
    onError: (cause, _variables, context) => {
      if (context?.scope === scopeRef.current) {
        setError(invitationErrorMessage(cause, es));
        void team.refetch();
      }
    },
  });
  const memberChange = useMutation({
    mutationFn: ({ id, role: nextRole, status: nextStatus }: { id: string; role?: string; status?: "suspended" | "active" }) =>
      dispatchRequest(`/api/partner/company/members/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ ...(nextRole ? { role: nextRole } : {}), ...(nextStatus ? { status: nextStatus } : {}), expectedCompanyId: companyId }),
      }),
    onMutate: () => ({ scope }),
    onSuccess: (_result, _variables, context) => refreshTeam(context?.scope),
    onError: (cause, _variables, context) => {
      if (context?.scope === scopeRef.current) setError(cause instanceof Error ? cause.message : (es ? "No se pudo actualizar el acceso." : "Access could not be updated."));
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => dispatchRequest(`/api/partner/company/members/${encodeURIComponent(id)}`, {
      method: "DELETE",
      body: JSON.stringify({ expectedCompanyId: companyId }),
    }),
    onMutate: () => ({ scope }),
    onSuccess: (_result, _variables, context) => refreshTeam(context?.scope),
    onError: (cause, _variables, context) => {
      if (context?.scope === scopeRef.current) setError(cause instanceof Error ? cause.message : (es ? "No se pudo revocar el acceso." : "Access could not be revoked."));
    },
  });
  const linkPerson = useMutation({
    mutationFn: ({ personnelId: personId, membershipId: memberId }: { personnelId: string; membershipId: string }) =>
      dispatchRequest(`/api/partner/company/personnel/${encodeURIComponent(personId)}/link`, {
        method: "POST",
        body: JSON.stringify({ membershipId: memberId, confirmed: true, expectedCompanyId: companyId }),
      }),
    onMutate: () => ({ scope }),
    onSuccess: (_result, _variables, context) => refreshTeam(context?.scope),
    onError: (cause, _variables, context) => {
      if (context?.scope === scopeRef.current) setError(cause instanceof Error ? cause.message : (es ? "No se pudo vincular la cuenta." : "Account could not be linked."));
    },
  });

  const commitmentsFor = (personnelId?: string | null) => (team.data?.commitments || [])
    .filter(item => item.crewId === personnelId && new Date(item.endsAt).getTime() > Date.now())
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const commitmentText = (items: Commitment[]) => {
    if (!items.length) return es ? "Sin compromisos futuros." : "No upcoming commitments.";
    const timezone = active?.company.operatingTimezone || "America/Mexico_City";
    const format = (value: string) => new Intl.DateTimeFormat(es ? "es-MX" : "en-US", {
      dateStyle: "medium", timeStyle: "short", timeZone: timezone,
    }).format(new Date(value));
    return items.map(item => `${format(item.startsAt)} – ${format(item.endsAt)} · ${item.assignmentId}`).join("\n");
  };
  const memberPerson = (member: TeamMember) => team.data?.personnel.find(person =>
    person.id === member.membership.personnelId
    || (!!person.memberUserId && person.memberUserId === (member.user?.id || member.membership.userId)));
  const memberDisplayName = (member: TeamMember) => member.user ? accountIdentityLabel(member.user, es)
    : `${es ? "Sin cuenta vinculada" : "No linked account"}${pendingInviteStatus(member.membership.status)
      ? ` · ${es ? "Invitación pendiente" : "Pending invitation"} · ${member.membership.invitedEmail || (es ? "Correo de invitación no disponible" : "Invitation email unavailable")}` : ""}`;
  const confirmWithCommitments = (member: TeamMember, action: "suspend" | "revoke" | "restore" | "cancel") => {
    const person = memberPerson(member);
    const commitments = commitmentsFor(person?.id);
    const details = commitmentText(commitments);
    const name = memberDisplayName(member);
    const actionText = action === "suspend"
      ? (es ? "Suspender el acceso de" : "Suspend access for")
      : action === "revoke"
        ? (es ? "Revocar el acceso de" : "Revoke access for")
        : action === "cancel"
          ? (es ? "Cancelar la invitación de" : "Cancel the invitation for")
          : (es ? "Restaurar el acceso de" : "Restore access for");
    const note = action === "restore"
      ? (es ? "Se conservarán el rol y el vínculo histórico." : "Their role and historical personnel link will be preserved.")
      : action === "cancel"
        ? (es ? "La invitación dejará de ser válida; la cuenta no se elimina." : "The invitation will no longer be valid; no account is deleted.")
        : (es ? "Los compromisos reservados no se eliminan. Revisa la asignación operativa antes de continuar." : "Booked commitments are not deleted. Review staffing before continuing.");
    const destination = person ? `\n${window.location.origin}/mover/dashboard/drivers?tab=personal&crewId=${encodeURIComponent(person.id)}` : "";
    return window.confirm(`${actionText} ${name}?\n\n${note}\n\n${es ? "Compromisos futuros:" : "Future commitments:"}\n${details}${destination}`);
  };
  const cancelOrRevoke = (member: TeamMember) => {
    const pending = pendingInviteStatus(member.membership.status);
    if (confirmWithCommitments(member, pending ? "cancel" : "revoke")) revoke.mutate(member.membership.id);
  };
  const prefillInviteFromPerson = (person: Person) => {
    setInviteRole("operative");
    setInvitePersonnel(person.id);
    setEmail(person.email || "");
    inviteFormRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => document.getElementById("member-email")?.focus(), 250);
  };
  const copyLink = async () => { if (inviteLink) await navigator.clipboard.writeText(inviteLink); };

  if (!active) return <Card><CardContent className="py-16 text-center text-muted-foreground">{es ? "No hay una empresa activa seleccionada." : "No active company is selected."}</CardContent></Card>;
  if (!partnerCan(role, "company:read") || !can("company:read")) return <Card><CardContent className="py-12 text-center">{es ? "Este espacio requiere acceso de empresa." : "Company access is required for this workspace."}</CardContent></Card>;

  const renderMember = (member: TeamMember, section: "administrative" | "operational") => {
    const { membership, user } = member;
    const person = memberPerson(member);
    const personCommitments = commitmentsFor(person?.id);
    const pendingInvitation = pendingInviteStatus(membership.status);
    const acceptedAccount = !!(membership.userId || user?.id) && !pendingInvitation;
    const isPendingExpired = pendingInvitation && isExpired(membership);
    const isCurrent = membership.id === active.membership.id;
    const mayManage = isOwner && !isCurrent && membership.role !== "owner";
    const existingUserId = user?.id || membership.userId;
    const canConfirmAccountLink = isOwner && !!person && !!existingUserId && membership.status === "active"
      && person.accountLinked !== true && person.retiredIdentity !== true
      && !!person.memberUserId && person.memberUserId === existingUserId;
    const canChangePreset = mayManage && acceptedAccount && !pendingInvitation && membership.status !== "revoked"
      && (PARTNER_ACCESS_PRESETS as readonly string[]).includes(membership.role);
    return <Card key={membership.id} className="border-[#e8e0e9]">
      <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#f0e8f1] text-[#684a70]"><CircleUserRound className="h-5 w-5" /></div>
          <div className="min-w-0">
            <AccountIdentity account={user} pending={pendingInvitation} invitedEmail={membership.invitedEmail} />
            {isCurrent && <span className="ml-2 text-xs text-muted-foreground">{es ? "Tú" : "You"}</span>}
            <div className="mt-2 flex flex-wrap gap-2">
              <Badge variant="outline">{labelRole(membership.role, es)}</Badge>
              <Badge className={membership.status === "active" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : isPendingExpired ? "border-rose-200 bg-rose-50 text-rose-800" : "border-amber-200 bg-amber-50 text-amber-900"}>{accessLabel(membership, es)}</Badge>
              {person && <Badge variant="secondary">{person.name} · {labelFunction(person.role, es)}</Badge>}
              {person && <Badge className={person.accountLinked === true ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"}>{person.accountLinked === true ? (es ? "Cuenta vinculada" : "Account linked") : (es ? "Vínculo por confirmar" : "Link needs confirmation")}</Badge>}
              {person?.retiredIdentity && <Badge className="border-rose-200 bg-rose-50 text-rose-800">{es ? "Identidad retirada" : "Retired identity"}</Badge>}
            </div>
            {person && <div className="mt-3 flex flex-wrap gap-2 text-xs">
              <Badge className={person.isActive ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-slate-200 bg-slate-100 text-slate-700"}>{person.isActive ? (es ? "Personal activo" : "Personnel active") : (es ? "Personal inactivo" : "Personnel inactive")}</Badge>
              <span className="self-center text-muted-foreground">{es ? "Actividad operativa" : "Personnel activity"}</span>
            </div>}
            {person && personCommitments.length > 0 && <div className="mt-3 rounded-lg bg-[#f8f4f9] p-3">
              <p className="flex items-center gap-2 text-xs font-semibold text-[#382443]"><Clock3 className="h-4 w-4" />{es ? "Compromisos futuros" : "Upcoming commitments"}</p>
              <ul className="mt-2 space-y-1 text-xs text-muted-foreground">{personCommitments.map(item => <li key={item.assignmentId}>{commitmentText([item])}</li>)}</ul>
              <Link href={`/mover/dashboard/drivers?tab=personal&crewId=${encodeURIComponent(person.id)}`} className="mt-2 inline-flex text-xs font-semibold text-[#754e7b] underline-offset-4 hover:underline">{es ? "Revisar asignación de personal" : "Review personnel staffing"}</Link>
            </div>}
            {person?.retiredIdentity && <p className="mt-3 text-xs text-rose-800">{es ? "Crea un nuevo registro individual; no se puede invitar ni vincular otra cuenta a esta identidad retirada." : "Create a new individual record; another account cannot be invited or linked to this retired identity."}</p>}
            {section === "operational" && !person && <p className="mt-2 text-xs text-muted-foreground">{es ? "Sin registro operativo vinculado todavía." : "No linked operational record yet."}</p>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          {canConfirmAccountLink && <Button size="sm" variant="outline" onClick={() => {
            if (window.confirm(es
              ? `Confirmar que la cuenta existente de ${memberDisplayName(member)} corresponde a ${person.name}? No se transferirá a otra cuenta.`
              : `Confirm that ${memberDisplayName(member)} is the existing account for ${person.name}? This will not transfer the record to another account.`)) {
              linkPerson.mutate({ personnelId: person.id, membershipId: membership.id });
            }
          }}>{es ? "Confirmar vínculo" : "Confirm account link"}</Button>}
          {canChangePreset && <PlatformSelect aria-label={`${es ? "Cambiar acceso de" : "Change access for"} ${memberDisplayName(member)}`} className="h-9 rounded-md border bg-background px-2 text-sm" value={membership.role} onChange={event => {
            const nextRole = event.target.value;
            if (window.confirm(es ? `Cambiar el acceso de ${memberDisplayName(member)} a ${labelRole(nextRole, es)}?` : `Change ${memberDisplayName(member)}'s access to ${labelRole(nextRole, es)}?`)) memberChange.mutate({ id: membership.id, role: nextRole });
          }}><option value="admin">{es ? "Administrador" : "Administrator"}</option><option value="operative">{es ? "Operativo" : "Operative"}</option></PlatformSelect>}
          {mayManage && pendingInvitation && <Button size="sm" variant="outline" onClick={() => cancelOrRevoke(member)}>{es ? "Cancelar invitación" : "Cancel invitation"}</Button>}
          {mayManage && membership.status === "revoked" && acceptedAccount && <Button size="sm" variant="outline" onClick={() => {
            if (confirmWithCommitments(member, "restore")) memberChange.mutate({ id: membership.id, status: "active" });
          }}>{es ? "Restaurar acceso" : "Restore access"}</Button>}
          {mayManage && acceptedAccount && membership.status === "suspended" && <Button size="sm" variant="outline" onClick={() => {
            if (confirmWithCommitments(member, "restore")) memberChange.mutate({ id: membership.id, status: "active" });
          }}>{es ? "Reactivar acceso" : "Restore access"}</Button>}
          {mayManage && acceptedAccount && membership.status === "active" && <Button size="sm" variant="outline" onClick={() => {
            if (confirmWithCommitments(member, "suspend")) memberChange.mutate({ id: membership.id, status: "suspended" });
          }}>{es ? "Suspender" : "Suspend"}</Button>}
          {mayManage && acceptedAccount && !pendingInvitation && membership.status !== "revoked" && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => cancelOrRevoke(member)}><UserX className="mr-1.5 h-4 w-4" />{es ? "Revocar" : "Revoke"}</Button>}
        </div>
      </CardContent>
    </Card>;
  };

  const invitePersonOptions = (team.data?.personnel || []).filter(person =>
    person.isActive && !person.memberUserId && !person.retiredIdentity && person.identityKind === "individual"
    && !team.data?.members.some(member => member.membership.personnelId === person.id));
  const personnelAvailable = team.data?.personnelAvailable !== false;
  const personnelSetupMessage = personnelSetupReason(team.data, es);
  const setup = team.data?.setup;
  const teamReady = !team.isError && !team.isLoading && !!setup && (setup.complete || setup.administrativeOverride) && setup.approved && isOwner;

  return <div className="mx-auto w-full max-w-6xl space-y-6">
    <header className="overflow-hidden rounded-2xl bg-[#382443] text-white">
      <div className="grid gap-5 p-5 sm:p-7 md:grid-cols-[1fr_auto] md:items-end">
        <div><p className="text-[11px] font-bold uppercase tracking-[.22em] text-[#ffb26e]">{es ? "Acceso de empresa" : "Company access"}</p><h1 className="mt-2 text-3xl font-semibold tracking-tight">{es ? "Empresa y equipo" : "Company & team"}</h1><p className="mt-2 max-w-2xl text-sm text-white/75">{es ? "Una cuenta por persona. El acceso a la empresa y la función en el equipo operativo son cosas distintas." : "One account per person. Company access and an operational function are separate things."}</p></div>
        <div className="rounded-xl border border-white/15 bg-white/10 px-4 py-3"><p className="text-xs uppercase tracking-wide text-white/60">{es ? "Empresa activa" : "Active company"}</p><p className="mt-1 font-semibold">{active.company.companyName}</p></div>
      </div>
      <div className="grid border-t border-white/10 sm:grid-cols-3">
        {[["owner", es ? "Propietario" : "Owner", es ? "Control y visibilidad de toda la empresa." : "Company-wide control and visibility."], ["admin", es ? "Administrador" : "Administrator", es ? "Gestiona la operación y los accesos del equipo." : "Manages operations and team access."], ["operative", es ? "Operativo" : "Operative", es ? "Su perfil y trabajos asignados." : "Their own profile and assigned jobs."]].map(([preset, title, description]) => <div key={preset} className="border-t border-white/10 p-4 first:border-0 sm:border-l sm:first:border-l-0"><div className="flex items-center gap-2 text-sm font-semibold"><Shield className="h-4 w-4 text-[#ffb26e]" />{title}</div><p className="mt-1 text-xs leading-relaxed text-white/65">{description}</p></div>)}
      </div>
    </header>
    {team.data && !setup && <p role="alert" className="rounded-xl border p-4 text-sm">{es ? "No se pudieron verificar los requisitos de la empresa. Actualiza el equipo antes de invitar." : "Company requirements could not be verified. Refresh the team before inviting."}<Button variant="outline" onClick={() => void team.refetch()}>{es ? "Reintentar" : "Retry"}</Button></p>}
    {setup && (!(setup.complete || setup.administrativeOverride) || !setup.approved || !isOwner) && <section role="status" className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">
      <h2 className="font-semibold">{es ? "Requisitos para administrar accesos" : "Requirements for managing access"}</h2>
      {!isOwner && <p>{es ? "Solo un propietario o administrador activo puede invitar o administrar accesos. Solicita ayuda al administrador." : "Only an active owner or administrator can invite or manage access. Ask an administrator for help."}</p>}
      {!setup.approved && <p>{es ? "La empresa necesita aprobación activa de la plataforma. Guardar el perfil no aprueba la empresa." : "The company needs active platform approval. Saving the profile does not approve the company."}</p>}
      {!setup.complete && !setup.administrativeOverride && <>
        <p>{setup.needsReconciliation
          ? (es ? "El perfil cumple los requisitos, pero falta confirmar su finalización. Revisa y guarda el perfil existente; no es necesario que la persona invitada haya iniciado sesión." : "The profile meets the requirements, but completion has not been confirmed. Review and save the existing profile; the invitee does not need to have signed in.")
          : (es ? "Completa estos datos del perfil de empresa antes de invitar:" : "Complete these company profile details before inviting:")}</p>
        <ul className="list-inside list-disc">{setup.unmetRequirements.map(item => <li key={item.field}>{es ? item.es : item.en}</li>)}</ul>
        {can("company:manage") && <Link className="inline-flex font-semibold underline" href={`/mover/dashboard/profile?partnerCompany=${encodeURIComponent(companyId)}&completeSetup=team`} onClick={() => keepTeamSetupDraft({ scope, email, role: inviteRole, personnel: invitePersonnel })}>{es ? "Completar perfil de empresa" : "Complete company profile"}</Link>}
      </>}
      <p>{es ? "El perfil no sustituye la revisión de documentos, los vínculos de personal ni los controles de flota, despacho y ejecución." : "The profile does not replace document review, personnel linking, or fleet, dispatch and execution checks."}</p>
      <Button variant="outline" onClick={() => void team.refetch()}>{es ? "Actualizar requisitos" : "Refresh requirements"}</Button>
    </section>}
    <section className="grid gap-3 sm:grid-cols-2">
      <div className="flex items-start gap-3 rounded-xl border border-[#eadfce] bg-[#fffaf2] p-4"><Building2 className="mt-0.5 h-5 w-5 shrink-0 text-[#b45c27]" /><p className="text-sm leading-relaxed">{es ? "Propietarios y administradores conservan acceso a toda la empresa, aunque también conduzcan o trabajen en una cuadrilla." : "Owners and administrators retain company-wide access, even when they also drive or work on a crew."}</p></div>
      <div className="flex items-start gap-3 rounded-xl border border-[#e4ddea] bg-[#f8f4f9] p-4"><UserRound className="mt-0.5 h-5 w-5 shrink-0 text-[#754e7b]" /><p className="text-sm leading-relaxed">{es ? "Conductor y auxiliar de carga describen el trabajo operativo; no crean otro tipo de cuenta ni nivel de acceso." : "Driver and moving assistant describe the work function; they do not create another account type or access level."}</p></div>
    </section>
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><h2 className="text-xl font-semibold text-[#382443]">{es ? "Directorio del equipo" : "Team directory"}</h2><p className="text-sm text-muted-foreground">{es ? "Busca en accesos y personal operativo sin duplicar personas." : "Search access and operational personnel without duplicating people."}</p></div><div className="relative w-full sm:max-w-sm"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label={es ? "Buscar en el equipo" : "Search team"} className="pl-9" value={search} onChange={event => setSearch(event.target.value)} placeholder={es ? "Nombre, correo, función o acceso" : "Name, email, function or access"} /></div></div>
      {isOwner && <Card ref={inviteFormRef} className="border-[#eddbcc]"><CardHeader><CardTitle className="flex items-center gap-2 text-lg"><MailPlus className="h-5 w-5 text-[#d66d2d]" />{es ? "Invitar con acceso de empresa" : "Invite with company access"}</CardTitle><p className="text-sm text-muted-foreground">{es ? "Los propietarios y administradores pueden otorgar acceso. Introduce el correo de la persona; no se consulta si tiene una cuenta registrada." : "Owners and administrators can grant access. Enter the person’s email; we do not check whether it has a registered account."}</p></CardHeader><CardContent><form className="grid gap-3 md:grid-cols-[minmax(0,1.5fr)_180px_1fr_auto]" onSubmit={event => {
       event.preventDefault();
         if (!emailIsValid || !teamReady) return;
        invite.mutate({ email: email.trim(), role: inviteRole, ...(invitePersonnel ? { personnelId: invitePersonnel } : {}) });
     }}>
        <div className="min-w-0"><Label htmlFor="member-email">{es ? "Correo electrónico" : "Email address"}</Label><Input id="member-email" type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} disabled={invite.isPending} aria-describedby="member-email-help" aria-invalid={email.length > 0 && !emailIsValid} placeholder={es ? "nombre@ejemplo.com" : "name@example.com"} /><p id="member-email-help" className="mt-1 text-xs text-muted-foreground">{es ? "La invitación se dirige a este correo." : "The invitation will be addressed to this email."}</p></div>
      <div><Label htmlFor="member-role">{es ? "Nivel de acceso" : "Access level"}</Label><PlatformSelect id="member-role" className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={inviteRole} onChange={event => setInviteRole(event.target.value as "admin" | "operative")}><option value="admin">{es ? "Administrador" : "Administrator"}</option><option value="operative">{es ? "Operativo" : "Operative"}</option></PlatformSelect></div>
       <div><Label htmlFor="member-personnel">{inviteRole === "operative" ? (es ? "Registro operativo (obligatorio para Operativo)" : "Operational record (required for Operative)") : (es ? "Registro operativo (opcional)" : "Operational record (optional)")}</Label><PlatformSelect id="member-personnel" className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" required={inviteRole === "operative" && personnelAvailable} disabled={inviteRole === "operative" && !personnelAvailable} value={invitePersonnel} onChange={event => setInvitePersonnel(event.target.value)}><option value="">{inviteRole === "operative" && !personnelAvailable ? (es ? "Configuración de personal no disponible" : "Personnel setup unavailable") : inviteRole === "operative" ? (es ? "Selecciona una persona" : "Select a person") : (es ? "Sin vincular" : "Not linked")}</option>{invitePersonOptions.map(person => <option key={person.id} value={person.id}>{person.name} · {labelFunction(person.role, es)}</option>)}</PlatformSelect>{inviteRole === "operative" && !personnelAvailable && <p className="mt-1 text-xs text-amber-800">{personnelSetupMessage} {es ? "Los accesos de administrador siguen disponibles." : "Administrator access remains available."}</p>}</div>
        <Button type="submit" className="self-end" disabled={!teamReady || !emailIsValid || (inviteRole === "operative" && (!personnelAvailable || !invitePersonnel)) || invite.isPending}>{invite.isPending ? (es ? "Enviando…" : "Submitting…") : <><MailPlus className="mr-2 h-4 w-4" />{es ? "Enviar invitación" : "Send invitation"}</>}</Button>
       </form>{inviteDelivery && <div className="mt-4 space-y-2 rounded-lg border border-[#e8e0e9] bg-[#faf8fa] p-3" role="status">
          <p className="text-sm font-medium">{inviteDelivery.status === "accepted" ? (es ? "El proveedor de correo aceptó el mensaje. Esto no confirma que haya llegado a la bandeja de entrada." : "The email provider accepted the message. This does not confirm delivery to the inbox.")
             : inviteDelivery.status === "blocked" ? (es ? "El envío de correo fue bloqueado." : "Email sending was blocked.")
               : inviteDelivery.status === "failed" ? (es ? "No se pudo enviar el correo." : "The email could not be sent.")
                 : inviteDelivery.status === "uncertain" ? (es ? "No se pudo confirmar el resultado del envío." : "The email sending outcome could not be confirmed.")
                    : inviteDelivery.status === "not_requested" ? (es ? "La invitación quedó creada, pero no se intentó enviar el correo." : "The invitation was created, but email delivery was not attempted.")
                      : (es ? "La invitación quedó creada; no hay un estado de entrega disponible." : "The invitation was created; no delivery status is available.")}</p>
          {inviteLink && <div className="min-w-0 space-y-2">
           {(inviteDelivery.status === "blocked" || inviteDelivery.status === "failed" || inviteDelivery.status === "uncertain") && <p className="text-sm">{es ? "La invitación sigue disponible; puedes copiar y compartir el enlace." : "The invitation remains available; you can copy and share its link."}</p>}
           <div className="flex min-w-0 flex-wrap gap-2"><Input className="min-w-0" readOnly value={inviteLink} aria-label={es ? "Enlace de invitación" : "Invitation link"} /><Button type="button" variant="outline" onClick={() => void copyLink()}><Check className="mr-2 h-4 w-4" />{es ? "Copiar enlace" : "Copy link"}</Button></div>
         </div>}
       </div>}</CardContent></Card>}
    {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</div>}
    {team.data?.personnelAvailable === false && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      <p className="font-semibold">{es ? "Configuración de personal operativo requerida" : "Operational personnel setup required"}</p>
      <p className="mt-1">{personnelSetupMessage}</p>
      <p className="mt-1">{es ? "El directorio de personal no está disponible; esto no significa que no existan personas. Con el perfil completo y la empresa aprobada, el propietario puede invitar administradores sin esta configuración opcional. El acceso operativo sigue protegido." : "The personnel directory is unavailable; this does not mean there are no people. Once the profile is complete and the company approved, the owner can invite administrators without this optional setup. Operative access remains protected."}</p>
    </div>}
    {team.isLoading ? <div role="status" aria-label={es ? "Cargando equipo" : "Loading team"} className="space-y-3">{[0, 1, 2].map(item => <div key={item} className="h-24 animate-pulse rounded-xl bg-[#f2edf3]" />)}</div> : team.isError ? <Card><CardContent className="py-10 text-center"><p role="alert" className="text-sm text-destructive">{es ? "No se pudo cargar el equipo." : "Could not load the team."}</p><Button className="mt-3" variant="outline" onClick={() => void team.refetch()}>{es ? "Reintentar" : "Retry"}</Button></CardContent></Card> : <>
       <section aria-labelledby="pending-invitations-title">
         <div className="mb-3 flex items-center justify-between">
           <div><h3 id="pending-invitations-title" className="flex items-center gap-2 font-semibold text-[#382443]"><MailPlus className="h-5 w-5" />{es ? "Invitaciones pendientes" : "Pending invitations"}</h3><p className="mt-1 text-xs text-muted-foreground">{es ? "Invitaciones administrativas y operativas, incluidas las vencidas." : "Administrative and operative invitations, including expired invitations."}</p></div>
           <Badge variant="outline">{filtered.pendingInvitations.length}</Badge>
         </div>
         <div className="space-y-2">
           {filtered.pendingInvitations.map(member => {
             const membership = member.membership;
             const expired = isExpired(membership);
             const expiry = membership.invitationExpiresAt && Number.isFinite(Date.parse(membership.invitationExpiresAt))
               ? new Intl.DateTimeFormat(es ? "es-MX" : "en-US", { dateStyle: "medium" }).format(new Date(membership.invitationExpiresAt))
               : null;
             return <Card key={membership.id} className="border-[#e8e0e9]">
               <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                 <div className="min-w-0">
                   <p className="break-all font-medium text-[#382443]">{membership.invitedEmail || (es ? "Correo no disponible" : "Email unavailable")}</p>
                   <div className="mt-2 flex flex-wrap items-center gap-2">
                     <Badge variant="outline">{labelRole(membership.role, es)}</Badge>
                     <Badge className={expired ? "border-rose-200 bg-rose-50 text-rose-800" : "border-amber-200 bg-amber-50 text-amber-900"}>{expired ? (es ? "Vencida" : "Expired") : (es ? "Pendiente" : "Pending")}</Badge>
                     <span className="text-xs text-muted-foreground">{expiry ? (es ? `Vence: ${expiry}` : `Expires: ${expiry}`) : (es ? "Sin fecha de vencimiento" : "No expiry date")}</span>
                   </div>
                 </div>
                 {isOwner && membership.role !== "owner" && <Button size="sm" variant="outline" disabled={revoke.isPending} onClick={() => cancelOrRevoke(member)}>{es ? "Cancelar invitación" : "Cancel invitation"}</Button>}
               </CardContent>
             </Card>;
           })}
           {!filtered.pendingInvitations.length && <div className="rounded-xl border border-dashed border-[#d9cedb] bg-[#faf8fa] py-8 text-center text-sm text-muted-foreground">{search ? (es ? "No hay invitaciones que coincidan con la búsqueda." : "No invitations match this search.") : (es ? "No hay invitaciones pendientes." : "There are no pending invitations.")}</div>}
         </div>
       </section>
      <section aria-labelledby="admin-team-title"><div className="mb-3 flex items-center justify-between"><h3 id="admin-team-title" className="flex items-center gap-2 font-semibold text-[#382443]"><UserRoundCog className="h-5 w-5" />{es ? "Equipo administrativo" : "Administrative team"}</h3><Badge variant="outline">{filtered.administrativeMembers.length}</Badge></div><div className="space-y-3">{filtered.administrativeMembers.map(member => renderMember(member, "administrative"))}{!filtered.administrativeMembers.length && <div className="rounded-xl border border-dashed border-[#d9cedb] bg-[#faf8fa] py-8 text-center text-sm text-muted-foreground">{search ? (es ? "No hay accesos que coincidan." : "No matching access records.") : (es ? "Todavía no hay accesos administrativos." : "No company access records yet.")}</div>}</div></section>
      <section aria-labelledby="ops-team-title"><div className="mb-3 flex items-center justify-between"><div><h3 id="ops-team-title" className="flex items-center gap-2 font-semibold text-[#382443]"><Users className="h-5 w-5" />{es ? "Equipo operativo" : "Operational team"}</h3><p className="mt-1 text-xs text-muted-foreground">{es ? "Conductores y auxiliares de carga son funciones, no niveles de acceso." : "Drivers and moving assistants are functions, not access levels."}</p></div><Badge variant="outline">{filtered.operativeMembers.length + filtered.personnel.length}</Badge></div>
        <Card className="border-[#e8e0e9]"><CardContent className="divide-y p-0">
          {filtered.operativeMembers.map(member => renderMember(member, "operational"))}
          {filtered.personnel.map(person => {
            const commitments = commitmentsFor(person.id);
            return <article key={person.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0"><p className="font-semibold text-[#382443]">{person.name}</p><div className="mt-2 flex flex-wrap gap-2"><Badge variant="outline">{labelFunction(person.role, es)}</Badge><Badge className={person.isActive ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-slate-200 bg-slate-100 text-slate-700"}>{person.isActive ? (es ? "Personal activo" : "Personnel active") : (es ? "Personal inactivo" : "Personnel inactive")}</Badge>{person.identityKind !== "individual" && <Badge className="bg-amber-100 text-amber-900">{es ? "Identidad por revisar" : "Identity needs review"}</Badge>}{person.memberUserId && <Badge className={person.accountLinked === true ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"}>{person.accountLinked === true ? (es ? "Cuenta vinculada" : "Account linked") : (es ? "Vínculo por confirmar" : "Link needs confirmation")}</Badge>}{person.retiredIdentity ? <Badge className="border-rose-200 bg-rose-50 text-rose-800">{es ? "Identidad retirada" : "Retired identity"}</Badge> : !person.memberUserId && <Badge variant="outline">{es ? "Sin acceso" : "No account access"}</Badge>}</div>
                {person.retiredIdentity && <p className="mt-2 text-xs text-rose-800">{es ? "Crea un nuevo registro individual; no invites ni vincules otra cuenta a esta identidad retirada." : "Create a new individual record; do not invite or link another account to this retired identity."}</p>}
                {commitments.length > 0 && <div className="mt-3 rounded-lg bg-[#f8f4f9] p-3"><p className="flex items-center gap-2 text-xs font-semibold text-[#382443]"><Clock3 className="h-4 w-4" />{es ? "Compromisos futuros" : "Upcoming commitments"}</p><ul className="mt-2 space-y-1 text-xs text-muted-foreground">{commitments.map(item => <li key={item.assignmentId}>{commitmentText([item])}</li>)}</ul></div>}
              </div>
              <div className="flex flex-wrap gap-2"><Link href={`/mover/dashboard/drivers?tab=personal&crewId=${encodeURIComponent(person.id)}`} className="inline-flex h-9 items-center rounded-md border px-3 text-sm font-medium hover:bg-accent">{es ? "Editar en Personal operativo" : "Edit in Operational personnel"}</Link>{isOwner && person.isActive && !person.retiredIdentity && !person.memberUserId && person.identityKind === "individual" && <Button size="sm" variant="outline" onClick={() => prefillInviteFromPerson(person)}><MailPlus className="mr-1.5 h-4 w-4" />{es ? "Invitar a esta persona" : "Invite this person"}</Button>}{isOwner && person.isActive && !person.retiredIdentity && !person.memberUserId && person.identityKind === "individual" && <PlatformSelect aria-label={`${es ? "Vincular cuenta a" : "Link account to"} ${person.name}`} className="h-9 max-w-full rounded-md border bg-background px-2 text-sm" defaultValue="" onChange={event => { const targetMembershipId = event.target.value; if (!targetMembershipId) return; const member = team.data?.members.find(row => row.membership.id === targetMembershipId); if (member && window.confirm(es ? `Vincular ${memberDisplayName(member)} a ${person.name}? Se conservarán el historial y los compromisos.` : `Link ${memberDisplayName(member)} to ${person.name}? Existing history and commitments will remain.`)) linkPerson.mutate({ personnelId: person.id, membershipId: targetMembershipId }); event.target.value = ""; }}><option value="">{es ? "Vincular cuenta verificada…" : "Link verified account…"}</option>{(team.data?.members || []).filter(row => row.membership.status === "active" && !row.membership.personnelId && !team.data?.personnel.some(other => other.memberUserId === (row.user?.id || row.membership.userId))).map(row => <option key={row.membership.id} value={row.membership.id}>{memberDisplayName(row)} · {labelRole(row.membership.role, es)}</option>)}</PlatformSelect>}</div>
            </article>;
          })}
          {!filtered.operativeMembers.length && !filtered.personnel.length && <div className="py-9 text-center text-sm text-muted-foreground">{!personnelAvailable ? personnelSetupMessage : search ? (es ? "No hay personal operativo que coincida." : "No matching operational personnel.") : (es ? "Aún no hay personal operativo." : "No operational personnel yet.")}</div>}
        </CardContent></Card>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#f8f4f9] p-4"><p className="text-sm text-muted-foreground">{es ? "Los horarios, asignaciones de unidad y documentos se administran en Personal operativo." : "Schedules, vehicle allocations and documents live in Operational personnel."}</p><Link href="/mover/dashboard/drivers?tab=personal" className="inline-flex h-9 items-center rounded-md bg-[#382443] px-3 text-sm font-medium text-white hover:bg-[#4b3157]"><Link2 className="mr-2 h-4 w-4" />{es ? "Abrir Personal operativo" : "Open Operational personnel"}</Link></div>
      </section>
    </>}
  </div>;
}

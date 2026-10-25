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
type TeamData = { members: TeamMember[]; personnel: Person[]; commitments: Commitment[] };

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
  const [error, setError] = useState("");
  const inviteFormRef = useRef<HTMLDivElement>(null);
  const companyId = active?.company.id || "";
  const membershipId = active?.membership.id || "";
  const role = active?.membership.role || "";
  const status = active?.membership.status || "";
  const scope = JSON.stringify([companyId, membershipId, role, status]);
  const scopeRef = useRef(scope);
  useEffect(() => {
    scopeRef.current = scope;
    return () => { if (scopeRef.current === scope) scopeRef.current = ""; };
  }, [scope]);
  const isOwner = role === "owner" && partnerCan(role, "members:manage") && can("members:manage");

  const team = useQuery({
    queryKey: ["partner-company-team", companyId, membershipId, role, status],
    enabled: !!active && partnerCan(role, "company:read") && can("company:read"),
    queryFn: ({ signal }) => dispatchRequest<TeamData>("/api/partner/company/team", { signal }),
    retry: false,
  });
  const filtered = useMemo(() => {
    const data = team.data;
    if (!data) return { administrativeMembers: [], operativeMembers: [], personnel: [] };
    const term = search.trim().toLocaleLowerCase();
    const byTerm = (member: TeamMember) => {
      const { membership, user } = member;
      const person = data.personnel.find(row => row.id === membership.personnelId
        || (row.memberUserId && row.memberUserId === (user?.id || membership.userId)));
      const searchable = [user?.fullName, user?.firstName, user?.lastName, user?.email, membership.invitedEmail, person?.name, person?.role, membership.role, membership.status]
        .filter(Boolean).join(" ").toLocaleLowerCase();
      return !term || searchable.includes(term);
    };
    const administrativeMembers = data.members.filter(({ membership }) => membership.role !== "operative").filter(byTerm);
    const operativeMembers = data.members.filter(({ membership }) => membership.role === "operative").filter(byTerm);
    const linkedUsers = new Set(data.members.map(row => row.user?.id || row.membership.userId));
    const linkedPersonnel = new Set(data.members.map(row => row.membership.personnelId).filter(Boolean));
    const personnel = data.personnel
      .filter(person => !linkedPersonnel.has(person.id) && (!person.memberUserId || !linkedUsers.has(person.memberUserId)))
      .filter(person => !term || [person.name, person.role, person.email, person.isActive ? "active" : "inactive"]
        .filter(Boolean).join(" ").toLocaleLowerCase().includes(term));
    return { administrativeMembers, operativeMembers, personnel };
  }, [team.data, search]);

  const refreshTeam = async (mutationScope: string | undefined) => {
    if (mutationScope !== scopeRef.current) return;
    setError("");
    await qc.invalidateQueries({ queryKey: ["partner-company-team", companyId, membershipId, role, status] });
  };
  const invite = useMutation({
    mutationFn: () => dispatchRequest<{ inviteToken: string }>("/api/partner/company/invitations", {
      method: "POST",
      body: JSON.stringify({ email: email.trim(), role: inviteRole, ...(invitePersonnel ? { personnelId: invitePersonnel } : {}), expectedCompanyId: companyId }),
    }),
    onMutate: () => ({ scope }),
    onSuccess: async (result, _variables, context) => {
      if (context?.scope !== scopeRef.current) return;
      setInviteLink(result.inviteToken ? `${window.location.origin}/mover/invitations/${encodeURIComponent(result.inviteToken)}` : "");
      setEmail("");
      setInvitePersonnel("");
      await refreshTeam(context?.scope);
    },
    onError: (cause, _variables, context) => {
      if (context?.scope === scopeRef.current) setError(cause instanceof Error ? cause.message : (es ? "No se pudo crear la invitación." : "Invitation could not be created."));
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
          {canChangePreset && <select aria-label={`${es ? "Cambiar acceso de" : "Change access for"} ${memberDisplayName(member)}`} className="h-9 rounded-md border bg-background px-2 text-sm" value={membership.role} onChange={event => {
            const nextRole = event.target.value;
            if (window.confirm(es ? `Cambiar el acceso de ${memberDisplayName(member)} a ${labelRole(nextRole, es)}?` : `Change ${memberDisplayName(member)}'s access to ${labelRole(nextRole, es)}?`)) memberChange.mutate({ id: membership.id, role: nextRole });
          }}><option value="admin">{es ? "Administrador" : "Administrator"}</option><option value="operative">{es ? "Operativo" : "Operative"}</option></select>}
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

  return <div className="mx-auto w-full max-w-6xl space-y-6">
    <header className="overflow-hidden rounded-2xl bg-[#382443] text-white">
      <div className="grid gap-5 p-5 sm:p-7 md:grid-cols-[1fr_auto] md:items-end">
        <div><p className="text-[11px] font-bold uppercase tracking-[.22em] text-[#ffb26e]">{es ? "Acceso de empresa" : "Company access"}</p><h1 className="mt-2 text-3xl font-semibold tracking-tight">{es ? "Empresa y equipo" : "Company & team"}</h1><p className="mt-2 max-w-2xl text-sm text-white/75">{es ? "Una cuenta por persona. El acceso a la empresa y la función en el equipo operativo son cosas distintas." : "One account per person. Company access and an operational function are separate things."}</p></div>
        <div className="rounded-xl border border-white/15 bg-white/10 px-4 py-3"><p className="text-xs uppercase tracking-wide text-white/60">{es ? "Empresa activa" : "Active company"}</p><p className="mt-1 font-semibold">{active.company.companyName}</p></div>
      </div>
      <div className="grid border-t border-white/10 sm:grid-cols-3">
        {[["owner", es ? "Propietario" : "Owner", es ? "Control y visibilidad de toda la empresa." : "Company-wide control and visibility."], ["admin", es ? "Administrador" : "Administrator", es ? "Gestiona la operación; no administra accesos." : "Runs operations; cannot administer access."], ["operative", es ? "Operativo" : "Operative", es ? "Su perfil y trabajos asignados." : "Their own profile and assigned jobs."]].map(([preset, title, description]) => <div key={preset} className="border-t border-white/10 p-4 first:border-0 sm:border-l sm:first:border-l-0"><div className="flex items-center gap-2 text-sm font-semibold"><Shield className="h-4 w-4 text-[#ffb26e]" />{title}</div><p className="mt-1 text-xs leading-relaxed text-white/65">{description}</p></div>)}
      </div>
    </header>
    <section className="grid gap-3 sm:grid-cols-2">
      <div className="flex items-start gap-3 rounded-xl border border-[#eadfce] bg-[#fffaf2] p-4"><Building2 className="mt-0.5 h-5 w-5 shrink-0 text-[#b45c27]" /><p className="text-sm leading-relaxed">{es ? "Propietarios y administradores conservan acceso a toda la empresa, aunque también conduzcan o trabajen en una cuadrilla." : "Owners and administrators retain company-wide access, even when they also drive or work on a crew."}</p></div>
      <div className="flex items-start gap-3 rounded-xl border border-[#e4ddea] bg-[#f8f4f9] p-4"><UserRound className="mt-0.5 h-5 w-5 shrink-0 text-[#754e7b]" /><p className="text-sm leading-relaxed">{es ? "Conductor y auxiliar de carga describen el trabajo operativo; no crean otro tipo de cuenta ni nivel de acceso." : "Driver and moving assistant describe the work function; they do not create another account type or access level."}</p></div>
    </section>
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><h2 className="text-xl font-semibold text-[#382443]">{es ? "Directorio del equipo" : "Team directory"}</h2><p className="text-sm text-muted-foreground">{es ? "Busca en accesos y personal operativo sin duplicar personas." : "Search access and operational personnel without duplicating people."}</p></div><div className="relative w-full sm:max-w-sm"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label={es ? "Buscar en el equipo" : "Search team"} className="pl-9" value={search} onChange={event => setSearch(event.target.value)} placeholder={es ? "Nombre, correo, función o acceso" : "Name, email, function or access"} /></div></div>
    {isOwner && <Card ref={inviteFormRef} className="border-[#eddbcc]"><CardHeader><CardTitle className="flex items-center gap-2 text-lg"><MailPlus className="h-5 w-5 text-[#d66d2d]" />{es ? "Invitar con acceso de empresa" : "Invite with company access"}</CardTitle><p className="text-sm text-muted-foreground">{es ? "Solo el propietario puede otorgar acceso. La invitación se acepta con la cuenta verificada de esa persona." : "Only the owner can grant access. The invite is accepted using that person’s verified account."}</p></CardHeader><CardContent><form className="grid gap-3 md:grid-cols-[1fr_180px_1fr_auto]" onSubmit={event => { event.preventDefault(); invite.mutate(); }}>
      <div><Label htmlFor="member-email">{es ? "Correo electrónico" : "Email address"}</Label><Input id="member-email" type="email" required autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="persona@empresa.com" /></div>
      <div><Label htmlFor="member-role">{es ? "Nivel de acceso" : "Access level"}</Label><select id="member-role" className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={inviteRole} onChange={event => setInviteRole(event.target.value as "admin" | "operative")}><option value="admin">{es ? "Administrador" : "Administrator"}</option><option value="operative">{es ? "Operativo" : "Operative"}</option></select></div>
      <div><Label htmlFor="member-personnel">{inviteRole === "operative" ? (es ? "Registro operativo (obligatorio para Operativo)" : "Operational record (required for Operative)") : (es ? "Registro operativo (opcional)" : "Operational record (optional)")}</Label><select id="member-personnel" className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" required={inviteRole === "operative"} value={invitePersonnel} onChange={event => setInvitePersonnel(event.target.value)}><option value="">{inviteRole === "operative" ? (es ? "Selecciona una persona" : "Select a person") : (es ? "Sin vincular" : "Not linked")}</option>{invitePersonOptions.map(person => <option key={person.id} value={person.id}>{person.name} · {labelFunction(person.role, es)}</option>)}</select></div>
      <Button type="submit" className="self-end" disabled={!email.trim() || (inviteRole === "operative" && !invitePersonnel) || invite.isPending}>{invite.isPending ? (es ? "Creando…" : "Creating…") : <><MailPlus className="mr-2 h-4 w-4" />{es ? "Crear invitación" : "Create invite"}</>}</Button>
      </form>{inviteLink && <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3"><p className="text-sm font-medium text-emerald-900">{es ? "Invitación lista · copia el enlace para compartirlo" : "Invite ready · copy the link to share it"}</p><div className="mt-2 flex gap-2"><Input readOnly value={inviteLink} aria-label={es ? "Enlace de invitación" : "Invitation link"} /><Button type="button" variant="outline" onClick={() => void copyLink()}><Check className="mr-2 h-4 w-4" />{es ? "Copiar" : "Copy"}</Button></div></div>}</CardContent></Card>}
    {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</div>}
    {team.isLoading ? <div role="status" aria-label={es ? "Cargando equipo" : "Loading team"} className="space-y-3">{[0, 1, 2].map(item => <div key={item} className="h-24 animate-pulse rounded-xl bg-[#f2edf3]" />)}</div> : team.isError ? <Card><CardContent className="py-10 text-center"><p role="alert" className="text-sm text-destructive">{es ? "No se pudo cargar el equipo." : "Could not load the team."}</p><Button className="mt-3" variant="outline" onClick={() => void team.refetch()}>{es ? "Reintentar" : "Retry"}</Button></CardContent></Card> : <>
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
              <div className="flex flex-wrap gap-2"><Link href={`/mover/dashboard/drivers?tab=personal&crewId=${encodeURIComponent(person.id)}`} className="inline-flex h-9 items-center rounded-md border px-3 text-sm font-medium hover:bg-accent">{es ? "Editar en Personal operativo" : "Edit in Operational personnel"}</Link>{isOwner && person.isActive && !person.retiredIdentity && !person.memberUserId && person.identityKind === "individual" && <Button size="sm" variant="outline" onClick={() => prefillInviteFromPerson(person)}><MailPlus className="mr-1.5 h-4 w-4" />{es ? "Invitar a esta persona" : "Invite this person"}</Button>}{isOwner && person.isActive && !person.retiredIdentity && !person.memberUserId && person.identityKind === "individual" && <select aria-label={`${es ? "Vincular cuenta a" : "Link account to"} ${person.name}`} className="h-9 max-w-full rounded-md border bg-background px-2 text-sm" defaultValue="" onChange={event => { const targetMembershipId = event.target.value; if (!targetMembershipId) return; const member = team.data?.members.find(row => row.membership.id === targetMembershipId); if (member && window.confirm(es ? `Vincular ${memberDisplayName(member)} a ${person.name}? Se conservarán el historial y los compromisos.` : `Link ${memberDisplayName(member)} to ${person.name}? Existing history and commitments will remain.`)) linkPerson.mutate({ personnelId: person.id, membershipId: targetMembershipId }); event.target.value = ""; }}><option value="">{es ? "Vincular cuenta verificada…" : "Link verified account…"}</option>{(team.data?.members || []).filter(row => row.membership.status === "active" && !row.membership.personnelId && !team.data?.personnel.some(other => other.memberUserId === (row.user?.id || row.membership.userId))).map(row => <option key={row.membership.id} value={row.membership.id}>{memberDisplayName(row)} · {labelRole(row.membership.role, es)}</option>)}</select>}</div>
            </article>;
          })}
          {!filtered.operativeMembers.length && !filtered.personnel.length && <div className="py-9 text-center text-sm text-muted-foreground">{search ? (es ? "No hay personal operativo que coincida." : "No matching operational personnel.") : (es ? "Aún no hay personal operativo." : "No operational personnel yet.")}</div>}
        </CardContent></Card>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#f8f4f9] p-4"><p className="text-sm text-muted-foreground">{es ? "Los horarios, asignaciones de unidad y documentos se administran en Personal operativo." : "Schedules, vehicle allocations and documents live in Operational personnel."}</p><Link href="/mover/dashboard/drivers?tab=personal" className="inline-flex h-9 items-center rounded-md bg-[#382443] px-3 text-sm font-medium text-white hover:bg-[#4b3157]"><Link2 className="mr-2 h-4 w-4" />{es ? "Abrir Personal operativo" : "Open Operational personnel"}</Link></div>
      </section>
    </>}
  </div>;
}

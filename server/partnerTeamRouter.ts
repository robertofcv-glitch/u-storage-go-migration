import { Router, type RequestHandler, type NextFunction } from "express";
import crypto from "node:crypto";
import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, getAccountDatabase } from "./db";
import { getActiveUserId, requireAuth } from "./authMiddleware";
import { requireCompanyPermission, resolveActiveCompany, hasRevokedPartnerProfile, requestedPartnerCompany } from "./companyAuthorization";
import { activityLogs, authIdentities, companies, companyMemberships, partnerCompanyMemberships,
  moverProfiles, partnerCrews, users, dispatchAssignments, assignmentCrews, crewAssignmentReservations, operationalServices } from "@shared/schema";
import { lockCompany } from "./services/vehicleAvailability";
import type { PersonnelJobCapability } from "@shared/partnerAccess";
import { requirePartnerPersonnelSchema, partnerPersonnelSchemaReady } from "./partnerTeamReadiness";
import { partnerMembershipAccountColumns } from "./accountSchemaContract";
import { createAdminMembership, MembershipCreationError } from "./services/adminMembershipCreation";
import { deliverCompanyInvitation } from "./services/companyInvitationDelivery";
import { eligibleOrganizationAccount } from "./services/adminMoverCreation";
import { companyProfileSetup } from "@shared/companyProfileSetup";
import { companyOperationalAccess } from "@shared/companyOperationalAccess";
import { CompanyCommandError } from "./companyCommandAuthority";

class TeamError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
const handle = (fn: (req: any, res: any, next: NextFunction) => Promise<unknown>): RequestHandler => (req, res, next) => {
  void fn(req, res, next).catch(error => {
    if (error instanceof TeamError || error instanceof CompanyCommandError) return res.status(error.status).json({ message: error.message });
    if (error instanceof z.ZodError) return res.status(400).json({ message: "Invalid team request / Solicitud de equipo inválida" });
    if (error.code === "23505") return res.status(409).json({ message: "Account, personnel or invitation already linked / Cuenta, persona o invitación ya vinculada" });
    next(error);
  });
};
export const teamMembershipView = (m: any) => ({
  id: m.id, companyId: m.companyId, userId: m.userId, role: m.role, status: m.status,
  invitedEmail: m.invitedEmail, invitationExpiresAt: m.invitationExpiresAt, personnelId: m.personnelId,
  invitedAt: m.invitedAt, acceptedAt: m.acceptedAt,
});
async function lock(tx: any, companyId: string) {
  // Same lock as company membership mutations, plus scheduling's lock.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${companyId}))`);
  await lockCompany(tx, companyId);
}
async function companyAdministrator(tx: any, req: any) {
  await lock(tx, req.company.id);
  if (await hasRevokedPartnerProfile(getActiveUserId(req)!, tx, true))
    throw new TeamError("Partner profile access was revoked / El acceso de socio fue revocado", 403);
  const [membership] = await tx.select(partnerMembershipAccountColumns).from(partnerCompanyMemberships).where(and(
    eq(partnerCompanyMemberships.id, req.companyMembership.id), eq(partnerCompanyMemberships.userId, getActiveUserId(req)!),
    eq(partnerCompanyMemberships.companyId, req.company.id), inArray(partnerCompanyMemberships.role, ["owner", "admin"]), eq(partnerCompanyMemberships.status, "active")));
  const [company] = await tx.select().from(companies).where(eq(companies.id, req.company.id));
  const [profile] = await tx.select().from(moverProfiles).where(eq(moverProfiles.id, req.company.id));
   if (!membership || !company?.isActive || !["partner", "both"].includes(company.classification) || profile?.partnerStatus !== "active")
    throw new TeamError("Active approved company owner or administrator required / Se requiere propietario o administrador de empresa habilitada", 403);
   if (!companyOperationalAccess(profile).allowed)
    throw new TeamError("Complete company setup before managing access / Completa la configuración de la empresa antes de administrar accesos", 403);
  if (req.body?.expectedCompanyId !== req.company.id) throw new TeamError("Company changed. Reopen this editor / La empresa cambió. Abre de nuevo el editor");
}
async function audit(tx: any, req: any, companyId: string, action: string, details: object) {
  await tx.insert(activityLogs).values({ userId: getActiveUserId(req)!, action, entityType: "partner_company",
    entityId: companyId, companyId, membershipId: req.companyMembership?.id || null, details });
}
async function mirror(tx: any, row: any) {
  // Preserve canonical relationship on fixtures and installations without sync triggers.
  const { personnelId: _personnelId, ...canonical } = row;
  await tx.insert(companyMemberships).values(canonical)
    .onConflictDoUpdate({ target: companyMemberships.id, set: canonical });
}
async function individual(tx: any, companyId: string, id: string, userId?: string) {
  const [person] = await tx.select().from(partnerCrews).where(and(eq(partnerCrews.id, id), eq(partnerCrews.moverProfileId, companyId))).for("update");
  if (!person || person.identityKind !== "individual" || !person.isActive)
    throw new TeamError("Select an active reviewed individual / Selecciona una persona individual activa y revisada");
  if (person.memberUserId && person.memberUserId !== userId)
    throw new TeamError("Personnel identity is already bound; records cannot be transferred / La identidad ya está vinculada; no se pueden transferir sus registros");
  if (person.accountBindingId && person.accountBindingId !== userId)
    throw new TeamError("Retired account identity cannot be transferred / La identidad de una cuenta retirada no puede transferirse");
  if (userId) {
    const [other] = await tx.select({ id: partnerCrews.id }).from(partnerCrews).where(and(
      eq(partnerCrews.moverProfileId, companyId), eq(partnerCrews.memberUserId, userId), eq(partnerCrews.identityKind, "individual")));
    if (other && other.id !== id) throw new TeamError("Account already has a personnel identity / La cuenta ya tiene una identidad operativa");
  }
  return person;
}
async function bind(tx: any, req: any, companyId: string, personId: string, userId: string) {
  await individual(tx, companyId, personId, userId);
  const [verified] = await tx.select().from(authIdentities).where(eq(authIdentities.userId, userId));
  const [user] = await tx.select().from(users).where(and(eq(users.id, userId), eq(users.isActive, true)));
  if (!verified || !user) throw new TeamError("A verified active account is required / Se requiere una cuenta verificada activa", 403);
  await tx.update(partnerCrews).set({ memberUserId: userId, accountBindingId: userId, updatedAt: new Date() }).where(eq(partnerCrews.id, personId));
  await audit(tx, req, companyId, "company.personnel.linked", { personnelId: personId, userId });
}

/**
 * Defence in depth for legacy routes that only checked platform mover status.
 * Operatives can never reach broad dispatch, exports, documents or counts.
 * This runs before any partner/mover router (including attachment handlers).
 */
export const enforcePartnerSurface: RequestHandler = handle(async (req, res, next) => {
  // Express routes are case-insensitive and accept a trailing slash by default.
  const path = req.path.replace(/\/+$/, "").toLowerCase();
  if (!/^\/api\/(?:partner(?:\/|$)|mover(?:\/|$))/.test(path) || !getActiveUserId(req)) return next();
  if (/^\/api\/partner\/company\/invitations\/[^/]+\/accept$/.test(path)) return next();
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      path !== "/api/partner/companies/active" && !requestedPartnerCompany(req)) {
    return res.status(409).json({ message: "Explicit Mover company context required. Reopen this editor." });
  }
  const active = await resolveActiveCompany(req);
  if (active && req.body?.expectedCompanyId && req.body.expectedCompanyId !== active.company.id)
    return res.status(409).json({ message: "Company context does not match this editor" });
  const selection = requestedPartnerCompany(req) || req.session?.activePartnerCompanyId;
  if (selection && !active && ![
    "/api/partner/companies", "/api/partner/companies/active",
  ].includes(path)) return res.status(403).json({ message: "Selected company access is no longer active / El acceso a la empresa seleccionada ya no está activo" });
  if (active?.membership.role !== "operative") return next();
  const allowed = (req.method === "GET" && [
    /^\/api\/partner\/companies$/, /^\/api\/partner\/operational\/profile$/,
    /^\/api\/partner\/operational\/jobs(?:\/[^/]+)?$/,
  ].some(pattern => pattern.test(path))) || req.method === "PUT" && path === "/api/partner/companies/active";
  if (!allowed) return res.status(403).json({ message: "Operational access is limited to your profile and assigned jobs / Acceso limitado a tu perfil y trabajos asignados" });
  return next();
});

export function registerPartnerTeamRouter() {
  const r = Router();
  r.use("/partner", requireAuth);
  // Do not gate /team or /invitations here: administrative team reads and
  // invitations use the core account schema. Each route gates personnel linking
  // separately, so a pending personnel rollout cannot disable company access.
  r.use(["/partner/company/personnel",
    "/partner/operational"], requirePartnerPersonnelSchema);
  r.get("/partner/company/member-options", requireCompanyPermission("members:manage"), handle(async (req, res) => {
    res.set("Cache-Control", "no-store");
    // Retire the former global account directory, including exact-email
    // existence metadata. Email-only invitations do not need account lookup.
    res.status(410).json({ message: "Invite by email; the platform account directory is private / Invita por correo; el directorio de cuentas de la plataforma es privado" });
  }));
  r.get("/partner/company/team", requireCompanyPermission("company:read"), handle(async (req, res) => {
    res.set("Cache-Control", "no-store");
    const personnelAvailable = await partnerPersonnelSchemaReady();
    const setup = { ...companyProfileSetup(req.company),
      isOwner: req.companyMembership.role === "owner",
      approved: req.company.partnerStatus === "active",
      administrativeOverride: req.company.partnerStatus === "active" && req.company.operatingToolsOverride === true };
    const rows = await db.select({ membership: { ...partnerMembershipAccountColumns,
      personnelId: personnelAvailable ? partnerCompanyMemberships.personnelId : sql<string | null>`null` },
      user: { id: users.id, email: users.email, fullName: users.fullName, firstName: users.firstName, lastName: users.lastName } })
      .from(partnerCompanyMemberships).leftJoin(users, eq(users.id, partnerCompanyMemberships.userId))
      .where(eq(partnerCompanyMemberships.companyId, req.company.id));
    if (!personnelAvailable) return res.json({
      members: rows.map(row => ({ ...row, membership: teamMembershipView(row.membership) })),
      personnel: [], commitments: [], personnelAvailable: false, setup,
      setupReason: { es: "La vinculación operativa requiere la configuración protegida de personal.", en: "Operational linking requires protected personnel setup." },
    });
    const personnel = await db.select({ id: partnerCrews.id, name: partnerCrews.name, role: partnerCrews.role,
      identityKind: partnerCrews.identityKind, isActive: partnerCrews.isActive, memberUserId: partnerCrews.memberUserId, email: partnerCrews.email,
      accountLinked: sql<boolean>`coalesce(${partnerCrews.accountBindingId} = ${partnerCrews.memberUserId}, false)`,
      retiredIdentity: sql<boolean>`${partnerCrews.accountBindingId} IS NOT NULL AND ${partnerCrews.memberUserId} IS NULL` })
      .from(partnerCrews).where(eq(partnerCrews.moverProfileId, req.company.id));
    const commitments = await db.select({ crewId: crewAssignmentReservations.crewId, assignmentId: crewAssignmentReservations.assignmentId,
      startsAt: crewAssignmentReservations.startsAt, endsAt: crewAssignmentReservations.endsAt })
      .from(crewAssignmentReservations).innerJoin(partnerCrews, eq(partnerCrews.id, crewAssignmentReservations.crewId))
      .where(and(eq(partnerCrews.moverProfileId, req.company.id), gt(crewAssignmentReservations.endsAt, new Date()),
        inArray(crewAssignmentReservations.status, ["tentative", "confirmed"]), isNull(crewAssignmentReservations.releasedAt)));
    res.json({ members: rows.map(row => ({ ...row, membership: teamMembershipView(row.membership) })), personnel, commitments, personnelAvailable: true, setup });
  }));
  r.post("/partner/company/invitations", requireCompanyPermission("members:manage"), handle(async (req, res) => {
    const input = z.object({ email: z.string().trim().email().transform(s => s.toLowerCase()).optional(),
      userId: z.string().min(1).optional(), sendInvitation: z.boolean().optional(),
      role: z.enum(["admin", "operative"]), personnelId: z.string().min(1).optional()
    }).refine(value => !!value.email !== !!value.userId).parse(req.body);
    if (input.userId) throw new TeamError("Invite by email; the recipient must accept / Invita por correo; la persona debe aceptar", 400);
    if (input.role === "operative" && !input.personnelId) throw new TeamError("Operational access requires an individual record / El acceso operativo requiere un registro individual", 400);
    const personnelReady = await partnerPersonnelSchemaReady();
    if (input.role === "operative" && !personnelReady)
      throw new TeamError("Operational linking requires protected personnel setup / La vinculación operativa requiere la configuración protegida de personal", 503);
    if (!personnelReady) {
      const result = await getAccountDatabase().transaction(async tx => {
        await companyAdministrator(tx, req);
        try {
          const added = await createAdminMembership(tx, req.company.id, {
            ...input, registeredOnly: true, inviteExisting: true, emailOnlyInvitation: true,
          }, getActiveUserId(req)!);
          await audit(tx, req, req.company.id, added.inviteToken ? "company.member.invited" : "company.member.added",
            { membershipId: added.membership.id, role: input.role, personnelId: input.personnelId });
          return added;
        } catch (error) {
          if (error instanceof MembershipCreationError) throw new TeamError(error.message, error.status);
          throw error;
        }
      });
      const delivery = result.inviteToken ? await deliverCompanyInvitation({
        requested: input.sendInvitation === true, membershipId: result.membership.id,
        email: result.membership.invitedEmail!, invitationPath: result.invitationPath,
      }) : undefined;
      return res.status(201).json({ membership: teamMembershipView({ ...result.membership, personnelId: input.personnelId }),
        user: result.user && { id: result.user.id, fullName: result.user.fullName, email: result.user.email },
        inviteToken: result.inviteToken, invitationPath: result.invitationPath, delivery });
    }
    const token = crypto.randomBytes(32).toString("hex");
    const row = await getAccountDatabase().transaction(async tx => {
      await companyAdministrator(tx, req);
      const members = await tx.select().from(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.companyId, req.company.id));
      // Only inspect users already associated with THIS company. An unrelated
      // account's existence, name, eligibility or ID must never affect the reply.
      const [existingUser] = await tx.select({ id: users.id }).from(users)
        .innerJoin(partnerCompanyMemberships, eq(partnerCompanyMemberships.userId, users.id))
        .where(and(eq(partnerCompanyMemberships.companyId, req.company.id), sql`lower(${users.email})=${input.email!}`)).limit(1);
      if (members.some(m => m.invitedEmail?.toLowerCase() === input.email! && m.status !== "revoked" ||
        existingUser && m.userId === existingUser.id))
        throw new TeamError("Person is already a member or invited; reinstate explicitly / La persona ya es miembro o está invitada; reactiva explícitamente");
      if (input.personnelId) {
        await individual(tx, req.company.id, input.personnelId, existingUser?.id);
        if (members.some(m => m.personnelId === input.personnelId && m.status !== "revoked"))
          throw new TeamError("Personnel already has access or a pending invitation / La persona ya tiene acceso o una invitación pendiente");
      }
      const expired = members.find(m => m.invitedEmail?.toLowerCase() === input.email && m.status === "revoked" && !m.userId);
      const values = { companyId: req.company.id, userId: null, invitedEmail: input.email, role: input.role, status: "invited",
        personnelId: input.personnelId || null, invitationTokenHash: crypto.createHash("sha256").update(token).digest("hex"),
        invitationExpiresAt: new Date(Date.now() + 7 * 86400000), acceptedAt: null, invitedAt: new Date(), updatedAt: new Date(),
        invitedBy: getActiveUserId(req)!, updatedBy: getActiveUserId(req)! };
      const [membership] = expired ? await tx.update(partnerCompanyMemberships).set(values).where(eq(partnerCompanyMemberships.id, expired.id)).returning() :
        await tx.insert(partnerCompanyMemberships).values(values).returning();
      await mirror(tx, membership);
      await audit(tx, req, req.company.id, "company.member.invited", { membershipId: membership.id, role: input.role, personnelId: input.personnelId });
      return membership;
    });
    const invitationPath = `/mover/invitations/${token}`;
    const delivery = await deliverCompanyInvitation({ requested: input.sendInvitation === true,
      membershipId: row.id, email: input.email!, invitationPath });
    res.status(201).json({ membership: teamMembershipView(row), inviteToken: token, invitationPath, delivery });
  }));
  r.post("/partner/company/invitations/:token/accept", handle(async (req, res) => {
    const hash = crypto.createHash("sha256").update(req.params.token).digest("hex");
    const personnelReady = await partnerPersonnelSchemaReady();
    const columns = { ...partnerMembershipAccountColumns,
      personnelId: personnelReady ? partnerCompanyMemberships.personnelId : sql<string | null>`null` };
    const [invitation] = await db.select(columns).from(partnerCompanyMemberships).where(eq(partnerCompanyMemberships.invitationTokenHash, hash));
    if (!invitation) throw new TeamError("Invitation is no longer valid / La invitación ya no es válida", 410);
    if (!personnelReady && invitation.role !== "admin")
      throw new TeamError("Operational invitations require protected personnel setup / Las invitaciones operativas requieren configuración protegida de personal", 503);
    const membership = await getAccountDatabase().transaction(async tx => {
      await lock(tx, invitation.companyId);
      if (await hasRevokedPartnerProfile(getActiveUserId(req)!, tx, true))
        throw new TeamError("Partner profile access was revoked / El acceso de socio fue revocado", 403);
      const [row] = await tx.select(columns).from(partnerCompanyMemberships).where(and(
        eq(partnerCompanyMemberships.id, invitation.id), eq(partnerCompanyMemberships.invitationTokenHash, hash), eq(partnerCompanyMemberships.status, "invited"))).for("update");
      if (!row || !row.invitationExpiresAt || row.invitationExpiresAt <= new Date()) throw new TeamError("Invitation expired or cancelled / Invitación vencida o cancelada", 410);
      const [user] = await tx.select().from(users).where(and(eq(users.id, getActiveUserId(req)!), eligibleOrganizationAccount())).for("update");
      const [identity] = await tx.select().from(authIdentities).where(eq(authIdentities.userId, getActiveUserId(req)!));
      if (!identity || !user?.isActive || !user.email || user.email.toLowerCase() !== row.invitedEmail?.toLowerCase())
        throw new TeamError("Invitation does not match verified account / La invitación no coincide con la cuenta verificada", 403);
      const [company] = await tx.select({ company: companies, profile: moverProfiles }).from(companies)
        .innerJoin(moverProfiles, eq(moverProfiles.id, companies.id)).where(eq(companies.id, row.companyId));
      if (!company?.company.isActive || !["partner", "both"].includes(company.company.classification) ||
        !companyOperationalAccess(company.profile).allowed)
        throw new TeamError("Partner company is not ready for team access / La empresa aún no está habilitada para acceso de equipo", 403);
      const [duplicate] = await tx.select({ id: partnerCompanyMemberships.id }).from(partnerCompanyMemberships).where(and(eq(partnerCompanyMemberships.companyId, row.companyId), eq(partnerCompanyMemberships.userId, user.id)));
      if (duplicate) throw new TeamError("Account already belongs to this company / La cuenta ya pertenece a esta empresa");
      if (row.role === "operative" && !row.personnelId) throw new TeamError("Invitation requires reviewed personnel / Se requiere personal revisado");
      if (row.personnelId) await bind(tx, req, row.companyId, row.personnelId, user.id);
      const [updated] = await tx.update(partnerCompanyMemberships).set({ userId: user.id, invitedEmail: null, status: "active",
        acceptedAt: new Date(), invitationTokenHash: null, invitationExpiresAt: null, updatedBy: user.id, updatedAt: new Date() })
        .where(eq(partnerCompanyMemberships.id, row.id)).returning(columns);
      await mirror(tx, updated);
      await audit(tx, req, row.companyId, "company.member.invitation_accepted", { membershipId: row.id, userId: user.id, personnelId: row.personnelId });
      return updated;
    });
    req.session.activePartnerCompanyId = membership.companyId;
    await new Promise<void>((resolve, reject) => req.session.save((e: any) => e ? reject(e) : resolve()));
    res.json({ membership: teamMembershipView(membership) });
  }));
  r.post("/partner/company/personnel/:id/link", requireCompanyPermission("members:manage"), handle(async (req, res) => {
    const input = z.object({ membershipId: z.string().min(1), confirmed: z.literal(true) }).parse(req.body);
    await getAccountDatabase().transaction(async tx => {
      await companyAdministrator(tx, req);
      const [member] = await tx.select().from(partnerCompanyMemberships).where(and(
        eq(partnerCompanyMemberships.id, input.membershipId), eq(partnerCompanyMemberships.companyId, req.company.id), eq(partnerCompanyMemberships.status, "active")));
      if (!member?.userId || member.personnelId && member.personnelId !== req.params.id) throw new TeamError("Select an active unlinked member / Selecciona un miembro activo sin vínculo");
      const [pending] = await tx.select().from(partnerCompanyMemberships).where(and(eq(partnerCompanyMemberships.companyId, req.company.id),
        eq(partnerCompanyMemberships.personnelId, req.params.id), eq(partnerCompanyMemberships.status, "invited")));
      if (pending) throw new TeamError("Cancel the pending invitation before linking / Cancela la invitación pendiente antes de vincular");
      await bind(tx, req, req.company.id, req.params.id, member.userId);
      await tx.update(partnerCompanyMemberships).set({ personnelId: req.params.id, updatedBy: getActiveUserId(req)!, updatedAt: new Date() })
        .where(eq(partnerCompanyMemberships.id, member.id));
    });
    res.json({ success: true });
  }));
  const change = (remove: boolean) => handle(async (req, res) => {
    const input = remove ? { status: "revoked" as const } : z.object({
      role: z.enum(["admin", "operative"]).optional(), status: z.enum(["active", "suspended", "revoked"]).optional(),
    }).parse(req.body);
    const personnelReady = await partnerPersonnelSchemaReady();
    const membershipColumns = { ...partnerMembershipAccountColumns,
      personnelId: personnelReady ? partnerCompanyMemberships.personnelId : sql<string | null>`null` };
    const membership = await getAccountDatabase().transaction(async tx => {
      await companyAdministrator(tx, req);
      const [target] = await tx.select(membershipColumns).from(partnerCompanyMemberships).where(and(eq(partnerCompanyMemberships.id, req.params.membershipId), eq(partnerCompanyMemberships.companyId, req.company.id))).for("update");
      if (!target) throw new TeamError("Member not found / Miembro no encontrado", 404);
      if (target.role === "owner") throw new TeamError("Use the protected ownership workflow / Usa el proceso protegido de propiedad");
      const role = "role" in input && input.role || target.role;
      const status = input.status || target.status;
      if (!target.userId && status === "active") throw new TeamError("Invitation acceptance is required / Es necesario aceptar la invitación");
      if (role === "operative" && status === "active") {
        if (!personnelReady) throw new TeamError("Operational linking requires protected personnel setup / La vinculación operativa requiere la configuración protegida de personal", 503);
        const [person] = await tx.select().from(partnerCrews).where(and(eq(partnerCrews.moverProfileId, req.company.id),
          eq(partnerCrews.memberUserId, target.userId!), eq(partnerCrews.accountBindingId, target.userId!),
          eq(partnerCrews.identityKind, "individual"), eq(partnerCrews.isActive, true)));
        if (!person) throw new TeamError("Link an active individual before enabling operational access / Vincula una persona activa antes de habilitar acceso operativo");
      }
      const [updated] = await tx.update(partnerCompanyMemberships).set({ role, status, updatedBy: getActiveUserId(req)!, updatedAt: new Date(),
        ...(status !== "active" ? { invitationTokenHash: null, invitationExpiresAt: null } : {}) }).where(eq(partnerCompanyMemberships.id, target.id)).returning(membershipColumns);
      await mirror(tx, updated);
      await audit(tx, req, req.company.id, "company.member.access_changed", { membershipId: target.id, before: { role: target.role, status: target.status }, after: { role, status } });
      return updated;
    });
    res.json(remove ? { success: true } : teamMembershipView(membership));
  });
  r.patch("/partner/company/members/:membershipId", requireCompanyPermission("members:manage"), change(false));
  r.delete("/partner/company/members/:membershipId", requireCompanyPermission("members:manage"), change(true));
  r.get("/partner/operational/profile", requireCompanyPermission("own:read"), handle(async (req, res) => {
    const person = await ownPersonnel(req);
    res.set("Cache-Control", "no-store").json({ personnel: { id: person.id, name: person.name, role: person.role, isActive: person.isActive },
      membership: { id: req.companyMembership.id, role: req.companyMembership.role, status: req.companyMembership.status } });
  }));
  r.get("/partner/operational/jobs", requireCompanyPermission("assigned-jobs:read"), handle(async (req, res) => {
    await ownPersonnel(req);
    res.set("Cache-Control", "no-store").json({ jobs: await assignedJobs(req) });
  }));
  r.get("/partner/operational/jobs/:id", requireCompanyPermission("assigned-jobs:read"), handle(async (req, res) => {
    await ownPersonnel(req);
    const [job] = await assignedJobs(req, req.params.id);
    if (!job) throw new TeamError("Assigned job not found / Trabajo asignado no encontrado", 404);
    res.set("Cache-Control", "no-store").json({ job });
  }));
  return r;
}
async function ownPersonnel(req: any) {
  const rows = await db.select().from(partnerCrews).where(and(eq(partnerCrews.moverProfileId, req.company.id),
    eq(partnerCrews.memberUserId, getActiveUserId(req)!), eq(partnerCrews.accountBindingId, getActiveUserId(req)!),
    eq(partnerCrews.identityKind, "individual"), eq(partnerCrews.isActive, true)));
  if (rows.length !== 1) throw new TeamError("Active individual account link required / Se requiere vínculo individual activo", 403);
  return rows[0];
}
async function assignedJobs(req: any, assignmentId?: string) {
  // One live query repeats membership, company, personnel, service and reservation
  // checks. Vehicle allocations or historical snapshots are never authority.
  const rows = await db.select({
    id: dispatchAssignments.id, serviceId: operationalServices.id, serviceNumber: operationalServices.serviceNumber, startsAt: dispatchAssignments.startsAt,
    endsAt: dispatchAssignments.endsAt,
    originAddress: sql<string>`coalesce(${operationalServices.snapshot}->'addresses'->>'from', ${operationalServices.snapshot}->>'fromAddress')`,
    destinationAddress: sql<string>`coalesce(${operationalServices.snapshot}->'addresses'->>'to', ${operationalServices.snapshot}->>'toAddress')`,
    serviceTimezone: sql<string>`nullif(${operationalServices.snapshot}->>'timezone', '')`,
    agreedServiceStart: sql<string>`${operationalServices.snapshot}->>'serviceStart'`,
    originCity: sql<string>`${operationalServices.snapshot}->'appointmentContext'->'pickup'->>'city'`,
    destinationCity: sql<string>`${operationalServices.snapshot}->'appointmentContext'->'destination'->>'city'`,
    destinationTimezone: sql<string>`${operationalServices.snapshot}->'appointmentContext'->'destination'->>'timezone'`,
  }).from(dispatchAssignments)
    .innerJoin(assignmentCrews, eq(assignmentCrews.assignmentId, dispatchAssignments.id))
    .innerJoin(partnerCrews, eq(partnerCrews.id, assignmentCrews.crewId))
    .innerJoin(crewAssignmentReservations, and(eq(crewAssignmentReservations.assignmentId, dispatchAssignments.id), eq(crewAssignmentReservations.crewId, partnerCrews.id)))
    .innerJoin(partnerCompanyMemberships, and(eq(partnerCompanyMemberships.companyId, dispatchAssignments.moverProfileId), eq(partnerCompanyMemberships.userId, partnerCrews.memberUserId)))
    .innerJoin(users, and(eq(users.id, partnerCompanyMemberships.userId), eq(users.isActive, true)))
    .innerJoin(moverProfiles, eq(moverProfiles.id, dispatchAssignments.moverProfileId))
    .innerJoin(companies, eq(companies.id, moverProfiles.id))
    .innerJoin(operationalServices, and(eq(operationalServices.assignmentId, dispatchAssignments.id), eq(operationalServices.quoteId, dispatchAssignments.quoteId)))
    .where(and(eq(dispatchAssignments.moverProfileId, req.company.id), eq(partnerCrews.moverProfileId, req.company.id),
      eq(partnerCrews.memberUserId, getActiveUserId(req)!), eq(partnerCrews.isActive, true), eq(partnerCrews.identityKind, "individual"),
      eq(partnerCrews.accountBindingId, getActiveUserId(req)!),
      eq(partnerCompanyMemberships.id, req.companyMembership.id), eq(partnerCompanyMemberships.status, "active"), eq(partnerCompanyMemberships.role, "operative"),
      eq(dispatchAssignments.status, "accepted"), eq(crewAssignmentReservations.status, "confirmed"), isNull(crewAssignmentReservations.releasedAt),
      eq(companies.isActive, true), inArray(companies.classification, ["partner", "both"]),
       eq(moverProfiles.partnerStatus, "active"),
       or(eq(moverProfiles.onboardingComplete, true), eq(moverProfiles.operatingToolsOverride, true)),
      isNull(operationalServices.cancelledAt), isNull(operationalServices.completedAt),
      inArray(operationalServices.stage, ["confirmed", "scheduled", "team_assigned", "en_route", "in_progress", "pre_service", "ready", "post_service"]),
      gt(dispatchAssignments.endsAt, new Date()), assignmentId ? eq(dispatchAssignments.id, assignmentId) : undefined))
    .orderBy(dispatchAssignments.startsAt);
  return rows;
}

/** Re-evaluate at action time; never persist this as a durable access token. */
export async function personnelJobCapability(req: any, assignmentId: string): Promise<PersonnelJobCapability | undefined> {
  const active = await resolveActiveCompany(req);
  if (!active || active.membership.role !== "operative") return undefined;
  const scoped = { ...req, company: active.company, companyMembership: active.membership };
  const [job] = await assignedJobs(scoped, assignmentId);
  if (!job) return undefined;
  const person = await ownPersonnel(scoped);
  return { companyId: active.company.id, membershipId: active.membership.id, userId: getActiveUserId(req)!,
    personnelId: person.id, assignmentId, serviceId: job.serviceId, canRead: true, canReportProgress: false };
}

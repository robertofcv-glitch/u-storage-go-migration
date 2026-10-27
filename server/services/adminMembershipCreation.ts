import crypto from "node:crypto";
import { and, eq, or, sql } from "drizzle-orm";
import { db } from "../db";
import { authIdentities, companies, companyMemberships, partnerCompanyMemberships, partnerCrews, users } from "@shared/schema";
import { organizationMembershipRoles } from "@shared/organization";
import { eligibleOrganizationAccount } from "./adminMoverCreation";
import { partnerPersonnelSchemaReady } from "../partnerTeamReadiness";

export class MembershipCreationError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Shared by administrative email invitations and explicit account allocations. */
export async function createAdminMembership(tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  companyId: string, input: { role: string; userId?: string | null; email?: string | null; personnelId?: string | null; inviteExisting?: boolean; registeredOnly?: boolean; emailOnlyInvitation?: boolean }, actorId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${companyId}))`);
  const [company] = await tx.select().from(companies).where(eq(companies.id, companyId)).for("update");
  if (!company) throw new MembershipCreationError(404, "Company not found");
  if (!company.isActive) throw new MembershipCreationError(409, "Company is suspended");
  if (!organizationMembershipRoles(company.classification).includes(input.role))
    throw new MembershipCreationError(400, "Invalid company access preset");
  const email = input.email?.trim().toLowerCase() || null;
  if (!input.userId && (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254))
    throw new MembershipCreationError(400, "A valid account or invitation email is required");
  if (input.emailOnlyInvitation && (input.userId || !input.inviteExisting))
    throw new MembershipCreationError(400, "Email invitations require acceptance");
  // External company owners may invite an email, not inspect whether it has an
  // unrelated platform account. Identity/lifecycle checks happen at acceptance.
  const accounts = input.emailOnlyInvitation ? [] : await tx.select().from(users).where(input.userId
    ? eq(users.id, input.userId) : sql`lower(${users.email}) = ${email}`).for("update");
  if (accounts.length > 1) throw new MembershipCreationError(409, "Account identity requires review; select an existing account explicitly");
  const existingProfile = accounts[0];
  if (existingProfile) {
    const [eligible] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, existingProfile.id), eligibleOrganizationAccount()));
    if (!eligible) throw new MembershipCreationError(409, "Account unavailable");
  }
  const registered = existingProfile && input.registeredOnly
    ? await tx.select({ id: authIdentities.userId }).from(authIdentities).where(eq(authIdentities.userId, existingProfile.id)) : [];
  const user = existingProfile && (!input.registeredOnly || registered.length) ? existingProfile : undefined;
  if (input.userId && !user) throw new MembershipCreationError(409, "Account unavailable");
  const [duplicate] = await tx.select({ id: companyMemberships.id }).from(companyMemberships).where(and(
    eq(companyMemberships.companyId, companyId),
    or(existingProfile ? eq(companyMemberships.userId, existingProfile.id) : undefined,
      input.emailOnlyInvitation && email ? sql`EXISTS (SELECT 1 FROM users u
        WHERE u.id="company_memberships"."user_id" AND lower(u.email)=${email})` : undefined,
      email ? sql`lower(${companyMemberships.invitedEmail}) = ${email}` : undefined),
  ));
  if (duplicate) throw new MembershipCreationError(409, "Membership or invitation already exists");
  const partnerAccess = company.classification === "partner" ||
    company.classification === "both" && ["admin", "operative"].includes(input.role);
  if (input.personnelId && !partnerAccess) throw new MembershipCreationError(400, "Personnel association requires Mover access");
  if (partnerAccess && input.role === "operative" && !user && !input.personnelId)
    throw new MembershipCreationError(400, "Operational invitations require an active reviewed individual");
  if (input.personnelId) {
    if (!await partnerPersonnelSchemaReady())
      throw new MembershipCreationError(503, "La vinculación operativa requiere la configuración protegida de personal. / Operational linking requires protected personnel setup.");
    // Same ownership/non-transfer rules as the Mover team acceptance flow.
    const [person] = await tx.select().from(partnerCrews).where(and(
      eq(partnerCrews.id, input.personnelId), eq(partnerCrews.moverProfileId, companyId))).for("update");
    if (!person || !person.isActive || person.identityKind !== "individual" ||
        person.memberUserId && person.memberUserId !== user?.id ||
        person.accountBindingId && person.accountBindingId !== user?.id)
      throw new MembershipCreationError(409, "Select an active, unallocated reviewed individual; personnel identities cannot be transferred");
    const reserved = await tx.select({ id: partnerCompanyMemberships.id }).from(partnerCompanyMemberships).where(and(
      eq(partnerCompanyMemberships.companyId, companyId), eq(partnerCompanyMemberships.personnelId, person.id),
      sql`${partnerCompanyMemberships.status} <> 'revoked'`));
    if (reserved.length) throw new MembershipCreationError(409, "Personnel identity is already allocated");
    if (user) {
      const [verified] = await tx.select({ id: authIdentities.userId }).from(authIdentities).where(eq(authIdentities.userId, user.id));
      const [other] = await tx.select({ id: partnerCrews.id }).from(partnerCrews).where(and(
        eq(partnerCrews.moverProfileId, companyId), eq(partnerCrews.memberUserId, user.id), eq(partnerCrews.identityKind, "individual")));
      if (!verified || other && other.id !== person.id) throw new MembershipCreationError(409, "A verified account without another personnel identity is required");
      await tx.update(partnerCrews).set({ memberUserId: user.id, accountBindingId: user.id, updatedAt: new Date() }).where(eq(partnerCrews.id, person.id));
    }
  }
  const direct = !!user && !input.inviteExisting;
  const inviteToken = direct ? null : crypto.randomBytes(32).toString("hex");
  const [membership] = await tx.insert(companyMemberships).values({
    companyId, userId: direct ? user!.id : null, invitedEmail: direct ? null : email, role: input.role,
    status: direct ? "active" : "invited", acceptedAt: direct ? new Date() : null,
    invitationTokenHash: inviteToken ? crypto.createHash("sha256").update(inviteToken).digest("hex") : null,
    invitationExpiresAt: inviteToken ? new Date(Date.now() + 7 * 86400000) : null,
    invitedBy: actorId, updatedBy: actorId,
  }).returning();
  if (partnerAccess) {
    if (company.moverProfileId !== company.id) throw new MembershipCreationError(409, "Mover identity requires review");
    // Core team access must not depend on optional personnel rollout columns.
    await tx.execute(sql`INSERT INTO partner_company_memberships
      (id,company_id,user_id,invited_email,role,status,invitation_token_hash,invitation_expires_at,
        invited_at,accepted_at,invited_by,updated_by,updated_at
        ${input.personnelId ? sql`,personnel_id` : sql``})
      VALUES (${membership.id},${company.moverProfileId},${membership.userId},${membership.invitedEmail},
        ${membership.role},${membership.status},${membership.invitationTokenHash},${membership.invitationExpiresAt},
        ${membership.invitedAt},${membership.acceptedAt},${membership.invitedBy},${membership.updatedBy},${membership.updatedAt}
        ${input.personnelId ? sql`,${input.personnelId}` : sql``})
      ON CONFLICT (id) DO NOTHING`);
  }
  const invitationPath = inviteToken ? `${partnerAccess ? "/mover/invitations/" : "/accept-company-invitation/"}${inviteToken}` : null;
  return { membership, inviteToken, invitationPath, user };
}
